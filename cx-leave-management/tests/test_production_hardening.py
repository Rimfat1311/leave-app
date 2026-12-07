import os
import secrets
from unittest.mock import patch
import httpx
import pytest
from sqlalchemy import select
from app.core.config import (
    DEV_DEFAULT_SECRET,
    Settings,
    normalize_async_database_url,
    redact_database_url,
    validate_production_settings,
)
from app.core.database import AsyncSessionLocal
from app.core.rate_limit import auth_rate_limiter
from app.main import app
from app.models.models import User
from app.services.holiday_sync_service import run_comprehensive_holiday_sync
from app.services.job_lock_service import run_coordinated_job
from app.services.notification_service import _send_smtp_sync
from provision_admin import provision_admin
from seed import seed


def _valid_prod_settings(**overrides) -> Settings:
    base = {
        "ENVIRONMENT": "production",
        "DATABASE_URL": "postgresql+asyncpg://cx_user:StrongDbPass99!@pg.render.com:5432/cx_leave_db",
        "SECRET_KEY": "a_" + secrets.token_urlsafe(36),
        "CORS_ORIGINS": "https://hbm-cx-leave.vercel.app",
        "FRONTEND_URL": "https://hbm-cx-leave.vercel.app",
        "STORAGE_BACKEND": "s3",
        "S3_BUCKET_NAME": "hbm-leave-docs",
        "S3_ACCESS_KEY_ID": "AKIAEXAMPLEKEY",
        "S3_SECRET_ACCESS_KEY": "super-secret-r2-key",
        "EMAIL_NOTIFICATIONS_ENABLED": False,
    }
    base.update(overrides)
    return Settings(_env_file=None, **base)


def test_production_rejects_default_secret_key():
    cfg = _valid_prod_settings(SECRET_KEY=DEV_DEFAULT_SECRET)
    with pytest.raises(ValueError, match="SECRET_KEY"):
        validate_production_settings(cfg)


def test_production_rejects_sqlite():
    cfg = _valid_prod_settings(DATABASE_URL="sqlite+aiosqlite:///./leave_app.db")
    with pytest.raises(ValueError, match="PostgreSQL"):
        validate_production_settings(cfg)


def test_production_rejects_wildcard_or_localhost_cors_and_ephemeral_storage():
    cfg_wild = _valid_prod_settings(CORS_ORIGINS="*")
    with pytest.raises(ValueError, match="Wildcard"):
        validate_production_settings(cfg_wild)

    cfg_local = _valid_prod_settings(CORS_ORIGINS="http://localhost:3000")
    with pytest.raises(ValueError, match="localhost"):
        validate_production_settings(cfg_local)

    cfg_storage = _valid_prod_settings(STORAGE_BACKEND="local")
    with pytest.raises(ValueError, match="STORAGE_BACKEND"):
        validate_production_settings(cfg_storage)


def test_render_database_url_normalization_and_redaction():
    url, connect_args = normalize_async_database_url(
        "postgres://cx_user:MySecretPass!@dpg-123.oregon-postgres.render.com/cx_db?sslmode=require"
    )
    assert url == "postgresql+asyncpg://cx_user:MySecretPass!@dpg-123.oregon-postgres.render.com/cx_db"
    assert connect_args == {"ssl": "require"}
    redacted = redact_database_url(url)
    assert "MySecretPass!" not in redacted
    assert "***@" in redacted


@pytest.mark.asyncio
async def test_production_blocks_demo_seeding_and_provision_admin_works(monkeypatch):
    monkeypatch.setattr("seed.settings.ENVIRONMENT", "production")
    with pytest.raises(RuntimeError, match="production"):
        await seed(include_demo_accounts=True)

    # Provision a new admin with strong password and rotate existing without touching other users
    uid = secrets.token_hex(3).lower()
    email = f"prod.admin.{uid}@hbm.com"
    monkeypatch.setenv("PROVISION_ADMIN_PASSWORD", "HbmPr0d!Admin#2026")
    await provision_admin(
        email=email,
        first_name="Prod",
        last_name="Admin",
        employee_code=f"PAD-{uid}",
        rotate_existing=False,
        force_change=True,
    )

    async with AsyncSessionLocal() as db:
        u = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        assert u is not None
        assert u.must_change_password is True

    # Rotate existing admin safely
    monkeypatch.setenv("PROVISION_ADMIN_PASSWORD", "HbmPr0d!Rotated#2026")
    await provision_admin(
        email=email,
        first_name="Prod",
        last_name="Admin",
        employee_code=f"PAD-{uid}",
        rotate_existing=True,
        force_change=False,
    )
    async with AsyncSessionLocal() as db:
        u2 = (await db.execute(select(User).where(User.email == email))).scalar_one()
        assert u2.must_change_password is False


