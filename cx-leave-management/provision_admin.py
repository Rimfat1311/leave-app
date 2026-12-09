"""
Production-safe HR Administrator provisioning & credential rotation CLI.

Usage:
  python provision_admin.py --email hr.admin@company.com --first-name HR --last-name Admin --code ADM-001
  python provision_admin.py --email admin@cxsystem.com --rotate-existing
  python provision_admin.py --email admin@cxsystem.com --rotate-existing --dry-run

Password input:
  Reads from PROVISION_ADMIN_PASSWORD environment variable if set, otherwise prompts
  securely via getpass without echoing or logging credentials.
"""
import argparse
import asyncio
from datetime import date, datetime, timezone
import getpass
import os
from pathlib import Path
import re
from urllib.parse import urlsplit
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from app.core.config import normalize_async_database_url, settings
from app.core.database import AsyncSessionLocal as DefaultAsyncSessionLocal, engine as default_engine
from app.core.security import get_password_hash, validate_password_strength
from app.models.enums import UserRole
from app.models.models import Employee, User
from app.services.audit_service import log_audit_event

_EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_email(email: str) -> str:
    normalized = (email or "").strip().lower()
    if not _EMAIL_PATTERN.match(normalized):
        raise ValueError(f"Invalid email address: '{email}'. Provide a valid email like admin@cxsystem.com.")
    return normalized


def describe_database_target(db_url: str) -> tuple[str, str]:
    """Extracts safe (host, database_name) metadata without exposing credentials."""
    parts = urlsplit((db_url or "").strip())
    if parts.scheme.startswith("sqlite"):
        db_name = Path((parts.path or "").lstrip("/")).name or "sqlite"
        return "sqlite-local", db_name
    host = parts.hostname or "unknown"
    db_name = (parts.path or "").lstrip("/") or "unknown"
    return host, db_name


def _is_render_external_host(host: str) -> bool:
    return host.endswith(".render.com")


def _is_render_internal_host(host: str) -> bool:
    return host.startswith("dpg-") and "." not in host


def _read_strong_password() -> str:
    env_pw = os.environ.get("PROVISION_ADMIN_PASSWORD")
    if env_pw:
        return validate_password_strength(env_pw, strict=True)

    print("Note: Password characters are intentionally hidden while typing.")
    pw1 = getpass.getpass("Enter strong Administrator password (>=10 chars, upper, lower, digit, symbol): ")
    pw2 = getpass.getpass("Confirm Administrator password: ")
    if pw1 != pw2:
        raise ValueError("Passwords do not match.")
    return validate_password_strength(pw1, strict=True)


def _confirm_mutation(email: str, host: str, db_name: str, rotate_existing: bool) -> None:
    action = "rotate password for" if rotate_existing else "provision production admin"
    print(f"About to {action} '{email}' on host '{host}' (database: '{db_name}').")
    response = input("Type 'CONFIRM' to proceed: ").strip()
    if response != "CONFIRM":
        raise RuntimeError("Operation cancelled by operator. No database changes were made.")


def _build_session_factory(database_url: str | None, ssl_require: bool | None):
    if not database_url:
        raw_url, _ = settings.get_async_db_config()
        host, db_name = describe_database_target(raw_url)
        return DefaultAsyncSessionLocal, default_engine, False, host, db_name

    host, db_name = describe_database_target(database_url)
    effective_ssl = settings.DB_SSL_REQUIRE if ssl_require is None else ssl_require
    if ssl_require is None and _is_render_external_host(host):
        effective_ssl = True

    normalized_url, connect_args = normalize_async_database_url(database_url, force_ssl=effective_ssl)
    engine_kwargs: dict = {"echo": False, "pool_pre_ping": True}
    if connect_args:
        engine_kwargs["connect_args"] = connect_args

    custom_engine = create_async_engine(normalized_url, **engine_kwargs)
    custom_session_factory = async_sessionmaker(
        bind=custom_engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
    )
    return custom_session_factory, custom_engine, True, host, db_name


