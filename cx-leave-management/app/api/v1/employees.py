import os
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.api.deps import get_current_user, require_roles
from app.core.config import settings
from app.core.database import get_db
from app.core.security import get_password_hash
from app.models.enums import UserRole
from app.models.models import (
    Employee,
    LeaveApplication,
    LeaveApproval,
    LeaveBalance,
    LeaveBalanceTransaction,
    LeaveDocument,
    Notification,
    QuarterlyLeaveDeferralRequest,
    Team,
    User,
)
from app.schemas.employee import EmployeeCreate, EmployeeResponse, EmployeeUpdate
from app.services.audit_service import log_audit_event
from app.services.leave_service import allocate_leave_balances_for_employee
from app.services.notification_service import send_employee_welcome_notification

router = APIRouter(prefix="/employees", tags=["Employee Management"])


def _serialize_employee(emp: Employee) -> EmployeeResponse:
    return EmployeeResponse(
        id=emp.id,
        user_id=emp.user_id,
        employee_code=emp.employee_code,
        first_name=emp.first_name,
        last_name=emp.last_name,
        hire_date=emp.hire_date,
        team_id=emp.team_id,
        supervisor_id=emp.supervisor_id,
        email=emp.user.email if emp.user else None,
        role=emp.user.role if emp.user else None,
        is_active=emp.user.is_active if emp.user else None,
    )


@router.post("", response_model=EmployeeResponse, status_code=status.HTTP_201_CREATED)
async def create_employee(
    payload: EmployeeCreate,
    db: AsyncSession = Depends(get_db),
    admin_user: User = Depends(require_roles(UserRole.ADMIN))
):
    # Check duplicate email (case-insensitive)
    normalized_email = payload.email.strip().lower()
    existing_user = await db.execute(select(User).where(func.lower(User.email) == normalized_email))
    if existing_user.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="User with this email already exists")

    # Check duplicate employee code
    existing_code = await db.execute(select(Employee).where(Employee.employee_code == payload.employee_code))
    if existing_code.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Employee code already in use")

    new_user = User(
        email=normalized_email,
        password_hash=get_password_hash(payload.password),
        role=payload.role,
        must_change_password=not settings.is_testing,
        external_user_id=payload.external_user_id
    )
    db.add(new_user)
    await db.flush()

    new_employee = Employee(
        user_id=new_user.id,
        employee_code=payload.employee_code,
        first_name=payload.first_name,
        last_name=payload.last_name,
        hire_date=payload.hire_date,
        team_id=payload.team_id,
        supervisor_id=payload.supervisor_id,
        external_employee_id=payload.external_employee_id
    )
    db.add(new_employee)
    await db.commit()
    await db.refresh(new_employee)

    # Allocate initial leave balances based on active configured leave policies
    hire_year = payload.hire_date.year if payload.hire_date else 2026
    await allocate_leave_balances_for_employee(
        db=db,
        employee_id=new_employee.id,
        year=hire_year,
        admin_user_id=admin_user.id
    )

    # Dispatch Welcome Email and in-app notification to the new employee
    await send_employee_welcome_notification(
        db=db,
        user=new_user,
        employee=new_employee,
        temp_password=payload.password
    )
    await db.commit()
    res_new = await db.execute(
        select(Employee).where(Employee.id == new_employee.id).options(selectinload(Employee.user))
    )
    return _serialize_employee(res_new.scalar_one())


@router.get("", response_model=list[EmployeeResponse])
async def list_employees(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR))
):
    stmt = select(Employee).options(selectinload(Employee.user)).order_by(Employee.first_name.asc())
    res = await db.execute(stmt)
    return [_serialize_employee(emp) for emp in res.scalars().all()]


