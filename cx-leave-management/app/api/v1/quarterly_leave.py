import csv
import io
import re
from types import SimpleNamespace
from datetime import date
from decimal import Decimal
from typing import Optional
from uuid import UUID
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_current_employee, get_current_user, require_roles
from app.core.config import settings
from app.core.database import get_db
from app.models.enums import DeferralRequestStatus, QuarterlyComplianceStatus, UserRole
from app.models.models import (
    DeferredLeaveLedger,
    Employee,
    QuarterlyLeaveCompliance,
    QuarterlyLeaveDeferralRequest,
    QuarterlyLeaveNotificationLog,
    User,
)
from app.schemas.quarterly_leave import (
    DeferralRequestResponse,
    DeferralReviewRequest,
    DeferredLedgerResponse,
    EmployeeQuarterlyStatusResponse,
    QuarterlyComplianceItem,
    QuarterlyNotificationLogResponse,
)
from app.services.audit_service import log_audit_event
from app.services.quarterly_leave_service import (
    expire_unused_deferred_balances,
    get_quarter_for_date,
    review_deferral_request,
    send_quarterly_compliance_reminders,
    submit_deferral_request,
    sync_all_quarterly_compliance,
    sync_employee_quarter_compliance,
)
from app.services.storage_service import load_document_bytes

router = APIRouter(prefix="/quarterly-leave", tags=["Quarterly Leave Policy"])


def _serialize_compliance(comp: QuarterlyLeaveCompliance, emp: Employee) -> QuarterlyComplianceItem:
    return QuarterlyComplianceItem(
        id=comp.id,
        employee_id=emp.id,
        employee_name=f"{emp.first_name} {emp.last_name}".strip(),
        employee_code=emp.employee_code,
        team_name=emp.team.name if emp.team else None,
        year=comp.year,
        quarter=comp.quarter,
        required_days=float(comp.required_days or 0),
        taken_days=float(comp.taken_days or 0),
        remaining_days=float(comp.remaining_days or 0),
        deferred_days=float(comp.deferred_days or 0),
        status=comp.status,
        last_calculated_at=comp.last_calculated_at,
    )


def _serialize_deferral(req: QuarterlyLeaveDeferralRequest, emp: Employee | None = None) -> DeferralRequestResponse:
    return DeferralRequestResponse(
        id=req.id,
        employee_id=req.employee_id,
        employee_name=f"{emp.first_name} {emp.last_name}".strip() if emp else None,
        employee_code=emp.employee_code if emp else None,
        year=req.year,
        quarter=req.quarter,
        days_requested=float(req.days_requested or 0),
        reason=req.reason,
        unavoidable_circumstances=req.unavoidable_circumstances,
        proposed_start_date=req.proposed_start_date,
        proposed_end_date=req.proposed_end_date,
        declaration_accepted=bool(req.declaration_accepted),
        has_evidence=bool(req.evidence_storage_key),
        evidence_original_name=req.evidence_original_name,
        status=req.status,
        reviewed_by=req.reviewed_by,
        reviewed_at=req.reviewed_at,
        review_comments=req.review_comments,
        created_at=req.created_at,
    )


@router.get("/my-status", response_model=EmployeeQuarterlyStatusResponse)
async def get_my_quarterly_status(
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    db: AsyncSession = Depends(get_db),
    employee: Employee = Depends(get_current_employee),
):
    today = date.today()
    current_year, current_quarter = get_quarter_for_date(today)
    target_year = year or current_year

    await expire_unused_deferred_balances(db, as_of_date=today)
    emp_stmt = select(Employee).where(Employee.id == employee.id).options(selectinload(Employee.team))
    emp = (await db.execute(emp_stmt)).scalar_one()

    compliances: list[QuarterlyComplianceItem] = []
    for q in (1, 2, 3, 4):
        comp = await sync_employee_quarter_compliance(db, emp, target_year, q, as_of_date=today)
        compliances.append(_serialize_compliance(comp, emp))
    await db.commit()

    def_stmt = (
        select(QuarterlyLeaveDeferralRequest)
        .where(QuarterlyLeaveDeferralRequest.employee_id == emp.id)
        .order_by(desc(QuarterlyLeaveDeferralRequest.created_at))
    )
    deferrals = [_serialize_deferral(d, emp) for d in (await db.execute(def_stmt)).scalars().all()]

    led_stmt = (
        select(DeferredLeaveLedger)
        .where(DeferredLeaveLedger.employee_id == emp.id)
        .order_by(desc(DeferredLeaveLedger.valid_year), desc(DeferredLeaveLedger.valid_quarter))
    )
    ledgers = [
        DeferredLedgerResponse(
            id=l.id,
            employee_id=l.employee_id,
            deferral_request_id=l.deferral_request_id,
            source_year=l.source_year,
            source_quarter=l.source_quarter,
            valid_year=l.valid_year,
            valid_quarter=l.valid_quarter,
            approved_days=float(l.approved_days or 0),
            used_days=float(l.used_days or 0),
            pending_days=float(l.pending_days or 0),
            expired_days=float(l.expired_days or 0),
            remaining_days=l.remaining_days,
            status=l.status,
            expires_at=l.expires_at,
        )
        for l in (await db.execute(led_stmt)).scalars().all()
    ]

    return EmployeeQuarterlyStatusResponse(
        year=target_year,
        current_quarter=current_quarter,
        annual_missed_rule=settings.QUARTERLY_ANNUAL_MISSED_RULE,
        compliances=compliances,
        deferral_requests=deferrals,
        deferred_ledgers=ledgers,
    )


