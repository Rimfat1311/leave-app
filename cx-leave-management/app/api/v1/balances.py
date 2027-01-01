from datetime import datetime
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.api.deps import get_current_employee, get_current_user, require_roles
from app.core.database import for_update, get_db
from app.models.enums import TransactionType, UserRole
from app.models.models import Employee, LeaveBalance, LeaveBalanceTransaction, LeaveType, User
from app.schemas.leave import (
    BalanceAdjustmentRequest, BalanceAllocationRequest, BalanceAllocationResponse,
    BalanceTransactionResponse, LeaveBalanceResponse
)
from app.services.leave_service import (
    allocate_leave_balances_for_all, allocate_leave_balances_for_employee
)

router = APIRouter(prefix="/balances", tags=["Leave Balances"])


@router.get("/my-balances", response_model=list[LeaveBalanceResponse])
async def get_my_balances(
    year: int | None = None,
    db: AsyncSession = Depends(get_db),
    employee: Employee = Depends(get_current_employee)
):
    target_year = year or datetime.now().year
    stmt = select(LeaveBalance).where(
        LeaveBalance.employee_id == employee.id,
        LeaveBalance.year == target_year
    ).options(selectinload(LeaveBalance.leave_type))

    res = await db.execute(stmt)
    records = res.scalars().all()

    # If no balances exist yet for this employee for the target year,
    # provision them automatically according to configured active leave policies.
    if not records:
        records = await allocate_leave_balances_for_employee(
            db=db,
            employee_id=employee.id,
            year=target_year
        )

    return [
        LeaveBalanceResponse(
            id=b.id,
            leave_type_code=b.leave_type.code,
            leave_type_name=b.leave_type.name,
            year=b.year,
            opening_balance=b.opening_balance,
            accrued_days=b.accrued_days,
            used_days=b.used_days,
            pending_days=b.pending_days,
            carry_forward_days=b.carry_forward_days,
            remaining_days=b.remaining_days
        )
        for b in records
    ]


@router.get("/employee/{employee_id}", response_model=list[LeaveBalanceResponse])
async def get_employee_balances(
    employee_id: UUID,
    year: int | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR))
):
    target_year = year or datetime.now().year
    stmt = select(LeaveBalance).where(
        LeaveBalance.employee_id == employee_id,
        LeaveBalance.year == target_year
    ).options(selectinload(LeaveBalance.leave_type))

    res = await db.execute(stmt)
    records = res.scalars().all()

    # Automatically provision missing active policies for this employee if none exist
    if not records:
        records = await allocate_leave_balances_for_employee(
            db=db,
            employee_id=employee_id,
            year=target_year,
            admin_user_id=current_user.id
        )

    return [
        LeaveBalanceResponse(
            id=b.id,
            leave_type_code=b.leave_type.code,
            leave_type_name=b.leave_type.name,
            year=b.year,
            opening_balance=b.opening_balance,
            accrued_days=b.accrued_days,
            used_days=b.used_days,
            pending_days=b.pending_days,
            carry_forward_days=b.carry_forward_days,
            remaining_days=b.remaining_days
        )
        for b in records
    ]


@router.post("/allocate", response_model=BalanceAllocationResponse)
async def allocate_balances(
    payload: BalanceAllocationRequest,
    db: AsyncSession = Depends(get_db),
    admin_user: User = Depends(require_roles(UserRole.ADMIN))
):
    """
    Allows HR Admin to allocate leave balances based on active configured leave policies.
    Can allocate for all active employees or a specific employee.
    """
    target_year = payload.year or datetime.now().year

    if payload.employee_id:
        emp = await db.get(Employee, payload.employee_id)
        if not emp:
            raise HTTPException(status_code=404, detail="Employee not found")
        balances = await allocate_leave_balances_for_employee(
            db=db,
            employee_id=payload.employee_id,
            year=target_year,
            admin_user_id=admin_user.id,
            leave_type_id=payload.leave_type_id
        )
        count = 1
        msg = f"Successfully allocated leave policy balances for {emp.first_name} {emp.last_name} for year {target_year}."
    else:
        count, balances = await allocate_leave_balances_for_all(
            db=db,
            year=target_year,
            admin_user_id=admin_user.id,
            leave_type_id=payload.leave_type_id
        )
        msg = f"Successfully allocated leave policy balances for {count} employees for year {target_year}."

    return BalanceAllocationResponse(
        message=msg,
        allocated_count=count,
        year=target_year,
        balances=[
            LeaveBalanceResponse(
                id=b.id,
                leave_type_code=b.leave_type.code,
                leave_type_name=b.leave_type.name,
                year=b.year,
                opening_balance=b.opening_balance,
                accrued_days=b.accrued_days,
                used_days=b.used_days,
                pending_days=b.pending_days,
                carry_forward_days=b.carry_forward_days,
                remaining_days=b.remaining_days
            )
            for b in balances
        ]
    )



