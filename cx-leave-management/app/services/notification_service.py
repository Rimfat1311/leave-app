import asyncio
from datetime import datetime, timedelta, timezone
import logging
import smtplib
import time
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Any, Dict, List, Optional
from uuid import UUID
from sqlalchemy import select, and_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.models.enums import UserRole
from app.models.models import Employee, LeaveApplication, Notification, Team, User
from app.services.audit_service import log_audit_event

logger = logging.getLogger("notifications")
logger.setLevel(logging.INFO)


def _send_smtp_sync(
    to_email: str,
    subject: str,
    body_text: str,
    body_html: Optional[str] = None,
    raise_on_error: bool = False,
) -> bool:
    """Synchronous SMTP sender invoked in a separate worker thread."""
    if not settings.EMAIL_NOTIFICATIONS_ENABLED:
        logger.info(f"Email notifications disabled; skipped email to {to_email}: {subject}")
        return False

    smtp_host = (settings.SMTP_HOST or "").strip()
    smtp_port = int(settings.SMTP_PORT or 587)
    smtp_user = (settings.SMTP_USER or "").strip()
    smtp_password = settings.SMTP_PASSWORD or ""
    from_email = (settings.SMTP_FROM_EMAIL or smtp_user or "notifications@hbm.com").strip()
    from_name = (settings.SMTP_FROM_NAME or "HBM Leave Management").strip()

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{from_name} <{from_email}>"
    msg["To"] = to_email

    msg.attach(MIMEText(body_text, "plain"))
    if body_html:
        msg.attach(MIMEText(body_html, "html"))

    is_configured = bool(smtp_host and smtp_user and smtp_password)
    if not is_configured:
        # Development Mode / Unconfigured SMTP: log metadata only (never log passwords or sensitive bodies)
        logger.info("[DEV EMAIL - SMTP NOT CONFIGURED] To: %s | Subject: %s", to_email, subject)
        if raise_on_error:
            raise ValueError("Live SMTP is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASSWORD in .env.")
        return False

    max_attempts = max(1, int(settings.SMTP_MAX_RETRIES or 1))
    retry_delay = max(0.2, float(settings.SMTP_RETRY_DELAY_SECONDS or 1.0))

    for attempt in range(1, max_attempts + 1):
        try:
            if settings.SMTP_USE_SSL or smtp_port == 465:
                with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15) as server:
                    server.login(smtp_user, smtp_password)
                    server.sendmail(from_email, [to_email], msg.as_string())
            else:
                with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
                    server.ehlo()
                    if settings.SMTP_USE_TLS:
                        server.starttls()
                        server.ehlo()
                    server.login(smtp_user, smtp_password)
                    server.sendmail(from_email, [to_email], msg.as_string())

            logger.info("Live email delivered via %s:%s to %s: %s", smtp_host, smtp_port, to_email, subject)
            return True
        except smtplib.SMTPAuthenticationError as e:
            logger.warning("Live SMTP authentication failed for %s on %s:%s", smtp_user, smtp_host, smtp_port)
            if raise_on_error:
                raise RuntimeError(f"SMTP Authentication Failed ({e.smtp_code}): Check SMTP_USER and SMTP_PASSWORD.") from e
            return False
        except smtplib.SMTPServerDisconnected as e:
            logger.warning("Live SMTP connection closed by %s:%s (attempt %s/%s)", smtp_host, smtp_port, attempt, max_attempts)
            if attempt >= max_attempts:
                if raise_on_error:
                    raise RuntimeError(
                        f"SMTP server {smtp_host}:{smtp_port} closed the connection ({e}). "
                        "Verify SMTP_USER and SMTP_PASSWORD."
                    ) from e
                return False
        except Exception as e:
            logger.warning("Live SMTP dispatch to %s failed (attempt %s/%s): %s", to_email, attempt, max_attempts, type(e).__name__)
            if attempt >= max_attempts:
                if raise_on_error:
                    raise
                return False

        time.sleep(retry_delay * attempt)

    return False


async def send_email_async(to_email: str, subject: str, body_text: str, body_html: Optional[str] = None) -> bool:
    """Asynchronous non-blocking email dispatcher."""
    try:
        
        return await asyncio.to_thread(_send_smtp_sync, to_email, subject, body_text, body_html, False)
    except Exception as e:
        logger.error(f"Error in send_email_async to {to_email}: {e}")
        return False


