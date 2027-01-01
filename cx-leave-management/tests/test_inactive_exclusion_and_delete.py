import secrets
import uuid
from datetime import date, timedelta
import httpx
import pytest
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.main import app
from app.models.models import AuditLog, Employee, Team, User


def _next_monday(offset_weeks: int = 3) -> date:
    today = date.today()
    days_until_monday = (7 - today.weekday()) % 7 or 7
    return today + timedelta(days=days_until_monday + (offset_weeks - 1) * 7)


@pytest.mark.asyncio
async def test_inactive_staff_excluded_from_capacity_and_teams():
    """
    Verifies that deactivating an employee automatically excludes them (and their leaves)
    from GET /teams, GET /teams/{id}, GET /teams/operational-coverage,
    GET /teams/forecasting, and POST /teams/check-capacity, while reactivating restores them.
    """
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        uid = secrets.token_hex(3).lower()

        admin_login = await client.post("/api/v1/auth/login", data={
            "username": "admin@cxsystem.com",
            "password": "AdminPass123!"
        })
        assert admin_login.status_code == 200
        admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

        # Create a dedicated team with max_concurrent_leave=1, min_active_staff=1
        async with AsyncSessionLocal() as db:
            team = Team(
                code=f"INACT-{uid}".upper(),
                name=f"Inactive Check Team {uid}",
                max_concurrent_leave=1,
                min_active_staff=1,
                is_capacity_active=True,
                capacity_effective_date=date(2025, 1, 1),
            )
            db.add(team)
            await db.commit()
            await db.refresh(team)
            team_id = str(team.id)

        # Create two team members directly assigned to this team
        emp1_res = await client.post("/api/v1/employees", json={
            "email": f"active1.{uid}@cxsystem.com",
            "password": "Password123!",
            "first_name": "Active",
            "last_name": "One",
            "employee_code": f"AC1-{uid}",
            "hire_date": "2025-01-01",
            "role": "CALL_CENTER",
            "team_id": team_id,
        }, headers=admin_headers)
        assert emp1_res.status_code == 201
        emp1_id = emp1_res.json()["id"]

        emp2_res = await client.post("/api/v1/employees", json={
            "email": f"active2.{uid}@cxsystem.com",
            "password": "Password123!",
            "first_name": "Departing",
            "last_name": "Two",
            "employee_code": f"AC2-{uid}",
            "hire_date": "2025-01-01",
            "role": "CALL_CENTER",
            "team_id": team_id,
        }, headers=admin_headers)
        assert emp2_res.status_code == 201
        emp2_id = emp2_res.json()["id"]

        # Employee 2 submits a leave request within the 30-day forecast horizon
        start_d = _next_monday(2)
        end_d = start_d + timedelta(days=2)

        # Allocate balances for both current year and start_d's year (handles Dec -> Jan rollover)
        for target_year in {date.today().year, start_d.year}:
            alloc_res = await client.post("/api/v1/balances/allocate", json={"year": target_year}, headers=admin_headers)
            assert alloc_res.status_code == 200

        login2 = await client.post("/api/v1/auth/login", data={
            "username": f"active2.{uid}@cxsystem.com",
            "password": "Password123!"
        })
        assert login2.status_code == 200
        headers2 = {"Authorization": f"Bearer {login2.json()['access_token']}"}

        types_res = await client.get("/api/v1/leave-types", headers=admin_headers)
        annual_id = next(t["id"] for t in types_res.json() if t["code"] == "ANNUAL")

        sub2 = await client.post("/api/v1/leave-applications", json={
            "leave_type_id": annual_id,
            "start_date": start_d.isoformat(),
            "end_date": end_d.isoformat(),
            "reason": "Upcoming leave before exit"
        }, headers=headers2)
        assert sub2.status_code == 201

        # Verify both are currently counted (member_count == 2) & emp1 sees conflict on same dates
        t_before = await client.get(f"/api/v1/teams/{team_id}", headers=admin_headers)
        assert t_before.status_code == 200
        assert t_before.json()["member_count"] == 2

        cap_before = await client.post("/api/v1/teams/check-capacity", json={
            "employee_id": emp1_id,
            "start_date": start_d.isoformat(),
            "end_date": end_d.isoformat(),
        }, headers=admin_headers)
        assert cap_before.status_code == 200
        assert cap_before.json()["total_members"] == 2
        assert cap_before.json()["has_conflict"] is True

        # Now Deactivate Employee 2
        toggle_res = await client.patch(f"/api/v1/employees/{emp2_id}/toggle-status", headers=admin_headers)
        assert toggle_res.status_code == 200

        # 1. GET /teams & GET /teams/{id} immediately show only 1 active member
        t_after = await client.get(f"/api/v1/teams/{team_id}", headers=admin_headers)
        assert t_after.status_code == 200
        assert t_after.json()["member_count"] == 1
        assert [m["id"] for m in t_after.json()["members"]] == [emp1_id]

        # 2. Operational coverage reflects total_members == 1
        cov_res = await client.get("/api/v1/teams/operational-coverage", headers=admin_headers)
        assert cov_res.status_code == 200
        team_cov = next(c for c in cov_res.json() if c["team_id"] == team_id)
        assert team_cov["total_members"] == 1
        assert team_cov["available_today"] == 1

        # 3. Forecasting ignores Employee 2 and their leave
        fc_res = await client.get("/api/v1/teams/forecasting?days=30", headers=admin_headers)
        assert fc_res.status_code == 200
        team_fc = next(t for t in fc_res.json()["teams"] if t["team_id"] == team_id)
        assert team_fc["total_members"] == 1
        assert team_fc["total_breach_days"] == 0

        # 4. Employee 1 capacity check shows 1 member & no conflict from deactivated staff
        # (adjust min_active_staff=0 first so 1-person team taking leave isn't min-duty blocked)
        await client.patch(f"/api/v1/teams/{team_id}/capacity", json={"min_active_staff": 0}, headers=admin_headers)
        cap_after = await client.post("/api/v1/teams/check-capacity", json={
            "employee_id": emp1_id,
            "start_date": start_d.isoformat(),
            "end_date": end_d.isoformat(),
        }, headers=admin_headers)
        assert cap_after.status_code == 200
        assert cap_after.json()["total_members"] == 1
        assert cap_after.json()["has_conflict"] is False

        # Reactivate Employee 2 -> restored back to 2 members
        reactivate_res = await client.patch(f"/api/v1/employees/{emp2_id}/toggle-status", headers=admin_headers)
        assert reactivate_res.status_code == 200
        t_restored = await client.get(f"/api/v1/teams/{team_id}", headers=admin_headers)
        assert t_restored.json()["member_count"] == 2


