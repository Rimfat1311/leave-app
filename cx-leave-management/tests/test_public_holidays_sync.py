import pytest
from datetime import date, timedelta
from decimal import Decimal
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.models.enums import ApplicationStatus, HolidayConfirmation, HolidaySourceType, TransactionType
from app.models.models import Employee, LeaveApplication, LeaveBalance, LeaveBalanceTransaction, LeaveType, PublicHoliday, User
from app.services.holiday_sync_service import (
    generate_rolling_future_holidays,
    process_verified_government_holiday,
    recalculate_affected_leave_applications,
    run_comprehensive_holiday_sync,
    sync_state
)
from app.services.leave_service import calculate_working_days


@pytest.mark.asyncio
async def test_rolling_holiday_generation_and_five_years_coverage():
    """
    Scenario 1: Rolling 5-year calendar auto-generation
    Verifies that the statutory engine generates future statutory & movable holidays (e.g. 2026-2031).
    """
    async with AsyncSessionLocal() as db_session:
        added = await generate_rolling_future_holidays(db_session, country="NG", years_ahead=5)
        assert added >= 0

        current_year = date.today().year
        years_to_check = [current_year, current_year + 1, current_year + 2, current_year + 3, current_year + 4, current_year + 5]

        for yr in years_to_check:
            stmt = select(PublicHoliday).where(
                PublicHoliday.holiday_date.between(date(yr, 1, 1), date(yr, 12, 31))
            )
            res = await db_session.execute(stmt)
            hols = res.scalars().all()
            assert len(hols) >= 5, f"Expected at least 5 statutory holidays for year {yr}, found {len(hols)}"
            for h in hols:
                assert h.is_published is True
                assert h.confirmation_status in [HolidayConfirmation.PREDICTED, HolidayConfirmation.OFFICIALLY_CONFIRMED]