async def send_smtp_diagnostic_email(to_email: str) -> Dict[str, Any]:
    """Sends a live diagnostic test email and returns detailed connection status."""
    subject = "HBM Leave Management — Live SMTP Connection Test"
    body_text = (
        "This is an automated test email from the HBM Customer Experience Leave Management System.\n\n"
        f"SMTP Server: {settings.SMTP_HOST}:{settings.SMTP_PORT}\n"
        f"Sender: {settings.SMTP_FROM_NAME} <{settings.SMTP_FROM_EMAIL}>\n"
        f"Portal URL: {settings.FRONTEND_URL}\n\n"
        "If you received this message, live email notifications are configured and working properly."
    )
    await asyncio.to_thread(_send_smtp_sync, to_email, subject, body_text, None, True)
    return {
        "status": "DELIVERED",
        "recipient": to_email,
        "smtp_host": settings.SMTP_HOST,
        "smtp_port": settings.SMTP_PORT,
        "from_email": settings.SMTP_FROM_EMAIL,
    }


async def create_in_app_notification(
    db: AsyncSession,
    user_id: UUID,
    title: str,
    message: str,
    notification_type: str,
    link_url: Optional[str] = None,
    email_recipient: Optional[str] = None,
    email_sent: bool = True
) -> Notification:
    """Creates an in-app notification record in the database."""
    notif = Notification(
        user_id=user_id,
        title=title,
        message=message,
        notification_type=notification_type,
        link_url=link_url,
        email_sent=email_sent,
        email_recipient=email_recipient,
        is_read=False
    )
    db.add(notif)
    await db.flush()
    return notif


async def send_employee_welcome_notification(
    db: AsyncSession,
    user: User,
    employee: Employee,
    temp_password: Optional[str] = None
) -> None:
    """
    Dispatches a Welcome Email & in-app notification when a new staff member is registered.
    """
    # Fetch team name if assigned
    team_name = "Unassigned"
    if employee.team_id:
        team = await db.get(Team, employee.team_id)
        if team:
            team_name = team.name

    subject = f"Welcome to HBM Customer Experience Leave Portal, {employee.first_name}!"
    body_text = f"""Hello {employee.first_name} {employee.last_name},

Welcome to the HBM Customer Experience Department!

Your leave management account has been created successfully.

Here are your account details:
- Employee Code: {employee.employee_code}
- Assigned Team: {team_name}
- Portal Login Email: {user.email}
{f"- Temporary Password: {temp_password}" if temp_password else ""}
- Portal URL: {settings.FRONTEND_URL}

You can now sign in to view your leave entitlement balances, check your team's operational schedule, and submit leave applications.

Best regards,
HBM Human Resources & Customer Experience Management
"""
    body_html = f"""
<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1e293b;">
    <div style="background: linear-gradient(to right, #dc2626, #4f46e5); height: 6px; border-radius: 4px;"></div>
    <h2 style="color: #0f172a;">Welcome to HBM Contact Center, {employee.first_name}!</h2>
    <p>Your official leave management profile is now active.</p>
    <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 16px 0;">
        <p style="margin: 4px 0;"><strong>Employee Code:</strong> {employee.employee_code}</p>
        <p style="margin: 4px 0;"><strong>Assigned Team:</strong> {team_name}</p>
        <p style="margin: 4px 0;"><strong>Username:</strong> {user.email}</p>
        {f'<p style="margin: 4px 0;"><strong>Password:</strong> {temp_password}</p>' if temp_password else ''}
    </div>
    <p>
        <a href="{settings.FRONTEND_URL}" style="display: inline-block; background-color: #dc2626; color: white; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-weight: bold;">
            Sign In to HBM Portal
        </a>
    </p>
    <p style="font-size: 12px; color: #64748b;">HBM Customer Experience Management</p>
</div>
"""
    email_delivered = await send_email_async(user.email, subject, body_text, body_html)
    await create_in_app_notification(
        db=db,
        user_id=user.id,
        title="Welcome to HBM Leave Portal",
        message=f"Welcome {employee.first_name}! Your leave management account has been provisioned under team '{team_name}'.",
        notification_type="WELCOME",
        link_url="/dashboard",
        email_recipient=user.email,
        email_sent=email_delivered
    )