@pytest.mark.asyncio
async def test_admin_permanent_delete_employee_guards_and_cleanup():
    """
    Verifies Admin DELETE /api/v1/employees/{id}:
    1. Non-admin gets 403 Forbidden.
    2. Self-delete of own Admin account gets 400 Bad Request.
    3. Fresh employee with no leave history deletes directly (200 OK) + audit log written.
    4. Employee with leave history returns 409 Conflict unless force=true is passed.
    5. With force=true, employee, user, balances, applications, notifications are removed + audit log written.
    """
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        uid = secrets.token_hex(3).lower()

        admin_login = await client.post("/api/v1/auth/login", data={
            "username": "admin@cxsystem.com",
            "password": "AdminPass123!"
        })
        assert admin_login.status_code == 200
        admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

        me_res = await client.get("/api/v1/auth/me", headers=admin_headers)
        admin_emp_id = me_res.json()["employee_id"]

        # Create clean disposable employee (no leave history)
        clean_res = await client.post("/api/v1/employees", json={
            "email": f"clean.del.{uid}@cxsystem.com",
            "password": "Password123!",
            "first_name": "Clean",
            "last_name": "Delete",
            "employee_code": f"CDL-{uid}",
            "hire_date": "2026-01-01",
            "role": "CALL_CENTER",
        }, headers=admin_headers)
        assert clean_res.status_code == 201
        clean_emp_id = clean_res.json()["id"]

        # Create employee who will submit leave
        hist_res = await client.post("/api/v1/employees", json={
            "email": f"hist.del.{uid}@cxsystem.com",
            "password": "Password123!",
            "first_name": "History",
            "last_name": "Delete",
            "employee_code": f"HDL-{uid}",
            "hire_date": "2026-01-01",
            "role": "CALL_CENTER",
        }, headers=admin_headers)
        assert hist_res.status_code == 201
        hist_emp_id = hist_res.json()["id"]

        # Login as clean employee & confirm non-admin cannot delete (403)
        clean_login = await client.post("/api/v1/auth/login", data={
            "username": f"clean.del.{uid}@cxsystem.com",
            "password": "Password123!"
        })
        clean_headers = {"Authorization": f"Bearer {clean_login.json()['access_token']}"}
        forbid_res = await client.delete(f"/api/v1/employees/{hist_emp_id}", headers=clean_headers)
        assert forbid_res.status_code == 403

        # Confirm Admin cannot delete themselves (400)
        self_del = await client.delete(f"/api/v1/employees/{admin_emp_id}", headers=admin_headers)
        assert self_del.status_code == 400
        assert "own Admin account" in self_del.json()["detail"]

        # Confirm Admin cannot deactivate themselves (400)
        self_deact = await client.patch(f"/api/v1/employees/{admin_emp_id}/toggle-status", headers=admin_headers)
        assert self_deact.status_code == 400

        # Delete clean employee directly without force -> 200 OK
        del_clean = await client.delete(f"/api/v1/employees/{clean_emp_id}", headers=admin_headers)
        assert del_clean.status_code == 200
        get_clean = await client.get(f"/api/v1/employees/{clean_emp_id}", headers=admin_headers)
        assert get_clean.status_code == 404

        # Have hist employee submit a leave request
        hist_login = await client.post("/api/v1/auth/login", data={
            "username": f"hist.del.{uid}@cxsystem.com",
            "password": "Password123!"
        })
        hist_headers = {"Authorization": f"Bearer {hist_login.json()['access_token']}"}
        types_res = await client.get("/api/v1/leave-types", headers=admin_headers)
        annual_id = next(t["id"] for t in types_res.json() if t["code"] == "ANNUAL")

        sub_hist = await client.post("/api/v1/leave-applications", json={
            "leave_type_id": annual_id,
            "start_date": "2026-09-07",
            "end_date": "2026-09-09",
            "reason": "Short trip"
        }, headers=hist_headers)
        assert sub_hist.status_code == 201

        # Deleting hist employee WITHOUT force -> 409 Conflict
        del_hist_blocked = await client.delete(f"/api/v1/employees/{hist_emp_id}", headers=admin_headers)
        assert del_hist_blocked.status_code == 409
        assert "Use 'Deactivate'" in del_hist_blocked.json()["detail"]

        # Deleting hist employee WITH force=true -> 200 OK
        del_hist_force = await client.delete(f"/api/v1/employees/{hist_emp_id}?force=true", headers=admin_headers)
        assert del_hist_force.status_code == 200
        assert (await client.get(f"/api/v1/employees/{hist_emp_id}", headers=admin_headers)).status_code == 404

        # Verify DELETE_EMPLOYEE audit log was recorded
        async with AsyncSessionLocal() as db:
            logs_res = await db.execute(
                select(AuditLog).where(
                    AuditLog.action == "DELETE_EMPLOYEE",
                    AuditLog.entity_id == uuid.UUID(hist_emp_id)
                )
            )
            log_row = logs_res.scalar_one_or_none()
            assert log_row is not None
            assert log_row.details["forced"] is True
            assert log_row.details["deleted_applications_count"] == 1

        # Verify GET /reports/audit-logs returns human-readable labels & summary (no JSON blobs)
        audit_api_res = await client.get("/api/v1/reports/audit-logs?limit=50", headers=admin_headers)
        assert audit_api_res.status_code == 200
        del_entry = next(
            (row for row in audit_api_res.json() if row["action"] == "DELETE_EMPLOYEE" and row["entity_id"] == hist_emp_id),
            None
        )
        assert del_entry is not None
        assert f"History Delete (HDL-{uid})" == del_entry["entity_label"]
        assert del_entry["action_label"] == "Employee Deleted"
        assert "ADM-001" in del_entry["actor_name"]
        assert "{" not in del_entry["summary"] and "}" not in del_entry["summary"]
        assert "Forced removal" in del_entry["summary"]
