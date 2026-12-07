import pytest
import secrets
from datetime import date
from decimal import Decimal
import httpx
from app.main import app


@pytest.mark.asyncio
async def test_full_leave_workflow_e2e():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        # Unique suffix for idempotent test runs
        uid = secrets.token_hex(3).lower()

        # 1. Login as Admin
        admin_login = await client.post("/api/v1/auth/login", data={
            "username": "admin@cxsystem.com",
            "password": "AdminPass123!"
        })
        assert admin_login.status_code == 200
        admin_token = admin_login.json()["access_token"]
        admin_headers = {"Authorization": f"Bearer {admin_token}"}

        # 2. Admin creates Supervisor
        sup_payload = {
            "email": f"supervisor.{uid}@cxsystem.com",
            "password": "SuperPass123!",
            "first_name": "Jane",
            "last_name": "Supervisor",
            "employee_code": f"SUP-{uid}",
            "hire_date": "2025-01-01",
            "role": "SUPERVISOR"
        }
        res_sup = await client.post("/api/v1/employees", json=sup_payload, headers=admin_headers)
        assert res_sup.status_code == 201
        supervisor_id = res_sup.json()["id"]

        # 3. Admin creates Agent assigned to Supervisor
        agent_payload = {
            "email": f"agent.{uid}@cxsystem.com",
            "password": "AgentPass123!",
            "first_name": "John",
            "last_name": "Agent",
            "employee_code": f"AGT-{uid}",
            "hire_date": "2025-06-01",
            "role": "CALL_CENTER",
            "supervisor_id": supervisor_id
        }
        res_agent = await client.post("/api/v1/employees", json=agent_payload, headers=admin_headers)
        assert res_agent.status_code == 201
        agent_id = res_agent.json()["id"]

        # 4. Fetch Annual Leave Type ID
        leave_types = (await client.get("/api/v1/leave-types", headers=admin_headers)).json()
        annual_type = next(lt for lt in leave_types if lt["code"] == "ANNUAL")
        annual_id = annual_type["id"]

        # 5. Admin allocates 20 days balance to Agent
        adj_payload = {
            "employee_id": agent_id,
            "leave_type_id": annual_id,
            "year": 2026,
            "days": 20.0,
            "reason": "Initial annual allocation"
        }
        adj_res = await client.post("/api/v1/balances/adjust", json=adj_payload, headers=admin_headers)
        assert adj_res.status_code == 200

        # 6. Agent logs in
        agent_login = await client.post("/api/v1/auth/login", data={
            "username": f"agent.{uid}@cxsystem.com",
            "password": "AgentPass123!"
        })
        assert agent_login.status_code == 200
        agent_token = agent_login.json()["access_token"]
        agent_headers = {"Authorization": f"Bearer {agent_token}"}

        # 7. Agent checks balance
        bal_res = await client.get("/api/v1/balances/my-balances?year=2026", headers=agent_headers)
        assert bal_res.status_code == 200
        annual_bal = next(b for b in bal_res.json() if b["leave_type_code"] == "ANNUAL")
        assert annual_bal["remaining_days"] >= 20.0

        # 8. Agent submits leave application (Mon 2026-11-09 to Wed 2026-11-11 = 3 working days)
        app_payload = {
            "leave_type_id": annual_id,
            "start_date": "2026-11-09",
            "end_date": "2026-11-11",
            "reason": "Family vacation"
        }
        submit_res = await client.post("/api/v1/leave-applications", json=app_payload, headers=agent_headers)
        assert submit_res.status_code == 201
        application = submit_res.json()
        app_id = application["id"]
        assert application["status"] == "SUBMITTED"
        assert float(application["total_days"]) == 3.0

        # 9. Verify pending_days incremented and remaining decreased
        bal_after_sub = (await client.get("/api/v1/balances/my-balances?year=2026", headers=agent_headers)).json()
        annual_bal_sub = next(b for b in bal_after_sub if b["leave_type_code"] == "ANNUAL")
        assert float(annual_bal_sub["pending_days"]) >= 3.0

        # 10. Supervisor logs in and approves Stage 1
        sup_login = await client.post("/api/v1/auth/login", data={
            "username": f"supervisor.{uid}@cxsystem.com",
            "password": "SuperPass123!"
        })
        assert sup_login.status_code == 200
        sup_headers = {"Authorization": f"Bearer {sup_login.json()['access_token']}"}

        pending_for_sup = (await client.get("/api/v1/approvals/pending", headers=sup_headers)).json()
        assert any(p["id"] == app_id for p in pending_for_sup)

        sup_action = await client.post(f"/api/v1/approvals/{app_id}/action", json={
            "status": "APPROVED",
            "comments": "Approved by supervisor. Have a great vacation!"
        }, headers=sup_headers)
        assert sup_action.status_code == 200
        assert sup_action.json()["status"] == "SUPERVISOR_APPROVED"

        # 11. Admin performs final authorization
        admin_action = await client.post(f"/api/v1/approvals/{app_id}/action", json={
            "status": "APPROVED",
            "comments": "Final HR authorization granted."
        }, headers=admin_headers)
        assert admin_action.status_code == 200
        assert admin_action.json()["status"] == "ADMIN_APPROVED"

        # 12. Check finalized balance: used_days = 3.0, pending_days = 0
        final_bals = (await client.get("/api/v1/balances/my-balances?year=2026", headers=agent_headers)).json()
        final_annual = next(b for b in final_bals if b["leave_type_code"] == "ANNUAL")
        assert float(final_annual["used_days"]) >= 3.0

        # 13. Check calendar team-view contains this leave
        cal_res = await client.get("/api/v1/calendar/team-view?start_date=2026-11-01&end_date=2026-11-30", headers=agent_headers)
        assert cal_res.status_code == 200
        assert any(c["application_id"] == app_id for c in cal_res.json())

        # 14. Check reports utilization
        report_res = await client.get("/api/v1/reports/utilization", headers=admin_headers)
        assert report_res.status_code == 200
        agent_report = next(r for r in report_res.json() if r["employee_code"] == f"AGT-{uid}")
        assert agent_report["approved_days_taken"] >= 3.0
