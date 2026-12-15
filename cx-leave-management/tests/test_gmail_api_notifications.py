import base64
from datetime import date
import secrets
from unittest.mock import patch
import httpx
import pytest
from app.core.config import Settings, validate_production_settings
from app.core.database import AsyncSessionLocal
from app.core.security import get_password_hash
from app.main import app
from app.models.enums import UserRole
from app.models.models import Employee, Team, User
from app.services import notification_service
from app.services.notification_service import (
    GMAIL_SEND_URL,
    GMAIL_TOKEN_URL,
    _clear_gmail_token_cache,
    send_email_async,
    send_employee_welcome_notification,
)


def _configure_gmail_api(monkeypatch):
    _clear_gmail_token_cache()
    monkeypatch.setattr("app.services.notification_service.settings.EMAIL_NOTIFICATIONS_ENABLED", True)
    monkeypatch.setattr("app.services.notification_service.settings.EMAIL_PROVIDER", "gmail_api")
    monkeypatch.setattr("app.services.notification_service.settings.GMAIL_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    monkeypatch.setattr("app.services.notification_service.settings.GMAIL_CLIENT_SECRET", "test-oauth-client-secret-xyz")
    monkeypatch.setattr("app.services.notification_service.settings.GMAIL_REFRESH_TOKEN", "test-oauth-refresh-token-xyz")
    monkeypatch.setattr("app.services.notification_service.settings.GMAIL_SENDER_EMAIL", "hbm.notifications@gmail.com")
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_FROM_NAME", "HBM Leave Management")
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_MAX_RETRIES", 3)
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_RETRY_DELAY_SECONDS", 0.01)


def test_production_validation_accepts_gmail_api_without_smtp():
    cfg = Settings(
        ENVIRONMENT="production",
        DATABASE_URL="postgresql+asyncpg://cx_user:StrongDbPass99!@pg.render.com:5432/cx_leave_db",
        SECRET_KEY="a_" + secrets.token_urlsafe(36),
        CORS_ORIGINS="https://leave-frontend-one.vercel.app",
        FRONTEND_URL="https://leave-frontend-one.vercel.app",
        STORAGE_BACKEND="s3",
        S3_BUCKET_NAME="hbm-leave-docs",
        S3_ACCESS_KEY_ID="AKIAEXAMPLEKEY",
        S3_SECRET_ACCESS_KEY="super-secret-r2-key",
        EMAIL_NOTIFICATIONS_ENABLED=True,
        EMAIL_PROVIDER="gmail_api",
        GMAIL_CLIENT_ID="12345.apps.googleusercontent.com",
        GMAIL_CLIENT_SECRET="real-secret-value",
        GMAIL_REFRESH_TOKEN="real-refresh-token",
        GMAIL_SENDER_EMAIL="hbm.notifications@gmail.com",
        SMTP_HOST="",
        SMTP_USER="",
        SMTP_PASSWORD="",
    )
    validate_production_settings(cfg)


def test_production_validation_rejects_missing_gmail_api_credentials():
    cfg = Settings(
        ENVIRONMENT="production",
        DATABASE_URL="postgresql+asyncpg://cx_user:StrongDbPass99!@pg.render.com:5432/cx_leave_db",
        SECRET_KEY="a_" + secrets.token_urlsafe(36),
        CORS_ORIGINS="https://leave-frontend-one.vercel.app",
        FRONTEND_URL="https://leave-frontend-one.vercel.app",
        STORAGE_BACKEND="s3",
        S3_BUCKET_NAME="hbm-leave-docs",
        S3_ACCESS_KEY_ID="AKIAEXAMPLEKEY",
        S3_SECRET_ACCESS_KEY="super-secret-r2-key",
        EMAIL_NOTIFICATIONS_ENABLED=True,
        EMAIL_PROVIDER="gmail_api",
        GMAIL_CLIENT_ID="",
        GMAIL_CLIENT_SECRET="",
        GMAIL_REFRESH_TOKEN="",
        GMAIL_SENDER_EMAIL="",
    )
    with pytest.raises(ValueError, match="GMAIL_CLIENT_ID"):
        validate_production_settings(cfg)


@pytest.mark.asyncio
async def test_gmail_api_successful_delivery(monkeypatch):
    _configure_gmail_api(monkeypatch)
    captured = {}

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            if url == GMAIL_TOKEN_URL:
                captured["token_data"] = data
                return httpx.Response(200, json={"access_token": "fresh-access-token", "expires_in": 3600})
            if url == GMAIL_SEND_URL:
                captured["auth"] = headers.get("Authorization")
                captured["raw"] = json["raw"]
                return httpx.Response(200, json={"id": "msg_123"})
            raise AssertionError(f"Unexpected URL: {url}")

    with patch("app.services.notification_service.httpx.AsyncClient", FakeAsyncClient):
        ok = await send_email_async(
            "employee@hbm.com",
            "Welcome Subject",
            "Plain body content",
            "<p>HTML body content</p>",
        )

    import email

    assert ok is True
    assert captured["auth"] == "Bearer fresh-access-token"
    assert captured["token_data"]["grant_type"] == "refresh_token"
    decoded_mime = base64.urlsafe_b64decode(captured["raw"]).decode("utf-8")
    parsed = email.message_from_string(decoded_mime)
    assert parsed["To"] == "employee@hbm.com"
    assert parsed["Subject"] == "Welcome Subject"
    html_part = next(p for p in parsed.walk() if p.get_content_type() == "text/html")
    assert "HTML body content" in html_part.get_payload(decode=True).decode("utf-8")


@pytest.mark.asyncio
async def test_gmail_api_refreshes_expired_access_token_on_401(monkeypatch):
    _configure_gmail_api(monkeypatch)
    # Pre-seed an expired/revoked cached access token
    notification_service._gmail_token_cache["access_token"] = "stale-access-token"
    notification_service._gmail_token_cache["expires_at"] = 9999999999.0

    send_auth_headers = []

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            if url == GMAIL_TOKEN_URL:
                return httpx.Response(200, json={"access_token": "refreshed-token-2", "expires_in": 3600})
            if url == GMAIL_SEND_URL:
                send_auth_headers.append(headers.get("Authorization"))
                if headers.get("Authorization") == "Bearer stale-access-token":
                    return httpx.Response(401, json={"error": "invalid_token"})
                return httpx.Response(200, json={"id": "msg_456"})
            raise AssertionError(f"Unexpected URL: {url}")

    with patch("app.services.notification_service.httpx.AsyncClient", FakeAsyncClient):
        ok = await send_email_async("employee@hbm.com", "Retry Auth", "Body")

    assert ok is True
    assert send_auth_headers == ["Bearer stale-access-token", "Bearer refreshed-token-2"]


@pytest.mark.asyncio
async def test_gmail_api_invalid_oauth_credentials_does_not_leak_secrets(monkeypatch):
    _configure_gmail_api(monkeypatch)

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            return httpx.Response(400, json={"error": "invalid_grant"})

    with patch("app.services.notification_service.httpx.AsyncClient", FakeAsyncClient):
        ok = await send_email_async("employee@hbm.com", "Bad OAuth", "Body")
        assert ok is False

        with pytest.raises(RuntimeError) as exc_info:
            await notification_service._send_gmail_api_async("employee@hbm.com", "Bad OAuth", "Body", raise_on_error=True)
        assert "test-oauth-client-secret-xyz" not in str(exc_info.value)
        assert "test-oauth-refresh-token-xyz" not in str(exc_info.value)


@pytest.mark.asyncio
async def test_gmail_api_rate_limit_and_transient_failures_retry(monkeypatch):
    _configure_gmail_api(monkeypatch)
    attempts = 0

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            nonlocal attempts
            if url == GMAIL_TOKEN_URL:
                return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
            attempts += 1
            if attempts == 1:
                return httpx.Response(429, json={"error": "rateLimitExceeded"})
            if attempts == 2:
                raise httpx.ReadTimeout("Transient timeout")
            return httpx.Response(200, json={"id": "msg_ok"})

    with patch("app.services.notification_service.httpx.AsyncClient", FakeAsyncClient):
        ok = await send_email_async("employee@hbm.com", "Rate Limit Test", "Body")

    assert ok is True
    assert attempts == 3


@pytest.mark.asyncio
async def test_gmail_api_500_503_retry_and_400_invalid_recipient_no_retry(monkeypatch):
    _configure_gmail_api(monkeypatch)
    server_err_attempts = 0

    class ServerErrClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            nonlocal server_err_attempts
            if url == GMAIL_TOKEN_URL:
                return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
            server_err_attempts += 1
            if server_err_attempts == 1:
                return httpx.Response(500, json={"error": "backendError"})
            if server_err_attempts == 2:
                return httpx.Response(503, json={"error": "serviceUnavailable"})
            return httpx.Response(200, json={"id": "msg_recovered"})

    with patch("app.services.notification_service.httpx.AsyncClient", ServerErrClient):
        ok = await send_email_async("employee@hbm.com", "5xx Recovery", "Body")
    assert ok is True
    assert server_err_attempts == 3

    invalid_recipient_attempts = 0

    class BadRecipientClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            nonlocal invalid_recipient_attempts
            if url == GMAIL_TOKEN_URL:
                return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
            invalid_recipient_attempts += 1
            return httpx.Response(400, json={"error": {"message": "Invalid To header"}})

    with patch("app.services.notification_service.httpx.AsyncClient", BadRecipientClient):
        bad_ok = await send_email_async("not-an-email", "Invalid Recipient", "Body")
    assert bad_ok is False
    assert invalid_recipient_attempts == 1


@pytest.mark.asyncio
async def test_gmail_api_never_falls_back_to_smtp_and_smtp_works_when_selected(monkeypatch):
    _configure_gmail_api(monkeypatch)
    # Even if SMTP settings are also populated, Gmail API failure must NEVER call SMTP
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_HOST", "smtp.gmail.com")
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_USER", "user@gmail.com")
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_PASSWORD", "app-password")

    class FailingGmailClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            return httpx.Response(503, json={"error": "serviceUnavailable"})

    with patch("app.services.notification_service.httpx.AsyncClient", FailingGmailClient), \
         patch("app.services.notification_service._send_smtp_sync", side_effect=AssertionError("SMTP must not be called!")) as mock_smtp:
        ok = await send_email_async("employee@hbm.com", "No Fallback", "Body")
        assert ok is False
        assert mock_smtp.call_count == 0

    # When EMAIL_PROVIDER=smtp is explicitly selected, SMTP is used
    monkeypatch.setattr("app.services.notification_service.settings.EMAIL_PROVIDER", "smtp")
    with patch("app.services.notification_service._send_smtp_sync", return_value=True) as mock_smtp:
        ok_smtp = await send_email_async("employee@hbm.com", "Explicit SMTP", "Body")
        assert ok_smtp is True
        assert mock_smtp.call_count == 1



@pytest.mark.asyncio
async def test_production_defaults_to_gmail_api_and_never_falls_back_to_smtp(monkeypatch):
    cfg = Settings(
        _env_file=None,
        ENVIRONMENT="production",
        DATABASE_URL="postgresql+asyncpg://cx_user:StrongDbPass99!@pg.render.com:5432/cx_leave_db",
        SECRET_KEY="a_" + secrets.token_urlsafe(36),
        CORS_ORIGINS="https://leave-frontend-one.vercel.app",
        FRONTEND_URL="https://leave-frontend-one.vercel.app",
        STORAGE_BACKEND="s3",
        S3_BUCKET_NAME="hbm-leave-docs",
        S3_ACCESS_KEY_ID="AKIAEXAMPLEKEY",
        S3_SECRET_ACCESS_KEY="super-secret-r2-key",
        EMAIL_NOTIFICATIONS_ENABLED=True,
        GMAIL_CLIENT_ID="12345.apps.googleusercontent.com",
        GMAIL_CLIENT_SECRET="real-secret-value",
        GMAIL_REFRESH_TOKEN="real-refresh-token",
        GMAIL_SENDER_EMAIL="hbm.notifications@gmail.com",
    )
    assert cfg.email_provider_name == "gmail_api"
    validate_production_settings(cfg)

    _configure_gmail_api(monkeypatch)
    with patch("app.services.notification_service._send_smtp_sync") as mock_smtp:
        class FailingClient:
            def __init__(self, *args, **kwargs):
                pass
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return False
            async def post(self, *args, **kwargs):
                raise httpx.ConnectError("Simulated HTTPS error")

        with patch("app.services.notification_service.httpx.AsyncClient", FailingClient):
            ok = await send_email_async("employee@hbm.com", "No SMTP Fallback", "Body")
        assert ok is False
        assert mock_smtp.call_count == 0


@pytest.mark.asyncio
async def test_gmail_api_403_scope_error_fails_cleanly(monkeypatch):
    _configure_gmail_api(monkeypatch)

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            if url == GMAIL_TOKEN_URL:
                return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
            return httpx.Response(403, json={"error": "insufficientPermissions"})

    with patch("app.services.notification_service.httpx.AsyncClient", FakeAsyncClient):
        ok = await send_email_async("employee@hbm.com", "Scope Test", "Body")
        assert ok is False

        with pytest.raises(RuntimeError, match="gmail.send"):
            await notification_service._send_gmail_api_async("employee@hbm.com", "Scope Test", "Body", raise_on_error=True)


@pytest.mark.asyncio
async def test_diagnostic_endpoints_and_welcome_caller_use_gmail_api(monkeypatch):
    _configure_gmail_api(monkeypatch)

    admin_email = f"diag_admin_{secrets.token_hex(4)}@hbm.com"
    admin_pw = "DiagAdmin#2026!"
    async with AsyncSessionLocal() as db:
        admin = User(
            email=admin_email,
            password_hash=get_password_hash(admin_pw),
            role=UserRole.ADMIN,
            is_active=True,
            must_change_password=False,
        )
        db.add(admin)
        await db.commit()
        admin_id = admin.id

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None, headers=None, json=None):
            if url == GMAIL_TOKEN_URL:
                return httpx.Response(200, json={"access_token": "diag-tok", "expires_in": 3600})
            if url == GMAIL_SEND_URL:
                return httpx.Response(200, json={"id": "msg_diag"})
            raise AssertionError(f"Unexpected URL: {url}")

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost:8000") as client:
            login_res = await client.post("/api/v1/auth/login", data={"username": admin_email, "password": admin_pw})
            assert login_res.status_code == 200
            headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

            status_res = await client.get("/api/v1/notifications/email-config-status", headers=headers)
            assert status_res.status_code == 200
            status_json = status_res.json()
            assert status_json["email_provider"] == "gmail_api"
            assert status_json["email_configured"] is True
            assert status_json["configuration_valid"] is True
            assert status_json["gmail_api_configured"] is True
            assert "test-oauth-client-secret-xyz" not in str(status_json)
            assert "test-oauth-refresh-token-xyz" not in str(status_json)

            with patch("app.services.notification_service.httpx.AsyncClient", FakeAsyncClient):
                test_res = await client.post(
                    "/api/v1/notifications/test-email",
                    headers=headers,
                    json={"to_email": "verify@hbm.com"},
                )
            assert test_res.status_code == 200
            assert test_res.json()["provider"] == "gmail_api"
            assert test_res.json()["status"] == "DELIVERED"

        # Verify existing caller template (welcome email) sends through Gmail API
        async with AsyncSessionLocal() as db:
            emp_user = User(
                email=f"welcome_{secrets.token_hex(4)}@hbm.com",
                password_hash=get_password_hash("TempWelcome#2026!"),
                role=UserRole.CALL_CENTER,
                is_active=True,
                must_change_password=True,
            )
            db.add(emp_user)
            await db.flush()
            emp = Employee(
                user_id=emp_user.id,
                employee_code=f"WLC-{secrets.token_hex(3)}",
                first_name="Welcome",
                last_name="Tester",
                hire_date=date(2026, 1, 1),
            )
            db.add(emp)
            await db.flush()

            with patch("app.services.notification_service.httpx.AsyncClient", FakeAsyncClient):
                await send_employee_welcome_notification(db, emp_user, emp, temp_password="TempWelcome#2026!")
            await db.rollback()
    finally:
        async with AsyncSessionLocal() as db:
            existing = await db.get(User, admin_id)
            if existing is not None:
                await db.delete(existing)
                await db.commit()