async def notify_supervisor_of_capacity_warning(
    db: AsyncSession,
    application: LeaveApplication,
    employee: Employee,
    warning_message: str
) -> None:
    """
    Supervisor Alert: Triggers when an employee submits an application with an advisory capacity notice.
    Notifies the assigned supervisor (and HR Admins).
    """
    team_name = "CX Department"
    if employee.team_id:
        team = await db.get(Team, employee.team_id)
        if team:
            team_name = team.name

    recipients_to_notify: List[User] = []

    # 1. Assigned Supervisor
    if employee.supervisor_id:
        sup_emp = await db.get(Employee, employee.supervisor_id)
        if sup_emp and sup_emp.user_id:
            sup_user = await db.get(User, sup_emp.user_id)
            if sup_user:
                recipients_to_notify.append(sup_user)

    # 2. Also notify HR Admins for department visibility
    admin_stmt = select(User).where(User.role == UserRole.ADMIN, User.is_active == True)
    admin_res = await db.execute(admin_stmt)
    admins = admin_res.scalars().all()
    for a in admins:
        if a not in recipients_to_notify:
            recipients_to_notify.append(a)

    subject = f"[Action Required] Capacity Exception Request: {employee.first_name} {employee.last_name} ({team_name})"
    body_text = f"""Attention Supervisor / HR Administrator,

Employee {employee.first_name} {employee.last_name} ({employee.employee_code}) from team '{team_name}' has submitted a leave application with an advisory team capacity concern:

- Application Number: {application.application_number}
- Requested Dates: {application.start_date} to {application.end_date} ({application.total_days} working days)
- Reason: {application.reason}

Advisory Capacity Notice:
{warning_message}

Applicant Acknowledgment:
The employee has acknowledged that the team has reached capacity on these dates and has requested special supervisor operational review.

To review and act on this application, visit the Approvals Queue:
{settings.FRONTEND_URL}/leave-management

HBM Business Continuity System
"""

    for recipient in recipients_to_notify:
        email_delivered = await send_email_async(recipient.email, subject, body_text)
        await create_in_app_notification(
            db=db,
            user_id=recipient.id,
            title="Capacity Exception Request",
            message=f"{employee.first_name} {employee.last_name} ({team_name}) submitted leave ({application.application_number}) overlapping team capacity limits.",
            notification_type="CAPACITY_WARNING_SUBMITTED",
            link_url="/leave-management",
            email_recipient=recipient.email,
            email_sent=email_delivered
        )


async def notify_hr_of_capacity_override(
    db: AsyncSession,
    application: LeaveApplication,
    approver: User,
    justification: str
) -> None:
    """
    HR Alert on Override: Dispatched to all HR Administrators when a supervisor authorizes
    a capacity override exception.
    """
    # Fetch applicant employee and team
    applicant_emp = await db.get(Employee, application.employee_id)
    emp_name = f"{applicant_emp.first_name} {applicant_emp.last_name}" if applicant_emp else "Employee"
    team_name = "CX Department"
    if applicant_emp and applicant_emp.team_id:
        team = await db.get(Team, applicant_emp.team_id)
        if team:
            team_name = team.name

    admin_stmt = select(User).where(User.role == UserRole.ADMIN, User.is_active == True)
    admin_res = await db.execute(admin_stmt)
    admins = admin_res.scalars().all()

    subject = f"[Audit Alert] Capacity Override Exception Authorized: {application.application_number} ({team_name})"
    body_text = f"""Official Capacity Exception Authorization Notice:

A team capacity override has been authorized in the HBM Customer Experience Department.

- Application Number: {application.application_number}
- Employee: {emp_name} ({team_name})
- Period: {application.start_date} to {application.end_date} ({application.total_days} business days)
- Authorized By: {approver.email}
- Timestamp: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')}

Mandatory Business Continuity Justification:
"{justification}"

This exception has been recorded in the permanent audit trail.

View details in Leave Management:
{settings.FRONTEND_URL}/leave-management

HBM Audit & Governance Service
"""

    for admin in admins:
        email_delivered = await send_email_async(admin.email, subject, body_text)
        await create_in_app_notification(
            db=db,
            user_id=admin.id,
            title="Capacity Override Authorized",
            message=f"{approver.email} authorized a capacity override for {emp_name} ({team_name}). Justification: '{justification}'.",
            notification_type="CAPACITY_OVERRIDE_AUTHORIZED",
            link_url="/leave-management",
            email_recipient=admin.email,
            email_sent=email_delivered
        )


