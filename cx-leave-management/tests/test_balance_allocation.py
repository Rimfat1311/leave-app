import pytest
import secrets
from decimal import Decimal
import httpx
from app.main import app


@pytest.mark.asyncio
async def test_balance_retrieval_and_policy_allocation():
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

        # 2. Verify Admin has leave balances for 2026 matching policy annual days
        bal_res = await client.get("/api/v1/balances/my-balances?year=2026", headers=admin_headers)
        assert bal_res.status_code == 200
        bals = bal_res.json()
        assert len(bals) >= 8

        annual_bal = next(b for b in bals if b["leave_type_code"] == "ANNUAL")
        assert Decimal(str(annual_bal["opening_balance"])) == Decimal("20.00")
        assert annual_bal["remaining_days"] >= 0.0

        sick_bal = next(b for b in bals if b["leave_type_code"] == "SICK")
        assert Decimal(str(sick_bal["opening_balance"])) == Decimal("10.00")

        # 3. Create a new employee and verify balances are automatically allocated
        emp_payload = {
            "email": f"emp.{uid}@cxsystem.com",
            "password": "TestPass123!",
            "first_name": "Test",
            "last_name": "Employee",
            "employee_code": f"EMP-{uid}",
            "hire_date": "2026-01-15",
            "role": "CALL_CENTER"
        }
        res_emp = await client.post("/api/v1/employees", json=emp_payload, headers=admin_headers)
        assert res_emp.status_code == 201
        emp_id = res_emp.json()["id"]

        # 4. Check new employee's balances
        emp_bal_res = await client.get(f"/api/v1/balances/employee/{emp_id}?year=2026", headers=admin_headers)
        assert emp_bal_res.status_code == 200
        emp_bals = emp_bal_res.json()
        assert len(emp_bals) >= 8

        # 5. Test HR Admin allocate endpoint for a future year (e.g. 2027)
        alloc_res = await client.post("/api/v1/balances/allocate", json={
            "employee_id": emp_id,
            "year": 2027
        }, headers=admin_headers)
        assert alloc_res.status_code == 200
        alloc_data = alloc_res.json()
        assert alloc_data["allocated_count"] == 1
        assert alloc_data["year"] == 2027
        assert len(alloc_data["balances"]) >= 8

        # 6. Test Bulk allocation for all employees
        bulk_alloc = await client.post("/api/v1/balances/allocate", json={
            "year": 2027
        }, headers=admin_headers)
        assert bulk_alloc.status_code == 200
        assert bulk_alloc.json()["allocated_count"] >= 1

