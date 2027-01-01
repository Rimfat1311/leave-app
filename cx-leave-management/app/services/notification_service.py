import asyncio
import base64
from datetime import date, datetime, timedelta, timezone
import html
import logging
import smtplib
import time
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Any, Dict, List, Optional
from uuid import UUID
import httpx
from sqlalchemy import select, and_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.models.enums import ApplicationStatus, UserRole
from app.models.models import Employee, LeaveApplication, Notification, Team, User
from app.services.audit_service import log_audit_event

logger = logging.getLogger("notifications")
logger.setLevel(logging.INFO)

GMAIL_TOKEN_URL = "https://oauth2.googleapis.com/token"
GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"

_gmail_token_cache: Dict[str, Any] = {"access_token": None, "expires_at": 0.0}


def _clear_gmail_token_cache() -> None:
    _gmail_token_cache["access_token"] = None
    _gmail_token_cache["expires_at"] = 0.0


def is_gmail_api_configured() -> bool:
    return bool(
        (settings.GMAIL_CLIENT_ID or "").strip()
        and (settings.GMAIL_CLIENT_SECRET or "").strip()
        and (settings.GMAIL_REFRESH_TOKEN or "").strip()
        and (settings.GMAIL_SENDER_EMAIL or "").strip()
    )


def _build_mime_message(
    to_email: str,
    from_name: str,
    from_email: str,
    subject: str,
    body_text: str,
    body_html: Optional[str] = None,
) -> MIMEMultipart:
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{from_name} <{from_email}>"
    msg["To"] = to_email
    msg.attach(MIMEText(body_text, "plain", "utf-8"))
    if body_html:
        msg.attach(MIMEText(body_html, "html", "utf-8"))
    return msg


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

    msg = _build_mime_message(to_email, from_name, from_email, subject, body_text, body_html)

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


async def _fetch_gmail_access_token(client: httpx.AsyncClient, force_refresh: bool = False) -> str:
    """Retrieves a valid Gmail OAuth 2.0 access token, refreshing automatically when needed."""
    cached_token = _gmail_token_cache.get("access_token")
    expires_at = float(_gmail_token_cache.get("expires_at") or 0.0)
    if cached_token and not force_refresh and time.monotonic() < (expires_at - 30):
        return str(cached_token)

    resp = await client.post(
        GMAIL_TOKEN_URL,
        data={
            "client_id": settings.GMAIL_CLIENT_ID.strip(),
            "client_secret": settings.GMAIL_CLIENT_SECRET.strip(),
            "refresh_token": settings.GMAIL_REFRESH_TOKEN.strip(),
            "grant_type": "refresh_token",
        },
    )
    if resp.status_code in (400, 401):
        _clear_gmail_token_cache()
        raise RuntimeError(
            f"Gmail OAuth token refresh failed (HTTP {resp.status_code}). "
            "Verify GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and GMAIL_REFRESH_TOKEN."
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"Gmail OAuth token endpoint returned HTTP {resp.status_code}.")

    payload = resp.json()
    access_token = payload.get("access_token")
    if not access_token:
        _clear_gmail_token_cache()
        raise RuntimeError("Gmail OAuth token response did not include an access_token.")

    expires_in = int(payload.get("expires_in") or 3600)
    _gmail_token_cache["access_token"] = access_token
    _gmail_token_cache["expires_at"] = time.monotonic() + max(60, expires_in)
    return str(access_token)