@router.get("/{employee_id}", response_model=EmployeeResponse)
async def get_employee(
    employee_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    res = await db.execute(
        select(Employee).where(Employee.id == employee_id).options(selectinload(Employee.user))
    )
    emp = res.scalar_one_or_none()
    if not emp:
        raise HTTPException(status_code=404, detail="Employee not found")

    # Check permission: Admin, Supervisor, or Self
    is_self = current_user.employee and current_user.employee.id == employee_id
    is_supervisor_or_admin = current_user.role in [UserRole.ADMIN, UserRole.SUPERVISOR]
    if not (is_self or is_supervisor_or_admin):
        raise HTTPException(status_code=403, detail="Access denied")

    return _serialize_employee(emp)


@router.patch("/{employee_id}", response_model=EmployeeResponse)
async def update_employee(
    employee_id: UUID,
    payload: EmployeeUpdate,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_roles(UserRole.ADMIN))
):
    """Allows HR Admins to update an employee's email, name, role, team, hire date, or supervisor."""
    res = await db.execute(
        select(Employee).where(Employee.id == employee_id).options(selectinload(Employee.user))
    )
    emp = res.scalar_one_or_none()
    if not emp or not emp.user:
        raise HTTPException(status_code=404, detail="Employee not found")

    fields = payload.model_fields_set
    changes = {}

    if "email" in fields and payload.email and payload.email != emp.user.email:
        dup = await db.execute(select(User).where(User.email == payload.email))
        if dup.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Another account already uses this email address")
        changes["email"] = {"old": emp.user.email, "new": payload.email}
        emp.user.email = payload.email

    if "role" in fields and payload.role is not None and payload.role != emp.user.role:
        changes["role"] = {"old": emp.user.role.value, "new": payload.role.value}
        emp.user.role = payload.role

    if "first_name" in fields and payload.first_name:
        emp.first_name = payload.first_name.strip()
    if "last_name" in fields and payload.last_name:
        emp.last_name = payload.last_name.strip()
    if "hire_date" in fields and payload.hire_date:
        emp.hire_date = payload.hire_date
    if "team_id" in fields:
        changes["team_id"] = {"old": str(emp.team_id) if emp.team_id else None, "new": str(payload.team_id) if payload.team_id else None}
        emp.team_id = payload.team_id
    if "supervisor_id" in fields:
        if payload.supervisor_id == emp.id:
            raise HTTPException(status_code=400, detail="Employee cannot be their own supervisor")
        emp.supervisor_id = payload.supervisor_id

    await log_audit_event(
        db,
        admin.id,
        "UPDATE_EMPLOYEE",
        "Employee",
        emp.id,
        {"employee_code": emp.employee_code, "changes": changes}
    )
    await db.commit()

    refreshed = await db.execute(
        select(Employee).where(Employee.id == emp.id).options(selectinload(Employee.user))
    )
    return _serialize_employee(refreshed.scalar_one())


@router.patch("/{employee_id}/toggle-status")
async def toggle_employee_status(
    employee_id: UUID,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_roles(UserRole.ADMIN))
):
    emp = await db.get(Employee, employee_id)
    if not emp:
        raise HTTPException(status_code=404, detail="Employee not found")
    user = await db.get(User, emp.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Associated user account not found")

    if emp.user_id == admin.id and user.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot deactivate your own active Admin account."
        )

    user.is_active = not user.is_active
    if not user.is_active:
        user.token_version = int(user.token_version or 0) + 1
    await log_audit_event(
        db,
        admin.id,
        "TOGGLE_EMPLOYEE_STATUS",
        "Employee",
        emp.id,
        {"employee_code": emp.employee_code, "is_active": user.is_active}
    )
    await db.commit()
    return {"message": f"Employee active status changed to {user.is_active}"}


