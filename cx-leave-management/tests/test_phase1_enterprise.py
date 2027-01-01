import asyncio
import secrets
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import AsyncMock, patch
import uuid
import httpx
import pytest
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.core.security import get_password_hash, hash_reset_token
from app.main import app
from app.models.enums import ApplicationStatus, ApprovalStatus, UserRole
from app.models.models import (
    Employee,
    LeaveApplication,
    LeaveBalance,
    LeaveType,
    Notification,
    PasswordResetToken,
    Team,
    User,
)
from app.services.leave_service import process_approval_action
from app.services.notification_service import send_upcoming_leave_reminders


def _future_monday(weeks_ahead: int = 10) -> date:
    today = date.today()
    days_until_mon = (7 - today.weekday()) % 7 or 7
    return today + timedelta(days=days_until_mon + (weeks_ahead - 1) * 7)


@pytest.mark.asyncio
async def test_concurrent_approvals_and_withdraw_and_decision_emails():
    uid = secrets.token_hex(4)
    sent_emails: list[tuple[str, str, str | None]] = []

    async def fake_send_email(to_email: str, subject: str, body_text: str, body_html: str | None = None, **_kwargs):
        sent_emails.append((to_email, subject, body_html))
        return True

    async with AsyncSessionLocal() as db:
        team = Team(
            name=f"Concurrent Team {uid}",
            code=f"CT-{uid}".upper(),
            max_concurrent_leave=2,
            min_active_staff=0,
            is_capacity_active=True,
            capacity_effective_date=date(2024, 1, 1),
        )
        db.add(team)
        await db.flush()

        sup_user = User(
            email=f"sup.conc.{uid}@cxsystem.com",
            password_hash=get_password_hash("StrongPass#123"),
            role=UserRole.SUPERVISOR,
            is_active=True,
        )
        emp_user = User(
            email=f"emp.conc.{uid}@cxsystem.com",
            password_hash=get_password_hash("StrongPass#123"),
            role=UserRole.CALL_CENTER,
            is_active=True,
        )
        adm_user = User(
            email=f"adm.conc.{uid}@cxsystem.com",
            password_hash=get_password_hash("StrongPass#123"),
            role=UserRole.ADMIN,
            is_active=True,
        )
        db.add_all([sup_user, emp_user, adm_user])
        await db.flush()

        sup_emp = Employee(
            user_id=sup_user.id,
            employee_code=f"CSUP-{uid}",
            first_name="Sup",
            last_name="Conc",
            team_id=team.id,
            hire_date=date(2024, 1, 1),
        )
        adm_emp = Employee(
            user_id=adm_user.id,
            employee_code=f"CADM-{uid}",
            first_name="Admin",
            last_name="Conc",
            team_id=team.id,
            hire_date=date(2024, 1, 1),
        )
        db.add_all([sup_emp, adm_emp])
        await db.flush()

        emp = Employee(
            user_id=emp_user.id,
            employee_code=f"CEMP-{uid}",
            first_name="Agent",
            last_name="Conc",
            team_id=team.id,
            supervisor_id=sup_emp.id,
            hire_date=date(2024, 1, 1),
        )
        db.add(emp)
        await db.flush()

        annual_type = (await db.execute(select(LeaveType).where(LeaveType.code == "ANNUAL"))).scalar_one()
        start_d = _future_monday(12)
        end_d = start_d + timedelta(days=1)
        bal = LeaveBalance(
            employee_id=emp.id,
            leave_type_id=annual_type.id,
            year=start_d.year,
            opening_balance=Decimal("20.00"),
            accrued_days=Decimal("0.00"),
            used_days=Decimal("0.00"),
            pending_days=Decimal("0.00"),
            carry_forward_days=Decimal("0.00"),
        )
        db.add(bal)
        await db.commit()

        emp_email = emp_user.email
        sup_email = sup_user.email
        adm_email = adm_user.email
        emp_id = emp.id
        bal_id = bal.id
        team_id = team.id
        user_ids = [sup_user.id, emp_user.id, adm_user.id]

    try:
        with patch("app.services.notification_service.send_email_async", side_effect=fake_send_email):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                emp_tok = (
                    await client.post("/api/v1/auth/login", data={"username": emp_email, "password": "StrongPass#123"})
                ).json()["access_token"]
                sup_tok = (
                    await client.post("/api/v1/auth/login", data={"username": sup_email, "password": "StrongPass#123"})
                ).json()["access_token"]
                adm_tok = (
                    await client.post("/api/v1/auth/login", data={"username": adm_email, "password": "StrongPass#123"})
                ).json()["access_token"]

                emp_h = {"Authorization": f"Bearer {emp_tok}"}
                sup_h = {"Authorization": f"Bearer {sup_tok}"}
                adm_h = {"Authorization": f"Bearer {adm_tok}"}

                # Negative adjustment rejected
                neg_adj = await client.post(
                    "/api/v1/balances/adjust",
                    json={
                        "employee_id": str(emp_id),
                        "leave_type_id": str(annual_type.id),
                        "year": start_d.year,
                        "days": -50,
                        "reason": "Too negative",
                    },
                    headers=adm_h,
                )
                assert neg_adj.status_code == 400

                # Concurrent identical submissions: only 1 can succeed (409 conflict on overlap)
                sub1, sub2 = await asyncio.gather(
                    client.post(
                        "/api/v1/leave-applications",
                        json={
                            "leave_type_id": str(annual_type.id),
                            "start_date": start_d.isoformat(),
                            "end_date": end_d.isoformat(),
                            "reason": "Concurrent req 1",
                        },
                        headers=emp_h,
                    ),
                    client.post(
                        "/api/v1/leave-applications",
                        json={
                            "leave_type_id": str(annual_type.id),
                            "start_date": start_d.isoformat(),
                            "end_date": end_d.isoformat(),
                            "reason": "Concurrent req 2",
                        },
                        headers=emp_h,
                    ),
                )
                statuses = sorted([sub1.status_code, sub2.status_code])
                assert statuses[0] in (201, 409)
                assert 201 in statuses
                app_id = (sub1 if sub1.status_code == 201 else sub2).json()["id"]

                # Concurrent Stage 1 supervisor approvals: strictly 1 succeeds, 1 rejected
                r1, r2 = await asyncio.gather(
                    client.post(
                        f"/api/v1/approvals/{app_id}/action",
                        json={"status": "APPROVED", "comments": "Sup OK 1"},
                        headers=sup_h,
                    ),
                    client.post(
                        f"/api/v1/approvals/{app_id}/action",
                        json={"status": "APPROVED", "comments": "Sup OK 2"},
                        headers=sup_h,
                    ),
                )
                sup_codes = sorted([r1.status_code, r2.status_code])
                assert sup_codes[0] == 200 and sup_codes[1] in (400, 403, 409)

                # Supervisor forwarding emailed employee & HR admin
                assert any(e[0] == emp_email and "Forwarded" in e[1] for e in sent_emails)
                assert any("[HR Action Required]" in e[1] for e in sent_emails)

                # Concurrent Stage 2 Admin final approvals: strictly 1 succeeds, balance deducted once
                a1, a2 = await asyncio.gather(
                    client.post(
                        f"/api/v1/approvals/{app_id}/action",
                        json={"status": "APPROVED", "comments": "Final HR OK 1"},
                        headers=adm_h,
                    ),
                    client.post(
                        f"/api/v1/approvals/{app_id}/action",
                        json={"status": "APPROVED", "comments": "Final HR OK 2"},
                        headers=adm_h,
                    ),
                )
                adm_codes = sorted([a1.status_code, a2.status_code])
                assert adm_codes[0] == 200 and adm_codes[1] in (400, 409)

                # Final approval email includes HTML + decision maker + dates
                final_mails = [e for e in sent_emails if e[0] == emp_email and "Approved" in e[1] and "Forwarded" not in e[1]]
                assert len(final_mails) == 1
                assert final_mails[0][2] and "Admin Conc" in final_mails[0][2]

                # Second application -> withdraw cleanly -> releases pending days
                later_s = start_d + timedelta(days=14)
                later_e = later_s + timedelta(days=1)
                sub_w = await client.post(
                    "/api/v1/leave-applications",
                    json={
                        "leave_type_id": str(annual_type.id),
                        "start_date": later_s.isoformat(),
                        "end_date": later_e.isoformat(),
                        "reason": "Will withdraw",
                    },
                    headers=emp_h,
                )
                assert sub_w.status_code == 201
                w_id = sub_w.json()["id"]
                w_res = await client.post(f"/api/v1/leave-applications/{w_id}/withdraw", headers=emp_h)
                assert w_res.status_code == 200

        async with AsyncSessionLocal() as db:
            bal_row = await db.get(LeaveBalance, bal_id)
            assert float(bal_row.used_days) == 2.0
            assert float(bal_row.pending_days) == 0.0

            # Even if SMTP/Gmail fails during approval, leave approval MUST NOT be rolled back
            fail_start = start_d + timedelta(days=21)
            fail_app = LeaveApplication(
                application_number=f"LV-FAIL-{uid}",
                employee_id=emp_id,
                leave_type_id=annual_type.id,
                start_date=fail_start,
                end_date=fail_start,
                total_days=Decimal("1.00"),
                reason="Mail failure resilience test",
                status=ApplicationStatus.SUBMITTED,
            )
            bal_row.pending_days = Decimal("1.00")
            db.add(fail_app)
            await db.commit()

            with patch("app.services.notification_service.send_email_async", side_effect=RuntimeError("SMTP Down")):
                adm_u = await db.get(User, user_ids[2])
                rejected = await process_approval_action(
                    db, fail_app.id, adm_u, ApprovalStatus.REJECTED, "Coverage constraint"
                )
                assert rejected.status == ApplicationStatus.REJECTED
                assert rejected.rejection_reason == "Coverage constraint"

            # Upcoming leave reminder idempotency
            sent_emails.clear()
            app_approved = await db.get(LeaveApplication, uuid.UUID(app_id))
            app_approved.start_date = date.today() + timedelta(days=1)
            app_approved.end_date = date.today() + timedelta(days=2)
            await db.commit()

            with patch("app.services.notification_service.send_email_async", side_effect=fake_send_email):
                r_first = await send_upcoming_leave_reminders(db, days_ahead=2)
                r_second = await send_upcoming_leave_reminders(db, days_ahead=2)
                assert r_first["sent"] >= 1
                assert r_second["sent"] == 0
    finally:
        async with AsyncSessionLocal() as db:
            for uid_row in user_ids:
                u = await db.get(User, uid_row)
                if u:
                    await db.delete(u)
            t = await db.get(Team, team_id)
            if t:
                await db.delete(t)
            await db.commit()


