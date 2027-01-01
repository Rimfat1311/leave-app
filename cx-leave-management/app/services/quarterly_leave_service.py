from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional
from uuid import UUID
from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.database import for_update
from app.models.enums import (
    ApplicationStatus,
    DeferralRequestStatus,
    DeferredLedgerStatus,
    QuarterlyComplianceStatus,
    UserRole,
)
from app.models.models import (
    DeferredLeaveLedger,
    Employee,
    LeaveApplication,
    QuarterlyLeaveCompliance,
    QuarterlyLeaveDeferralRequest,
    QuarterlyLeaveNotificationLog,
    Team,
    User,
)
from app.services.audit_service import log_audit_event
from app.services.leave_service import calculate_working_days
from app.services.notification_service import send_email_async
from app.services.storage_service import read_and_validate_upload, save_document_bytes


def get_quarter_for_date(target_date: date) -> tuple[int, int]:
    """Returns (year, quarter) where quarter is 1..4."""
    return target_date.year, ((target_date.month - 1) // 3) + 1


def get_quarter_bounds(year: int, quarter: int) -> tuple[date, date]:
    """Returns inclusive (start_date, end_date) for a calendar quarter."""
    if quarter not in (1, 2, 3, 4):
        raise ValueError(f"Invalid quarter: {quarter}. Expected 1..4.")
    start_month = (quarter - 1) * 3 + 1
    q_start = date(year, start_month, 1)
    if quarter == 4:
        q_end = date(year, 12, 31)
    else:
        next_start = date(year, start_month + 3, 1)
        q_end = date.fromordinal(next_start.toordinal() - 1)
    return q_start, q_end


def get_next_quarter(year: int, quarter: int) -> tuple[int, int]:
    """Returns the immediately following (year, quarter)."""
    if quarter == 4:
        return year + 1, 1
    return year, quarter + 1


def apply_annual_missed_leave_rule(
    missed_days: Decimal,
    annual_entitlement: Decimal,
    rule: str | None = None,
    eligible_carryover: Decimal = Decimal("0.00"),
) -> dict[str, Decimal | str]:
    """
    Applies the configured annual missed-leave rule without mutating ordinary annual entitlement silently:
    - no_additional_entitlement (Default): Normal annual entitlement is retained, previous year's missed leave grants no additional entitlement, and following year's total annual leave = normal entitlement + eligible carryover.
    - cap_carryover_5: Employee keeps full new-year annual_entitlement; missed-leave carryover is capped at 5 days.
    - cap_total_5: Total leave available in following year is restricted to 5 days.
    - none: No annual missed-leave adjustment.
    """
    active_rule = (rule or settings.QUARTERLY_ANNUAL_MISSED_RULE or "no_additional_entitlement").strip().lower()
    missed = max(Decimal("0.00"), Decimal(str(missed_days)))
    entitlement = max(Decimal("0.00"), Decimal(str(annual_entitlement)))
    carryover = max(Decimal("0.00"), Decimal(str(eligible_carryover)))

    if active_rule == "cap_total_5":
        capped_total = min(entitlement, Decimal("5.00")) if missed > Decimal("0.00") else entitlement
        return {
            "rule": active_rule,
            "new_year_entitlement": capped_total,
            "missed_carryover_days": Decimal("0.00"),
            "eligible_carryover_days": Decimal("0.00"),
            "total_annual_leave": capped_total,
        }
    if active_rule == "cap_carryover_5":
        capped_missed = min(missed, Decimal("5.00"))
        return {
            "rule": active_rule,
            "new_year_entitlement": entitlement,
            "missed_carryover_days": capped_missed,
            "eligible_carryover_days": carryover,
            "total_annual_leave": entitlement + carryover + capped_missed,
        }
    if active_rule == "none":
        return {
            "rule": active_rule,
            "new_year_entitlement": entitlement,
            "missed_carryover_days": Decimal("0.00"),
            "eligible_carryover_days": carryover,
            "total_annual_leave": entitlement + carryover,
        }

    # Default: no_additional_entitlement (normal entitlement retained + eligible carryover only)
    return {
        "rule": "no_additional_entitlement",
        "new_year_entitlement": entitlement,
        "missed_carryover_days": Decimal("0.00"),
        "eligible_carryover_days": carryover,
        "total_annual_leave": entitlement + carryover,
    }


async def calculate_quarterly_required_days(
    db: AsyncSession,
    employee: Employee,
    year: int,
    quarter: int,
) -> Decimal:
    """Computes required working days (default 5.00), accounting for hire_date pro-rata eligibility."""
    q_start, q_end = get_quarter_bounds(year, quarter)
    base_required = Decimal(str(settings.QUARTERLY_REQUIRED_DAYS))

    if employee.hire_date and employee.hire_date > q_end:
        return Decimal("0.00")

    if settings.QUARTERLY_PRORATA_ENABLED and employee.hire_date and employee.hire_date > q_start:
        total_q_days = await calculate_working_days(db, q_start, q_end)
        eligible_days = await calculate_working_days(db, employee.hire_date, q_end)
        if total_q_days <= Decimal("0") or eligible_days <= Decimal("0"):
            return Decimal("0.00")
        prorated = (base_required * eligible_days / total_q_days).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        return max(Decimal("1.00"), min(base_required, prorated))

    return base_required


async def compute_taken_working_days_for_quarter(
    db: AsyncSession,
    employee_id: UUID,
    year: int,
    quarter: int,
    as_of_date: date | None = None,
) -> Decimal:
    """
    Sums working days of APPROVED, actually-taken ordinary leave falling within [q_start, min(q_end, as_of_date)].
    Splits multi-quarter applications cleanly so no leave day is counted twice.
    """
    today = as_of_date or date.today()
    q_start, q_end = get_quarter_bounds(year, quarter)
    effective_end = min(q_end, today)
    if effective_end < q_start:
        return Decimal("0.00")

    stmt = select(LeaveApplication).where(
        LeaveApplication.employee_id == employee_id,
        LeaveApplication.status == ApplicationStatus.ADMIN_APPROVED,
        LeaveApplication.is_deferred_leave.is_(False),
        LeaveApplication.start_date <= effective_end,
        LeaveApplication.end_date >= q_start,
    )
    apps = (await db.execute(stmt)).scalars().all()

    total_taken = Decimal("0.00")
    for app_row in apps:
        overlap_start = max(app_row.start_date, q_start)
        overlap_end = min(app_row.end_date, effective_end)
        if overlap_end >= overlap_start:
            total_taken += await calculate_working_days(db, overlap_start, overlap_end)

    return total_taken


async def sync_employee_quarter_compliance(
    db: AsyncSession,
    employee: Employee,
    year: int,
    quarter: int,
    as_of_date: date | None = None,
) -> QuarterlyLeaveCompliance:
    """Idempotently calculates and persists quarterly compliance for one employee."""
    today = as_of_date or date.today()
    _, q_end = get_quarter_bounds(year, quarter)

    required = await calculate_quarterly_required_days(db, employee, year, quarter)
    taken = await compute_taken_working_days_for_quarter(db, employee.id, year, quarter, as_of_date=today)
    remaining = max(Decimal("0.00"), required - taken)

    # Inspect deferral requests & approved deferred days for this quarter
    def_stmt = select(QuarterlyLeaveDeferralRequest).where(
        QuarterlyLeaveDeferralRequest.employee_id == employee.id,
        QuarterlyLeaveDeferralRequest.year == year,
        QuarterlyLeaveDeferralRequest.quarter == quarter,
    ).order_by(QuarterlyLeaveDeferralRequest.created_at.desc())
    deferrals = (await db.execute(def_stmt)).scalars().all()

    ledger_stmt = select(DeferredLeaveLedger).where(
        DeferredLeaveLedger.employee_id == employee.id,
        DeferredLeaveLedger.source_year == year,
        DeferredLeaveLedger.source_quarter == quarter,
    )
    ledgers = (await db.execute(ledger_stmt)).scalars().all()
    approved_deferred_total = sum((Decimal(str(l.approved_days or 0)) for l in ledgers), Decimal("0.00"))

    if remaining <= Decimal("0.00"):
        status_val = QuarterlyComplianceStatus.COMPLETED
    elif any(d.status == DeferralRequestStatus.APPROVED for d in deferrals):
        status_val = QuarterlyComplianceStatus.EXCEPTION_APPROVED
    elif any(d.status == DeferralRequestStatus.PENDING for d in deferrals):
        status_val = QuarterlyComplianceStatus.EXCEPTION_REQUESTED
    elif today > q_end and remaining > Decimal("0.00"):
        status_val = QuarterlyComplianceStatus.NON_COMPLIANT
    elif any(d.status == DeferralRequestStatus.REJECTED for d in deferrals):
        status_val = QuarterlyComplianceStatus.EXCEPTION_REJECTED
    elif taken > Decimal("0.00"):
        status_val = QuarterlyComplianceStatus.IN_PROGRESS
    else:
        status_val = QuarterlyComplianceStatus.NOT_STARTED

    comp_stmt = select(QuarterlyLeaveCompliance).where(
        QuarterlyLeaveCompliance.employee_id == employee.id,
        QuarterlyLeaveCompliance.year == year,
        QuarterlyLeaveCompliance.quarter == quarter,
    )
    comp = (await db.execute(comp_stmt)).scalar_one_or_none()
    now_utc = datetime.now(timezone.utc)
    if comp is None:
        comp = QuarterlyLeaveCompliance(
            employee_id=employee.id,
            year=year,
            quarter=quarter,
            required_days=required,
            taken_days=taken,
            remaining_days=remaining,
            deferred_days=approved_deferred_total,
            status=status_val,
            last_calculated_at=now_utc,
        )
        db.add(comp)
        await db.flush()
    else:
        comp.required_days = required
        comp.taken_days = taken
        comp.remaining_days = remaining
        comp.deferred_days = approved_deferred_total
        comp.status = status_val
        comp.last_calculated_at = now_utc

    return comp


async def sync_all_quarterly_compliance(
    db: AsyncSession,
    year: int | None = None,
    quarter: int | None = None,
    as_of_date: date | None = None,
) -> int:
    """Recalculates quarterly compliance for all active employees."""
    today = as_of_date or date.today()
    target_year, target_quarter = (year, quarter) if (year and quarter) else get_quarter_for_date(today)

    emp_stmt = (
        select(Employee)
        .join(User, Employee.user_id == User.id)
        .where(User.is_active.is_(True))
    )
    employees = (await db.execute(emp_stmt)).scalars().all()
    for emp in employees:
        await sync_employee_quarter_compliance(db, emp, target_year, target_quarter, as_of_date=today)
    await db.flush()
    return len(employees)


async def submit_deferral_request(
    db: AsyncSession,
    employee: Employee,
    actor_user_id: UUID,
    year: int,
    quarter: int,
    days_requested: Decimal,
    reason: str,
    unavoidable_circumstances: str,
    proposed_start_date: date,
    proposed_end_date: date,
    declaration_accepted: bool,
    evidence_file: Optional[UploadFile] = None,
) -> QuarterlyLeaveDeferralRequest:
    """Submits a formal quarterly deferral request with strict next-quarter date validation."""
    if quarter not in (1, 2, 3, 4):
        raise HTTPException(status_code=400, detail="Quarter must be between 1 and 4.")
    if not declaration_accepted:
        raise HTTPException(status_code=400, detail="Employee declaration must be accepted.")
    if days_requested <= Decimal("0") or days_requested > Decimal(str(settings.QUARTERLY_REQUIRED_DAYS)):
        raise HTTPException(
            status_code=400,
            detail=f"Deferred days requested must be between 0.5 and {settings.QUARTERLY_REQUIRED_DAYS}.",
        )
    if proposed_start_date > proposed_end_date:
        raise HTTPException(status_code=400, detail="Proposed start date cannot be after end date.")

    next_year, next_quarter = get_next_quarter(year, quarter)
    next_start, next_end = get_quarter_bounds(next_year, next_quarter)
    if proposed_start_date < next_start or proposed_end_date > next_end:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Approved Q{quarter} {year} deferred days can only be scheduled in the immediately "
                f"following quarter (Q{next_quarter} {next_year}: {next_start} to {next_end})."
            ),
        )

    pending_stmt = select(QuarterlyLeaveDeferralRequest).where(
        QuarterlyLeaveDeferralRequest.employee_id == employee.id,
        QuarterlyLeaveDeferralRequest.year == year,
        QuarterlyLeaveDeferralRequest.quarter == quarter,
        QuarterlyLeaveDeferralRequest.status == DeferralRequestStatus.PENDING,
    )
    if (await db.execute(pending_stmt)).scalar_one_or_none():
        raise HTTPException(
            status_code=400,
            detail=f"A pending deferral request already exists for Q{quarter} {year}.",
        )

    storage_key = None
    orig_name = None
    content_type = None
    file_size = None
    if evidence_file is not None and evidence_file.filename:
        raw_name, safe_name, content = await read_and_validate_upload(evidence_file)
        mime_type = evidence_file.content_type or "application/octet-stream"
        _, _, saved_key, saved_path = await save_document_bytes(
            application_id=employee.id,
            safe_name=safe_name,
            content=content,
            mime_type=mime_type,
        )
        storage_key = saved_key or saved_path
        orig_name = raw_name
        content_type = mime_type
        file_size = len(content)

    req = QuarterlyLeaveDeferralRequest(
        employee_id=employee.id,
        year=year,
        quarter=quarter,
        days_requested=days_requested,
        reason=reason.strip(),
        unavoidable_circumstances=unavoidable_circumstances.strip(),
        proposed_start_date=proposed_start_date,
        proposed_end_date=proposed_end_date,
        declaration_accepted=True,
        evidence_storage_key=storage_key,
        evidence_original_name=orig_name,
        evidence_content_type=content_type,
        evidence_file_size=file_size,
        status=DeferralRequestStatus.PENDING,
    )
    db.add(req)
    await db.flush()

    await sync_employee_quarter_compliance(db, employee, year, quarter)
    await log_audit_event(
        db,
        actor_user_id,
        "SUBMIT_QUARTERLY_DEFERRAL",
        "QuarterlyLeaveDeferralRequest",
        req.id,
        {"year": year, "quarter": quarter, "days_requested": float(days_requested)},
    )
    await db.commit()
    await db.refresh(req)
    return req


