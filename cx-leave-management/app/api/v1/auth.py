from datetime import datetime, timedelta, timezone
import secrets
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.security import OAuth2PasswordRequestForm
from jose import JWTError, jwt
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import for_update, get_db
from app.core.rate_limit import enforce_auth_rate_limit
from app.core.security import (
    create_access_token,
    create_refresh_token,
    get_password_hash,
    hash_reset_token,
    verify_password,
)
from app.models.models import PasswordResetToken, User
from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    RefreshTokenRequest,
    ResetPasswordRequest,
    ResetPasswordValidateResponse,
    TokenResponse,
    UserResponse,
)
from app.services.audit_service import log_audit_event

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _ensure_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


@router.post("/login", response_model=TokenResponse, dependencies=[Depends(enforce_auth_rate_limit)])
async def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db)
):
    # Swagger's form sends the email in form_data.username
    normalized_email = (form_data.username or "").strip().lower()
    stmt = select(User).where(func.lower(User.email) == normalized_email)
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()

    if not user or not verify_password(form_data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Account is inactive"
        )

    token_data = {"sub": str(user.id), "role": user.role.value, "tv": int(user.token_version or 0)}
    access_token = create_access_token(token_data, timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    refresh_token = create_refresh_token(token_data)

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        role=user.role,
        must_change_password=bool(user.must_change_password),
    )


@router.post("/refresh-token", response_model=TokenResponse, dependencies=[Depends(enforce_auth_rate_limit)])
async def refresh_token(payload: RefreshTokenRequest, db: AsyncSession = Depends(get_db)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired refresh token",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        decoded = jwt.decode(payload.refresh_token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        user_id_str: str = decoded.get("sub")
        token_type: str = decoded.get("type")
        token_version = int(decoded.get("tv", 0))
        if user_id_str is None or token_type != "refresh":
            raise credentials_exception
        user_id = UUID(user_id_str)
    except (JWTError, ValueError, TypeError):
        raise credentials_exception

    user = await db.get(User, user_id)
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found or inactive"
        )
    if token_version != int(user.token_version or 0):
        raise credentials_exception

    new_token_data = {"sub": str(user.id), "role": user.role.value, "tv": int(user.token_version or 0)}
    new_access_token = create_access_token(new_token_data, timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    new_refresh_token = create_refresh_token(new_token_data)

    return TokenResponse(
        access_token=new_access_token,
        refresh_token=new_refresh_token,
        role=user.role,
        must_change_password=bool(user.must_change_password),
    )


@router.get("/me", response_model=UserResponse)
async def get_me(current_user: User = Depends(get_current_user)):
    return UserResponse(
        id=current_user.id,
        email=current_user.email,
        role=current_user.role,
        is_active=current_user.is_active,
        must_change_password=bool(current_user.must_change_password),
        employee_id=current_user.employee.id if current_user.employee else None
    )


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect"
        )
    if payload.current_password == payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from current password"
        )

    current_user.password_hash = get_password_hash(payload.new_password)
    current_user.must_change_password = False
    current_user.password_changed_at = datetime.now(timezone.utc)
    await log_audit_event(
        db,
        current_user.id,
        "CHANGE_PASSWORD",
        "User",
        current_user.id,
        {"email": current_user.email}
    )
    await db.commit()
    return {"message": "Password changed successfully"}


