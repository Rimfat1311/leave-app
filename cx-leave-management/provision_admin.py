"""
Production-safe HR Administrator provisioning & credential rotation CLI.

Usage:
  python provision_admin.py --email hr.admin@company.com --first-name HR --last-name Admin --code ADM-001
  python provision_admin.py --email admin@cxsystem.com --rotate-existing

Password input:
  Reads from PROVISION_ADMIN_PASSWORD environment variable if set, otherwise prompts
  securely via getpass without echoing or logging credentials.
"""
import argparse
import asyncio
from datetime import date, datetime, timezone
import getpass
import os
from sqlalchemy import select
from app.core.database import AsyncSessionLocal, engine
from app.core.security import get_password_hash, validate_password_strength
from app.models.enums import UserRole
from app.models.models import Employee, User
from app.services.audit_service import log_audit_event


def _read_strong_password() -> str:
    env_pw = os.environ.get("PROVISION_ADMIN_PASSWORD")
    if env_pw:
        return validate_password_strength(env_pw, strict=True)

    pw1 = getpass.getpass("Enter strong Administrator password (>=10 chars, upper, lower, digit, symbol): ")
    pw2 = getpass.getpass("Confirm Administrator password: ")
    if pw1 != pw2:
        raise ValueError("Passwords do not match.")
    return validate_password_strength(pw1, strict=True)


async def provision_admin(
    email: str,
    first_name: str,
    last_name: str,
    employee_code: str,
    rotate_existing: bool = False,
    force_change: bool = True,
) -> None:
    password = _read_strong_password()
    normalized_email = email.strip().lower()

    async with AsyncSessionLocal() as db:
        res = await db.execute(select(User).where(User.email == normalized_email))
        existing_user = res.scalar_one_or_none()

        if rotate_existing and existing_user is None:
            raise RuntimeError(
                f"Cannot rotate '{normalized_email}': "
                "account does not exist in this database. "
                "No account was created."
            )

        if existing_user:
            if not rotate_existing:
                raise RuntimeError(
                    f"Account '{normalized_email}' already exists. Pass --rotate-existing to rotate its password safely."
                )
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
        else:
            dup_code = await db.execute(select(Employee).where(Employee.employee_code == employee_code))
            if dup_code.scalar_one_or_none():
                raise RuntimeError(f"Employee code '{employee_code}' is already in use.")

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
                employee_code=employee_code,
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
                {"email": normalized_email, "employee_code": employee_code, "must_change_password": force_change},
            )
            await db.commit()
            print(f"Provisioned Admin account: {normalized_email} ({employee_code})")

    await engine.dispose()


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
    args = parser.parse_args()

    asyncio.run(
        provision_admin(
            email=args.email,
            first_name=args.first_name,
            last_name=args.last_name,
            employee_code=args.code,
            rotate_existing=args.rotate_existing,
            force_change=not args.no_force_change,
        )
    )


if __name__ == "__main__":
    main()