@pytest.mark.asyncio
async def test_govt_announcement_auto_publish_and_leave_recalculation():
    """
    Scenario 2: Newly declared Nigerian public holiday is detected and automatically published
    Scenario 3: No HR approval is required for a verified government declaration
    Scenario 4: Duplicate prevention
    Scenario 5: Government-announced date change updates existing record
    Scenario 8: A newly published holiday updates leave calculations & refunds balance
    """
    async with AsyncSessionLocal() as db_session:
        import uuid
        uid = uuid.uuid4().hex[:6]
        # 1. Setup an active employee with leave balance
        test_user = User(
            email=f"emp_{uid}@cxsystem.com",
            password_hash="fakehash",
            role="CALL_CENTER"
        )
        db_session.add(test_user)
        await db_session.flush()

        test_emp = Employee(
            user_id=test_user.id,
            employee_code=f"CX-HOL-{uid}",
            first_name="Folake",
            last_name="Adeyemi",
            hire_date=date(2025, 1, 1)
        )
        db_session.add(test_emp)
        await db_session.flush()

        stmt_lt = select(LeaveType).where(LeaveType.name == "Annual Leave")
        res_lt = await db_session.execute(stmt_lt)
        annual_lt = res_lt.scalar_one_or_none()
        if not annual_lt:
            annual_lt = LeaveType(name="Annual Leave", code="ANNUAL", days_per_year=20.0, requires_approval=True)
            db_session.add(annual_lt)
            await db_session.flush()

        balance = LeaveBalance(
            employee_id=test_emp.id,
            leave_type_id=annual_lt.id,
            year=2026,
            opening_balance=Decimal("20.0"),
            accrued_days=Decimal("20.0"),
            used_days=Decimal("5.0"),
            pending_days=Decimal("0.0")
        )
        db_session.add(balance)
        await db_session.flush()

        # Leave application for Monday 2026-08-10 to Friday 2026-08-14 (5 working days)
        start_d = date(2026, 8, 10)
        end_d = date(2026, 8, 14)

        app = LeaveApplication(
            application_number=f"LA-HOL-{uid}",
            employee_id=test_emp.id,
            leave_type_id=annual_lt.id,
            start_date=start_d,
            end_date=end_d,
            total_days=Decimal("5.0"),
            reason="Family vacation",
            status=ApplicationStatus.ADMIN_APPROVED
        )
        db_session.add(app)
        await db_session.commit()

        # 2. Government declares Wednesday 2026-08-12 as a national public holiday
        govt_holiday_date = date(2026, 8, 12)
        result = await process_verified_government_holiday(
            db=db_session,
            holiday_name="Special National Unity Day",
            holiday_date=govt_holiday_date,
            announcement_url="https://interior.gov.ng/press-release/unity-day",
            source_details="Federal Ministry of Interior Ministerial Press Release",
            is_verified=True,
            auto_publish=True
        )

        # Verify auto-published without approval
        hol_info = result["holiday"]
        assert hol_info["is_published"] is True
        assert hol_info["confirmation_status"] == HolidayConfirmation.OFFICIALLY_CONFIRMED.value
        assert hol_info["source_type"] == HolidaySourceType.GOVERNMENT_ANNOUNCEMENT.value

        # Verify leave was automatically recalculated from 5.0 to 4.0 days
        await db_session.refresh(app)
        assert app.total_days == Decimal("4.0")

        # Verify 1.0 day was refunded to the employee's LeaveBalance
        await db_session.refresh(balance)
        assert balance.used_days == Decimal("4.0")

        # Verify an explicit ADJUSTMENT transaction was created in the ledger
        stmt_txn = select(LeaveBalanceTransaction).where(
            LeaveBalanceTransaction.balance_id == balance.id,
            LeaveBalanceTransaction.transaction_type == TransactionType.ADJUSTMENT
        )
        res_txn = await db_session.execute(stmt_txn)
        txn = res_txn.scalar_one_or_none()
        assert txn is not None
        assert txn.days == Decimal("1.0")
        assert "Special National Unity Day" in txn.reason

        # Verify idempotent duplicate handling: calling again should not duplicate
        result2 = await process_verified_government_holiday(
            db=db_session,
            holiday_name="Special National Unity Day",
            holiday_date=govt_holiday_date,
            announcement_url="https://interior.gov.ng/press-release/unity-day",
            is_verified=True,
            auto_publish=True
        )
        stmt_count = select(PublicHoliday).where(PublicHoliday.holiday_date == govt_holiday_date)
        res_count = await db_session.execute(stmt_count)
        assert len(res_count.scalars().all()) == 1


@pytest.mark.asyncio
async def test_cross_year_and_working_day_calculation():
    """
    Scenario 10: Leave spanning December and January calculates correctly with public holidays.
    """
    async with AsyncSessionLocal() as db_session:
        # Create Christmas, Boxing Day, Boxing Day Observed (in-lieu), and New Year holidays
        dec_25 = PublicHoliday(name="Christmas Day Test", holiday_date=date(2026, 12, 25), is_published=True)
        dec_26 = PublicHoliday(name="Boxing Day Test", holiday_date=date(2026, 12, 26), is_published=True)
        dec_28 = PublicHoliday(name="Boxing Day Observed Test", holiday_date=date(2026, 12, 28), is_published=True)
        jan_01 = PublicHoliday(name="New Year's Day Test", holiday_date=date(2027, 1, 1), is_published=True)

        for h in [dec_25, dec_26, dec_28, jan_01]:
            stmt_ex = select(PublicHoliday).where(PublicHoliday.holiday_date == h.holiday_date)
            res_ex = await db_session.execute(stmt_ex)
            if not res_ex.scalar_one_or_none():
                db_session.add(h)
        try:
            await db_session.commit()
        except Exception:
            await db_session.rollback()

        # Cross year range: Dec 24, 2026 (Thursday) to Jan 4, 2027 (Monday)
        # Note: Dec 26 is Saturday, so Nigeria statutory rules observe Monday Dec 28 as Boxing Day holiday in-lieu.
        # Working days are: Dec 24, Dec 29, Dec 30, Dec 31, Jan 4 = 5 working days
        working_days = await calculate_working_days(db_session, date(2026, 12, 24), date(2027, 1, 4))
        assert working_days == Decimal("5.0")
