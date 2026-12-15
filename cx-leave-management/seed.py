"""
Idempotent database seeding utility.

- Reference data (Leave Types, Public Holidays, HBM CX Teams) is safe for any environment
  and never overwrites existing records.
- Demo accounts (admin@cxsystem.com / sample staff) are strictly restricted to development
  and testing environments and NEVER created in production.
"""
import argparse
import asyncio
from datetime import date
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from app.core.config import normalize_async_database_url, settings
from app.core.database import AsyncSessionLocal, Base, engine
from app.core.security import get_password_hash
from app.models.enums import UserRole
from app.models.models import Employee, LeaveType, PublicHoliday, Team, User


async def seed_reference_data(db) -> dict[str, Team]:
    """Seeds default HBM leave types, holidays, and CX teams without overwriting existing rows."""
    defaults = [
        ("ANNUAL", "Annual Leave", 20.0, True, False, True),
        ("SICK", "Sick Leave", 10.0, True, True, False),
        ("CASUAL", "Casual Leave", 5.0, True, False, False),
        ("MATERNITY", "Maternity Leave", 90.0, True, True, True),
        ("PATERNITY", "Paternity Leave", 14.0, True, False, True),
        ("COMPASSIONATE", "Compassionate Leave", 5.0, True, False, False),
        ("STUDY", "Study Leave", 10.0, False, True, True),
        ("UNPAID", "Unpaid Leave", 30.0, False, False, True),
    ]

    for code, name, days, paid, req_doc, req_adm in defaults:
        exists = await db.execute(select(LeaveType).where(LeaveType.code == code))
        if not exists.scalar_one_or_none():
            db.add(LeaveType(
                code=code,
                name=name,
                annual_days=days,
                is_paid=paid,
                requires_attachment=req_doc,
                requires_admin_final_approval=req_adm,
            ))

    sample_holidays = [
        ("New Year's Day", date(2026, 1, 1)),
        ("Workers' Day", date(2026, 5, 1)),
        ("Independence Day", date(2026, 10, 1)),
        ("Christmas Day", date(2026, 12, 25)),
        ("Boxing Day", date(2026, 12, 26)),
    ]
    for h_name, h_date in sample_holidays:
        h_exists = await db.execute(select(PublicHoliday).where(PublicHoliday.holiday_date == h_date))
        if not h_exists.scalar_one_or_none():
            db.add(PublicHoliday(name=h_name, holiday_date=h_date))

    team_configs = [
        ("OUTBOUND", "Outbound Team", 1, 1),
        ("INFOBIP", "Infobip Messaging Team", 1, 2),
        ("EMAIL", "Email Support Team", 2, 2),
    ]
    team_map: dict[str, Team] = {}
    for code, name, max_leave, min_staff in team_configs:
        res = await db.execute(select(Team).where(Team.code == code))
        team_obj = res.scalar_one_or_none()
        if not team_obj:
            team_obj = Team(
                code=code,
                name=name,
                max_concurrent_leave=max_leave,
                min_active_staff=min_staff,
                is_capacity_active=True,
                capacity_effective_date=date(2026, 1, 1),
            )
            db.add(team_obj)
            await db.flush()
        team_map[code] = team_obj

    return team_map


