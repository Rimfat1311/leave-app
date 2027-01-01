from datetime import date, datetime, timezone
from typing import Any, Optional
from uuid import UUID
from fastapi import HTTPException, status
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import for_update
from app.models.enums import ApplicationStatus, CoverageStatus, UserRole
from app.models.models import (
    Employee,
    HandoverChecklistItem,
    LeaveApplication,
    LeaveCoverageAssignment,
    Team,
    User,
)
from app.services.audit_service import log_audit_event

DEFAULT_HANDOVER_ITEMS: list[tuple[str, str]] = [
    ("OUTSTANDING_CASES", "Outstanding customer cases documented"),
    ("OPEN_ESCALATIONS", "Open escalations handed over"),
    ("PENDING_FOLLOWUPS", "Pending customer follow-ups scheduled"),
    ("CUSTOMER_INFO", "Important customer context shared securely"),
    ("OPERATIONS", "Operational shift responsibilities transitioned"),
    ("DOCUMENTATION", "Required SOP / ticket documentation updated"),
    ("SUPERVISOR_CONFIRMATION", "Supervisor handover confirmation"),
    ("RELIEF_ACKNOWLEDGEMENT", "Relief officer acknowledgement"),
]


async def ensure_coverage_for_application(
    db: AsyncSession,
    application: LeaveApplication,
    employee: Employee,
    created_by: Optional[UUID] = None,
) -> LeaveCoverageAssignment:
    """Idempotently creates a LeaveCoverageAssignment and default handover checklist."""
    existing = (
        await db.execute(
            select(LeaveCoverageAssignment)
            .where(LeaveCoverageAssignment.application_id == application.id)
            .options(selectinload(LeaveCoverageAssignment.checklist_items))
        )
    ).scalar_one_or_none()
    if existing:
        if not existing.checklist_items:
            for category, title in DEFAULT_HANDOVER_ITEMS:
                db.add(
                    HandoverChecklistItem(
                        coverage_id=existing.id,
                        application_id=application.id,
                        category=category,
                        title=title,
                        created_by=created_by,
                    )
                )
            await db.flush()
        return existing

    cov = LeaveCoverageAssignment(
        application_id=application.id,
        employee_id=employee.id,
        team_id=employee.team_id,
        supervisor_id=employee.supervisor_id,
        start_date=application.start_date,
        end_date=application.end_date,
        status=CoverageStatus.PENDING_ASSIGNMENT,
        assigned_by=created_by,
    )
    db.add(cov)
    await db.flush()

    for category, title in DEFAULT_HANDOVER_ITEMS:
        db.add(
            HandoverChecklistItem(
                coverage_id=cov.id,
                application_id=application.id,
                category=category,
                title=title,
                created_by=created_by,
            )
        )
    await db.flush()
    return cov


async def cancel_coverage_for_application(db: AsyncSession, application_id: UUID) -> None:
    """Marks open coverage assignment cancelled when a leave request is rejected, cancelled, or withdrawn."""
    cov = (
        await db.execute(
            select(LeaveCoverageAssignment).where(LeaveCoverageAssignment.application_id == application_id)
        )
    ).scalar_one_or_none()
    if cov and cov.status not in (CoverageStatus.COMPLETED, CoverageStatus.CANCELLED):
        cov.status = CoverageStatus.CANCELLED


def _can_manage_employee_coverage(actor_user: User, actor_emp: Optional[Employee], target_emp: Employee) -> bool:
    if actor_user.role == UserRole.ADMIN:
        return True
    if actor_user.role == UserRole.SUPERVISOR and actor_emp:
        return target_emp.supervisor_id == actor_emp.id or (
            actor_emp.team_id is not None and actor_emp.team_id == target_emp.team_id
        )
    return False


async def _find_overlapping_leave(
    db: AsyncSession,
    employee_id: UUID,
    start_date: date,
    end_date: date,
) -> Optional[LeaveApplication]:
    blocking_statuses = [
        ApplicationStatus.SUBMITTED,
        ApplicationStatus.SUPERVISOR_APPROVED,
        ApplicationStatus.ADMIN_APPROVED,
    ]
    stmt = select(LeaveApplication).where(
        LeaveApplication.employee_id == employee_id,
        LeaveApplication.status.in_(blocking_statuses),
        or_(
            and_(LeaveApplication.start_date <= start_date, LeaveApplication.end_date >= start_date),
            and_(LeaveApplication.start_date <= end_date, LeaveApplication.end_date >= end_date),
            and_(LeaveApplication.start_date >= start_date, LeaveApplication.end_date <= end_date),
        ),
    )
    return (await db.execute(stmt)).scalars().first()