@pytest.mark.asyncio
async def test_document_magic_byte_validation_and_rbac():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        uid = secrets.token_hex(3).lower()
        admin_login = await client.post("/api/v1/auth/login", data={
            "username": "admin@cxsystem.com",
            "password": "AdminPass123!",
        })
        admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

        # Create two employees: owner and peer
        e1 = await client.post("/api/v1/employees", json={
            "email": f"doc.owner.{uid}@cxsystem.com",
            "password": "Password123!",
            "first_name": "Doc",
            "last_name": "Owner",
            "employee_code": f"DO1-{uid}",
            "hire_date": "2026-01-01",
            "role": "CALL_CENTER",
        }, headers=admin_headers)
        assert e1.status_code == 201

        e2 = await client.post("/api/v1/employees", json={
            "email": f"doc.peer.{uid}@cxsystem.com",
            "password": "Password123!",
            "first_name": "Doc",
            "last_name": "Peer",
            "employee_code": f"DO2-{uid}",
            "hire_date": "2026-01-01",
            "role": "CALL_CENTER",
        }, headers=admin_headers)
        assert e2.status_code == 201

        await client.post("/api/v1/balances/allocate", json={"year": 2026}, headers=admin_headers)

        owner_tok = (await client.post("/api/v1/auth/login", data={
            "username": f"doc.owner.{uid}@cxsystem.com",
            "password": "Password123!",
        })).json()["access_token"]
        owner_headers = {"Authorization": f"Bearer {owner_tok}"}

        peer_tok = (await client.post("/api/v1/auth/login", data={
            "username": f"doc.peer.{uid}@cxsystem.com",
            "password": "Password123!",
        })).json()["access_token"]
        peer_headers = {"Authorization": f"Bearer {peer_tok}"}

        types_res = await client.get("/api/v1/leave-types", headers=admin_headers)
        sick_id = next(t["id"] for t in types_res.json() if t["code"] == "SICK")

        app_res = await client.post("/api/v1/leave-applications", json={
            "leave_type_id": sick_id,
            "start_date": "2026-10-05",
            "end_date": "2026-10-06",
            "reason": "Medical rest",
        }, headers=owner_headers)
        assert app_res.status_code == 201
        app_id = app_res.json()["id"]

        # Spoofed executable disguised as .pdf must be rejected
        bad_upload = await client.post(
            f"/api/v1/leave-applications/{app_id}/upload-document",
            files={"file": ("fake.pdf", b"MZ\x90\x00not-a-real-pdf", "application/pdf")},
            headers=owner_headers,
        )
        assert bad_upload.status_code == 400
        assert "does not match" in bad_upload.json()["detail"]

        # Valid PDF uploads cleanly
        pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"
        good_upload = await client.post(
            f"/api/v1/leave-applications/{app_id}/upload-document",
            files={"file": ("medical_note.pdf", pdf_bytes, "application/pdf")},
            headers=owner_headers,
        )
        assert good_upload.status_code == 200
        doc_id = good_upload.json()["id"]

        # Owner & Admin can download; unauthorized peer gets 403 Forbidden
        dl_owner = await client.get(f"/api/v1/leave-applications/documents/{doc_id}/download", headers=owner_headers)
        assert dl_owner.status_code == 200
        assert dl_owner.content == pdf_bytes
        assert dl_owner.headers.get("x-content-type-options") == "nosniff"

        dl_peer = await client.get(f"/api/v1/leave-applications/documents/{doc_id}/download", headers=peer_headers)
        assert dl_peer.status_code == 403

        dl_admin = await client.get(f"/api/v1/leave-applications/documents/{doc_id}/download", headers=admin_headers)
        assert dl_admin.status_code == 200