async def _send_gmail_api_async(
    to_email: str,
    subject: str,
    body_text: str,
    body_html: Optional[str] = None,
    raise_on_error: bool = False,
) -> bool:
    """Sends an email over HTTPS using the Gmail REST API and OAuth 2.0 refresh token."""
    if not settings.EMAIL_NOTIFICATIONS_ENABLED:
        logger.info("Email notifications disabled; skipped Gmail API email to %s: %s", to_email, subject)
        return False

    if not is_gmail_api_configured():
        logger.info("[DEV EMAIL - GMAIL API NOT CONFIGURED] To: %s | Subject: %s", to_email, subject)
        if raise_on_error:
            raise ValueError(
                "Gmail API is not configured. Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, "
                "GMAIL_REFRESH_TOKEN, and GMAIL_SENDER_EMAIL."
            )
        return False

    from_email = (settings.GMAIL_SENDER_EMAIL or settings.SMTP_FROM_EMAIL or "").strip()
    from_name = (settings.SMTP_FROM_NAME or "HBM Leave Management").strip()
    msg = _build_mime_message(to_email, from_name, from_email, subject, body_text, body_html)
    raw_b64 = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")

    max_attempts = max(1, int(settings.SMTP_MAX_RETRIES or 1))
    retry_delay = max(0.2, float(settings.SMTP_RETRY_DELAY_SECONDS or 1.0))

    async with httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=10.0)) as client:
        refreshed_after_401 = False
        for attempt in range(1, max_attempts + 1):
            try:
                access_token = await _fetch_gmail_access_token(client, force_refresh=refreshed_after_401)
                resp = await client.post(
                    GMAIL_SEND_URL,
                    headers={"Authorization": f"Bearer {access_token}"},
                    json={"raw": raw_b64},
                )

                if resp.status_code in (200, 202):
                    logger.info("Live email delivered via Gmail API to %s: %s", to_email, subject)
                    return True

                if resp.status_code == 401 and not refreshed_after_401:
                    logger.warning("Gmail API returned HTTP 401; refreshing OAuth access token and retrying.")
                    _clear_gmail_token_cache()
                    refreshed_after_401 = True
                    access_token = await _fetch_gmail_access_token(client, force_refresh=True)
                    resp = await client.post(
                        GMAIL_SEND_URL,
                        headers={"Authorization": f"Bearer {access_token}"},
                        json={"raw": raw_b64},
                    )
                    if resp.status_code in (200, 202):
                        logger.info("Live email delivered via Gmail API to %s: %s", to_email, subject)
                        return True

                if resp.status_code == 401:
                    err_msg = "Gmail API authentication failed (HTTP 401)."
                    logger.warning(err_msg)
                    if raise_on_error:
                        raise RuntimeError(err_msg)
                    return False

                if resp.status_code == 403:
                    err_msg = (
                        "Gmail API permission denied (HTTP 403). "
                        "Ensure https://www.googleapis.com/auth/gmail.send scope is authorized."
                    )
                    logger.warning(err_msg)
                    if raise_on_error:
                        raise RuntimeError(err_msg)
                    return False

                if resp.status_code == 429 or resp.status_code >= 500:
                    logger.warning(
                        "Gmail API transient HTTP %s sending to %s (attempt %s/%s)",
                        resp.status_code,
                        to_email,
                        attempt,
                        max_attempts,
                    )
                    if attempt >= max_attempts:
                        err_msg = f"Gmail API failed with HTTP {resp.status_code} after {max_attempts} attempts."
                        if raise_on_error:
                            raise RuntimeError(err_msg)
                        return False
                else:
                    err_msg = f"Gmail API rejected email request with HTTP {resp.status_code}."
                    logger.warning("%s (to=%s)", err_msg, to_email)
                    if raise_on_error:
                        raise RuntimeError(err_msg)
                    return False
            except RuntimeError as e:
                logger.warning("Gmail API error sending to %s: %s", to_email, e)
                if raise_on_error:
                    raise
                return False
            except (httpx.TimeoutException, httpx.RequestError) as e:
                logger.warning(
                    "Gmail API network error sending to %s (attempt %s/%s): %s",
                    to_email,
                    attempt,
                    max_attempts,
                    type(e).__name__,
                )
                if attempt >= max_attempts:
                    if raise_on_error:
                        raise RuntimeError(f"Gmail API network failure ({type(e).__name__}).") from e
                    return False

            await asyncio.sleep(retry_delay * attempt)

    return False


async def send_email_async(to_email: str, subject: str, body_text: str, body_html: Optional[str] = None) -> bool:
    """Asynchronous non-blocking email dispatcher."""
    try:
        if settings.email_provider_name == "gmail_api":
            return await _send_gmail_api_async(to_email, subject, body_text, body_html, raise_on_error=False)
        return await asyncio.to_thread(_send_smtp_sync, to_email, subject, body_text, body_html, False)
    except Exception as e:
        logger.error("Error in send_email_async to %s: %s", to_email, type(e).__name__)
        return False


