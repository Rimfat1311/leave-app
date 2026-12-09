import secrets
import pytest
from sqlalchemy import func, select
from app.core.database import AsyncSessionLocal
from app.core.security import verify_password
from app.models.enums import UserRole
from app.models.models import AuditLog, Employee, User
from provision_admin import describe_database_target, provision_admin


@pytest.mark.asyncio
async def test_provision_admin_new_and_rotate_preserves_employee(monkeypatch):
    uid = secrets.token_hex(4).lower()
    email = f"hr.admin.{uid}@hbm.com"
    code = f"ADM-{uid}"
    pw1 = "HbmInit!Admin#2026"
    pw2 = "HbmR0tate!Admin#2026"

    monkeypatch.setenv("PROVISION_ADMIN_PASSWORD", pw1)
    res_create = await provision_admin(
        email=email,
        first_name="HR",
        last_name="Admin",
        employee_code=code,
        rotate_existing=False,
        force_change=True,
    )
    assert res_create["status"] == "PROVISIONED"

    async with AsyncSessionLocal() as db:
        user = (await db.execute(select(User).where(User.email == email))).scalar_one()
        assert user.role == UserRole.ADMIN
        assert user.is_active is True
        assert user.must_change_password is True
        assert verify_password(pw1, user.password_hash)

        emp_count = (await db.execute(select(func.count(Employee.id)).where(Employee.user_id == user.id))).scalar_one()
        assert emp_count == 1

    # Existing account without --rotate-existing must fail
    with pytest.raises(RuntimeError, match="already exists"):
        await provision_admin(
            email=email,
            first_name="HR",
            last_name="Admin",
            employee_code=f"ALT-{uid}",
            rotate_existing=False,
        )

    # Rotate existing admin safely
    monkeypatch.setenv("PROVISION_ADMIN_PASSWORD", pw2)
    res_rotate = await provision_admin(
        email=email,
        first_name="HR",
        last_name="Admin",
        employee_code=code,
        rotate_existing=True,
        force_change=True,
    )
    assert res_rotate["status"] == "ROTATED"

    async with AsyncSessionLocal() as db:
        user2 = (await db.execute(select(User).where(User.email == email))).scalar_one()
        assert verify_password(pw2, user2.password_hash)
        assert user2.password_changed_at is not None
        assert user2.must_change_password is True

        emp_count2 = (await db.execute(select(func.count(Employee.id)).where(Employee.user_id == user2.id))).scalar_one()
        assert emp_count2 == 1

        audit_actions = (
            await db.execute(select(AuditLog.action).where(AuditLog.user_id == user2.id))
        ).scalars().all()
        assert "PROVISION_ADMIN" in audit_actions
        assert "ROTATE_ADMIN_CREDENTIAL" in audit_actions


@pytest.mark.asyncio
async def test_rotate_missing_account_raises_and_creates_nothing(monkeypatch):
    uid = secrets.token_hex(4).lower()
    missing_email = f"missing.{uid}@hbm.com"
    monkeypatch.setenv("PROVISION_ADMIN_PASSWORD", "HbmStr0ng!Pass#2026")

    with pytest.raises(RuntimeError, match="account does not exist"):
        await provision_admin(
            email=missing_email,
            rotate_existing=True,
        )

    async with AsyncSessionLocal() as db:
        found = (await db.execute(select(User).where(User.email == missing_email))).scalar_one_or_none()
        assert found is None


@pytest.mark.asyncio
async def test_duplicate_employee_code_rejected(monkeypatch):
    uid = secrets.token_hex(4).lower()
    email1 = f"dup1.{uid}@hbm.com"
    email2 = f"dup2.{uid}@hbm.com"
    code = f"DUP-{uid}"
    monkeypatch.setenv("PROVISION_ADMIN_PASSWORD", "HbmStr0ng!Pass#2026")

    await provision_admin(email=email1, employee_code=code, rotate_existing=False)

    with pytest.raises(RuntimeError, match="already in use"):
        await provision_admin(email=email2, employee_code=code, rotate_existing=False)


@pytest.mark.asyncio
async def test_weak_passwords_rejected(monkeypatch):
    uid = secrets.token_hex(4).lower()
    email = f"weak.{uid}@hbm.com"

    for weak_pw in ("short", "Password123!", "alllowercase1!", "NOLOWERCASE1!", "NoDigitsHere!"):
        monkeypatch.setenv("PROVISION_ADMIN_PASSWORD", weak_pw)
        with pytest.raises(ValueError):
            await provision_admin(email=email, employee_code=f"WK-{uid}", rotate_existing=False)


@pytest.mark.asyncio
async def test_dry_run_checks_without_password_or_mutation(monkeypatch):
    uid = secrets.token_hex(4).lower()
    email = f"dryrun.{uid}@hbm.com"
    code = f"DRY-{uid}"
    monkeypatch.delenv("PROVISION_ADMIN_PASSWORD", raising=False)

    # Dry-run for missing account -> DRY_RUN_PROVISION, no user created
    dry_prov = await provision_admin(email=email, employee_code=code, rotate_existing=False, dry_run=True)
    assert dry_prov["status"] == "DRY_RUN_PROVISION"

    async with AsyncSessionLocal() as db:
        assert (await db.execute(select(User).where(User.email == email))).scalar_one_or_none() is None

    # Create user, then dry-run rotation without changing password hash
    initial_pw = "HbmDry!Init#2026"
    monkeypatch.setenv("PROVISION_ADMIN_PASSWORD", initial_pw)
    await provision_admin(email=email, employee_code=code, rotate_existing=False)

    monkeypatch.delenv("PROVISION_ADMIN_PASSWORD", raising=False)
    dry_rot = await provision_admin(email=email, employee_code=code, rotate_existing=True, dry_run=True)
    assert dry_rot["status"] == "DRY_RUN_ROTATE"

    async with AsyncSessionLocal() as db:
        u = (await db.execute(select(User).where(User.email == email))).scalar_one()
        assert verify_password(initial_pw, u.password_hash)


@pytest.mark.asyncio
async def test_database_connection_failure_redacts_credentials():
    secret_pw = "SuperSecretDbPwd999"
    bad_url = f"postgresql+asyncpg://hbm_admin:{secret_pw}@dpg-nonexistent99999/hbm_leave_db"
    host, db_name = describe_database_target(bad_url)
    assert host == "dpg-nonexistent99999"
    assert db_name == "hbm_leave_db"

    with pytest.raises(RuntimeError) as exc_info:
        await provision_admin(
            email="admin@cxsystem.com",
            rotate_existing=True,
            dry_run=True,
            database_url=bad_url,
        )
    msg = str(exc_info.value)
    assert "dpg-nonexistent99999" in msg
    assert "Render internal hostname" in msg
    assert secret_pw not in msg
