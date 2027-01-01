from datetime import date, timedelta
from decimal import Decimal
import secrets
from uuid import UUID
from unittest.mock import AsyncMock, patch
import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from app.core.database import AsyncSessionLocal
from app.core.security import get_password_hash
from app.main import app
from app.models.enums import ApplicationStatus, ApprovalStatus, DeferredLedgerStatus, QuarterlyComplianceStatus, UserRole
from app.models.models import (
    DeferredLeaveLedger,
    Employee,
    LeaveApplication,
    LeaveBalance,
    LeaveType,
    PublicHoliday,
    QuarterlyLeaveNotificationLog,
    User,
)
from app.services.leave_service import allocate_leave_balances_for_employee, process_approval_action, submit_leave_application
from app.services.quarterly_leave_service import (
    apply_annual_missed_leave_rule,
    calculate_quarterly_required_days,
    expire_unused_deferred_balances,
    send_quarterly_compliance_reminders,
    sync_employee_quarter_compliance,
)
from seed import seed_reference_data


@pytest.mark.asyncio
async def test_quarterly_compliance_calculation_multi_quarter_and_prorata():
    uid = secrets.token_hex(4)
    async with AsyncSessionLocal() as db:
        await seed_reference_data(db)
        annual_lt = (await db.execute(select(LeaveType).where(LeaveType.code == "ANNUAL"))).scalar_one()

        user = User(
            email=f"qtr_calc_{uid}@hbm.com",
            password_hash=get_password_hash("QtrPass#2026!"),
            role=UserRole.CALL_CENTER,
            is_active=True,
            must_change_password=False,
        )
        db.add(user)
        await db.flush()
        emp = Employee(
            user_id=user.id,
            employee_code=f"QC-{uid}",
            first_name="Quarter",
            last_name="Calc",
            hire_date=date(2026, 1, 1),
        )
        db.add(emp)
        await db.commit()
        user_id = user.id

        # Add a public holiday on 2026-04-01 (Wednesday) inside Q2
        hol = (await db.execute(select(PublicHoliday).where(PublicHoliday.holiday_date == date(2026, 4, 1)))).scalar_one_or_none()
        if not hol:
            db.add(PublicHoliday(name="Test Mid-Week Holiday", holiday_date=date(2026, 4, 1), is_published=True))
            await db.commit()

        # Approved leave spanning Q1 & Q2: 2026-03-30 (Mon) to 2026-04-02 (Thu)
        # Q1 working days: Mar 30 (Mon), Mar 31 (Tue) = 2 days
        # Q2 working days: Apr 1 (Holiday excluded!), Apr 2 (Thu) = 1 day
        app_approved = LeaveApplication(
            application_number=f"LV-QTR-{uid}-1",
            employee_id=emp.id,
            leave_type_id=annual_lt.id,
            start_date=date(2026, 3, 30),
            end_date=date(2026, 4, 2),
            total_days=Decimal("3.00"),
            reason="Spanning quarters",
            status=ApplicationStatus.ADMIN_APPROVED,
        )
        # Pending / future leave must NOT count
        app_pending = LeaveApplication(
            application_number=f"LV-QTR-{uid}-2",
            employee_id=emp.id,
            leave_type_id=annual_lt.id,
            start_date=date(2026, 1, 5),
            end_date=date(2026, 1, 9),
            total_days=Decimal("5.00"),
            reason="Still pending",
            status=ApplicationStatus.SUBMITTED,
        )
        db.add_all([app_approved, app_pending])
        await db.commit()

        q1 = await sync_employee_quarter_compliance(db, emp, 2026, 1, as_of_date=date(2026, 4, 15))
        q2 = await sync_employee_quarter_compliance(db, emp, 2026, 2, as_of_date=date(2026, 4, 15))
        assert float(q1.taken_days) == 2.0
        assert float(q1.remaining_days) == 3.0
        assert q1.status == QuarterlyComplianceStatus.NON_COMPLIANT
        assert float(q2.taken_days) == 1.0
        assert q2.status == QuarterlyComplianceStatus.IN_PROGRESS

        # Future approved leave after as_of_date must not count as already taken
        q2_early = await sync_employee_quarter_compliance(db, emp, 2026, 2, as_of_date=date(2026, 3, 31))
        assert float(q2_early.taken_days) == 0.0

        # Mid-quarter hire pro-rata check (hired 2026-08-17 in Q3 -> fewer than 5 days required)
        emp.hire_date = date(2026, 8, 17)
        prorata_req = await calculate_quarterly_required_days(db, emp, 2026, 3)
        assert Decimal("1.00") <= prorata_req < Decimal("5.00")

        # Annual missed-leave rule check: default retains normal entitlement + eligible carryover, no additional missed-leave entitlement
        default_rule = apply_annual_missed_leave_rule(
            Decimal("9.00"),
            Decimal("20.00"),
            eligible_carryover=Decimal("3.00"),
        )
        assert default_rule["rule"] == "no_additional_entitlement"
        assert default_rule["new_year_entitlement"] == Decimal("20.00")
        assert default_rule["missed_carryover_days"] == Decimal("0.00")
        assert default_rule["eligible_carryover_days"] == Decimal("3.00")
        assert default_rule["total_annual_leave"] == Decimal("23.00")

        # Configurable cap_carryover_5 mode check
        opt_a = apply_annual_missed_leave_rule(Decimal("9.00"), Decimal("20.00"), rule="cap_carryover_5")
        assert opt_a["new_year_entitlement"] == Decimal("20.00")
        assert opt_a["missed_carryover_days"] == Decimal("5.00")

        existing = await db.get(User, user_id)
        if existing:
            await db.delete(existing)
            await db.commit()