@router.post("/deferrals", response_model=DeferralRequestResponse, status_code=status.HTTP_201_CREATED)
async def create_deferral_request(
    year: int = Form(..., ge=2020, le=2100),
    quarter: int = Form(..., ge=1, le=4),
    days_requested: float = Form(..., gt=0, le=5),
    reason: str = Form(..., min_length=3, max_length=255),
    unavoidable_circumstances: str = Form(..., min_length=5),
    proposed_start_date: date = Form(...),
    proposed_end_date: date = Form(...),
    declaration_accepted: bool = Form(...),
    evidence: Optional[UploadFile] = File(default=None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    employee: Employee = Depends(get_current_employee),
):
    req = await submit_deferral_request(
        db=db,
        employee=employee,
        actor_user_id=current_user.id,
        year=year,
        quarter=quarter,
        days_requested=Decimal(str(days_requested)),
        reason=reason,
        unavoidable_circumstances=unavoidable_circumstances,
        proposed_start_date=proposed_start_date,
        proposed_end_date=proposed_end_date,
        declaration_accepted=declaration_accepted,
        evidence_file=evidence,
    )
    return _serialize_deferral(req, employee)


@router.get("/deferrals/{deferral_id}/evidence")
async def download_deferral_evidence(
    deferral_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    req = await db.get(QuarterlyLeaveDeferralRequest, deferral_id)
    if not req or not req.evidence_storage_key:
        raise HTTPException(status_code=404, detail="Supporting evidence not found.")

    emp = await db.get(Employee, req.employee_id)
    is_owner = bool(emp and emp.user_id == current_user.id)
    is_supervisor = bool(
        current_user.role == UserRole.SUPERVISOR
        and current_user.employee
        and emp
        and emp.supervisor_id == current_user.employee.id
    )
    if not (is_owner or is_supervisor or current_user.role == UserRole.ADMIN):
        raise HTTPException(status_code=403, detail="Not authorized to access this supporting evidence.")

    doc_ref = SimpleNamespace(
        storage_backend=settings.STORAGE_BACKEND,
        storage_key=req.evidence_storage_key,
        stored_filename=req.evidence_storage_key,
        file_path=None,
    )
    content = await load_document_bytes(doc_ref)
    safe_name = re.sub(r'[\r\n"]', "", req.evidence_original_name or "evidence")
    await log_audit_event(
        db,
        current_user.id,
        "DOWNLOAD_DEFERRAL_EVIDENCE",
        "QuarterlyLeaveDeferralRequest",
        req.id,
        {"filename": safe_name},
    )
    await db.commit()
    return Response(
        content=content,
        media_type=req.evidence_content_type or "application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.get("/admin/overview", response_model=list[QuarterlyComplianceItem])
async def get_admin_quarterly_overview(
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    quarter: Optional[int] = Query(default=None, ge=1, le=4),
    team_id: Optional[UUID] = Query(default=None),
    employee_id: Optional[UUID] = Query(default=None),
    status_filter: Optional[QuarterlyComplianceStatus] = Query(default=None, alias="status"),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR)),
):
    today = date.today()
    cur_year, cur_q = get_quarter_for_date(today)
    target_year = year or cur_year
    target_quarter = quarter or cur_q

    await expire_unused_deferred_balances(db, as_of_date=today)
    await sync_all_quarterly_compliance(db, year=target_year, quarter=target_quarter, as_of_date=today)
    await db.commit()

    stmt = (
        select(QuarterlyLeaveCompliance, Employee)
        .join(Employee, QuarterlyLeaveCompliance.employee_id == Employee.id)
        .options(selectinload(Employee.team))
        .where(
            QuarterlyLeaveCompliance.year == target_year,
            QuarterlyLeaveCompliance.quarter == target_quarter,
        )
    )
    if team_id:
        stmt = stmt.where(Employee.team_id == team_id)
    if employee_id:
        stmt = stmt.where(Employee.id == employee_id)
    if status_filter:
        stmt = stmt.where(QuarterlyLeaveCompliance.status == status_filter)

    rows = (await db.execute(stmt.order_by(Employee.first_name.asc()))).all()
    return [_serialize_compliance(comp, emp) for comp, emp in rows]


@router.get("/admin/deferrals", response_model=list[DeferralRequestResponse])
async def list_deferral_requests(
    status_filter: Optional[DeferralRequestStatus] = Query(default=None, alias="status"),
    year: Optional[int] = Query(default=None),
    quarter: Optional[int] = Query(default=None, ge=1, le=4),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR)),
):
    stmt = (
        select(QuarterlyLeaveDeferralRequest, Employee)
        .join(Employee, QuarterlyLeaveDeferralRequest.employee_id == Employee.id)
        .order_by(desc(QuarterlyLeaveDeferralRequest.created_at))
    )
    if status_filter:
        stmt = stmt.where(QuarterlyLeaveDeferralRequest.status == status_filter)
    if year:
        stmt = stmt.where(QuarterlyLeaveDeferralRequest.year == year)
    if quarter:
        stmt = stmt.where(QuarterlyLeaveDeferralRequest.quarter == quarter)

    rows = (await db.execute(stmt)).all()
    return [_serialize_deferral(req, emp) for req, emp in rows]