async def seed_demo_accounts(db, team_map: dict[str, Team]) -> None:
    """Seeds local development/testing demo accounts ONLY. Strictly forbidden in production."""
    if settings.is_production:
        raise RuntimeError("Demo account seeding is strictly forbidden when ENVIRONMENT=production.")

    admin_email = "admin@cxsystem.com"
    res = await db.execute(select(User).where(User.email == admin_email))
    if not res.scalar_one_or_none():
        admin_user = User(
            email=admin_email,
            password_hash=get_password_hash("AdminPass123!"),
            role=UserRole.ADMIN,
            is_active=True,
            must_change_password=False,
        )
        db.add(admin_user)
        await db.flush()
        db.add(Employee(
            user_id=admin_user.id,
            employee_code="ADM-001",
            first_name="System",
            last_name="Administrator",
            hire_date=date(2025, 1, 1),
        ))
        print(f"Created development Admin user: {admin_email}")

    emp_configs = [
        ("joy.iribogbe@cxsystem.com", "Joy", "Iribogbe", "EMP-OUT-001", "OUTBOUND"),
        ("abdulqaiy.taiwo@cxsystem.com", "Abdulqaiy", "Taiwo", "EMP-OUT-002", "OUTBOUND"),
        ("emmanuel.nkiruka@cxsystem.com", "Emmanuel", "Nkiruka", "EMP-INF-001", "INFOBIP"),
        ("oluwaseyi.segun@cxsystem.com", "Oluwaseyi", "Segun", "EMP-INF-002", "INFOBIP"),
        ("scholastica.udoh@cxsystem.com", "Scholastica", "Udoh", "EMP-INF-003", "INFOBIP"),
        ("onesetale.clinton@cxsystem.com", "Onesetale", "Eromobor Clinton", "EMP-EML-001", "EMAIL"),
        ("ogechi.nwaeze@cxsystem.com", "Ogechi", "Nwaeze", "EMP-EML-002", "EMAIL"),
        ("adebola.momodu@cxsystem.com", "Adebola", "Momodu", "EMP-EML-003", "EMAIL"),
        ("ayomide.adesanya@cxsystem.com", "Ayomide", "Adesanya", "EMP-EML-004", "EMAIL"),
    ]

    for email, first_name, last_name, emp_code, team_code in emp_configs:
        res_u = await db.execute(select(User).where(User.email == email))
        user_obj = res_u.scalar_one_or_none()
        if not user_obj:
            user_obj = User(
                email=email,
                password_hash=get_password_hash("Password123!"),
                role=UserRole.CALL_CENTER,
                is_active=True,
                must_change_password=False,
            )
            db.add(user_obj)
            await db.flush()
            db.add(Employee(
                user_id=user_obj.id,
                employee_code=emp_code,
                first_name=first_name,
                last_name=last_name,
                team_id=team_map[team_code].id,
                hire_date=date(2025, 1, 1),
            ))
        else:
            res_e = await db.execute(select(Employee).where(Employee.user_id == user_obj.id))
            emp_obj = res_e.scalar_one_or_none()
            if emp_obj and not emp_obj.team_id:
                emp_obj.team_id = team_map[team_code].id

    from app.services.leave_service import allocate_leave_balances_for_all
    count, _ = await allocate_leave_balances_for_all(db, date.today().year)
    print(f"Allocated {date.today().year} leave policy balances for {count} active demo staff.")


async def seed(include_demo_accounts: bool | None = None, database_url: str | None = None):
    """
    Seeds reference data and (in development/testing only) demo accounts.
    In production, tables must be created via Alembic migrations and demo accounts are never seeded.
    """
    if include_demo_accounts is None:
        include_demo_accounts = not settings.is_production

    if settings.is_production and include_demo_accounts:
        raise RuntimeError("Refusing to seed demo or default admin accounts in production.")

    target_engine = engine
    session_factory = AsyncSessionLocal
    owns_engine = False
    if database_url:
        from urllib.parse import urlsplit
        host = (urlsplit(database_url.strip()).hostname or "").lower()
        force_ssl = settings.DB_SSL_REQUIRE or host.endswith(".render.com")
        normalized_url, connect_args = normalize_async_database_url(database_url, force_ssl=force_ssl)
        engine_kwargs: dict = {"echo": False, "pool_pre_ping": True}
        if connect_args:
            engine_kwargs["connect_args"] = connect_args
        target_engine = create_async_engine(normalized_url, **engine_kwargs)
        session_factory = async_sessionmaker(
            bind=target_engine,
            class_=AsyncSession,
            expire_on_commit=False,
            autoflush=False,
        )
        owns_engine = True

    try:
        if not settings.is_production and not owns_engine:
            async with target_engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)

        async with session_factory() as db:
            team_map = await seed_reference_data(db)
            if include_demo_accounts and not settings.is_production:
                await seed_demo_accounts(db, team_map)
            await db.commit()
            print("Reference data seeding completed successfully.")
    finally:
        await target_engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seed HBM CX Leave Management reference/demo data.")
    parser.add_argument(
        "--reference-only",
        action="store_true",
        help="Seed only leave types, holidays, and teams (safe for production).",
    )
    parser.add_argument(
        "--database-url",
        default=None,
        help="Optional target database URL override (e.g. Render External Database URL).",
    )
    args = parser.parse_args()
    asyncio.run(
        seed(
            include_demo_accounts=not args.reference_only and not settings.is_production,
            database_url=args.database_url,
        )
    )