@router.post("/adjust")
async def adjust_balance(
    payload: BalanceAdjustmentRequest,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_roles(UserRole.ADMIN))
):
    stmt = select(LeaveBalance).where(
        LeaveBalance.employee_id == payload.employee_id,
        LeaveBalance.leave_type_id == payload.leave_type_id,
        LeaveBalance.year == payload.year
    )
    stmt = for_update(stmt, db)

    res = await db.execute(stmt)
    balance = res.scalar_one_or_none()

    from decimal import Decimal
    adjustment_days = Decimal(str(payload.days))

    if not balance:
        if adjustment_days < Decimal("0.0"):
            raise HTTPException(status_code=400, detail="Balance adjustment cannot result in a negative balance.")
        balance = LeaveBalance(
            employee_id=payload.employee_id,
            leave_type_id=payload.leave_type_id,
            year=payload.year,
            opening_balance=adjustment_days,
            accrued_days=Decimal("0.0"),
            used_days=Decimal("0.0"),
            pending_days=Decimal("0.0"),
            carry_forward_days=Decimal("0.0")
        )
        db.add(balance)
        await db.flush()
    else:
        projected_remaining = Decimal(str(balance.remaining_days)) + adjustment_days
        if projected_remaining < Decimal("0.0"):
            raise HTTPException(
                status_code=400,
                detail=f"Adjustment would result in a negative remaining balance ({projected_remaining}).",
            )
        current_opening = Decimal(str(balance.opening_balance or 0))
        balance.opening_balance = current_opening + adjustment_days

    txn = LeaveBalanceTransaction(
        balance_id=balance.id,
        transaction_type=TransactionType.ADJUSTMENT,
        days=payload.days,
        reason=payload.reason,
        performed_by=admin.id
    )
    db.add(txn)

    from app.services.audit_service import log_audit_event
    await log_audit_event(
        db,
        admin.id,
        "ADJUST_BALANCE",
        "LeaveBalance",
        balance.id,
        {
            "employee_id": str(payload.employee_id),
            "leave_type_id": str(payload.leave_type_id),
            "year": payload.year,
            "days": float(adjustment_days),
            "new_remaining": balance.remaining_days,
            "reason": payload.reason,
        },
    )
    await db.commit()

    emp = await db.get(Employee, payload.employee_id)
    lt = await db.get(LeaveType, payload.leave_type_id)
    if emp:
        from app.services.notification_service import notify_balance_adjusted
        await notify_balance_adjusted(
            db=db,
            employee=emp,
            leave_type_name=lt.name if lt else "Leave",
            year=payload.year,
            days_delta=float(adjustment_days),
            new_remaining=balance.remaining_days,
            reason=payload.reason,
        )
        await db.commit()

    return {"message": "Balance successfully adjusted", "new_remaining": balance.remaining_days}


@router.get("/{balance_id}/transactions", response_model=list[BalanceTransactionResponse])
async def get_balance_transactions(
    balance_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    balance = await db.get(LeaveBalance, balance_id)
    if not balance:
        raise HTTPException(status_code=404, detail="Leave balance not found")

    is_self = current_user.employee and current_user.employee.id == balance.employee_id
    if not (is_self or current_user.role == UserRole.ADMIN):
        raise HTTPException(status_code=403, detail="Access denied")

    stmt = select(LeaveBalanceTransaction).where(
        LeaveBalanceTransaction.balance_id == balance_id
    ).order_by(LeaveBalanceTransaction.created_at.desc())
    res = await db.execute(stmt)
    txns = res.scalars().all()

    return [
        BalanceTransactionResponse(
            id=t.id,
            balance_id=t.balance_id,
            transaction_type=t.transaction_type.value,
            days=t.days,
            reason=t.reason,
            reference_id=t.reference_id,
            performed_by=t.performed_by,
            created_at=t.created_at
        )
        for t in txns
    ]