async def assign_relief_officer(
    db: AsyncSession,
    application_id: UUID,
    relief_officer_id: UUID,
    actor_user: User,
    override_unavailability: bool = False,
    assignment_remarks: Optional[str] = None,
) -> LeaveCoverageAssignment:
    app_row = (
        await db.execute(
            select(LeaveApplication)
            .where(LeaveApplication.id == application_id)
            .options(selectinload(LeaveApplication.employee), selectinload(LeaveApplication.leave_type))
        )
    ).scalar_one_or_none()
    if not app_row or not app_row.employee:
        raise HTTPException(status_code=404, detail="Leave application not found.")
    if app_row.status in (ApplicationStatus.REJECTED, ApplicationStatus.CANCELLED, ApplicationStatus.WITHDRAWN):
        raise HTTPException(status_code=400, detail="Cannot assign relief coverage for a closed or cancelled leave.")

    actor_emp = (await db.execute(select(Employee).where(Employee.user_id == actor_user.id))).scalar_one_or_none()
    if not _can_manage_employee_coverage(actor_user, actor_emp, app_row.employee):
        raise HTTPException(status_code=403, detail="Not authorized to assign relief coverage for this employee.")

    if relief_officer_id == app_row.employee_id:
        raise HTTPException(status_code=400, detail="An employee cannot be assigned as their own relief officer.")

    relief_emp = (
        await db.execute(select(Employee).where(Employee.id == relief_officer_id).options(selectinload(Employee.user)))
    ).scalar_one_or_none()
    if not relief_emp or not relief_emp.user or not relief_emp.user.is_active:
        raise HTTPException(status_code=404, detail="Selected relief officer does not exist or is inactive.")

    overlap = await _find_overlapping_leave(db, relief_emp.id, app_row.start_date, app_row.end_date)
    if overlap:
        if not override_unavailability:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"{relief_emp.first_name} {relief_emp.last_name} has overlapping leave "
                    f"({overlap.application_number}: {overlap.start_date} to {overlap.end_date}). "
                    f"Provide override authorization and justification to proceed."
                ),
            )
        if not (assignment_remarks and assignment_remarks.strip()):
            raise HTTPException(
                status_code=400,
                detail="Assignment remarks/justification are required when overriding relief officer unavailability.",
            )

    cov = await ensure_coverage_for_application(db, app_row, app_row.employee, created_by=actor_user.id)
    cov = (
        await db.execute(
            for_update(
                select(LeaveCoverageAssignment).where(LeaveCoverageAssignment.id == cov.id),
                db,
            )
        )
    ).scalar_one()

    now_utc = datetime.now(timezone.utc)
    cov.relief_officer_id = relief_emp.id
    cov.status = CoverageStatus.ASSIGNED
    cov.assignment_remarks = (assignment_remarks or "").strip() or None
    cov.override_unavailability = bool(overlap and override_unavailability)
    cov.assigned_by = actor_user.id
    cov.assigned_at = now_utc
    cov.responded_at = None
    cov.response_remarks = None

    await log_audit_event(
        db,
        actor_user.id,
        "ASSIGN_RELIEF_OFFICER",
        "LeaveCoverageAssignment",
        cov.id,
        {
            "application_number": app_row.application_number,
            "relief_officer_id": str(relief_emp.id),
            "relief_officer_name": f"{relief_emp.first_name} {relief_emp.last_name}",
            "override_unavailability": cov.override_unavailability,
        },
    )
    await db.commit()

    from app.services.notification_service import create_in_app_notification, send_email_async
    from app.core.config import settings
    portal_base = (settings.FRONTEND_URL or "http://localhost:3000").strip().rstrip("/")
    emp_name = f"{app_row.employee.first_name} {app_row.employee.last_name}"
    relief_name = f"{relief_emp.first_name} {relief_emp.last_name}"

    if relief_emp.user.email:
        sent = await send_email_async(
            relief_emp.user.email,
            f"[HBM Coverage] Relief Duty Assigned: {emp_name} ({app_row.start_date} to {app_row.end_date})",
            (
                f"Hello {relief_name},\n\n"
                f"You have been assigned as Relief Officer for {emp_name} ({app_row.application_number}) "
                f"from {app_row.start_date} to {app_row.end_date}.\n"
                f"Please review and accept or respond in the portal: {portal_base}/leave/my-requests\n"
            ),
        )
        await create_in_app_notification(
            db=db,
            user_id=relief_emp.user.id,
            title=f"Relief Assignment: {emp_name}",
            message=f"Assigned to cover {emp_name} from {app_row.start_date} to {app_row.end_date}.",
            notification_type="COVERAGE_ASSIGNED",
            link_url="/leave/my-requests",
            email_recipient=relief_emp.user.email,
            email_sent=sent,
        )
        await db.commit()

    return cov


