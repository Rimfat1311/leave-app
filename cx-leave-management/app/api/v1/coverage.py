from datetime import date
from typing import Optional
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_current_employee, get_current_user, require_roles
from app.core.database import get_db
from app.models.enums import ApplicationStatus, CoverageStatus, UserRole
from app.models.models import Employee, LeaveApplication, LeaveCoverageAssignment, Team, User
from app.services.coverage_service import (
    _can_access_checklist,
    add_checklist_item,
    assign_relief_officer,
    respond_to_coverage,
    serialize_coverage,
    sync_missing_coverage_records,
    update_checklist_item,
)

router = APIRouter(prefix="/coverage", tags=["Leave Coverage & Handover"])


class AssignReliefRequest(BaseModel):
    application_id: UUID
    relief_officer_id: UUID
    override_unavailability: bool = False
    assignment_remarks: Optional[str] = None


class RespondCoverageRequest(BaseModel):
    status: CoverageStatus
    remarks: Optional[str] = None


class ChecklistItemCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    category: str = Field(default="OPERATIONS", max_length=80)
    notes: Optional[str] = None


class ChecklistItemUpdate(BaseModel):
    is_completed: bool
    notes: Optional[str] = None


@router.get("/dashboard")
async def get_coverage_dashboard(
    team_id: Optional[UUID] = Query(default=None),
    employee_id: Optional[UUID] = Query(default=None),
    status_filter: Optional[CoverageStatus] = Query(default=None, alias="status"),
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR)),
):
    """Returns real-time coverage gaps, relief assignments, and handover progress."""
    await sync_missing_coverage_records(db)
    today = date.today()

    stmt = (
        select(LeaveCoverageAssignment)
        .options(
            selectinload(LeaveCoverageAssignment.application).selectinload(LeaveApplication.leave_type),
            selectinload(LeaveCoverageAssignment.employee),
            selectinload(LeaveCoverageAssignment.relief_officer),
            selectinload(LeaveCoverageAssignment.supervisor),
            selectinload(LeaveCoverageAssignment.team),
            selectinload(LeaveCoverageAssignment.checklist_items),
        )
        .order_by(LeaveCoverageAssignment.start_date.asc())
    )
    if current_user.role == UserRole.SUPERVISOR and current_user.employee:
        sup_emp = current_user.employee
        stmt = stmt.join(Employee, LeaveCoverageAssignment.employee_id == Employee.id).where(
            or_(
                Employee.supervisor_id == sup_emp.id,
                and_(Employee.team_id.isnot(None), Employee.team_id == sup_emp.team_id),
            )
        )
    if team_id:
        stmt = stmt.where(LeaveCoverageAssignment.team_id == team_id)
    if employee_id:
        stmt = stmt.where(LeaveCoverageAssignment.employee_id == employee_id)
    if status_filter:
        stmt = stmt.where(LeaveCoverageAssignment.status == status_filter)
    if start_date:
        stmt = stmt.where(LeaveCoverageAssignment.end_date >= start_date)
    if end_date:
        stmt = stmt.where(LeaveCoverageAssignment.start_date <= end_date)

    rows = (await db.execute(stmt)).scalars().all()
    items = [serialize_coverage(c) for c in rows]

    active_rows = [
        c
        for c in rows
        if c.status != CoverageStatus.CANCELLED
        and c.application
        and c.application.status in (ApplicationStatus.SUBMITTED, ApplicationStatus.SUPERVISOR_APPROVED, ApplicationStatus.ADMIN_APPROVED)
    ]

    gaps_by_team: dict[str, int] = {}
    for c in active_rows:
        tname = c.team.name if c.team else "Unassigned"
        if c.relief_officer_id is None or c.status in (CoverageStatus.PENDING_ASSIGNMENT, CoverageStatus.DECLINED):
            gaps_by_team[tname] = gaps_by_team.get(tname, 0) + 1

    summary = {
        "currently_on_leave": sum(
            1
            for c in active_rows
            if c.application.status == ApplicationStatus.ADMIN_APPROVED and c.start_date <= today <= c.end_date
        ),
        "upcoming_scheduled": sum(
            1
            for c in active_rows
            if c.application.status == ApplicationStatus.ADMIN_APPROVED and c.start_date > today
        ),
        "uncovered_count": sum(
            1
            for c in active_rows
            if c.relief_officer_id is None or c.status in (CoverageStatus.PENDING_ASSIGNMENT, CoverageStatus.DECLINED)
        ),
        "pending_assignments": sum(1 for c in active_rows if c.status == CoverageStatus.ASSIGNED),
        "accepted_assignments": sum(1 for c in active_rows if c.status == CoverageStatus.ACCEPTED),
        "declined_assignments": sum(1 for c in active_rows if c.status == CoverageStatus.DECLINED),
        "outstanding_handovers": sum(
            1 for c in active_rows if any(not item.is_completed for item in (c.checklist_items or []))
        ),
        "gaps_by_team": [{"team_name": k, "gap_count": v} for k, v in sorted(gaps_by_team.items())],
    }

    return {"summary": summary, "items": items}


