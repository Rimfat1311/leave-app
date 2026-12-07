from datetime import timedelta
from app.core.security import (
    create_access_token, create_refresh_token,
    get_password_hash, verify_password
)
from jose import jwt
from app.core.config import settings


def test_password_hashing():
    plain = "SecureTestPassword123!"
    hashed = get_password_hash(plain)

    assert hashed != plain
    assert verify_password(plain, hashed) is True
    assert verify_password("WrongPassword!", hashed) is False


def test_jwt_tokens():
    payload = {"sub": "test-user-id", "role": "CALL_CENTER"}
    access_token = create_access_token(payload, timedelta(minutes=15))
    refresh_token = create_refresh_token(payload)

    decoded_access = jwt.decode(access_token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    assert decoded_access["sub"] == "test-user-id"
    assert decoded_access["role"] == "CALL_CENTER"
    assert decoded_access["type"] == "access"

    decoded_refresh = jwt.decode(refresh_token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    assert decoded_refresh["sub"] == "test-user-id"
    assert decoded_refresh["role"] == "CALL_CENTER"
    assert decoded_refresh["type"] == "refresh"