@router.delete("/{employee_id}")
async def delete_employee(
    employee_id: UUID,
    force: bool = Query(default=False, description="Force permanent removal even if employee has leave history"),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_roles(UserRole.ADMIN))
):
    """
    Permanently removes an employee account and all owned records (ADMIN only).
    - Blocks self-deletion of the signed-in Administrator.
    - Blocks removal without `force=true` when the employee has leave/approval history
      so HR can choose Deactivate to preserve audit records instead.
    """
    res = await db.execute(
        select(Employee).where(Employee.id == employee_id).options(selectinload(Employee.user))
    )
    emp = res.scalar_one_or_none()
    if not emp or not emp.user:
        raise HTTPException(status_code=404, detail="Employee not found")

    if emp.user_id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot permanently delete your own Admin account."
        )

    app_count_res = await db.execute(
        select(func.count(LeaveApplication.id)).where(LeaveApplication.employee_id == emp.id)
    )
    app_count = app_count_res.scalar() or 0

    approver_count_res = await db.execute(
        select(func.count(LeaveApproval.id)).where(LeaveApproval.approver_id == emp.id)
    )
    approver_count = approver_count_res.scalar() or 0

    if (app_count > 0 or approver_count > 0) and not force:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Cannot permanently delete {emp.first_name} {emp.last_name} ({emp.employee_code}) "
                f"because they have {app_count} leave application(s) and {approver_count} approval action(s). "
                "Use 'Deactivate' to revoke login access and exclude them from Team Capacity while preserving audit history, "
                "or confirm Force Delete to remove all records permanently."
            )
        )

    # Gather metadata & uploaded file paths before clearing database records
    emp_id = emp.id
    user_id = emp.user_id
    emp_code = emp.employee_code
    full_name = f"{emp.first_name} {emp.last_name}"
    email = emp.user.email
    role_val = emp.user.role.value if emp.user.role else None
    team_id_str = str(emp.team_id) if emp.team_id else None

    doc_paths_res = await db.execute(
        select(LeaveDocument.storage_backend, LeaveDocument.storage_key, LeaveDocument.file_path)
        .join(LeaveApplication, LeaveDocument.application_id == LeaveApplication.id)
        .where(LeaveApplication.employee_id == emp_id)
    )
    doc_records = doc_paths_res.fetchall()

    # Clear foreign key references safely without triggering async lazy-loads
    await db.execute(update(Employee).where(Employee.supervisor_id == emp_id).values(supervisor_id=None))
    await db.execute(update(Team).where(Team.supervisor_id == emp_id).values(supervisor_id=None))
    await db.execute(
        update(LeaveBalanceTransaction)
        .where(LeaveBalanceTransaction.performed_by == user_id)
        .values(performed_by=None)
    )
    await db.execute(
        update(LeaveApplication)
        .where(LeaveApplication.capacity_override_by == user_id)
        .values(capacity_override_by=None)
    )
    await db.execute(
        update(QuarterlyLeaveDeferralRequest)
        .where(QuarterlyLeaveDeferralRequest.reviewed_by == user_id)
        .values(reviewed_by=None)
    )

    emp_app_ids = select(LeaveApplication.id).where(LeaveApplication.employee_id == emp_id)
    await db.execute(delete(LeaveDocument).where(LeaveDocument.application_id.in_(emp_app_ids)))
    await db.execute(delete(LeaveApproval).where(LeaveApproval.application_id.in_(emp_app_ids)))

    # Handle approval tickets on OTHER employees' applications where this employee was the recorded approver
    if admin.employee and admin.employee.id != emp_id:
        await db.execute(
            update(LeaveApproval)
            .where(LeaveApproval.approver_id == emp_id)
            .values(approver_id=admin.employee.id)
        )
    else:
        await db.execute(delete(LeaveApproval).where(LeaveApproval.approver_id == emp_id))

    await db.execute(delete(LeaveApplication).where(LeaveApplication.employee_id == emp_id))

    emp_bal_ids = select(LeaveBalance.id).where(LeaveBalance.employee_id == emp_id)
    await db.execute(delete(LeaveBalanceTransaction).where(LeaveBalanceTransaction.balance_id.in_(emp_bal_ids)))
    await db.execute(delete(LeaveBalance).where(LeaveBalance.employee_id == emp_id))
    await db.execute(delete(Notification).where(Notification.user_id == user_id))
    await db.execute(delete(Employee).where(Employee.id == emp_id))
    await db.execute(delete(User).where(User.id == user_id))

    # Clear loaded ORM instances so commit does not touch deleted rows
    db.expunge_all()

    await log_audit_event(
        db,
        admin.id,
        "DELETE_EMPLOYEE",
        "Employee",
        emp_id,
        {
            "employee_code": emp_code,
            "full_name": full_name,
            "email": email,
            "role": role_val,
            "team_id": team_id_str,
            "forced": force,
            "deleted_applications_count": app_count,
            "reassigned_or_deleted_approvals_count": approver_count,
        }
    )
    await db.commit()

    # Best-effort removal of orphaned physical/object-store document files
    from app.services.storage_service import delete_stored_document
    for storage_backend, storage_key, path in doc_records:
        await delete_stored_document(storage_backend, storage_key, path)

    return {"message": f"Permanently deleted employee {full_name} ({emp_code})."}