async def provision_admin(
    email: str,
    first_name: str = "HR",
    last_name: str = "Administrator",
    employee_code: str = "ADM-001",
    rotate_existing: bool = False,
    force_change: bool = True,
    dry_run: bool = False,
    database_url: str | None = None,
    ssl_require: bool | None = None,
    confirm: bool = True,
) -> dict[str, str]:
    normalized_email = _validate_email(email)
    cleaned_code = (employee_code or "").strip()
    if not rotate_existing and not cleaned_code:
        raise ValueError("Employee code cannot be empty when provisioning a new administrator.")

    session_factory, target_engine, owns_engine, host, db_name = _build_session_factory(
        database_url=database_url,
        ssl_require=ssl_require,
    )
    print(f"Target database: host={host}, database={db_name}")

    try:
        try:
            async with session_factory() as db:
                await db.execute(text("SELECT 1"))
        except Exception as exc:
            hint = ""
            if _is_render_internal_host(host):
                hint = (
                    " This looks like a Render internal hostname; when running from your local machine, "
                    "pass Render's External Database URL via --database-url or run inside Render Shell."
                )
            raise RuntimeError(
                f"Failed to connect to database '{db_name}' on host '{host}' ({type(exc).__name__}).{hint}"
            ) from None

        async with session_factory() as db:
            res = await db.execute(select(User).where(User.email == normalized_email))
            existing_user = res.scalar_one_or_none()

            if rotate_existing and existing_user is None:
                raise RuntimeError(
                    f"Cannot rotate '{normalized_email}': "
                    "account does not exist in this database. "
                    "No account was created."
                )

            if existing_user and not rotate_existing:
                raise RuntimeError(
                    f"Account '{normalized_email}' already exists. Pass --rotate-existing to rotate its password safely."
                )

            if not existing_user:
                dup_code = await db.execute(select(Employee).where(Employee.employee_code == cleaned_code))
                if dup_code.scalar_one_or_none():
                    raise RuntimeError(f"Employee code '{cleaned_code}' is already in use.")

            if dry_run:
                action = "DRY_RUN_ROTATE" if existing_user else "DRY_RUN_PROVISION"
                print(
                    f"[DRY RUN] Verified connection to '{db_name}' on '{host}'. "
                    f"Account '{normalized_email}' status: {'EXISTS (would rotate)' if existing_user else 'MISSING (would provision)'}."
                )
                return {"status": action, "email": normalized_email, "host": host, "database": db_name}

            is_prod_target = settings.is_production or host != "sqlite-local"
            if not confirm and (rotate_existing or is_prod_target):
                _confirm_mutation(normalized_email, host, db_name, rotate_existing)

            password = _read_strong_password()

            if existing_user:
                existing_user.password_hash = get_password_hash(password)
                existing_user.role = UserRole.ADMIN
                existing_user.is_active = True
                existing_user.must_change_password = force_change
                existing_user.password_changed_at = datetime.now(timezone.utc)
                await log_audit_event(
                    db,
                    existing_user.id,
                    "ROTATE_ADMIN_CREDENTIAL",
                    "User",
                    existing_user.id,
                    {"email": normalized_email, "must_change_password": force_change},
                )
                await db.commit()
                print(f"Rotated credentials for existing Admin account: {normalized_email}")
                return {"status": "ROTATED", "email": normalized_email, "host": host, "database": db_name}

            admin_user = User(
                email=normalized_email,
                password_hash=get_password_hash(password),
                role=UserRole.ADMIN,
                is_active=True,
                must_change_password=force_change,
            )
            db.add(admin_user)
            await db.flush()

            admin_emp = Employee(
                user_id=admin_user.id,
                employee_code=cleaned_code,
                first_name=first_name.strip(),
                last_name=last_name.strip(),
                hire_date=date.today(),
            )
            db.add(admin_emp)
            await db.flush()

            await log_audit_event(
                db,
                admin_user.id,
                "PROVISION_ADMIN",
                "Employee",
                admin_emp.id,
                {"email": normalized_email, "employee_code": cleaned_code, "must_change_password": force_change},
            )
            await db.commit()
            print(f"Provisioned Admin account: {normalized_email} ({cleaned_code})")
            return {"status": "PROVISIONED", "email": normalized_email, "host": host, "database": db_name}
    finally:
        if owns_engine:
            await target_engine.dispose()
        else:
            await default_engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision or rotate an HBM HR Administrator account.")
    parser.add_argument("--email", required=True, help="Administrator email address")
    parser.add_argument("--first-name", default="HR", help="Administrator first name")
    parser.add_argument("--last-name", default="Administrator", help="Administrator last name")
    parser.add_argument("--code", default="ADM-001", help="Unique employee code (default: ADM-001)")
    parser.add_argument(
        "--rotate-existing",
        action="store_true",
        help="Rotate password for an already existing administrator account without overwriting other users.",
    )
    parser.add_argument(
        "--no-force-change",
        action="store_true",
        help="Do not require password change at first login (default requires change).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Verify database connectivity and target account status without modifying credentials.",
    )
    parser.add_argument(
        "--database-url",
        default=None,
        help="Optional target database URL override (does not modify .env or DATABASE_URL).",
    )
    parser.add_argument(
        "--ssl-require",
        action="store_true",
        default=None,
        help="Require TLS/SSL for PostgreSQL connections (auto-enabled for *.render.com).",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Skip interactive CONFIRM prompt when modifying a production or existing administrator account.",
    )
    args = parser.parse_args()

    asyncio.run(
        provision_admin(
            email=args.email,
            first_name=args.first_name,
            last_name=args.last_name,
            employee_code=args.code,
            rotate_existing=args.rotate_existing,
            force_change=not args.no_force_change,
            dry_run=args.dry_run,
            database_url=args.database_url,
            ssl_require=args.ssl_require,
            confirm=args.yes,
        )
    )


if __name__ == "__main__":
    main()