async def send_forecast_shortage_digest_to_hr(
    db: AsyncSession,
    days: int = 30
) -> Dict[str, Any]:
    """
    30-Day Forecast Alert: Evaluates prospective capacity breaches and sends
    a digest to HR Administrators.
    """
    from app.services.capacity_service import get_team_capacity_forecast
    forecast = await get_team_capacity_forecast(db, days=days)

    admin_stmt = select(User).where(User.role == UserRole.ADMIN, User.is_active == True)
    admin_res = await db.execute(admin_stmt)
    admins = admin_res.scalars().all()

    if not forecast["has_shortages"]:
        logger.info(f"30-day forecast run completed: No prospective shortages detected.")
        return {
            "status": "NO_SHORTAGES",
            "message": "All teams have optimal operational coverage for the next 30 days.",
            "forecast": forecast,
            "notified_admins_count": 0
        }

    # Compile shortage details
    shortage_lines = []
    for t in forecast["teams"]:
        if t["total_breach_days"] > 0:
            shortage_lines.append(f"Team: {t['team_name']} ({t['team_code']}) - {t['total_breach_days']} shortage date(s)")
            for b in t["daily_breaches"][:5]:
                scheduled_names = ", ".join([e["employee_name"] for e in b["absent_employees"]])
                shortage_lines.append(
                    f"  • {b['date']} ({b['day_name'][:3]}): {b['absent_count']} absent / {b['total_members']} total "
                    f"(Projected active: {b['projected_active_staff']}, Min required: {b['min_active_staff']}) - Scheduled: {scheduled_names}"
                )

    shortages_summary_text = "\n".join(shortage_lines)

    subject = f"[Weekly Digest] 30-Day Prospective Staffing Shortage Alert ({forecast['total_shortages_count']} incidents)"
    body_text = f"""HBM Customer Experience Predictive Capacity Forecast:

The automated early warning engine has detected prospective staffing shortage incidents in the next {days} days:

Horizon: {forecast['start_date']} to {forecast['end_date']} ({forecast['total_working_days']} working days evaluated)
Total Shortage Dates: {forecast['total_shortages_count']}

Affected Teams & Dates:
{shortages_summary_text}

Recommended Action:
Review upcoming shift schedules, verify cross-skilling coverage, or arrange temporary shift swaps before leaves commence.

View Live Forecast in Portal:
{settings.FRONTEND_URL}/leave-management

HBM Workforce Planning & Predictive Operations
"""

    notified_count = 0
    dedup_cutoff = datetime.now(timezone.utc) - timedelta(days=6)
    for admin in admins:
        recent_stmt = select(Notification.id).where(
            Notification.user_id == admin.id,
            Notification.notification_type == "SHORTAGE_FORECAST_DIGEST",
            Notification.created_at >= dedup_cutoff,
        ).limit(1)
        if (await db.execute(recent_stmt)).scalar_one_or_none():
            continue

        email_delivered = await send_email_async(admin.email, subject, body_text)
        await create_in_app_notification(
            db=db,
            user_id=admin.id,
            title="30-Day Staffing Shortage Alert",
            message=f"Predictive engine detected {forecast['total_shortages_count']} prospective shortage dates across CX teams.",
            notification_type="SHORTAGE_FORECAST_DIGEST",
            link_url="/leave-management",
            email_recipient=admin.email,
            email_sent=email_delivered
        )
        notified_count += 1

    logger.info("Dispatched 30-day forecast shortage alert to %s HR Administrator(s).", notified_count)
    return {
        "status": "SHORTAGES_DETECTED",
        "total_shortages": forecast["total_shortages_count"],
        "notified_admins_count": notified_count,
        "forecast": forecast
    }


async def start_forecast_digest_worker() -> None:
    """
    Background worker that checks weekly (every 7 days) and dispatches the
    30-day prospective staffing shortage digest to HR Administrators with
    PostgreSQL advisory lock + persistent cooldown coordination.
    """
    from app.core.database import AsyncSessionLocal
    from app.services.job_lock_service import run_coordinated_job

    weekly_interval_seconds = 7 * 24 * 60 * 60
    min_cooldown_seconds = 6 * 24 * 60 * 60
    await asyncio.sleep(15)
    while True:
        try:
            async with AsyncSessionLocal() as db:
                await run_coordinated_job(
                    db=db,
                    job_name="weekly_forecast_digest",
                    advisory_lock_id=91002,
                    min_interval_seconds=min_cooldown_seconds,
                    runner=lambda session: send_forecast_shortage_digest_to_hr(session, days=30),
                )
        except asyncio.CancelledError:
            logger.info("Forecast digest worker shutting down cleanly.")
            break
        except Exception as e:
            logger.error("Error in weekly 30-day forecast digest worker: %s", e)
        await asyncio.sleep(weekly_interval_seconds)