async def send_smtp_diagnostic_email(to_email: str) -> Dict[str, Any]:
    """Sends a live diagnostic test email via the active provider and returns non-sensitive status."""
    provider = settings.email_provider_name
    from_email = (
        settings.GMAIL_SENDER_EMAIL.strip()
        if provider == "gmail_api" and settings.GMAIL_SENDER_EMAIL
        else settings.SMTP_FROM_EMAIL
    )
    subject = "HBM Leave Management — Live Email Connection Test"
    body_text = (
        "This is an automated test email from the HBM Customer Experience Leave Management System.\n\n"
        f"Provider: {provider}\n"
        f"Sender: {settings.SMTP_FROM_NAME} <{from_email}>\n"
        f"Portal URL: {settings.FRONTEND_URL}\n\n"
        "If you received this message, live email notifications are configured and working properly."
    )
    if provider == "gmail_api":
        await _send_gmail_api_async(to_email, subject, body_text, None, raise_on_error=True)
        return {
            "status": "DELIVERED",
            "provider": "gmail_api",
            "recipient": to_email,
            "from_email": from_email,
        }

    await asyncio.to_thread(_send_smtp_sync, to_email, subject, body_text, None, True)
    return {
        "status": "DELIVERED",
        "provider": "smtp",
        "recipient": to_email,
        "smtp_host": settings.SMTP_HOST,
        "smtp_port": settings.SMTP_PORT,
        "from_email": from_email,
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
{settings.FRONTEND_URL}/management/approvals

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
            link_url="/management/approvals",
            email_recipient=recipient.email,
            email_sent=email_delivered
        )