@pytest.mark.asyncio
async def test_deferral_workflow_next_quarter_ledger_expiry_and_rbac():
    uid = secrets.token_hex(4)
    emp_email = f"def_emp_{uid}@hbm.com"
    peer_email = f"def_peer_{uid}@hbm.com"
    admin_email = f"def_adm_{uid}@hbm.com"
    pw = "Deferral#2026!"

    target_year = date.today().year
    next_year = target_year + 1
    nov_1 = date(target_year, 11, 1)
    q4_mon = nov_1 + timedelta(days=(7 - nov_1.weekday()) % 7)
    q4_tue = q4_mon + timedelta(days=1)
    q4_next_mon = q4_mon + timedelta(days=7)
    q4_next_tue = q4_next_mon + timedelta(days=1)
    jan_4 = date(next_year, 1, 4)
    q1_mon = jan_4 + timedelta(days=(7 - jan_4.weekday()) % 7)
    q1_tue = q1_mon + timedelta(days=1)

    async with AsyncSessionLocal() as db:
        await seed_reference_data(db)
        annual_lt = (await db.execute(select(LeaveType).where(LeaveType.code == "ANNUAL"))).scalar_one()

        u_emp = User(email=emp_email, password_hash=get_password_hash(pw), role=UserRole.CALL_CENTER, is_active=True, must_change_password=False)
        u_peer = User(email=peer_email, password_hash=get_password_hash(pw), role=UserRole.CALL_CENTER, is_active=True, must_change_password=False)
        u_adm = User(email=admin_email, password_hash=get_password_hash(pw), role=UserRole.ADMIN, is_active=True, must_change_password=False)
        db.add_all([u_emp, u_peer, u_adm])
        await db.flush()

        emp = Employee(user_id=u_emp.id, employee_code=f"DE1-{uid}", first_name="Def", last_name="Emp", hire_date=date(target_year, 1, 1))
        peer = Employee(user_id=u_peer.id, employee_code=f"DE2-{uid}", first_name="Def", last_name="Peer", hire_date=date(target_year, 1, 1))
        adm = Employee(user_id=u_adm.id, employee_code=f"DEA-{uid}", first_name="Def", last_name="Admin", hire_date=date(target_year, 1, 1))
        db.add_all([emp, peer, adm])
        await db.commit()

        await allocate_leave_balances_for_employee(db, emp.id, target_year, u_adm.id)
        user_ids = [u_emp.id, u_peer.id, u_adm.id]
        emp_id = emp.id
        annual_id = annual_lt.id

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost:8000") as client:
            emp_tok = (await client.post("/api/v1/auth/login", data={"username": emp_email, "password": pw})).json()["access_token"]
            peer_tok = (await client.post("/api/v1/auth/login", data={"username": peer_email, "password": pw})).json()["access_token"]
            adm_tok = (await client.post("/api/v1/auth/login", data={"username": admin_email, "password": pw})).json()["access_token"]

            emp_h = {"Authorization": f"Bearer {emp_tok}"}
            peer_h = {"Authorization": f"Bearer {peer_tok}"}
            adm_h = {"Authorization": f"Bearer {adm_tok}"}

            # Reject Q3 deferral proposed in Q1 2027 (must be Q4 2026!)
            bad_def = await client.post(
                "/api/v1/quarterly-leave/deferrals",
                headers=emp_h,
                data={
                    "year": str(target_year),
                    "quarter": "3",
                    "days_requested": "2",
                    "reason": "Critical ops",
                    "unavoidable_circumstances": "Peak launch coverage",
                    "proposed_start_date": q1_mon.isoformat(),
                    "proposed_end_date": q1_tue.isoformat(),
                    "declaration_accepted": "true",
                },
            )
            assert bad_def.status_code == 400

            # Submit valid Q3 deferral proposed for Q4 target_year with PDF evidence
            pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"
            ok_def = await client.post(
                "/api/v1/quarterly-leave/deferrals",
                headers=emp_h,
                data={
                    "year": str(target_year),
                    "quarter": "3",
                    "days_requested": "2",
                    "reason": "Critical ops",
                    "unavoidable_circumstances": "Peak launch coverage required my presence.",
                    "proposed_start_date": q4_mon.isoformat(),
                    "proposed_end_date": q4_tue.isoformat(),
                    "declaration_accepted": "true",
                },
                files={"evidence": ("memo.pdf", pdf_bytes, "application/pdf")},
            )
            assert ok_def.status_code == 201
            def_id = ok_def.json()["id"]

            # Peer employee cannot download another employee's evidence
            peer_dl = await client.get(f"/api/v1/quarterly-leave/deferrals/{def_id}/evidence", headers=peer_h)
            assert peer_dl.status_code == 403
            own_dl = await client.get(f"/api/v1/quarterly-leave/deferrals/{def_id}/evidence", headers=emp_h)
            assert own_dl.status_code == 200

            # Admin approves deferral
            rev = await client.post(
                f"/api/v1/quarterly-leave/admin/deferrals/{def_id}/review",
                headers=adm_h,
                json={"action": "APPROVE", "comments": "Approved for Q4 use."},
            )
            assert rev.status_code == 200
            assert rev.json()["status"] == "APPROVED"

            status_res = await client.get(f"/api/v1/quarterly-leave/my-status?year={target_year}", headers=emp_h)
            assert status_res.status_code == 200
            ledgers = status_res.json()["deferred_ledgers"]
            assert len(ledgers) == 1
            ledger_id = ledgers[0]["id"]
            assert ledgers[0]["valid_quarter"] == 4
            assert ledgers[0]["remaining_days"] == 2.0

            # Applying deferred days outside Q4 target_year (e.g. Q1 next_year) must fail
            out_of_qtr = await client.post(
                "/api/v1/leave-applications",
                headers=emp_h,
                json={
                    "leave_type_id": str(annual_id),
                    "start_date": q1_mon.isoformat(),
                    "end_date": q1_tue.isoformat(),
                    "reason": "Wrong quarter",
                    "is_deferred_leave": True,
                    "deferred_ledger_id": ledger_id,
                },
            )
            assert out_of_qtr.status_code == 400

            # Applying 2 deferred days in Q4 target_year succeeds and does NOT deduct ordinary LeaveBalance
            in_qtr = await client.post(
                "/api/v1/leave-applications",
                headers=emp_h,
                json={
                    "leave_type_id": str(annual_id),
                    "start_date": q4_mon.isoformat(),
                    "end_date": q4_tue.isoformat(),
                    "reason": "Using Q3 deferred leave",
                    "is_deferred_leave": True,
                    "deferred_ledger_id": ledger_id,
                },
            )
            assert in_qtr.status_code == 201
            app_id = in_qtr.json()["id"]

            # Second use of the same 2 deferred days must fail (prevents duplicate usage)
            dup_use = await client.post(
                "/api/v1/leave-applications",
                headers=emp_h,
                json={
                    "leave_type_id": str(annual_id),
                    "start_date": q4_next_mon.isoformat(),
                    "end_date": q4_next_tue.isoformat(),
                    "reason": "Duplicate use attempt",
                    "is_deferred_leave": True,
                    "deferred_ledger_id": ledger_id,
                },
            )
            assert dup_use.status_code == 400

        # Verify ordinary annual balance was NOT touched and test expiry after Q2
        async with AsyncSessionLocal() as db:
            adm_user = (await db.execute(select(User).where(User.id == user_ids[2]).options(selectinload(User.employee)))).scalar_one()
            await process_approval_action(db, UUID(in_qtr.json()["id"]), adm_user, ApprovalStatus.APPROVED, "Stage 1 supervisor approval")
            await process_approval_action(db, UUID(in_qtr.json()["id"]), adm_user, ApprovalStatus.APPROVED, "Stage 2 admin final approval")
            bal = (await db.execute(select(LeaveBalance).where(LeaveBalance.employee_id == emp_id, LeaveBalance.leave_type_id == annual_id, LeaveBalance.year == target_year))).scalar_one()
            assert float(bal.used_days) == 0.0
            assert float(bal.pending_days) == 0.0

            ledger = await db.get(DeferredLeaveLedger, UUID(ledger_id))
            assert ledger.status == DeferredLedgerStatus.EXHAUSTED

            # Expiry test on an unused active ledger
            ledger.status = DeferredLedgerStatus.ACTIVE
            ledger.used_days = Decimal("0.00")
            ledger.expires_at = date(target_year, 6, 30)
            await db.commit()

            expired_count = await expire_unused_deferred_balances(db, as_of_date=date(target_year, 7, 1))
            assert expired_count >= 1
            await db.commit()
            await db.refresh(ledger)
            assert ledger.status == DeferredLedgerStatus.EXPIRED
            assert float(ledger.expired_days) == 2.0
    finally:
        async with AsyncSessionLocal() as db:
            for uid_del in user_ids:
                existing = await db.get(User, uid_del)
                if existing:
                    await db.delete(existing)
            await db.commit()