async def review_deferral_request(
    db: AsyncSession,
    request_id: UUID,
    reviewer: User,
    action: str,
    comments: str | None = None,
) -> QuarterlyLeaveDeferralRequest:
    """HR/Admin review of a quarterly deferral request. Never auto-approves."""
    stmt = for_update(
        select(QuarterlyLeaveDeferralRequest).where(QuarterlyLeaveDeferralRequest.id == request_id),
        db,
    )
    req = (await db.execute(stmt)).scalar_one_or_none()
    if not req:
        raise HTTPException(status_code=404, detail="Deferral request not found.")
    if req.status != DeferralRequestStatus.PENDING:
        raise HTTPException(status_code=400, detail="Deferral request has already been reviewed.")

    emp = await db.get(Employee, req.employee_id)
    now_utc = datetime.now(timezone.utc)
    req.reviewed_by = reviewer.id
    req.reviewed_at = now_utc
    req.review_comments = (comments or "").strip() or None

    if action == "APPROVE":
        req.status = DeferralRequestStatus.APPROVED
        next_year, next_quarter = get_next_quarter(req.year, req.quarter)
        _, next_q_end = get_quarter_bounds(next_year, next_quarter)
        ledger = DeferredLeaveLedger(
            employee_id=req.employee_id,
            deferral_request_id=req.id,
            source_year=req.year,
            source_quarter=req.quarter,
            valid_year=next_year,
            valid_quarter=next_quarter,
            approved_days=req.days_requested,
            used_days=Decimal("0.00"),
            pending_days=Decimal("0.00"),
            expired_days=Decimal("0.00"),
            status=DeferredLedgerStatus.ACTIVE,
            expires_at=next_q_end,
        )
        db.add(ledger)
        await db.flush()
        audit_action = "APPROVE_QUARTERLY_DEFERRAL"
    else:
        req.status = DeferralRequestStatus.REJECTED
        audit_action = "REJECT_QUARTERLY_DEFERRAL"

    if emp:
        await sync_employee_quarter_compliance(db, emp, req.year, req.quarter)

    await log_audit_event(
        db,
        reviewer.id,
        audit_action,
        "QuarterlyLeaveDeferralRequest",
        req.id,
        {"year": req.year, "quarter": req.quarter, "days_requested": float(req.days_requested)},
    )
    await db.commit()
    await db.refresh(req)
    return req