async def notify_approvers_of_leave_submission(
    db: AsyncSession,
    application: LeaveApplication,
    employee: Employee,
    leave_type_name: str,
) -> None:
    """
    Notifies the assigned supervisor (if any) and all active HR Administrators
    when an employee submits a standard leave application.
    """
    team_name = "CX Department"
    if employee.team_id:
        team = await db.get(Team, employee.team_id)
        if team:
            team_name = team.name

    recipients_to_notify: List[User] = []
    seen_ids = set()

    if employee.supervisor_id:
        sup_emp = await db.get(Employee, employee.supervisor_id)
        if sup_emp and sup_emp.user_id:
            sup_user = await db.get(User, sup_emp.user_id)
            if sup_user and sup_user.is_active:
                recipients_to_notify.append(sup_user)
                seen_ids.add(sup_user.id)

    admin_res = await db.execute(select(User).where(User.role == UserRole.ADMIN, User.is_active == True))
    for admin in admin_res.scalars().all():
        if admin.id not in seen_ids:
            recipients_to_notify.append(admin)
            seen_ids.add(admin.id)

    portal_url = (settings.FRONTEND_URL or "http://localhost:3000").strip().rstrip("/")
    approvals_url = f"{portal_url}/management/approvals"
    full_name = f"{employee.first_name} {employee.last_name}".strip()
    subject = f"[Leave Request] {full_name} ({team_name}) - {application.application_number}"
    body_text = f"""Attention Supervisor / HR Administrator,

Employee {full_name} ({employee.employee_code}) from '{team_name}' has submitted a new leave application:

- Application Number: {application.application_number}
- Leave Category: {leave_type_name}
- Requested Dates: {application.start_date} to {application.end_date} ({application.total_days} working days)
- Reason: {application.reason}

To review and act on this application, visit the Approvals Queue:
{approvals_url}

HBM Leave Management System
"""
    body_html = _render_hbm_email_html(
        title="New Leave Application Submitted",
        intro=f"{full_name} ({employee.employee_code}) from '{team_name}' submitted a leave request awaiting review.",
        rows=[
            ("Application #", application.application_number),
            ("Employee Name", full_name),
            ("Leave Type", leave_type_name),
            ("Start Date", str(application.start_date)),
            ("End Date", str(application.end_date)),
            ("Working Days", str(application.total_days)),
            ("Reason", application.reason),
        ],
        cta_label="Review Approvals Queue",
        cta_url=approvals_url,
    )

    notif_title = f"New Leave Application: {application.application_number}"
    for recipient in recipients_to_notify:
        already = (
            await db.execute(
                select(Notification.id).where(
                    Notification.user_id == recipient.id,
                    Notification.notification_type == "LEAVE_SUBMITTED",
                    Notification.title == notif_title,
                ).limit(1)
            )
        ).scalar_one_or_none()
        if already:
            continue
        email_delivered = await send_email_async(recipient.email, subject, body_text, body_html=body_html)
        await create_in_app_notification(
            db=db,
            user_id=recipient.id,
            title=notif_title,
            message=(
                f"{full_name} ({team_name}) submitted "
                f"{leave_type_name} ({application.application_number}) for {application.start_date} to {application.end_date}."
            ),
            notification_type="LEAVE_SUBMITTED",
            link_url="/management/approvals",
            email_recipient=recipient.email,
            email_sent=email_delivered,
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
{settings.FRONTEND_URL}/management/approvals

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
            link_url="/management/approvals",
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
{settings.FRONTEND_URL}/management/approvals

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
            link_url="/management/approvals",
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


def _render_hbm_email_html(title: str, intro: str, rows: list[tuple[str, str]], cta_label: str, cta_url: str) -> str:
    safe_title = html.escape(title)
    safe_intro = html.escape(intro)
    safe_cta_label = html.escape(cta_label)
    safe_cta_url = html.escape(cta_url, quote=True)
    rows_html = "".join(
        f'<tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#64748b;font-weight:600;width:38%;">{html.escape(k)}</td>'
        f'<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;">{html.escape(v)}</td></tr>'
        for k, v in rows
    )
    return f"""<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background-color:#f8fafc;font-family:Segoe UI,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#b91c1c;color:#ffffff;padding:18px 24px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">HBM Customer Experience</div>
      <h2 style="margin:4px 0 0;font-size:18px;">{safe_title}</h2>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#334155;">{safe_intro}</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px;background:#f8fafc;border-radius:8px;overflow:hidden;">
        {rows_html}
      </table>
      <a href="{safe_cta_url}" style="display:inline-block;background:#b91c1c;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:13px;">{safe_cta_label}</a>
    </div>
    <div style="padding:14px 24px;background:#f1f5f9;font-size:12px;color:#64748b;">
      HBM Contact Center Leave Management System
    </div>
  </div>
</body>
</html>"""


async def notify_leave_decision(
    db: AsyncSession,
    application: LeaveApplication,
    employee: Employee,
    decision_label: str,
    decision_maker_name: str,
    leave_type_name: str,
    remarks: Optional[str] = None,
) -> bool:
    """
    Sends an HTML + plain-text email and records an in-app notification for leave approval/forwarding/rejection.
    Idempotent per (user_id, title, notification_type) within a short window; failures never raise.
    """
    try:
        emp_user = await db.get(User, employee.user_id)
        if not emp_user or not emp_user.email:
            return False

        notif_type = f"LEAVE_DECISION_{application.status.value}"
        title = f"Leave {decision_label}: {application.application_number}"

        existing = (
            await db.execute(
                select(Notification.id).where(
                    Notification.user_id == emp_user.id,
                    Notification.notification_type == notif_type,
                    Notification.title == title,
                ).limit(1)
            )
        ).scalar_one_or_none()
        if existing:
            return False

        portal_base = (settings.FRONTEND_URL or "http://localhost:3000").strip().rstrip("/")
        app_link = f"{portal_base}/leave/my-requests"
        full_name = f"{employee.first_name} {employee.last_name}".strip()
        remarks_text = (remarks or "").strip() or "None provided"

        subject = f"[HBM Leave] {application.application_number} — {decision_label}"
        body_text = (
            f"Hello {full_name},\n\n"
            f"Your leave application ({application.application_number}) has an update: {decision_label}.\n\n"
            f"- Employee: {full_name}\n"
            f"- Leave Type: {leave_type_name}\n"
            f"- Start Date: {application.start_date}\n"
            f"- End Date: {application.end_date}\n"
            f"- Working Days: {application.total_days}\n"
            f"- Decision: {decision_label}\n"
            f"- Decision Maker: {decision_maker_name}\n"
            f"- Remarks / Reason: {remarks_text}\n\n"
            f"View your application: {app_link}\n"
        )
        body_html = _render_hbm_email_html(
            title=f"Leave Application {decision_label}",
            intro=f"Hello {full_name}, your leave application {application.application_number} has been updated.",
            rows=[
                ("Employee Name", full_name),
                ("Leave Type", leave_type_name),
                ("Start Date", str(application.start_date)),
                ("End Date", str(application.end_date)),
                ("Working Days", str(application.total_days)),
                ("Decision", decision_label),
                ("Decision Maker", decision_maker_name),
                ("Remarks / Reason", remarks_text),
            ],
            cta_label="View Application",
            cta_url=app_link,
        )

        delivered = await send_email_async(emp_user.email, subject, body_text, body_html=body_html)
        await create_in_app_notification(
            db=db,
            user_id=emp_user.id,
            title=title,
            message=f"Your {leave_type_name} request ({application.start_date} to {application.end_date}) is now {decision_label}.",
            notification_type=notif_type,
            link_url="/leave/my-requests",
            email_recipient=emp_user.email,
            email_sent=delivered,
        )

        # If forwarded by Supervisor to HR Admin, also notify active HR Admins idempotently
        if decision_label.upper().startswith("FORWARDED"):
            admin_res = await db.execute(
                select(User).where(User.role == UserRole.ADMIN, User.is_active.is_(True))
            )
            hr_url = f"{portal_base}/management/approvals"
            hr_title = f"HR Authorization Required: {application.application_number}"
            adm_subject = f"[HR Action Required] {application.application_number} — {full_name}"
            adm_text = (
                f"Supervisor {decision_maker_name} approved {full_name}'s {leave_type_name} request "
                f"({application.start_date} to {application.end_date}, {application.total_days} days). "
                f"Final HR authorization is now required: {hr_url}\n"
            )
            adm_html = _render_hbm_email_html(
                title="HR Authorization Required",
                intro=f"Supervisor {decision_maker_name} approved {full_name}'s request and forwarded it for final HR authorization.",
                rows=[
                    ("Application #", application.application_number),
                    ("Employee Name", full_name),
                    ("Leave Type", leave_type_name),
                    ("Dates", f"{application.start_date} to {application.end_date}"),
                    ("Working Days", str(application.total_days)),
                    ("Supervisor Remarks", remarks_text),
                ],
                cta_label="Open Approvals Queue",
                cta_url=hr_url,
            )
            for adm in admin_res.scalars().all():
                hr_already = (
                    await db.execute(
                        select(Notification.id).where(
                            Notification.user_id == adm.id,
                            Notification.notification_type == "LEAVE_HR_ACTION_REQUIRED",
                            Notification.title == hr_title,
                        ).limit(1)
                    )
                ).scalar_one_or_none()
                if hr_already:
                    continue
                adm_sent = await send_email_async(adm.email, adm_subject, adm_text, body_html=adm_html)
                await create_in_app_notification(
                    db=db,
                    user_id=adm.id,
                    title=hr_title,
                    message=f"{full_name}'s {leave_type_name} ({application.start_date} to {application.end_date}) awaits final HR authorization.",
                    notification_type="LEAVE_HR_ACTION_REQUIRED",
                    link_url="/management/approvals",
                    email_recipient=adm.email,
                    email_sent=adm_sent,
                )

        return delivered
    except Exception as exc:
        logger.warning("Decision notification failed cleanly for %s: %s", application.application_number, type(exc).__name__)
        return False


async def notify_leave_cancelled(
    db: AsyncSession,
    application: LeaveApplication,
    employee: Employee,
    leave_type_name: str,
    action_label: str = "Cancelled",
) -> bool:
    """Notifies employee (and assigned supervisor if any) when a leave application is cancelled or withdrawn."""
    try:
        emp_user = await db.get(User, employee.user_id)
        portal_base = (settings.FRONTEND_URL or "http://localhost:3000").strip().rstrip("/")
        app_link = f"{portal_base}/leave/my-requests"
        full_name = f"{employee.first_name} {employee.last_name}".strip()
        delivered = False
        notif_type = f"LEAVE_{action_label.upper()}"
        notif_title = f"Leave {action_label}: {application.application_number}"

        if emp_user and emp_user.email:
            already = (
                await db.execute(
                    select(Notification.id).where(
                        Notification.user_id == emp_user.id,
                        Notification.notification_type == notif_type,
                        Notification.title == notif_title,
                    ).limit(1)
                )
            ).scalar_one_or_none()
            if not already:
                subject = f"[HBM Leave] {application.application_number} — {action_label}"
                body_text = (
                    f"Hello {full_name},\n\n"
                    f"Your leave application ({application.application_number}) for {leave_type_name} "
                    f"({application.start_date} to {application.end_date}, {application.total_days} working days) "
                    f"has been {action_label.lower()} and reserved days have been released.\n\n"
                    f"View requests: {app_link}\n"
                )
                body_html = _render_hbm_email_html(
                    title=f"Leave Application {action_label}",
                    intro=f"Hello {full_name}, your leave request has been {action_label.lower()} and reserved days released.",
                    rows=[
                        ("Application #", application.application_number),
                        ("Leave Type", leave_type_name),
                        ("Dates", f"{application.start_date} to {application.end_date}"),
                        ("Working Days Released", str(application.total_days)),
                    ],
                    cta_label="View My Requests",
                    cta_url=app_link,
                )
                delivered = await send_email_async(emp_user.email, subject, body_text, body_html=body_html)
                await create_in_app_notification(
                    db=db,
                    user_id=emp_user.id,
                    title=notif_title,
                    message=f"Your {leave_type_name} request ({application.application_number}) was {action_label.lower()}.",
                    notification_type=notif_type,
                    link_url="/leave/my-requests",
                    email_recipient=emp_user.email,
                    email_sent=delivered,
                )

        if employee.supervisor_id:
            sup_emp = await db.get(Employee, employee.supervisor_id)
            if sup_emp:
                sup_user = await db.get(User, sup_emp.user_id)
                if sup_user and sup_user.email:
                    sup_already = (
                        await db.execute(
                            select(Notification.id).where(
                                Notification.user_id == sup_user.id,
                                Notification.notification_type == notif_type,
                                Notification.title == notif_title,
                            ).limit(1)
                        )
                    ).scalar_one_or_none()
                    if not sup_already:
                        sup_sent = await send_email_async(
                            sup_user.email,
                            f"[HBM Leave] {application.application_number} {action_label} by {full_name}",
                            f"{full_name} {action_label.lower()} leave application {application.application_number} ({application.start_date} to {application.end_date}).",
                        )
                        await create_in_app_notification(
                            db=db,
                            user_id=sup_user.id,
                            title=notif_title,
                            message=f"{full_name} {action_label.lower()} {leave_type_name} ({application.application_number}).",
                            notification_type=notif_type,
                            link_url="/management/approvals",
                            email_recipient=sup_user.email,
                            email_sent=sup_sent,
                        )
        return delivered
    except Exception as exc:
        logger.warning("Cancellation/withdrawal notification failed cleanly for %s: %s", application.application_number, type(exc).__name__)
        return False


async def notify_balance_adjusted(
    db: AsyncSession,
    employee: Employee,
    leave_type_name: str,
    year: int,
    days_delta: float,
    new_remaining: float,
    reason: str,
) -> bool:
    """Notifies an employee when an HR Admin adjusts their leave balance."""
    try:
        emp_user = await db.get(User, employee.user_id)
        if not emp_user or not emp_user.email:
            return False
        portal_base = (settings.FRONTEND_URL or "http://localhost:3000").strip().rstrip("/")
        balance_link = f"{portal_base}/leave/balance"
        full_name = f"{employee.first_name} {employee.last_name}".strip()
        sign_str = f"+{days_delta}" if days_delta > 0 else str(days_delta)
        subject = f"[HBM Leave] Leave Balance Adjusted ({leave_type_name} {year})"
        body_text = (
            f"Hello {full_name},\n\n"
            f"HR Administration has adjusted your {year} {leave_type_name} balance by {sign_str} day(s).\n"
            f"New Remaining Balance: {new_remaining} day(s)\n"
            f"Reason: {reason}\n\n"
            f"View your leave balances: {balance_link}\n"
        )
        body_html = _render_hbm_email_html(
            title="Leave Balance Updated",
            intro=f"Hello {full_name}, your {year} leave balance was updated by HR Administration.",
            rows=[
                ("Leave Type", leave_type_name),
                ("Year", str(year)),
                ("Adjustment", f"{sign_str} day(s)"),
                ("New Remaining Balance", f"{new_remaining} day(s)"),
                ("Reason", reason),
            ],
            cta_label="View Leave Balance",
            cta_url=balance_link,
        )
        delivered = await send_email_async(emp_user.email, subject, body_text, body_html=body_html)
        await create_in_app_notification(
            db=db,
            user_id=emp_user.id,
            title=f"Leave Balance Adjusted ({leave_type_name})",
            message=f"Adjustment of {sign_str} day(s) applied for {year}. New remaining: {new_remaining} day(s).",
            notification_type="BALANCE_ADJUSTMENT",
            link_url="/leave/balance",
            email_recipient=emp_user.email,
            email_sent=delivered,
        )
        return delivered
    except Exception as exc:
        logger.warning("Balance adjustment notification failed cleanly: %s", type(exc).__name__)
        return False


async def send_password_reset_email(
    recipient_email: str,
    full_name: str,
    reset_url: str,
    expires_minutes: int = 30,
) -> bool:
    """Dispatches a password reset email without logging the reset token."""
    subject = "[HBM Leave] Password Reset Request"
    body_text = (
        f"Hello {full_name},\n\n"
        f"We received a request to reset your HBM Contact Center Leave Management password.\n"
        f"This link expires in {expires_minutes} minutes and can only be used once:\n\n"
        f"{reset_url}\n\n"
        f"If you did not request this change, you can safely ignore this email.\n"
    )
    body_html = _render_hbm_email_html(
        title="Password Reset Request",
        intro=f"Hello {full_name}, click the button below to set a new password. This link expires in {expires_minutes} minutes and can only be used once.",
        rows=[
            ("Account", recipient_email),
            ("Link Validity", f"{expires_minutes} minutes (single use)"),
        ],
        cta_label="Reset Password",
        cta_url=reset_url,
    )
    return await send_email_async(recipient_email, subject, body_text, body_html=body_html)


async def send_upcoming_leave_reminders(
    db: AsyncSession,
    as_of_date: Optional[date] = None,
    days_ahead: int = 2,
) -> Dict[str, int]:
    """
    Sends idempotent reminder emails for approved leaves starting within [today + 1, today + days_ahead].
    """
    today = as_of_date or date.today()
    window_start = today + timedelta(days=1)
    window_end = today + timedelta(days=max(1, days_ahead))
    stmt = (
        select(LeaveApplication)
        .options(selectinload(LeaveApplication.employee).selectinload(Employee.user), selectinload(LeaveApplication.leave_type))
        .where(
            LeaveApplication.status == ApplicationStatus.ADMIN_APPROVED,
            LeaveApplication.start_date >= window_start,
            LeaveApplication.start_date <= window_end,
        )
    )
    apps = (await db.execute(stmt)).scalars().all()
    portal_base = (settings.FRONTEND_URL or "http://localhost:3000").strip().rstrip("/")
    sent_count = 0
    skipped_count = 0

    for app_row in apps:
        emp = app_row.employee
        if not emp or not emp.user or not emp.user.is_active or not emp.user.email:
            skipped_count += 1
            continue
        title = f"Upcoming Leave Reminder: {app_row.application_number}"
        already = (
            await db.execute(
                select(Notification.id).where(
                    Notification.user_id == emp.user.id,
                    Notification.notification_type == "LEAVE_APPROACHING",
                    Notification.title == title,
                ).limit(1)
            )
        ).scalar_one_or_none()
        if already:
            skipped_count += 1
            continue

        leave_type_name = app_row.leave_type.name if app_row.leave_type else "Leave"
        full_name = f"{emp.first_name} {emp.last_name}".strip()
        app_link = f"{portal_base}/leave/my-requests"
        days_until = (app_row.start_date - today).days
        subject = f"[Reminder] Upcoming {leave_type_name} starts in {days_until} day(s) ({app_row.start_date})"
        body_text = (
            f"Hello {full_name},\n\n"
            f"Your approved {leave_type_name} ({app_row.application_number}) starts on {app_row.start_date} "
            f"through {app_row.end_date} ({app_row.total_days} working days).\n"
            f"Please ensure your handover checklist and relief coverage are finalized.\n\n"
            f"View details: {app_link}\n"
        )
        body_html = _render_hbm_email_html(
            title="Upcoming Leave Reminder",
            intro=f"Hello {full_name}, your approved leave starts in {days_until} day(s). Please complete any pending handover items.",
            rows=[
                ("Application #", app_row.application_number),
                ("Leave Type", leave_type_name),
                ("Start Date", str(app_row.start_date)),
                ("End Date", str(app_row.end_date)),
                ("Working Days", str(app_row.total_days)),
            ],
            cta_label="View Leave & Handover",
            cta_url=app_link,
        )
        delivered = await send_email_async(emp.user.email, subject, body_text, body_html=body_html)
        await create_in_app_notification(
            db=db,
            user_id=emp.user.id,
            title=title,
            message=f"Approved {leave_type_name} ({app_row.start_date} to {app_row.end_date}) begins in {days_until} day(s).",
            notification_type="LEAVE_APPROACHING",
            link_url="/leave/my-requests",
            email_recipient=emp.user.email,
            email_sent=delivered,
        )
        sent_count += 1 if delivered else 0

    await db.commit()
    return {"sent": sent_count, "skipped": skipped_count}
