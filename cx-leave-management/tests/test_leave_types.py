from datetime import date
import secrets
from unittest.mock import AsyncMock, patch
import httpx
import pytest
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.core.security import get_password_hash
from app.main import app
from app.models.enums import UserRole
from app.models.models import Employee, LeaveType, Notification, User
from app.services.leave_service import allocate_leave_balances_for_employee
from seed import seed_reference_data


@pytest.mark.asyncio
async def test_leave_types_api_returns_all_eight_seeded_categories():
    email = f"lt_user_{secrets.token_hex(4)}@cxsystem.com"
    pw = "LeaveType#2026!"

    async with AsyncSessionLocal() as db:
        await seed_reference_data(db)
        user = User(
            email=email,
            password_hash=get_password_hash(pw),
            role=UserRole.CALL_CENTER,
            is_active=True,
            must_change_password=False,
        )
        db.add(user)
        await db.flush()
        emp = Employee(
            user_id=user.id,
            employee_code=f"LT-{secrets.token_hex(3)}",
            first_name="Leave",
            last_name="Tester",
            hire_date=date(2026, 1, 1),
        )
        db.add(emp)
        await db.commit()
        user_id = user.id

        await allocate_leave_balances_for_employee(db, emp.id, 2026, user.id)
        await db.commit()

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost:8000") as client:
            login_res = await client.post("/api/v1/auth/login", data={"username": email, "password": pw})
            assert login_res.status_code == 200
            headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

            res = await client.get("/api/v1/leave-types", headers=headers)
            assert res.status_code == 200
            items = res.json()
            codes = {item["code"] for item in items}
            expected_codes = {
                "ANNUAL",
                "SICK",
                "CASUAL",
                "MATERNITY",
                "PATERNITY",
                "COMPASSIONATE",
                "STUDY",
                "UNPAID",
            }
            assert expected_codes.issubset(codes)
            assert len(items) >= 8

            # Verify leave application submission works with returned leave type and notifies approvers once
            annual_id = next(item["id"] for item in items if item["code"] == "ANNUAL")
            with patch("app.services.notification_service.send_email_async", new_callable=AsyncMock, return_value=True) as mock_send:
                app_res = await client.post(
                    "/api/v1/leave-applications",
                    headers=headers,
                    json={
                        "leave_type_id": annual_id,
                        "start_date": "2026-11-02",
                        "end_date": "2026-11-03",
                        "reason": "Scheduled annual rest",
                    },
                )
            assert app_res.status_code == 201
            assert mock_send.await_count >= 1
            sent_subjects = [call.args[1] for call in mock_send.await_args_list]
            assert all("[Leave Request]" in s for s in sent_subjects)

            async with AsyncSessionLocal() as db:
                admin_ids = (await db.execute(select(User.id).where(User.role == UserRole.ADMIN, User.is_active == True))).scalars().all()
                assert len(mock_send.await_args_list) == len(admin_ids)
                notifs = (await db.execute(select(Notification).where(Notification.notification_type == "LEAVE_SUBMITTED"))).scalars().all()
                assert len(notifs) >= len(admin_ids)

            # Verify seed_reference_data is idempotent and preserves existing records
            async with AsyncSessionLocal() as db:
                await seed_reference_data(db)
                await db.commit()
                count_after = len((await db.execute(select(LeaveType))).scalars().all())
                assert count_after == len(items)
    finally:
        async with AsyncSessionLocal() as db:
            existing = await db.get(User, user_id)
            if existing is not None:
                await db.delete(existing)
                await db.commit()
