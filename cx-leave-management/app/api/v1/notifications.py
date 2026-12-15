from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, EmailStr
from datetime import datetime
from typing import List, Optional
from sqlalchemy import select, update, func, desc
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_roles
from app.core.config import settings
from app.core.database import get_db
from app.models.enums import UserRole
from app.models.models import Notification, User
from app.services.notification_service import (
    is_gmail_api_configured,
    send_forecast_shortage_digest_to_hr,
    send_smtp_diagnostic_email,
)

router = APIRouter(prefix="/notifications", tags=["Notifications & Alerts"])


class NotificationResponse(BaseModel):
    id: UUID
    title: str
    message: str
    notification_type: str
    link_url: Optional[str] = None
    is_read: bool
    email_sent: bool
    email_recipient: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class UnreadCountResponse(BaseModel):
    unread_count: int


@router.get("/my-notifications", response_model=List[NotificationResponse])
async def list_my_notifications(
    limit: int = Query(default=30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Retrieves in-app notifications for the currently logged-in user."""
    stmt = (
        select(Notification)
        .where(Notification.user_id == current_user.id)
        .order_by(desc(Notification.created_at))
        .limit(limit)
    )
    res = await db.execute(stmt)
    return res.scalars().all()


@router.get("/unread-count", response_model=UnreadCountResponse)
async def get_unread_count(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Returns the number of unread in-app notifications for badge indicator."""
    stmt = (
        select(func.count(Notification.id))
        .where(Notification.user_id == current_user.id, Notification.is_read == False)
    )
    res = await db.execute(stmt)
    count = res.scalar() or 0
    return UnreadCountResponse(unread_count=count)


@router.patch("/{notification_id}/read", response_model=NotificationResponse)
async def mark_notification_as_read(
    notification_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Marks a single notification as read."""
    notif = await db.get(Notification, notification_id)
    if not notif or notif.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Notification not found")

    notif.is_read = True
    await db.commit()
    await db.refresh(notif)
    return notif


@router.post("/read-all")
async def mark_all_notifications_as_read(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Marks all notifications for the current user as read."""
    stmt = (
        update(Notification)
        .where(Notification.user_id == current_user.id, Notification.is_read == False)
        .values(is_read=True)
    )
    await db.execute(stmt)
    await db.commit()
    return {"message": "All notifications marked as read"}


@router.post("/send-forecast-digest")
async def trigger_forecast_shortage_digest(
    days: int = Query(default=30, ge=30, le=90),
    db: AsyncSession = Depends(get_db),
    admin_user: User = Depends(require_roles(UserRole.ADMIN))
):
    """
    Priority 3: 30-Day Forecast Alert
    Evaluates upcoming capacity shortages and dispatches a digest to all HR Administrators.
    """
    res = await send_forecast_shortage_digest_to_hr(db=db, days=days)
    await db.commit()
    return res


class TestEmailRequest(BaseModel):
    to_email: EmailStr


@router.get("/email-config-status")
async def get_email_config_status(
    _: User = Depends(require_roles(UserRole.ADMIN))
):
    """Returns non-sensitive live email configuration status for administrators."""
    provider = settings.email_provider_name
    smtp_configured = bool(
        (settings.SMTP_HOST or "").strip()
        and (settings.SMTP_USER or "").strip()
        and settings.SMTP_PASSWORD
    )
    gmail_configured = is_gmail_api_configured()
    email_configured = gmail_configured if provider == "gmail_api" else smtp_configured
    configuration_valid = (not settings.EMAIL_NOTIFICATIONS_ENABLED) or (
        provider in ("gmail_api", "smtp") and email_configured
    )
    from_email = (
        settings.GMAIL_SENDER_EMAIL.strip()
        if provider == "gmail_api" and settings.GMAIL_SENDER_EMAIL
        else settings.SMTP_FROM_EMAIL
    )
    return {
        "email_notifications_enabled": settings.EMAIL_NOTIFICATIONS_ENABLED,
        "email_provider": provider,
        "email_configured": email_configured,
        "configuration_valid": configuration_valid,
        "gmail_api_configured": gmail_configured,
        "gmail_sender_email": (settings.GMAIL_SENDER_EMAIL or "").strip() or None,
        "live_smtp_configured": smtp_configured,
        "smtp_host": settings.SMTP_HOST or None,
        "smtp_port": settings.SMTP_PORT,
        "smtp_user": settings.SMTP_USER or None,
        "from_email": from_email,
        "from_name": settings.SMTP_FROM_NAME,
        "smtp_use_tls": settings.SMTP_USE_TLS,
        "smtp_use_ssl": settings.SMTP_USE_SSL,
        "frontend_url": settings.FRONTEND_URL,
    }


@router.post("/test-email")
async def test_live_email_delivery(
    payload: TestEmailRequest,
    _: User = Depends(require_roles(UserRole.ADMIN))
):
    """Sends a live diagnostic test email using the configured email provider."""
    try:
        return await send_smtp_diagnostic_email(payload.to_email)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Email delivery error: {e}")