@pytest.mark.asyncio
async def test_health_cors_and_rate_limiter():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        health = await client.get("/health")
        assert health.status_code == 200
        assert health.json()["database"] == "connected"

        # Approved origin receives CORS header; unapproved does not
        ok_cors = await client.options(
            "/api/v1/auth/login",
            headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "POST"},
        )
        assert ok_cors.headers.get("access-control-allow-origin") == "http://localhost:3000"

        bad_cors = await client.options(
            "/api/v1/auth/login",
            headers={"Origin": "https://evil.example.com", "Access-Control-Request-Method": "POST"},
        )
        assert bad_cors.headers.get("access-control-allow-origin") is None

    # Rate limiter unit check
    auth_rate_limiter.reset()
    auth_rate_limiter.check("test-key", max_requests=2)
    auth_rate_limiter.check("test-key", max_requests=2)
    with pytest.raises(Exception) as exc_info:
        auth_rate_limiter.check("test-key", max_requests=2)
    assert getattr(exc_info.value, "status_code", None) == 429
    auth_rate_limiter.reset()


def test_smtp_retry_handles_transient_failures_safely(monkeypatch):
    monkeypatch.setattr("app.services.notification_service.settings.EMAIL_NOTIFICATIONS_ENABLED", True)
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_HOST", "smtp.example.com")
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_PORT", 587)
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_USER", "bot@example.com")
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_PASSWORD", "test-app-secret")
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_MAX_RETRIES", 2)
    monkeypatch.setattr("app.services.notification_service.settings.SMTP_RETRY_DELAY_SECONDS", 0.01)

    with patch("app.services.notification_service.smtplib.SMTP", side_effect=OSError("Temporary network error")) as mock_smtp:
        delivered = _send_smtp_sync("user@example.com", "Test Subject", "Test Body", raise_on_error=False)
        assert delivered is False
        assert mock_smtp.call_count == 2


@pytest.mark.asyncio
async def test_coordinated_job_prevents_duplicate_execution():
    job_name = f"test_job_{secrets.token_hex(3)}"
    call_count = 0

    async def dummy_runner(_db):
        nonlocal call_count
        call_count += 1
        return {"status": "SUCCESS"}

    async with AsyncSessionLocal() as db:
        r1 = await run_coordinated_job(db, job_name, 99901, min_interval_seconds=300, runner=dummy_runner)
        assert r1["status"] == "EXECUTED"
        r2 = await run_coordinated_job(db, job_name, 99901, min_interval_seconds=300, runner=dummy_runner)
        assert r2["status"] == "SKIPPED_COOLDOWN"
        assert call_count == 1


@pytest.mark.asyncio
async def test_must_change_password_enforced_on_backend():
    from app.core.security import get_password_hash
    from app.models.models import UserRole

    email = f"forcechange_{secrets.token_hex(4)}@cxsystem.com"
    initial_pw = "TempPass#991"
    new_pw = "RotatedPass#992"

    async with AsyncSessionLocal() as db:
        user = User(
            email=email,
            password_hash=get_password_hash(initial_pw),
            role=UserRole.CALL_CENTER,
            is_active=True,
            must_change_password=True,
        )
        db.add(user)
        await db.commit()
        user_id = user.id

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
            login_res = await client.post(
                "/api/v1/auth/login",
                data={"username": email, "password": initial_pw},
            )
            assert login_res.status_code == 200
            login_data = login_res.json()
            assert login_data["must_change_password"] is True
            headers = {"Authorization": f"Bearer {login_data['access_token']}"}

            # Protected endpoints must be blocked with 403 until password is changed
            blocked_res = await client.get("/api/v1/leave-types", headers=headers)
            assert blocked_res.status_code == 403
            assert "Password change required" in blocked_res.json()["detail"]

            # Exempt auth endpoints remain accessible
            me_res = await client.get("/api/v1/auth/me", headers=headers)
            assert me_res.status_code == 200
            assert me_res.json()["must_change_password"] is True

            change_res = await client.post(
                "/api/v1/auth/change-password",
                headers=headers,
                json={"current_password": initial_pw, "new_password": new_pw},
            )
            assert change_res.status_code == 200

            # Protected endpoints succeed after password change
            allowed_res = await client.get("/api/v1/leave-types", headers=headers)
            assert allowed_res.status_code == 200
    finally:
        async with AsyncSessionLocal() as db:
            existing = await db.get(User, user_id)
            if existing is not None:
                await db.delete(existing)
                await db.commit()


@pytest.mark.asyncio
async def test_health_exempt_from_trusted_host_while_api_enforces_hosts():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://10.0.0.5:10000") as client:
        health_res = await client.get("/health", headers={"Host": "10.0.0.5:10000"})
        assert health_res.status_code == 200

        bad_host_res = await client.get("/api/v1/leave-types", headers={"Host": "evil.example.com"})
        assert bad_host_res.status_code == 400