async def expire_unused_deferred_balances(
    db: AsyncSession,
    as_of_date: date | None = None,
) -> int:
    """Expires unused deferred days once the permitted following quarter has ended."""
    today = as_of_date or date.today()
    stmt = select(DeferredLeaveLedger).where(
        DeferredLeaveLedger.status == DeferredLedgerStatus.ACTIVE,
        DeferredLeaveLedger.expires_at < today,
    )
    ledgers = (await db.execute(stmt)).scalars().all()
    expired_count = 0
    for ledger in ledgers:
        approved = Decimal(str(ledger.approved_days or 0))
        used = Decimal(str(ledger.used_days or 0))
        pending = Decimal(str(ledger.pending_days or 0))
        unused = max(Decimal("0.00"), approved - used - pending)
        ledger.expired_days = unused
        ledger.status = DeferredLedgerStatus.EXPIRED
        emp = await db.get(Employee, ledger.employee_id)
        actor_id = emp.user_id if emp else None
        await log_audit_event(
            db,
            actor_id,
            "EXPIRE_DEFERRED_LEAVE",
            "DeferredLeaveLedger",
            ledger.id,
            {
                "source_year": ledger.source_year,
                "source_quarter": ledger.source_quarter,
                "valid_year": ledger.valid_year,
                "valid_quarter": ledger.valid_quarter,
                "expired_days": float(unused),
            },
        )
        expired_count += 1
    await db.flush()
    return expired_count


