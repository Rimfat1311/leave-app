from datetime import datetime, timedelta, timezone
import hashlib
import re
from jose import jwt
from passlib.context import CryptContext
from app.core.config import settings

pwd_context = CryptContext(schemes=["argon2"], deprecated="auto")

_FORBIDDEN_WEAK_PASSWORDS = {
    "adminpass123!",
    "password123!",
    "password",
    "12345678",
    "changeme123!",
}


def validate_password_strength(password: str, strict: bool | None = None) -> str:
    """
    Validates password strength.
    In production (or when strict=True), enforces >=10 chars with upper, lower, digit, and symbol
    and rejects known default/demo passwords.
    """
    if not password or len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")

    enforce_strict = settings.is_production if strict is None else strict
    if not enforce_strict:
        return password

    if len(password) < 10:
        raise ValueError("Production password must be at least 10 characters long.")
    if password.strip().lower() in _FORBIDDEN_WEAK_PASSWORDS:
        raise ValueError("Default or commonly known passwords are not allowed.")
    if not re.search(r"[A-Z]", password):
        raise ValueError("Password must include at least one uppercase letter.")
    if not re.search(r"[a-z]", password):
        raise ValueError("Password must include at least one lowercase letter.")
    if not re.search(r"\d", password):
        raise ValueError("Password must include at least one number.")
    if not re.search(r"[^A-Za-z0-9]", password):
        raise ValueError("Password must include at least one special character.")
    return password


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)


def hash_reset_token(raw_token: str) -> str:
    """Returns deterministic SHA-256 hex digest for password reset token storage."""
    return hashlib.sha256((raw_token or "").encode("utf-8")).hexdigest()


def create_access_token(data: dict, expires_delta: timedelta | None = None) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "type": "access"})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def create_refresh_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    to_encode.update({"exp": expire, "type": "refresh"})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)