async def respond_to_coverage(
    db: AsyncSession,
    coverage_id: UUID,
    actor_user: User,
    target_status: CoverageStatus,
    remarks: Optional[str] = None,
) -> LeaveCoverageAssignment:
    cov = (
        await db.execute(
            for_update(
                select(LeaveCoverageAssignment)
                .where(LeaveCoverageAssignment.id == coverage_id)
                .options(
                    selectinload(LeaveCoverageAssignment.employee),
                    selectinload(LeaveCoverageAssignment.checklist_items),
                    selectinload(LeaveCoverageAssignment.application),
                ),
                db,
            )
        )
    ).scalar_one_or_none()
    if not cov:
        raise HTTPException(status_code=404, detail="Coverage assignment not found.")

    actor_emp = (await db.execute(select(Employee).where(Employee.user_id == actor_user.id))).scalar_one_or_none()
    is_relief = bool(actor_emp and cov.relief_officer_id == actor_emp.id)
    is_mgr = bool(cov.employee and _can_manage_employee_coverage(actor_user, actor_emp, cov.employee))

    if target_status in (CoverageStatus.ACCEPTED, CoverageStatus.DECLINED):
        if not (is_relief or is_mgr):
            raise HTTPException(status_code=403, detail="Only the assigned relief officer or supervisor/admin can respond.")
        if target_status == CoverageStatus.DECLINED and not (remarks and remarks.strip()):
            raise HTTPException(status_code=400, detail="Please explain why this relief assignment is declined.")
    elif target_status in (CoverageStatus.COMPLETED, CoverageStatus.CANCELLED):
        if not is_mgr:
            raise HTTPException(status_code=403, detail="Only a Supervisor or HR Admin can mark coverage completed or cancelled.")
    else:
        raise HTTPException(status_code=400, detail="Unsupported coverage status transition.")

    now_utc = datetime.now(timezone.utc)
    cov.status = target_status
    cov.response_remarks = (remarks or "").strip() or cov.response_remarks
    cov.responded_at = now_utc

    if target_status == CoverageStatus.ACCEPTED:
        for item in cov.checklist_items:
            if item.category == "RELIEF_ACKNOWLEDGEMENT" and not item.is_completed:
                item.is_completed = True
                item.completed_by = actor_user.id
                item.completed_by_name = (
                    f"{actor_emp.first_name} {actor_emp.last_name}" if actor_emp else actor_user.email
                )
                item.completed_at = now_utc

    await log_audit_event(
        db,
        actor_user.id,
        "UPDATE_COVERAGE_STATUS",
        "LeaveCoverageAssignment",
        cov.id,
        {"status": target_status.value, "remarks": cov.response_remarks},
    )
    await db.commit()
    return cov


def _can_access_checklist(
    actor_user: User,
    actor_emp: Optional[Employee],
    cov: LeaveCoverageAssignment,
) -> bool:
    if actor_user.role == UserRole.ADMIN:
        return True
    if not actor_emp:
        return False
    if cov.employee_id == actor_emp.id or cov.relief_officer_id == actor_emp.id:
        return True
    if actor_user.role == UserRole.SUPERVISOR and cov.employee and _can_manage_employee_coverage(actor_user, actor_emp, cov.employee):
        return True
    return False


async def update_checklist_item(
    db: AsyncSession,
    item_id: UUID,
    actor_user: User,
    is_completed: bool,
    notes: Optional[str] = None,
) -> HandoverChecklistItem:
    item = (
        await db.execute(select(HandoverChecklistItem).where(HandoverChecklistItem.id == item_id))
    ).scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Handover checklist item not found.")

    cov = (
        await db.execute(
            select(LeaveCoverageAssignment)
            .where(LeaveCoverageAssignment.id == item.coverage_id)
            .options(selectinload(LeaveCoverageAssignment.employee))
        )
    ).scalar_one()
    actor_emp = (await db.execute(select(Employee).where(Employee.user_id == actor_user.id))).scalar_one_or_none()
    if not _can_access_checklist(actor_user, actor_emp, cov):
        raise HTTPException(status_code=403, detail="Access denied to this handover checklist.")

    if item.category == "SUPERVISOR_CONFIRMATION" and is_completed and actor_user.role not in (UserRole.SUPERVISOR, UserRole.ADMIN):
        raise HTTPException(status_code=403, detail="Only a Supervisor or HR Admin can complete supervisor confirmation.")

    now_utc = datetime.now(timezone.utc)
    item.is_completed = is_completed
    if notes is not None:
        item.notes = notes.strip() or None
    if is_completed:
        item.completed_by = actor_user.id
        item.completed_by_name = f"{actor_emp.first_name} {actor_emp.last_name}" if actor_emp else actor_user.email
        item.completed_at = now_utc
    else:
        item.completed_by = None
        item.completed_by_name = None
        item.completed_at = None

    await log_audit_event(
        db,
        actor_user.id,
        "UPDATE_HANDOVER_CHECKLIST",
        "HandoverChecklistItem",
        item.id,
        {"title": item.title, "is_completed": is_completed},
    )
    await db.commit()
    await db.refresh(item)
    return item


