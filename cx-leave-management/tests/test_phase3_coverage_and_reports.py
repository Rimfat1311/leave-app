import secrets
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import patch
import httpx
import pytest
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.core.security import get_password_hash
from app.main import app
from app.models.enums import ApplicationStatus, UserRole
from app.models.models import (
    Employee,
    LeaveBalance,
    LeaveType,
    Team,
    User,
)


def _future_monday(weeks: int = 16) -> date:
    today = date.today()
    days_until_mon = (7 - today.weekday()) % 7 or 7
    return today + timedelta(days=days_until_mon + (weeks - 1) * 7)


@pytest.mark.asyncio
async def test_coverage_handover_executive_intelligence_and_exports():
    uid = secrets.token_hex(4)

    async def noop_email(*_args, **_kwargs):
        return True

    async with AsyncSessionLocal() as db:
        team = Team(
            name=f"Coverage CX {uid}",
            code=f"COV-{uid}".upper(),
            max_concurrent_leave=3,
            min_active_staff=1,
            is_capacity_active=True,
            capacity_effective_date=date(2024, 1, 1),
        )
        db.add(team)
        await db.flush()

        adm_u = User(email=f"cov.adm.{uid}@cxsystem.com", password_hash=get_password_hash("StrongPass#123"), role=UserRole.ADMIN, is_active=True)
        sup_u = User(email=f"cov.sup.{uid}@cxsystem.com", password_hash=get_password_hash("StrongPass#123"), role=UserRole.SUPERVISOR, is_active=True)
        ag1_u = User(email=f"cov.ag1.{uid}@cxsystem.com", password_hash=get_password_hash("StrongPass#123"), role=UserRole.CALL_CENTER, is_active=True)
        ag2_u = User(email=f"cov.ag2.{uid}@cxsystem.com", password_hash=get_password_hash("StrongPass#123"), role=UserRole.CALL_CENTER, is_active=True)
        ag3_u = User(email=f"cov.ag3.{uid}@cxsystem.com", password_hash=get_password_hash("StrongPass#123"), role=UserRole.CALL_CENTER, is_active=True)
        db.add_all([adm_u, sup_u, ag1_u, ag2_u, ag3_u])
        await db.flush()

        adm_e = Employee(user_id=adm_u.id, employee_code=f"CA-{uid}", first_name="Cov", last_name="Admin", team_id=team.id, hire_date=date(2024, 1, 1))
        sup_e = Employee(user_id=sup_u.id, employee_code=f"CS-{uid}", first_name="Cov", last_name="Supervisor", team_id=team.id, hire_date=date(2024, 1, 1))
        db.add_all([adm_e, sup_e])
        await db.flush()

        ag1_e = Employee(user_id=ag1_u.id, employee_code=f"C1-{uid}", first_name="Agent", last_name="One", team_id=team.id, supervisor_id=sup_e.id, hire_date=date(2024, 1, 1))
        ag2_e = Employee(user_id=ag2_u.id, employee_code=f"C2-{uid}", first_name="Relief", last_name="Two", team_id=team.id, supervisor_id=sup_e.id, hire_date=date(2024, 1, 1))
        ag3_e = Employee(user_id=ag3_u.id, employee_code=f"C3-{uid}", first_name="Other", last_name="Three", team_id=team.id, supervisor_id=sup_e.id, hire_date=date(2024, 1, 1))
        db.add_all([ag1_e, ag2_e, ag3_e])
        await db.flush()

        annual_type = (await db.execute(select(LeaveType).where(LeaveType.code == "ANNUAL"))).scalar_one()
        start_d = _future_monday(18)
        end_d = start_d + timedelta(days=2)
        for emp_row in (ag1_e, ag2_e):
            db.add(
                LeaveBalance(
                    employee_id=emp_row.id,
                    leave_type_id=annual_type.id,
                    year=start_d.year,
                    opening_balance=Decimal("20.00"),
                )
            )
        await db.commit()

        emails = (adm_u.email, sup_u.email, ag1_u.email, ag2_u.email, ag3_u.email)
        emp_ids = (str(ag1_e.id), str(ag2_e.id), str(ag3_e.id))
        team_id = str(team.id)
        team_uuid = team.id
        user_ids = [adm_u.id, sup_u.id, ag1_u.id, ag2_u.id, ag3_u.id]

    try:
        with patch("app.services.notification_service.send_email_async", side_effect=noop_email):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                async def tok(em):
                    res = await client.post("/api/v1/auth/login", data={"username": em, "password": "StrongPass#123"})
                    return {"Authorization": f"Bearer {res.json()['access_token']}"}

                adm_h = await tok(emails[0])
                sup_h = await tok(emails[1])
                ag1_h = await tok(emails[2])
                ag2_h = await tok(emails[3])
                ag3_h = await tok(emails[4])

                # Agent 1 and Agent 2 both submit overlapping leave
                sub1 = await client.post(
                    "/api/v1/leave-applications",
                    json={"leave_type_id": str(annual_type.id), "start_date": start_d.isoformat(), "end_date": end_d.isoformat(), "reason": "Annual break"},
                    headers=ag1_h,
                )
                assert sub1.status_code == 201
                app1_id = sub1.json()["id"]

                sub2 = await client.post(
                    "/api/v1/leave-applications",
                    json={"leave_type_id": str(annual_type.id), "start_date": start_d.isoformat(), "end_date": end_d.isoformat(), "reason": "Overlap break"},
                    headers=ag2_h,
                )
                assert sub2.status_code == 201

                # Supervisor approves Agent 1 -> HR approves Agent 1
                assert (await client.post(f"/api/v1/approvals/{app1_id}/action", json={"status": "APPROVED", "comments": "OK"}, headers=sup_h)).status_code == 200
                assert (await client.post(f"/api/v1/approvals/{app1_id}/action", json={"status": "APPROVED", "comments": "Final OK"}, headers=adm_h)).status_code == 200

                # Assigning Agent 2 (who is on overlapping leave) without override fails with 409
                conflict_assign = await client.post(
                    "/api/v1/coverage/assign",
                    json={"application_id": app1_id, "relief_officer_id": emp_ids[1]},
                    headers=sup_h,
                )
                assert conflict_assign.status_code == 409

                # Assigning Agent 3 (available) succeeds
                ok_assign = await client.post(
                    "/api/v1/coverage/assign",
                    json={
                        "application_id": app1_id,
                        "relief_officer_id": emp_ids[2],
                        "assignment_remarks": "Covers Inbound & Escalations",
                    },
                    headers=sup_h,
                )
                assert ok_assign.status_code == 200
                cov_data = ok_assign.json()
                cov_id = cov_data["id"]
                assert cov_data["status"] == "ASSIGNED"
                assert cov_data["checklist_total"] >= 8

                # Agent 2 (unrelated) gets 403 accessing Agent 1's approval history (IDOR check) & handover checklist
                assert (await client.get(f"/api/v1/approvals/{app1_id}/history", headers=ag2_h)).status_code == 403
                assert (await client.get(f"/api/v1/approvals/{app1_id}/history", headers=ag1_h)).status_code == 200
                assert (await client.get(f"/api/v1/approvals/{app1_id}/history", headers=sup_h)).status_code == 200
                assert (await client.get(f"/api/v1/coverage/{cov_id}", headers=ag2_h)).status_code == 403
                first_item_id = cov_data["checklist"][0]["id"]
                assert (
                    await client.patch(
                        f"/api/v1/coverage/checklist/{first_item_id}",
                        json={"is_completed": True},
                        headers=ag2_h,
                    )
                ).status_code == 403

                # Agent 1 completes checklist item; Agent 3 accepts relief duty
                chk_res = await client.patch(
                    f"/api/v1/coverage/checklist/{first_item_id}",
                    json={"is_completed": True, "notes": "All VIP tickets documented"},
                    headers=ag1_h,
                )
                assert chk_res.status_code == 200
                assert chk_res.json()["is_completed"] is True

                acc_res = await client.post(
                    f"/api/v1/coverage/{cov_id}/respond",
                    json={"status": "ACCEPTED", "remarks": "Ready to cover"},
                    headers=ag3_h,
                )
                assert acc_res.status_code == 200
                assert acc_res.json()["status"] == "ACCEPTED"

                # Coverage dashboard reflects metrics
                dash = await client.get("/api/v1/coverage/dashboard", params={"team_id": team_id}, headers=sup_h)
                assert dash.status_code == 200
                assert dash.json()["summary"]["accepted_assignments"] >= 1

                # Executive Intelligence uses real DB numbers
                intel = await client.get(
                    "/api/v1/reports/executive-intelligence",
                    params={"team_id": team_id, "year": start_d.year},
                    headers=sup_h,
                )
                assert intel.status_code == 200
                intel_json = intel.json()
                assert intel_json["kpis"]["total_employees"] == 5
                assert intel_json["kpis"]["avg_turnaround_calendar_hours"] is not None
                assert intel_json["absence_breakdown"]["planned_days"] >= 3.0

                # Exports: CSV and PDF, plus RBAC on audit-logs
                for rtype in ("applications", "balances", "utilization", "quarterly", "capacity", "coverage", "approvals"):
                    csv_r = await client.get(f"/api/v1/reports/export/{rtype}", params={"format": "csv", "team_id": team_id, "year": start_d.year}, headers=sup_h)
                    assert csv_r.status_code == 200
                    assert "HBM Contact Center" in csv_r.text

                    pdf_r = await client.get(f"/api/v1/reports/export/{rtype}", params={"format": "pdf", "team_id": team_id, "year": start_d.year}, headers=sup_h)
                    assert pdf_r.status_code == 200
                    assert pdf_r.content.startswith(b"%PDF-1.4")

                # Audit logs export requires ADMIN (403 for supervisor, 200 for admin)
                assert (await client.get("/api/v1/reports/export/audit-logs", params={"format": "csv"}, headers=sup_h)).status_code == 403
                adm_audit_pdf = await client.get("/api/v1/reports/export/audit-logs", params={"format": "pdf"}, headers=adm_h)
                assert adm_audit_pdf.status_code == 200
                assert adm_audit_pdf.content.startswith(b"%PDF-1.4")
    finally:
        async with AsyncSessionLocal() as db:
            for uid_row in user_ids:
                u = await db.get(User, uid_row)
                if u:
                    await db.delete(u)
            t = await db.get(Team, team_uuid)
            if t:
                await db.delete(t)
            await db.commit()
