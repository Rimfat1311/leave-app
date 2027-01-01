from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.api.deps import get_current_user, require_roles
from app.core.database import get_db
from app.models.enums import ApplicationStatus, UserRole
from app.models.models import Employee, LeaveApplication, LeaveApproval, User
from app.schemas.approval import ApprovalActionRequest
from app.schemas.leave import ApprovalDetailResponse, LeaveApplicationResponse
from app.services.leave_service import process_approval_action

router = APIRouter(prefix="/approvals", tags=["Approvals Workflow"])


@router.get("/pending", response_model=list[LeaveApplicationResponse])
async def get_pending_approvals(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.SUPERVISOR, UserRole.ADMIN))
):
    query = select(LeaveApplication).options(
        selectinload(LeaveApplication.approvals),
        selectinload(LeaveApplication.leave_type)
    )

    if current_user.role == UserRole.ADMIN:
        # Admins see all pending supervisor approvals and pending final admin authorizations
        query = query.where(
            LeaveApplication.status.in_([
                ApplicationStatus.SUBMITTED,
                ApplicationStatus.SUPERVISOR_APPROVED
            ])
        )
    else:
        # Supervisors only see direct reports in SUBMITTED state
        supervisor_emp = current_user.employee
        query = query.join(Employee, LeaveApplication.employee_id == Employee.id).where(
            LeaveApplication.status == ApplicationStatus.SUBMITTED,
            Employee.supervisor_id == supervisor_emp.id
        )

    res = await db.execute(query)
    return res.scalars().all()


@router.post("/{application_id}/action", response_model=LeaveApplicationResponse)
async def take_approval_action(
    application_id: UUID,
    payload: ApprovalActionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.SUPERVISOR, UserRole.ADMIN))
):
    updated_app = await process_approval_action(
        db=db,
        application_id=application_id,
        approver_user=current_user,
        action=payload.status,
        comments=payload.comments,
        override_capacity=payload.override_capacity,
        override_justification=payload.override_justification
    )
    return updated_app


@router.get("/{application_id}/history", response_model=list[ApprovalDetailResponse])
async def get_approval_history(
    application_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    app_res = await db.execute(
        select(LeaveApplication)
        .options(selectinload(LeaveApplication.employee))
        .where(LeaveApplication.id == application_id)
    )
    app = app_res.scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Leave application not found")

    if current_user.role != UserRole.ADMIN:
        is_owner = bool(current_user.employee and app.employee_id == current_user.employee.id)
        is_supervisor = bool(
            current_user.role == UserRole.SUPERVISOR
            and current_user.employee
            and app.employee
            and (
                app.employee.supervisor_id == current_user.employee.id
                or (current_user.employee.team_id and app.employee.team_id == current_user.employee.team_id)
            )
        )
        if not (is_owner or is_supervisor):
            raise HTTPException(status_code=403, detail="Access denied")

    stmt = select(LeaveApproval).where(
        LeaveApproval.application_id == application_id
    ).order_by(LeaveApproval.created_at.asc())
    res = await db.execute(stmt)
    return res.scalars().all()