def _parse_reminder_schedule() -> list[int]:
    vals: list[int] = []
    for part in (settings.QUARTERLY_REMINDER_DAYS_BEFORE_END or "14,7,2").split(","):
        part = part.strip()
        if part.isdigit():
            vals.append(int(part))
    return sorted(set(vals), reverse=True) or [14, 7, 2]


async def send_quarterly_compliance_reminders(
    db: AsyncSession,
    as_of_date: date | None = None,
    force_days_before_end: int | None = None,
) -> dict[str, int]:
    """
    Sends personalized quarter-end reminders to active employees with remaining quarterly days.
    Idempotent via QuarterlyLeaveNotificationLog (never duplicates already-sent reminders; retries failed ones).
    """
    today = as_of_date or date.today()
    year, quarter = get_quarter_for_date(today)
    _, q_end = get_quarter_bounds(year, quarter)
    days_remaining_to_end = (q_end - today).days

    schedule = _parse_reminder_schedule()
    target_days = force_days_before_end if force_days_before_end is not None else days_remaining_to_end
    if force_days_before_end is None and target_days not in schedule:
        return {"sent": 0, "failed": 0, "skipped": 0, "reason": "not_scheduled_day"}

    emp_stmt = (
        select(Employee)
        .options(selectinload(Employee.user))
        .join(User, Employee.user_id == User.id)
        .where(User.is_active.is_(True))
    )
    employees = (await db.execute(emp_stmt)).scalars().all()
    portal_url = (settings.FRONTEND_URL or "").strip().rstrip("/")
    sent_count = 0
    failed_count = 0
    skipped_count = 0

    for emp in employees:
        if not emp.user or not emp.user.email:
            skipped_count += 1
            continue

        comp = await sync_employee_quarter_compliance(db, emp, year, quarter, as_of_date=today)
        if Decimal(str(comp.remaining_days or 0)) <= Decimal("0.00"):
            skipped_count += 1
            continue

        log_stmt = select(QuarterlyLeaveNotificationLog).where(
            QuarterlyLeaveNotificationLog.employee_id == emp.id,
            QuarterlyLeaveNotificationLog.year == year,
            QuarterlyLeaveNotificationLog.quarter == quarter,
            QuarterlyLeaveNotificationLog.days_before_end == target_days,
        )
        existing_log = (await db.execute(log_stmt)).scalar_one_or_none()
        if existing_log and existing_log.email_sent:
            skipped_count += 1
            continue

        subject = f"[Action Required] Q{quarter} {year} Mandatory Leave Reminder ({target_days} days left)"
        body_text = (
            f"Hello {emp.first_name} {emp.last_name},\n\n"
            f"This is a reminder regarding the Mandatory Quarterly Leave Policy for Q{quarter} {year} "
            f"(deadline: {q_end}).\n\n"
            f"- Quarterly Requirement: {comp.required_days} working days\n"
            f"- Approved Leave Already Taken: {comp.taken_days} working days\n"
            f"- Remaining Leave Required: {comp.remaining_days} working days\n\n"
            f"How to comply:\n"
            f"1. Apply for your remaining annual leave at: {portal_url}\n"
            f"2. If unavoidable operational/personal circumstances prevent you from taking leave this quarter, "
            f"submit a formal Quarterly Leave Deferral Request (with supporting evidence) under My Leave -> Quarterly Leave Compliance.\n\n"
            f"HBM Customer Experience Management\n"
        )

        delivered = False
        err_summary = None
        try:
            delivered = await send_email_async(emp.user.email, subject, body_text)
            if not delivered:
                err_summary = "Email provider returned undelivered status."
        except Exception as exc:
            err_summary = type(exc).__name__

        if existing_log:
            existing_log.attempts += 1
            existing_log.email_sent = delivered
            existing_log.error_summary = err_summary
            existing_log.sent_at = datetime.now(timezone.utc)
        else:
            db.add(
                QuarterlyLeaveNotificationLog(
                    employee_id=emp.id,
                    user_id=emp.user.id,
                    year=year,
                    quarter=quarter,
                    days_before_end=target_days,
                    recipient_email=emp.user.email,
                    email_sent=delivered,
                    attempts=1,
                    error_summary=err_summary,
                )
            )
        await db.flush()

        if delivered:
            sent_count += 1
        else:
            failed_count += 1

    await db.commit()
    return {"sent": sent_count, "failed": failed_count, "skipped": skipped_count}