@router.post("/forgot-password", dependencies=[Depends(enforce_auth_rate_limit)])
async def forgot_password(
    payload: ForgotPasswordRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Requests a single-use expiring password reset link.
    Always returns the same response whether or not the email matches an account.
    """
    generic_msg = "If an account exists for that email address, a password reset link has been sent."
    normalized_email = (payload.email or "").strip().lower()
    user_stmt = (
        select(User)
        .where(func.lower(User.email) == normalized_email)
        .options(selectinload(User.employee))
    )
    user = (await db.execute(user_stmt)).scalar_one_or_none()
    if not user or not user.is_active:
        return {"message": generic_msg}

    now_utc = datetime.now(timezone.utc)
    # Invalidate previously issued unused tokens for this user
    await db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now_utc)
    )

    raw_token = secrets.token_urlsafe(36)
    expires_minutes = 30
    reset_record = PasswordResetToken(
        user_id=user.id,
        token_hash=hash_reset_token(raw_token),
        expires_at=now_utc + timedelta(minutes=expires_minutes),
        created_at=now_utc,
    )
    db.add(reset_record)
    await log_audit_event(
        db,
        user.id,
        "REQUEST_PASSWORD_RESET",
        "User",
        user.id,
        {"expires_minutes": expires_minutes},
    )
    await db.commit()

    portal_base = (settings.FRONTEND_URL or "http://localhost:3000").strip().rstrip("/")
    reset_url = f"{portal_base}/reset-password?token={raw_token}"
    full_name = (
        f"{user.employee.first_name} {user.employee.last_name}".strip()
        if user.employee else user.email
    )
    from app.services.notification_service import send_password_reset_email
    await send_password_reset_email(
        recipient_email=user.email,
        full_name=full_name,
        reset_url=reset_url,
        expires_minutes=expires_minutes,
    )
    return {"message": generic_msg}


@router.get(
    "/reset-password/validate",
    response_model=ResetPasswordValidateResponse,
    dependencies=[Depends(enforce_auth_rate_limit)],
)
async def validate_reset_password_token(
    token: str = Query(..., min_length=16, max_length=256),
    db: AsyncSession = Depends(get_db),
):
    """Validates a password reset token without consuming it."""
    token_hash = hash_reset_token(token.strip())
    record = (
        await db.execute(select(PasswordResetToken).where(PasswordResetToken.token_hash == token_hash))
    ).scalar_one_or_none()
    now_utc = datetime.now(timezone.utc)
    if not record or record.used_at is not None or _ensure_utc(record.expires_at) <= now_utc:
        raise HTTPException(status_code=400, detail="This password reset link is invalid or has expired.")
    return ResetPasswordValidateResponse(
        valid=True,
        expires_at=_ensure_utc(record.expires_at).isoformat(),
    )


@router.post("/reset-password", dependencies=[Depends(enforce_auth_rate_limit)])
async def reset_password_confirm(
    payload: ResetPasswordRequest,
    db: AsyncSession = Depends(get_db),
):
    """Consumes a single-use password reset token, updates password, and revokes existing sessions."""
    now_utc = datetime.now(timezone.utc)
    token_hash = hash_reset_token(payload.token.strip())
    record = (
        await db.execute(
            for_update(
                select(PasswordResetToken).where(PasswordResetToken.token_hash == token_hash),
                db,
            )
        )
    ).scalar_one_or_none()

    if not record or record.used_at is not None or _ensure_utc(record.expires_at) <= now_utc:
        raise HTTPException(status_code=400, detail="This password reset link is invalid or has expired.")

    # Atomic single-use claim to prevent concurrent token reuse on SQLite or PostgreSQL
    claim_res = await db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.id == record.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now_utc)
    )
    if claim_res.rowcount == 0:
        await db.rollback()
        raise HTTPException(status_code=400, detail="This password reset link has already been used.")

    user = await db.get(User, record.user_id)
    if not user or not user.is_active:
        await db.rollback()
        raise HTTPException(status_code=400, detail="Account is inactive or unavailable.")

    user.password_hash = get_password_hash(payload.new_password)
    user.must_change_password = False
    user.password_changed_at = now_utc
    user.token_version = int(user.token_version or 0) + 1

    # Also burn any other pending tokens for this user
    await db.execute(
        update(PasswordResetToken)
        .where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.id != record.id,
            PasswordResetToken.used_at.is_(None),
        )
        .values(used_at=now_utc)
    )

    await log_audit_event(
        db,
        user.id,
        "RESET_PASSWORD",
        "User",
        user.id,
        {"method": "reset_token", "sessions_invalidated": True},
    )
    await db.commit()
    return {"message": "Password has been reset successfully. Please sign in with your new password."}