@pytest.mark.asyncio
async def test_forgot_and_reset_password_flow_and_session_invalidation():
    uid = secrets.token_hex(4)
    email = f"recover.{uid}@cxsystem.com"
    old_pw = "OldStrongPass#123"
    new_pw = "NewStrongPass#456"
    captured_reset_urls: list[str] = []

    async def fake_reset_mail(recipient_email: str, full_name: str, reset_url: str, expires_minutes: int = 30):
        captured_reset_urls.append(reset_url)
        return True

    async with AsyncSessionLocal() as db:
        u = User(
            email=email,
            password_hash=get_password_hash(old_pw),
            role=UserRole.CALL_CENTER,
            is_active=True,
            must_change_password=False,
        )
        db.add(u)
        await db.commit()
        user_id = u.id

    try:
        with patch("app.services.notification_service.send_password_reset_email", side_effect=fake_reset_mail):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                # Login to obtain existing active session
                login_res = await client.post("/api/v1/auth/login", data={"username": email, "password": old_pw})
                assert login_res.status_code == 200
                old_access = login_res.json()["access_token"]
                old_refresh = login_res.json()["refresh_token"]

                # Non-existent account returns identical generic message without leaking
                ghost_res = await client.post("/api/v1/auth/forgot-password", json={"email": f"nobody.{uid}@cxsystem.com"})
                real_res = await client.post("/api/v1/auth/forgot-password", json={"email": email})
                assert ghost_res.status_code == 200 and real_res.status_code == 200
                assert ghost_res.json()["message"] == real_res.json()["message"]
                assert len(captured_reset_urls) == 1

                raw_token = captured_reset_urls[0].split("token=")[-1]

                # Raw token must NOT be stored in plaintext
                async with AsyncSessionLocal() as db:
                    rows = (
                        await db.execute(select(PasswordResetToken).where(PasswordResetToken.user_id == user_id))
                    ).scalars().all()
                    assert len(rows) == 1
                    assert rows[0].token_hash != raw_token
                    assert rows[0].token_hash == hash_reset_token(raw_token)

                # Validate endpoint succeeds
                val_res = await client.get("/api/v1/auth/reset-password/validate", params={"token": raw_token})
                assert val_res.status_code == 200
                assert val_res.json()["valid"] is True

                # Reset password -> succeeds & revokes old JWT/refresh tokens
                reset_res = await client.post(
                    "/api/v1/auth/reset-password",
                    json={"token": raw_token, "new_password": new_pw},
                )
                assert reset_res.status_code == 200

                # Reusing the same reset token fails
                reuse_res = await client.post(
                    "/api/v1/auth/reset-password",
                    json={"token": raw_token, "new_password": "AnotherStrongPass#789"},
                )
                assert reuse_res.status_code == 400

                # Previous access token & refresh token are invalidated
                old_me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old_access}"})
                assert old_me.status_code == 401
                old_ref = await client.post("/api/v1/auth/refresh-token", json={"refresh_token": old_refresh})
                assert old_ref.status_code == 401

                # New password logs in cleanly
                new_login = await client.post("/api/v1/auth/login", data={"username": email, "password": new_pw})
                assert new_login.status_code == 200

                # Expired token is rejected
                async with AsyncSessionLocal() as db:
                    exp_raw = secrets.token_urlsafe(32)
                    db.add(
                        PasswordResetToken(
                            user_id=user_id,
                            token_hash=hash_reset_token(exp_raw),
                            expires_at=datetime.now(timezone.utc) - timedelta(minutes=5),
                        )
                    )
                    await db.commit()

                exp_val = await client.get("/api/v1/auth/reset-password/validate", params={"token": exp_raw})
                assert exp_val.status_code == 400
                exp_reset = await client.post(
                    "/api/v1/auth/reset-password",
                    json={"token": exp_raw, "new_password": "ExpiredTryPass#999"},
                )
                assert exp_reset.status_code == 400
    finally:
        async with AsyncSessionLocal() as db:
            u = await db.get(User, user_id)
            if u:
                await db.delete(u)
            await db.commit()
