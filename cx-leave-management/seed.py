import asyncio
from datetime import date
from sqlalchemy import select
from app.core.database import AsyncSessionLocal, Base, engine
from app.core.security import get_password_hash
from app.models.enums import UserRole
from app.models.models import Employee, LeaveType, PublicHoliday, Team, User


async def seed():
    # Ensure tables are created first
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with AsyncSessionLocal() as db:
        # 1. Seed Initial Admin Account
        admin_email = "admin@cxsystem.com"
        res = await db.execute(select(User).where(User.email == admin_email))
        if not res.scalar_one_or_none():
            admin_user = User(
                email=admin_email,
                password_hash=get_password_hash("AdminPass123!"),
                role=UserRole.ADMIN,
                is_active=True
            )
            db.add(admin_user)
            await db.flush()

            admin_emp = Employee(
                user_id=admin_user.id,
                employee_code="ADM-001",
                first_name="System",
                last_name="Administrator",
                hire_date=date(2025, 1, 1)
            )
            db.add(admin_emp)
            print(f"Created default Admin user: {admin_email} (Password: AdminPass123!)")

        # 2. Seed Common Leave Types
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
                lt = LeaveType(
                    code=code,
                    name=name,
                    annual_days=days,
                    is_paid=paid,
                    requires_attachment=req_doc,
                    requires_admin_final_approval=req_adm
                )
                db.add(lt)
                print(f"Added leave type: {name} ({code})")

        # 3. Seed Sample Public Holidays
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
                holiday = PublicHoliday(name=h_name, holiday_date=h_date)
                db.add(holiday)
                print(f"Added public holiday: {h_name} on {h_date}")

        # 4. Seed HBM Customer Experience Teams and Capacity
        team_configs = [
            ("OUTBOUND", "Outbound Team", 1, 1),
            ("INFOBIP", "Infobip Messaging Team", 1, 2),
            ("EMAIL", "Email Support Team", 2, 2),
        ]
        team_map = {}
        for code, name, max_leave, min_staff in team_configs:
            stmt = select(Team).where(Team.code == code)
            res = await db.execute(stmt)
            team_obj = res.scalar_one_or_none()
            if not team_obj:
                team_obj = Team(
                    code=code,
                    name=name,
                    max_concurrent_leave=max_leave,
                    min_active_staff=min_staff,
                    is_capacity_active=True,
                    capacity_effective_date=date(2026, 1, 1)
                )
                db.add(team_obj)
                await db.flush()
                print(f"Created Team: {name} (Max Leave: {max_leave}, Min Staff: {min_staff})")
            team_map[code] = team_obj

        # 5. Seed Departmental Employees
        emp_configs = [
            # OUTBOUND
            ("joy.iribogbe@cxsystem.com", "Joy", "Iribogbe", "EMP-OUT-001", "OUTBOUND"),
            ("abdulqaiy.taiwo@cxsystem.com", "Abdulqaiy", "Taiwo", "EMP-OUT-002", "OUTBOUND"),
            # INFOBIP
            ("emmanuel.nkiruka@cxsystem.com", "Emmanuel", "Nkiruka", "EMP-INF-001", "INFOBIP"),
            ("oluwaseyi.segun@cxsystem.com", "Oluwaseyi", "Segun", "EMP-INF-002", "INFOBIP"),
            ("scholastica.udoh@cxsystem.com", "Scholastica", "Udoh", "EMP-INF-003", "INFOBIP"),
            # EMAIL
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
                    is_active=True
                )
                db.add(user_obj)
                await db.flush()

                emp_obj = Employee(
                    user_id=user_obj.id,
                    employee_code=emp_code,
                    first_name=first_name,
                    last_name=last_name,
                    team_id=team_map[team_code].id,
                    hire_date=date(2025, 1, 1)
                )
                db.add(emp_obj)
                print(f"Added Employee: {first_name} {last_name} ({emp_code}) to {team_code}")
            else:
                # Update team_id if missing
                stmt_e = select(Employee).where(Employee.user_id == user_obj.id)
                res_e = await db.execute(stmt_e)
                emp_obj = res_e.scalar_one_or_none()
                if emp_obj and not emp_obj.team_id:
                    emp_obj.team_id = team_map[team_code].id

        # 6. Allocate configured leave policy balances for 2026
        from app.services.leave_service import allocate_leave_balances_for_all
        count, _ = await allocate_leave_balances_for_all(db, 2026)
        print(f"Allocated 2026 leave policy balances for {count} staff members.")

        await db.commit()
        print("Database seeding completed successfully.")

    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(seed())