@router.get("/my")
async def get_my_coverage_and_handovers(
    db: AsyncSession = Depends(get_db),
    employee: Employee = Depends(get_current_employee),
):
    """Returns leave coverage assignments where the current user is the applicant or the assigned relief officer."""
    await sync_missing_coverage_records(db)
    stmt = (
        select(LeaveCoverageAssignment)
        .where(
            or_(
                LeaveCoverageAssignment.employee_id == employee.id,
                LeaveCoverageAssignment.relief_officer_id == employee.id,
            )
        )
        .options(
            selectinload(LeaveCoverageAssignment.application).selectinload(LeaveApplication.leave_type),
            selectinload(LeaveCoverageAssignment.employee),
            selectinload(LeaveCoverageAssignment.relief_officer),
            selectinload(LeaveCoverageAssignment.supervisor),
            selectinload(LeaveCoverageAssignment.team),
            selectinload(LeaveCoverageAssignment.checklist_items),
        )
        .order_by(LeaveCoverageAssignment.start_date.desc())
    )
    rows = (await db.execute(stmt)).scalars().all()
    my_leaves = [serialize_coverage(c) for c in rows if c.employee_id == employee.id]
    my_relief_duties = [serialize_coverage(c) for c in rows if c.relief_officer_id == employee.id]
    return {"my_leaves": my_leaves, "my_relief_duties": my_relief_duties}


@router.get("/{coverage_id}")
async def get_coverage_detail(
    coverage_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    cov = (
        await db.execute(
            select(LeaveCoverageAssignment)
            .where(LeaveCoverageAssignment.id == coverage_id)
            .options(
                selectinload(LeaveCoverageAssignment.application).selectinload(LeaveApplication.leave_type),
                selectinload(LeaveCoverageAssignment.employee),
                selectinload(LeaveCoverageAssignment.relief_officer),
                selectinload(LeaveCoverageAssignment.supervisor),
                selectinload(LeaveCoverageAssignment.team),
                selectinload(LeaveCoverageAssignment.checklist_items),
            )
        )
    ).scalar_one_or_none()
    if not cov:
        raise HTTPException(status_code=404, detail="Coverage assignment not found.")
    if not _can_access_checklist(current_user, current_user.employee, cov):
        raise HTTPException(status_code=403, detail="Access denied.")
    return serialize_coverage(cov)


@router.post("/assign")
async def assign_relief_endpoint(
    payload: AssignReliefRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR)),
):
    cov = await assign_relief_officer(
        db=db,
        application_id=payload.application_id,
        relief_officer_id=payload.relief_officer_id,
        actor_user=current_user,
        override_unavailability=payload.override_unavailability,
        assignment_remarks=payload.assignment_remarks,
    )
    return await get_coverage_detail(cov.id, db, current_user)


@router.post("/{coverage_id}/respond")
async def respond_coverage_endpoint(
    coverage_id: UUID,
    payload: RespondCoverageRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    cov = await respond_to_coverage(
        db=db,
        coverage_id=coverage_id,
        actor_user=current_user,
        target_status=payload.status,
        remarks=payload.remarks,
    )
    return await get_coverage_detail(cov.id, db, current_user)


@router.post("/{coverage_id}/checklist")
async def add_checklist_endpoint(
    coverage_id: UUID,
    payload: ChecklistItemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = await add_checklist_item(
        db=db,
        coverage_id=coverage_id,
        actor_user=current_user,
        title=payload.title,
        category=payload.category,
        notes=payload.notes,
    )
    return {
        "id": str(item.id),
        "title": item.title,
        "category": item.category,
        "notes": item.notes,
        "is_completed": bool(item.is_completed),
    }


@router.patch("/checklist/{item_id}")
async def update_checklist_endpoint(
    item_id: UUID,
    payload: ChecklistItemUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = await update_checklist_item(
        db=db,
        item_id=item_id,
        actor_user=current_user,
        is_completed=payload.is_completed,
        notes=payload.notes,
    )
    return {
        "id": str(item.id),
        "title": item.title,
        "category": item.category,
        "notes": item.notes,
        "is_completed": bool(item.is_completed),
        "completed_by_name": item.completed_by_name,
        "completed_at": item.completed_at.isoformat() if item.completed_at else None,
    }
