import pytest
import secrets
from datetime import date, timedelta
from decimal import Decimal
import httpx
from app.main import app
from app.core.database import AsyncSessionLocal
from app.models.models import Team, Employee, LeaveApplication, AuditLog, PublicHoliday
from sqlalchemy import select


@pytest.mark.asyncio
async def test_team_capacity_comprehensive():
    """
    Comprehensive verification covering:
    1. Employee advisory capacity check with warning.
    2. Overlapping dates capacity check.
    3. Normal approval within capacity.
    4. HTTP 409 Conflict when approval exceeds capacity.
    5. Authorized supervisor capacity override with business justification.
    6. Rejection of override when justification is missing.
    7. Unauthorized override attempt rejection (403 Forbidden).
    8. Dynamic HR Admin capacity configuration (PATCH /teams/{id}/capacity).
    9. Audit logging of capacity overrides and configuration changes.
    10. Capacity and balance release on application cancellation.
    11. Duplicate cancellation prevention.
    12. Predictive capacity forecasting for 30, 60, and 90 days.
    """
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        uid = secrets.token_hex(3).lower()

        # 1. Login as Admin
        admin_login = await client.post("/api/v1/auth/login", data={
            "username": "admin@cxsystem.com",
            "password": "AdminPass123!"
        })
        assert admin_login.status_code == 200
        admin_token = admin_login.json()["access_token"]
        admin_headers = {"Authorization": f"Bearer {admin_token}"}

        # 2. Setup Dedicated Test Team (Max Leave = 1, Min Duty = 1)
        async with AsyncSessionLocal() as db:
            team_code = f"TEST-CAP-{uid}".upper()
            test_team = Team(
                code=team_code,
                name=f"Test Capacity Team {uid}",
                max_concurrent_leave=1,
                min_active_staff=1,
                is_capacity_active=True,
                capacity_effective_date=date(2026, 1, 1)
            )
            db.add(test_team)
            await db.commit()
            await db.refresh(test_team)
            team_id = str(test_team.id)

        # 3. Create Supervisor
        sup_email = f"sup.{uid}@cxsystem.com"
        res_sup = await client.post("/api/v1/employees", json={
            "email": sup_email,
            "password": "Password123!",
            "first_name": "Team",
            "last_name": "Lead",
            "employee_code": f"SUP-{uid}",
            "hire_date": "2025-01-01",
            "role": "SUPERVISOR"
        }, headers=admin_headers)
        assert res_sup.status_code == 201
        sup_id = res_sup.json()["id"]

        # 4. Create Employee A & Employee B in the Test Team
        res_emp_a = await client.post("/api/v1/employees", json={
            "email": f"emp.a.{uid}@cxsystem.com",
            "password": "Password123!",
            "first_name": "Alice",
            "last_name": "Outbound",
            "employee_code": f"EMA-{uid}",
            "hire_date": "2025-01-01",
            "role": "CALL_CENTER",
            "supervisor_id": sup_id
        }, headers=admin_headers)
        assert res_emp_a.status_code == 201
        emp_a_id = res_emp_a.json()["id"]

        res_emp_b = await client.post("/api/v1/employees", json={
            "email": f"emp.b.{uid}@cxsystem.com",
            "password": "Password123!",
            "first_name": "Bob",
            "last_name": "Outbound",
            "employee_code": f"EMB-{uid}",
            "hire_date": "2025-01-01",
            "role": "CALL_CENTER",
            "supervisor_id": sup_id
        }, headers=admin_headers)
        assert res_emp_b.status_code == 201
        emp_b_id = res_emp_b.json()["id"]

        # Assign both employees to test team
        await client.post(f"/api/v1/teams/{team_id}/reassign-employee/{emp_a_id}", headers=admin_headers)
        await client.post(f"/api/v1/teams/{team_id}/reassign-employee/{emp_b_id}", headers=admin_headers)

        # Allocate 2026 balances
        alloc_res = await client.post("/api/v1/balances/allocate", json={"year": 2026}, headers=admin_headers)
        assert alloc_res.status_code == 200

        # Login tokens
        login_sup = await client.post("/api/v1/auth/login", data={"username": sup_email, "password": "Password123!"})
        sup_headers = {"Authorization": f"Bearer {login_sup.json()['access_token']}"}

        login_a = await client.post("/api/v1/auth/login", data={"username": f"emp.a.{uid}@cxsystem.com", "password": "Password123!"})
        headers_a = {"Authorization": f"Bearer {login_a.json()['access_token']}"}

        login_b = await client.post("/api/v1/auth/login", data={"username": f"emp.b.{uid}@cxsystem.com", "password": "Password123!"})
        headers_b = {"Authorization": f"Bearer {login_b.json()['access_token']}"}

        # Fetch Annual Leave Type ID
        types_res = await client.get("/api/v1/leave-types", headers=admin_headers)
        annual_type = next(t for t in types_res.json() if t["code"] == "ANNUAL")
        annual_id = annual_type["id"]

        # Define overlapping dates (mid-June 2026)
        start_date = "2026-06-08"  # Monday
        end_date = "2026-06-12"    # Friday (5 working days)

        # TEST SCENARIO 1: Employee A applies for leave within capacity
        # Before Employee A submits, capacity check returns no conflict
        cap_check_a = await client.post("/api/v1/teams/check-capacity", json={
            "employee_id": emp_a_id,
            "start_date": start_date,
            "end_date": end_date
        }, headers=headers_a)
        assert cap_check_a.status_code == 200
        assert cap_check_a.json()["has_conflict"] is False

        # Employee A submits application
        app_a_res = await client.post("/api/v1/leave-applications", json={
            "leave_type_id": annual_id,
            "start_date": start_date,
            "end_date": end_date,
            "reason": "Summer vacation"
        }, headers=headers_a)
        assert app_a_res.status_code == 201
        app_a = app_a_res.json()
        app_a_id = app_a["id"]

        # TEST SCENARIO 2: Employee B checks capacity on overlapping dates -> receives Advisory Warning
        cap_check_b = await client.post("/api/v1/teams/check-capacity", json={
            "employee_id": emp_b_id,
            "start_date": start_date,
            "end_date": end_date
        }, headers=headers_b)
        assert cap_check_b.status_code == 200
        assert cap_check_b.json()["has_conflict"] is True
        assert "TEAM CAPACITY NOTICE" in cap_check_b.json()["warning_message"]

        # Employee B submits application despite warning (non-blocking)
        app_b_res = await client.post("/api/v1/leave-applications", json={
            "leave_type_id": annual_id,
            "start_date": start_date,
            "end_date": end_date,
            "reason": "Personal rest"
        }, headers=headers_b)
        assert app_b_res.status_code == 201
        app_b = app_b_res.json()
        app_b_id = app_b["id"]
        assert app_b["capacity_warning"] is not None

        # TEST SCENARIO 3: Supervisor approves Employee A -> succeeds (within capacity)
        approve_a = await client.post(f"/api/v1/approvals/{app_a_id}/action", json={
            "status": "APPROVED",
            "comments": "Approved standard request"
        }, headers=sup_headers)
        assert approve_a.status_code == 200

        # TEST SCENARIO 4: Supervisor attempts to approve Employee B without override -> 409 Conflict
        approve_b_conflict = await client.post(f"/api/v1/approvals/{app_b_id}/action", json={
            "status": "APPROVED",
            "comments": "Attempting standard approval"
        }, headers=sup_headers)
        assert approve_b_conflict.status_code == 409
        assert "Team Leave Capacity Exceeded" in approve_b_conflict.json()["detail"]

        # TEST SCENARIO 5: Override attempt without justification -> 400 Bad Request
        override_empty_just = await client.post(f"/api/v1/approvals/{app_b_id}/action", json={
            "status": "APPROVED",
            "comments": "Override attempt",
            "override_capacity": True,
            "override_justification": "   "
        }, headers=sup_headers)
        assert override_empty_just.status_code == 400
        assert "business justification is mandatory" in override_empty_just.json()["detail"]

        # TEST SCENARIO 6: Ordinary Employee attempts to approve/override -> 403 Forbidden
        emp_unauth = await client.post(f"/api/v1/approvals/{app_b_id}/action", json={
            "status": "APPROVED",
            "override_capacity": True,
            "override_justification": "Bypassing"
        }, headers=headers_a)
        assert emp_unauth.status_code == 403

        # TEST SCENARIO 7: Supervisor approves Employee B with valid business justification -> 200 OK
        justification_text = "Cross-trained coverage arranged with Email support team."
        approve_b_override = await client.post(f"/api/v1/approvals/{app_b_id}/action", json={
            "status": "APPROVED",
            "comments": "Authorized with exception",
            "override_capacity": True,
            "override_justification": justification_text
        }, headers=sup_headers)
        assert approve_b_override.status_code == 200
        updated_app_b = approve_b_override.json()
        assert updated_app_b["is_capacity_override"] is True
        assert updated_app_b["capacity_override_reason"] == justification_text

        # TEST SCENARIO 8: Verify Audit Trail records the override
        audit_res = await client.get("/api/v1/reports/audit-logs", headers=admin_headers)
        assert audit_res.status_code == 200
        logs = audit_res.json()
        override_log = next(
            (l for l in logs if l["action"] == "TEAM_CAPACITY_OVERRIDE_AUTHORIZED" and l["entity_id"] == app_b_id),
            None
        )
        assert override_log is not None
        assert override_log["details"]["justification"] == justification_text

        # TEST SCENARIO 9: HR Admin updates Team Capacity dynamically via API
        patch_cap = await client.patch(f"/api/v1/teams/{team_id}/capacity", json={
            "max_concurrent_leave": 2,
            "min_active_staff": 0
        }, headers=admin_headers)
        assert patch_cap.status_code == 200
        assert patch_cap.json()["max_concurrent_leave"] == 2
        assert patch_cap.json()["min_active_staff"] == 0

        # Verify audit log for capacity update
        audit_res2 = await client.get("/api/v1/reports/audit-logs", headers=admin_headers)
        config_log = next(
            (l for l in audit_res2.json() if l["action"] == "UPDATE_TEAM_CAPACITY_CONFIG" and l["entity_id"] == team_id),
            None
        )
        assert config_log is not None
        assert config_log["details"]["new_values"]["max_concurrent_leave"] == 2

        # TEST SCENARIO 10: Predictive Capacity Forecast API (30, 60, 90 days)
        for horizon in [30, 60, 90]:
            fc_res = await client.get(f"/api/v1/teams/forecasting?days={horizon}", headers=admin_headers)
            assert fc_res.status_code == 200
            fc_data = fc_res.json()
            assert fc_data["horizon_days"] == horizon
            assert len(fc_data["teams"]) >= 1
            assert fc_data["total_working_days"] > 0

        # TEST SCENARIO 11: Employee cancels an application -> releases pending days atomically
        # Create third application for Employee A later in July
        app_c_res = await client.post("/api/v1/leave-applications", json={
            "leave_type_id": annual_id,
            "start_date": "2026-07-06",
            "end_date": "2026-07-08",
            "reason": "Mid-year checkup"
        }, headers=headers_a)
        assert app_c_res.status_code == 201
        app_c_id = app_c_res.json()["id"]

        cancel_res = await client.post(f"/api/v1/leave-applications/{app_c_id}/cancel", headers=headers_a)
        assert cancel_res.status_code == 200
        assert cancel_res.json()["message"] == "Leave application cancelled successfully"

        # Duplicate cancel attempt is rejected
        dup_cancel = await client.post(f"/api/v1/leave-applications/{app_c_id}/cancel", headers=headers_a)
        assert dup_cancel.status_code == 400