async def run_quarterly_compliance_cycle(db: AsyncSession, as_of_date: date | None = None) -> dict:
    """Runs daily compliance recalculation, deferred ledger expiry, and due quarter-end reminders."""
    today = as_of_date or date.today()
    expired = await expire_unused_deferred_balances(db, as_of_date=today)
    synced = await sync_all_quarterly_compliance(db, as_of_date=today)
    await db.commit()
    reminders = await send_quarterly_compliance_reminders(db, as_of_date=today)
    from app.services.notification_service import send_upcoming_leave_reminders
    upcoming = await send_upcoming_leave_reminders(db, as_of_date=today, days_ahead=2)
    return {"synced": synced, "expired": expired, "reminders": reminders, "upcoming_leave_reminders": upcoming}


async def start_quarterly_compliance_worker() -> None:
    """
    Background worker that runs daily with PostgreSQL advisory lock + persistent cooldown
    to recalculate quarterly compliance, expire unused deferred balances, and send reminders.
    """
    import asyncio
    import logging
    from app.core.database import AsyncSessionLocal
    from app.services.job_lock_service import run_coordinated_job

    log = logging.getLogger("quarterly_leave")
    daily_interval = 24 * 60 * 60
    min_cooldown = 12 * 60 * 60
    await asyncio.sleep(20)
    while True:
        try:
            async with AsyncSessionLocal() as db:
                await run_coordinated_job(
                    db=db,
                    job_name="daily_quarterly_compliance",
                    advisory_lock_id=91003,
                    min_interval_seconds=min_cooldown,
                    runner=lambda session: run_quarterly_compliance_cycle(session),
                )
        except asyncio.CancelledError:
            log.info("Quarterly compliance worker shutting down cleanly.")
            break
        except Exception as exc:
            log.error("Error in quarterly compliance worker: %s", exc)
        await asyncio.sleep(daily_interval)