async def add_checklist_item(
    db: AsyncSession,
    coverage_id: UUID,
    actor_user: User,
    title: str,
    category: str = "OPERATIONS",
    notes: Optional[str] = None,
) -> HandoverChecklistItem:
    cov = (
        await db.execute(
            select(LeaveCoverageAssignment)
            .where(LeaveCoverageAssignment.id == coverage_id)
            .options(selectinload(LeaveCoverageAssignment.employee))
        )
    ).scalar_one_or_none()
    if not cov:
        raise HTTPException(status_code=404, detail="Coverage assignment not found.")
    actor_emp = (await db.execute(select(Employee).where(Employee.user_id == actor_user.id))).scalar_one_or_none()
    if not _can_access_checklist(actor_user, actor_emp, cov):
        raise HTTPException(status_code=403, detail="Access denied to this handover checklist.")

    item = HandoverChecklistItem(
        coverage_id=cov.id,
        application_id=cov.application_id,
        title=title.strip(),
        category=(category or "OPERATIONS").strip().upper()[:80],
        notes=(notes or "").strip() or None,
        created_by=actor_user.id,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return item


def serialize_coverage(cov: LeaveCoverageAssignment) -> dict[str, Any]:
    app_row = cov.application
    emp = cov.employee
    relief = cov.relief_officer
    sup = cov.supervisor
    team = cov.team
    checklist = cov.checklist_items or []
    completed_count = sum(1 for c in checklist if c.is_completed)
    return {
        "id": str(cov.id),
        "application_id": str(cov.application_id),
        "application_number": app_row.application_number if app_row else "",
        "leave_type_name": app_row.leave_type.name if app_row and app_row.leave_type else "",
        "leave_status": app_row.status.value if app_row else "",
        "employee_id": str(cov.employee_id),
        "employee_name": f"{emp.first_name} {emp.last_name}".strip() if emp else "",
        "employee_code": emp.employee_code if emp else "",
        "team_id": str(cov.team_id) if cov.team_id else None,
        "team_name": team.name if team else "Unassigned",
        "supervisor_id": str(cov.supervisor_id) if cov.supervisor_id else None,
        "supervisor_name": f"{sup.first_name} {sup.last_name}".strip() if sup else "Admin / Unassigned",
        "relief_officer_id": str(cov.relief_officer_id) if cov.relief_officer_id else None,
        "relief_officer_name": f"{relief.first_name} {relief.last_name}".strip() if relief else None,
        "relief_officer_code": relief.employee_code if relief else None,
        "start_date": cov.start_date.isoformat(),
        "end_date": cov.end_date.isoformat(),
        "status": cov.status.value,
        "assignment_remarks": cov.assignment_remarks,
        "response_remarks": cov.response_remarks,
        "override_unavailability": bool(cov.override_unavailability),
        "assigned_at": cov.assigned_at.isoformat() if cov.assigned_at else None,
        "responded_at": cov.responded_at.isoformat() if cov.responded_at else None,
        "checklist_completed": completed_count,
        "checklist_total": len(checklist),
        "checklist": [
            {
                "id": str(c.id),
                "title": c.title,
                "category": c.category,
                "notes": c.notes,
                "is_completed": bool(c.is_completed),
                "completed_by_name": c.completed_by_name,
                "completed_at": c.completed_at.isoformat() if c.completed_at else None,
            }
            for c in checklist
        ],
    }


async def sync_missing_coverage_records(db: AsyncSession) -> None:
    """Ensures every open/approved leave application has a corresponding LeaveCoverageAssignment."""
    active_statuses = [
        ApplicationStatus.SUBMITTED,
        ApplicationStatus.SUPERVISOR_APPROVED,
        ApplicationStatus.ADMIN_APPROVED,
    ]
    subq = select(LeaveCoverageAssignment.application_id)
    missing_apps = (
        await db.execute(
            select(LeaveApplication)
            .where(LeaveApplication.status.in_(active_statuses), ~LeaveApplication.id.in_(subq))
            .options(selectinload(LeaveApplication.employee))
        )
    ).scalars().all()
    if missing_apps:
        for app_row in missing_apps:
            if app_row.employee:
                await ensure_coverage_for_application(db, app_row, app_row.employee)
        await db.commit()