@router.post("/admin/deferrals/{deferral_id}/review", response_model=DeferralRequestResponse)
async def review_deferral_endpoint(
    deferral_id: UUID,
    payload: DeferralReviewRequest,
    db: AsyncSession = Depends(get_db),
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
):
    req = await review_deferral_request(
        db=db,
        request_id=deferral_id,
        reviewer=admin_user,
        action=payload.action,
        comments=payload.comments,
    )
    emp = await db.get(Employee, req.employee_id)
    return _serialize_deferral(req, emp)


@router.get("/admin/notifications", response_model=list[QuarterlyNotificationLogResponse])
async def list_quarterly_notifications(
    year: Optional[int] = Query(default=None),
    quarter: Optional[int] = Query(default=None, ge=1, le=4),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN)),
):
    stmt = (
        select(QuarterlyLeaveNotificationLog, Employee)
        .join(Employee, QuarterlyLeaveNotificationLog.employee_id == Employee.id)
        .order_by(desc(QuarterlyLeaveNotificationLog.sent_at))
        .limit(100)
    )
    if year:
        stmt = stmt.where(QuarterlyLeaveNotificationLog.year == year)
    if quarter:
        stmt = stmt.where(QuarterlyLeaveNotificationLog.quarter == quarter)

    rows = (await db.execute(stmt)).all()
    return [
        QuarterlyNotificationLogResponse(
            id=log.id,
            employee_id=log.employee_id,
            employee_name=f"{emp.first_name} {emp.last_name}".strip(),
            year=log.year,
            quarter=log.quarter,
            days_before_end=log.days_before_end,
            recipient_email=log.recipient_email,
            email_sent=log.email_sent,
            attempts=log.attempts,
            error_summary=log.error_summary,
            sent_at=log.sent_at,
        )
        for log, emp in rows
    ]


@router.get("/admin/export")
async def export_quarterly_compliance_csv(
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    quarter: Optional[int] = Query(default=None, ge=1, le=4),
    db: AsyncSession = Depends(get_db),
    admin_user: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR)),
):
    items = await get_admin_quarterly_overview(year=year, quarter=quarter, db=db, _=admin_user)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Employee Code",
        "Employee Name",
        "Team",
        "Year",
        "Quarter",
        "Required Days",
        "Taken Days",
        "Remaining Days",
        "Deferred Days",
        "Status",
    ])
    for item in items:
        writer.writerow([
            item.employee_code,
            item.employee_name,
            item.team_name or "Unassigned",
            item.year,
            f"Q{item.quarter}",
            item.required_days,
            item.taken_days,
            item.remaining_days,
            item.deferred_days,
            item.status.value,
        ])
    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="quarterly_leave_compliance.csv"'},
    )


@router.post("/admin/sync")
async def trigger_quarterly_sync(
    year: Optional[int] = Query(default=None),
    quarter: Optional[int] = Query(default=None, ge=1, le=4),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN)),
):
    expired = await expire_unused_deferred_balances(db)
    synced = await sync_all_quarterly_compliance(db, year=year, quarter=quarter)
    await db.commit()
    return {"synced_employees": synced, "expired_ledgers": expired}


@router.post("/admin/run-reminders")
async def trigger_quarterly_reminders(
    days_before_end: Optional[int] = Query(default=None, ge=0, le=90),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN)),
):
    return await send_quarterly_compliance_reminders(db, force_days_before_end=days_before_end)