@pytest.mark.asyncio
async def test_quarterly_reminders_idempotent_and_retry_safe():
    uid = secrets.token_hex(4)
    email_ok = f"rem_ok_{uid}@hbm.com"
    email_fail = f"rem_fail_{uid}@hbm.com"
    async with AsyncSessionLocal() as db:
        u1 = User(email=email_ok, password_hash=get_password_hash("RemPass#2026!"), role=UserRole.CALL_CENTER, is_active=True, must_change_password=False)
        u2 = User(email=email_fail, password_hash=get_password_hash("RemPass#2026!"), role=UserRole.CALL_CENTER, is_active=True, must_change_password=False)
        db.add_all([u1, u2])
        await db.flush()
        e1 = Employee(user_id=u1.id, employee_code=f"R1-{uid}", first_name="Rem", last_name="One", hire_date=date(2026, 1, 1))
        e2 = Employee(user_id=u2.id, employee_code=f"R2-{uid}", first_name="Rem", last_name="Two", hire_date=date(2026, 1, 1))
        db.add_all([e1, e2])
        await db.commit()
        user_ids = [u1.id, u2.id]
        e1_id, e2_id = e1.id, e2.id

    try:
        async def selective_send(to_email, subject, body_text, body_html=None):
            return to_email != email_fail

        async with AsyncSessionLocal() as db:
            # First run on 14 days before Q1 end (2026-03-17): email_ok succeeds, email_fail fails
            with patch("app.services.quarterly_leave_service.send_email_async", side_effect=selective_send) as mock_send:
                res1 = await send_quarterly_compliance_reminders(db, as_of_date=date(2026, 3, 17), force_days_before_end=14)
                assert res1["sent"] >= 1
                assert res1["failed"] >= 1

            # Second run with all succeeding: email_ok must NOT be duplicated; email_fail IS retried
            with patch("app.services.quarterly_leave_service.send_email_async", new_callable=AsyncMock, return_value=True) as mock_retry:
                await send_quarterly_compliance_reminders(db, as_of_date=date(2026, 3, 17), force_days_before_end=14)
                retried_recipients = [c.args[0] for c in mock_retry.await_args_list]
                assert email_ok not in retried_recipients
                assert email_fail in retried_recipients

            log_ok = (await db.execute(select(QuarterlyLeaveNotificationLog).where(QuarterlyLeaveNotificationLog.employee_id == e1_id, QuarterlyLeaveNotificationLog.days_before_end == 14))).scalar_one()
            log_fail = (await db.execute(select(QuarterlyLeaveNotificationLog).where(QuarterlyLeaveNotificationLog.employee_id == e2_id, QuarterlyLeaveNotificationLog.days_before_end == 14))).scalar_one()
            assert log_ok.attempts == 1
            assert log_fail.attempts == 2
            assert log_fail.email_sent is True
    finally:
        async with AsyncSessionLocal() as db:
            for uid_del in user_ids:
                existing = await db.get(User, uid_del)
                if existing:
                    await db.delete(existing)
            await db.commit()
