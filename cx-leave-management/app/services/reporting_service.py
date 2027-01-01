import csv
from datetime import date, datetime, time, timedelta, timezone
import io
from typing import Any, Optional
from uuid import UUID
from fastapi import HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.enums import (
    ApplicationStatus,
    CoverageStatus,
    QuarterlyComplianceStatus,
    UserRole,
)
from app.models.models import (
    AuditLog,
    Employee,
    LeaveApplication,
    LeaveApproval,
    LeaveBalance,
    LeaveCoverageAssignment,
    LeaveType,
    QuarterlyLeaveCompliance,
    Team,
    User,
)
from app.services.capacity_service import get_team_operational_coverage
from app.services.quarterly_leave_service import get_quarter_for_date


def _ensure_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def compute_business_hours(start_dt: datetime, end_dt: datetime) -> float:
    """Calculates working hours (Mon-Fri, 08:00-17:00 UTC) between two datetimes."""
    s = _ensure_utc(start_dt)
    e = _ensure_utc(end_dt)
    if e <= s:
        return 0.0
    total_seconds = 0.0
    curr_date = s.date()
    end_date = e.date()
    while curr_date <= end_date:
        if curr_date.weekday() < 5:
            win_start = datetime.combine(curr_date, time(8, 0), tzinfo=timezone.utc)
            win_end = datetime.combine(curr_date, time(17, 0), tzinfo=timezone.utc)
            overlap_start = max(s, win_start)
            overlap_end = min(e, win_end)
            if overlap_end > overlap_start:
                total_seconds += (overlap_end - overlap_start).total_seconds()
        curr_date += timedelta(days=1)
    return round(total_seconds / 3600.0, 2)


async def build_executive_intelligence(
    db: AsyncSession,
    current_user: User,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    team_id: Optional[UUID] = None,
    year: Optional[int] = None,
) -> dict[str, Any]:
    today = date.today()
    current_year, current_quarter = get_quarter_for_date(today)
    target_year = year or current_year

    emp_stmt = select(Employee).join(User, Employee.user_id == User.id).where(User.is_active.is_(True)).options(
        selectinload(Employee.user), selectinload(Employee.team)
    )
    if team_id:
        emp_stmt = emp_stmt.where(Employee.team_id == team_id)
    if current_user.role == UserRole.SUPERVISOR and current_user.employee:
        sup_emp = current_user.employee
        emp_stmt = emp_stmt.where(
            or_(
                Employee.supervisor_id == sup_emp.id,
                and_(Employee.team_id.isnot(None), Employee.team_id == sup_emp.team_id),
            )
        )
    employees = (await db.execute(emp_stmt)).scalars().all()
    emp_ids = [e.id for e in employees]

    if not emp_ids:
        return {
            "kpis": {
                "total_employees": 0,
                "employees_on_leave_today": 0,
                "employees_available_today": 0,
                "pending_applications": 0,
                "approved_upcoming_leave": 0,
                "rejected_applications": 0,
                "avg_turnaround_calendar_hours": None,
                "avg_turnaround_working_hours": None,
                "turnaround_sample_size": 0,
                "turnaround_method": "Calendar hours & Mon-Fri 08:00-17:00 business hours from created_at to decision actioned_at",
                "leave_utilization_rate_pct": 0.0,
                "quarterly_compliance_rate_pct": 0.0,
                "team_capacity_utilization_pct": 0.0,
                "uncovered_leave_assignments": 0,
            },
            "absence_breakdown": {
                "planned_days": 0.0,
                "unplanned_days": 0.0,
                "sick_days": 0.0,
                "emergency_days": 0.0,
                "other_days": 0.0,
                "by_leave_type": [],
            },
            "quarterly_compliance": {
                "year": target_year,
                "quarter": current_quarter,
                "compliant": 0,
                "non_compliant": 0,
                "approaching_deadline": 0,
                "compliance_rate_pct": 0.0,
                "by_team": [],
                "historical_trends": [],
            },
        }

    app_stmt = (
        select(LeaveApplication)
        .where(LeaveApplication.employee_id.in_(emp_ids))
        .options(selectinload(LeaveApplication.leave_type), selectinload(LeaveApplication.approvals))
    )
    if start_date:
        app_stmt = app_stmt.where(LeaveApplication.end_date >= start_date)
    if end_date:
        app_stmt = app_stmt.where(LeaveApplication.start_date <= end_date)
    apps = (await db.execute(app_stmt)).scalars().all()

    on_leave_ids = {
        a.employee_id
        for a in apps
        if a.status == ApplicationStatus.ADMIN_APPROVED and a.start_date <= today <= a.end_date
    }
    pending_apps = sum(
        1 for a in apps if a.status in (ApplicationStatus.SUBMITTED, ApplicationStatus.SUPERVISOR_APPROVED)
    )
    approved_upcoming = sum(
        1 for a in apps if a.status == ApplicationStatus.ADMIN_APPROVED and a.start_date > today
    )
    rejected_apps = sum(1 for a in apps if a.status == ApplicationStatus.REJECTED)

    # Approval turnaround
    cal_hours_list: list[float] = []
    biz_hours_list: list[float] = []
    for a in apps:
        if a.created_at and a.approvals:
            actioned = [ap.actioned_at for ap in a.approvals if ap.actioned_at is not None]
            if actioned:
                decision_dt = max(_ensure_utc(dt) for dt in actioned)
                created_dt = _ensure_utc(a.created_at)
                if decision_dt >= created_dt:
                    cal_hours_list.append(round((decision_dt - created_dt).total_seconds() / 3600.0, 2))
                    biz_hours_list.append(compute_business_hours(created_dt, decision_dt))

    # Leave utilization rate from real balances
    bal_rows = (
        await db.execute(
            select(LeaveBalance).where(LeaveBalance.employee_id.in_(emp_ids), LeaveBalance.year == target_year)
        )
    ).scalars().all()
    total_allocated = sum(
        float(b.opening_balance or 0) + float(b.accrued_days or 0) + float(b.carry_forward_days or 0)
        for b in bal_rows
    )
    total_used = sum(float(b.used_days or 0) for b in bal_rows)
    util_pct = round((total_used / total_allocated) * 100.0, 1) if total_allocated > 0 else 0.0

    # Team capacity utilization & uncovered leave assignments
    coverage_summary = await get_team_operational_coverage(db)
    if team_id:
        coverage_summary = [c for c in coverage_summary if c["team_id"] == str(team_id)]
    avg_cap_util = (
        round(sum(c["utilization_pct"] for c in coverage_summary) / len(coverage_summary), 1)
        if coverage_summary
        else 0.0
    )

    cov_rows = (
        await db.execute(
            select(LeaveCoverageAssignment).where(
                LeaveCoverageAssignment.employee_id.in_(emp_ids),
                LeaveCoverageAssignment.status != CoverageStatus.CANCELLED,
            )
        )
    ).scalars().all()
    active_app_ids = {
        a.id
        for a in apps
        if a.status in (ApplicationStatus.SUBMITTED, ApplicationStatus.SUPERVISOR_APPROVED, ApplicationStatus.ADMIN_APPROVED)
    }
    uncovered_count = sum(
        1
        for c in cov_rows
        if c.application_id in active_app_ids
        and (c.relief_officer_id is None or c.status in (CoverageStatus.PENDING_ASSIGNMENT, CoverageStatus.DECLINED))
    )

    # Planned vs Unplanned Absence (strictly from recorded LeaveType categories)
    planned_days = 0.0
    unplanned_days = 0.0
    sick_days = 0.0
    emergency_days = 0.0
    other_days = 0.0
    by_type: dict[str, dict[str, Any]] = {}
    for a in apps:
        if a.status != ApplicationStatus.ADMIN_APPROVED:
            continue
        code = a.leave_type.code if a.leave_type else "OTHER"
        name = a.leave_type.name if a.leave_type else "Other"
        days_val = float(a.total_days or 0)
        entry = by_type.setdefault(
            code,
            {"leave_type_code": code, "leave_type_name": name, "classification": "OTHER", "count": 0, "days": 0.0},
        )
        entry["count"] += 1
        entry["days"] = round(entry["days"] + days_val, 2)

        if code == "ANNUAL":
            entry["classification"] = "PLANNED"
            planned_days += days_val
        elif code == "SICK":
            entry["classification"] = "UNPLANNED"
            unplanned_days += days_val
            sick_days += days_val
        elif code in ("EMERGENCY", "BEREAVEMENT"):
            entry["classification"] = "UNPLANNED"
            unplanned_days += days_val
            emergency_days += days_val
        else:
            other_days += days_val

    # Quarterly Compliance Analytics
    comp_rows = (
        await db.execute(
            select(QuarterlyLeaveCompliance).where(
                QuarterlyLeaveCompliance.employee_id.in_(emp_ids),
                QuarterlyLeaveCompliance.year == target_year,
            )
        )
    ).scalars().all()
    curr_comp = [c for c in comp_rows if c.quarter == current_quarter]
    compliant_statuses = {QuarterlyComplianceStatus.COMPLETED, QuarterlyComplianceStatus.EXCEPTION_APPROVED}
    compliant_cnt = sum(1 for c in curr_comp if c.status in compliant_statuses)
    non_compliant_cnt = sum(
        1 for c in curr_comp if c.status in (QuarterlyComplianceStatus.NON_COMPLIANT, QuarterlyComplianceStatus.EXCEPTION_REJECTED)
    )
    approaching_cnt = sum(
        1
        for c in curr_comp
        if c.status in (QuarterlyComplianceStatus.NOT_STARTED, QuarterlyComplianceStatus.IN_PROGRESS, QuarterlyComplianceStatus.EXCEPTION_REQUESTED)
    )
    comp_rate = round((compliant_cnt / len(curr_comp)) * 100.0, 1) if curr_comp else 0.0

    emp_map = {e.id: e for e in employees}
    team_buckets: dict[str, dict[str, int]] = {}
    for c in curr_comp:
        emp = emp_map.get(c.employee_id)
        tname = emp.team.name if emp and emp.team else "Unassigned"
        b = team_buckets.setdefault(tname, {"total": 0, "compliant": 0})
        b["total"] += 1
        if c.status in compliant_statuses:
            b["compliant"] += 1

    trends: list[dict[str, Any]] = []
    for q in (1, 2, 3, 4):
        q_rows = [c for c in comp_rows if c.quarter == q]
        q_ok = sum(1 for c in q_rows if c.status in compliant_statuses)
        trends.append(
            {
                "quarter": f"Q{q}",
                "total": len(q_rows),
                "compliant": q_ok,
                "compliance_rate_pct": round((q_ok / len(q_rows)) * 100.0, 1) if q_rows else 0.0,
            }
        )

    return {
        "kpis": {
            "total_employees": len(employees),
            "employees_on_leave_today": len(on_leave_ids),
            "employees_available_today": max(0, len(employees) - len(on_leave_ids)),
            "pending_applications": pending_apps,
            "approved_upcoming_leave": approved_upcoming,
            "rejected_applications": rejected_apps,
            "avg_turnaround_calendar_hours": round(sum(cal_hours_list) / len(cal_hours_list), 2) if cal_hours_list else None,
            "avg_turnaround_working_hours": round(sum(biz_hours_list) / len(biz_hours_list), 2) if biz_hours_list else None,
            "turnaround_sample_size": len(cal_hours_list),
            "turnaround_method": "Calendar hours & Mon-Fri 08:00-17:00 business hours from submission created_at to latest decision actioned_at",
            "leave_utilization_rate_pct": util_pct,
            "quarterly_compliance_rate_pct": comp_rate,
            "team_capacity_utilization_pct": avg_cap_util,
            "uncovered_leave_assignments": uncovered_count,
        },
        "absence_breakdown": {
            "planned_days": round(planned_days, 2),
            "unplanned_days": round(unplanned_days, 2),
            "sick_days": round(sick_days, 2),
            "emergency_days": round(emergency_days, 2),
            "other_days": round(other_days, 2),
            "by_leave_type": sorted(by_type.values(), key=lambda x: x["days"], reverse=True),
        },
        "quarterly_compliance": {
            "year": target_year,
            "quarter": current_quarter,
            "compliant": compliant_cnt,
            "non_compliant": non_compliant_cnt,
            "approaching_deadline": approaching_cnt,
            "compliance_rate_pct": comp_rate,
            "by_team": [
                {
                    "team_name": k,
                    "total": v["total"],
                    "compliant": v["compliant"],
                    "compliance_rate_pct": round((v["compliant"] / v["total"]) * 100.0, 1) if v["total"] else 0.0,
                }
                for k, v in sorted(team_buckets.items())
            ],
            "historical_trends": trends,
        },
    }


def _pdf_escape(text: str) -> str:
    ascii_safe = text.encode("latin-1", errors="replace").decode("latin-1")
    return ascii_safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def render_table_pdf(title: str, filter_summary: str, headers: list[str], rows: list[list[Any]]) -> bytes:
    """
    Lightweight pure-Python multi-page PDF 1.4 tabular report generator with HBM branding.
    Zero external native dependencies; valid cross-reference table.
    """
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    col_count = max(1, len(headers))
    col_width = max(10, min(26, 98 // col_count))

    def format_line(cells: list[Any]) -> str:
        formatted = []
        for idx in range(len(headers)):
            val = str(cells[idx] if idx < len(cells) else "")
            if len(val) > col_width - 1:
                val = val[: col_width - 2] + "."
            formatted.append(val.ljust(col_width))
        return "".join(formatted)

    header_line = format_line(headers)
    sep_line = "-" * len(header_line)
    formatted_rows = [format_line(r) for r in rows] if rows else ["No matching records found."]

    rows_per_page = 38
    pages_rows = [
        formatted_rows[i : i + rows_per_page]
        for i in range(0, len(formatted_rows), rows_per_page)
    ]

    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    font_regular_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")
    font_bold_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    page_ids: list[int] = []
    pages_placeholder_idx = add_obj(b"")  # placeholder for /Pages

    total_pages = len(pages_rows)
    for page_idx, chunk in enumerate(pages_rows, start=1):
        lines: list[str] = [
            "BT",
            f"/F2 13 Tf 40 755 Td ({_pdf_escape('HBM CONTACT CENTER — ENTERPRISE LEAVE REPORT')}) Tj",
            f"/F2 10 Tf 0 -18 Td ({_pdf_escape(title)}) Tj",
            f"/F1 8 Tf 0 -14 Td ({_pdf_escape(f'Generated: {generated_at}   |   Filters: {filter_summary}')}) Tj",
            f"0 -14 Td ({_pdf_escape(header_line)}) Tj",
            f"0 -10 Td ({_pdf_escape(sep_line)}) Tj",
        ]
        for rline in chunk:
            lines.append(f"0 -13 Td ({_pdf_escape(rline)}) Tj")
        lines.append(f"0 -20 Td ({_pdf_escape(f'Page {page_idx} of {total_pages}')}) Tj")
        lines.append("ET")
        stream_bytes = "\n".join(lines).encode("latin-1", errors="replace")
        content_id = add_obj(
            f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii") + stream_bytes + b"\nendstream"
        )
        page_id = add_obj(
            f"<< /Type /Page /Parent {pages_placeholder_idx} 0 R "
            f"/MediaBox [0 0 612 792] /Contents {content_id} 0 R "
            f"/Resources << /Font << /F1 {font_regular_id} 0 R /F2 {font_bold_id} 0 R >> >> >>".encode("ascii")
        )
        page_ids.append(page_id)

    kids_str = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[pages_placeholder_idx - 1] = (
        f"<< /Type /Pages /Kids [{kids_str}] /Count {len(page_ids)} >>".encode("ascii")
    )
    catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_placeholder_idx} 0 R >>".encode("ascii"))

    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj_idx, obj_body in enumerate(objects, start=1):
        offsets.append(buf.tell())
        buf.write(f"{obj_idx} 0 obj\n".encode("ascii"))
        buf.write(obj_body)
        buf.write(b"\nendobj\n")

    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.write(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return buf.getvalue()


def render_table_csv(title: str, filter_summary: str, headers: list[str], rows: list[list[Any]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Organisational Unit", "HBM Contact Center — CX Leave Management"])
    writer.writerow(["Report", title])
    writer.writerow(["Generated UTC", datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")])
    writer.writerow(["Filters", filter_summary])
    writer.writerow([])
    writer.writerow(headers)
    for row in rows:
        writer.writerow(["" if v is None else v for v in row])
    return buf.getvalue().encode("utf-8")


async def generate_report_dataset(
    db: AsyncSession,
    report_type: str,
    current_user: User,
    team_id: Optional[UUID] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    year: Optional[int] = None,
    quarter: Optional[int] = None,
) -> tuple[str, list[str], list[list[Any]]]:
    """Queries database records strictly with RBAC scope for CSV/PDF export."""
    if report_type == "audit-logs" and current_user.role != UserRole.ADMIN:
        raise HTTPException(status_code=403, detail="Only HR Administrators may export audit logs.")

    target_year = year or date.today().year
    emp_stmt = select(Employee).join(User, Employee.user_id == User.id).options(selectinload(Employee.team))
    if team_id:
        emp_stmt = emp_stmt.where(Employee.team_id == team_id)
    if current_user.role == UserRole.SUPERVISOR and current_user.employee:
        sup_emp = current_user.employee
        emp_stmt = emp_stmt.where(
            or_(
                Employee.supervisor_id == sup_emp.id,
                and_(Employee.team_id.isnot(None), Employee.team_id == sup_emp.team_id),
            )
        )
    employees = (await db.execute(emp_stmt)).scalars().all()
    emp_ids = [e.id for e in employees]

    if report_type == "applications":
        stmt = (
            select(LeaveApplication)
            .where(LeaveApplication.employee_id.in_(emp_ids))
            .options(selectinload(LeaveApplication.employee), selectinload(LeaveApplication.leave_type))
            .order_by(LeaveApplication.created_at.desc())
        )
        if start_date:
            stmt = stmt.where(LeaveApplication.end_date >= start_date)
        if end_date:
            stmt = stmt.where(LeaveApplication.start_date <= end_date)
        apps = (await db.execute(stmt)).scalars().all() if emp_ids else []
        return (
            "Leave Application History",
            ["Ref #", "Employee", "Leave Type", "Start Date", "End Date", "Days", "Status"],
            [
                [
                    a.application_number,
                    f"{a.employee.first_name} {a.employee.last_name}" if a.employee else "",
                    a.leave_type.name if a.leave_type else "",
                    a.start_date.isoformat(),
                    a.end_date.isoformat(),
                    float(a.total_days),
                    a.status.value,
                ]
                for a in apps
            ],
        )

    if report_type == "balances":
        stmt = (
            select(LeaveBalance)
            .where(LeaveBalance.employee_id.in_(emp_ids), LeaveBalance.year == target_year)
            .options(selectinload(LeaveBalance.employee), selectinload(LeaveBalance.leave_type))
        )
        bals = (await db.execute(stmt)).scalars().all() if emp_ids else []
        return (
            f"Employee Leave Balances ({target_year})",
            ["Code", "Employee", "Category", "Opening", "Used", "Pending", "Remaining"],
            [
                [
                    b.employee.employee_code if b.employee else "",
                    f"{b.employee.first_name} {b.employee.last_name}" if b.employee else "",
                    b.leave_type.code if b.leave_type else "",
                    float(b.opening_balance or 0),
                    float(b.used_days or 0),
                    float(b.pending_days or 0),
                    b.remaining_days,
                ]
                for b in bals
            ],
        )

    if report_type == "utilization":
        stmt = (
            select(LeaveApplication)
            .where(
                LeaveApplication.employee_id.in_(emp_ids),
                LeaveApplication.status == ApplicationStatus.ADMIN_APPROVED,
            )
            .options(selectinload(LeaveApplication.employee))
        )
        if start_date:
            stmt = stmt.where(LeaveApplication.end_date >= start_date)
        if end_date:
            stmt = stmt.where(LeaveApplication.start_date <= end_date)
        apps = (await db.execute(stmt)).scalars().all() if emp_ids else []
        by_emp: dict[UUID, float] = {e.id: 0.0 for e in employees}
        for a in apps:
            by_emp[a.employee_id] = by_emp.get(a.employee_id, 0.0) + float(a.total_days or 0)
        return (
            "Leave Utilization Report",
            ["Code", "Employee", "Team", "Approved Days"],
            [
                [
                    e.employee_code,
                    f"{e.first_name} {e.last_name}",
                    e.team.name if e.team else "Unassigned",
                    round(by_emp.get(e.id, 0.0), 2),
                ]
                for e in employees
            ],
        )

    if report_type == "quarterly":
        stmt = select(QuarterlyLeaveCompliance).where(
            QuarterlyLeaveCompliance.employee_id.in_(emp_ids),
            QuarterlyLeaveCompliance.year == target_year,
        ).options(selectinload(QuarterlyLeaveCompliance.employee).selectinload(Employee.team))
        if quarter:
            stmt = stmt.where(QuarterlyLeaveCompliance.quarter == quarter)
        rows = (await db.execute(stmt)).scalars().all() if emp_ids else []
        return (
            f"Quarterly Leave Compliance ({target_year})",
            ["Code", "Employee", "Quarter", "Required", "Taken", "Remaining", "Status"],
            [
                [
                    c.employee.employee_code if c.employee else "",
                    f"{c.employee.first_name} {c.employee.last_name}" if c.employee else "",
                    f"Q{c.quarter} {c.year}",
                    float(c.required_days or 0),
                    float(c.taken_days or 0),
                    float(c.remaining_days or 0),
                    c.status.value,
                ]
                for c in rows
            ],
        )

    if report_type == "capacity":
        cov_list = await get_team_operational_coverage(db)
        if team_id:
            cov_list = [c for c in cov_list if c["team_id"] == str(team_id)]
        return (
            "Team Capacity & Coverage Report",
            ["Code", "Team", "Members", "On Leave", "Available", "Max Leave", "Utilization %"],
            [
                [
                    c["team_code"],
                    c["team_name"],
                    c["total_members"],
                    c["on_leave_today"],
                    c["available_today"],
                    c["max_concurrent_leave"],
                    c["utilization_pct"],
                ]
                for c in cov_list
            ],
        )

    if report_type == "coverage":
        stmt = (
            select(LeaveCoverageAssignment)
            .where(LeaveCoverageAssignment.employee_id.in_(emp_ids))
            .options(
                selectinload(LeaveCoverageAssignment.application),
                selectinload(LeaveCoverageAssignment.employee),
                selectinload(LeaveCoverageAssignment.relief_officer),
                selectinload(LeaveCoverageAssignment.team),
            )
            .order_by(LeaveCoverageAssignment.start_date.asc())
        )
        if start_date:
            stmt = stmt.where(LeaveCoverageAssignment.end_date >= start_date)
        if end_date:
            stmt = stmt.where(LeaveCoverageAssignment.start_date <= end_date)
        rows = (await db.execute(stmt)).scalars().all() if emp_ids else []
        return (
            "Leave Coverage & Relief Assignments",
            ["App #", "Employee", "Team", "Dates", "Relief Officer", "Status"],
            [
                [
                    c.application.application_number if c.application else "",
                    f"{c.employee.first_name} {c.employee.last_name}" if c.employee else "",
                    c.team.name if c.team else "Unassigned",
                    f"{c.start_date}..{c.end_date}",
                    f"{c.relief_officer.first_name} {c.relief_officer.last_name}" if c.relief_officer else "Unassigned",
                    c.status.value,
                ]
                for c in rows
            ],
        )

    if report_type == "approvals":
        stmt = (
            select(LeaveApproval)
            .join(LeaveApplication, LeaveApproval.application_id == LeaveApplication.id)
            .where(LeaveApplication.employee_id.in_(emp_ids))
            .options(selectinload(LeaveApproval.application).selectinload(LeaveApplication.employee))
            .order_by(LeaveApproval.created_at.desc())
        )
        rows = (await db.execute(stmt)).scalars().all() if emp_ids else []
        return (
            "Approval History Report",
            ["App #", "Employee", "Stage", "Decision", "Actioned At", "Remarks"],
            [
                [
                    ap.application.application_number if ap.application else "",
                    (
                        f"{ap.application.employee.first_name} {ap.application.employee.last_name}"
                        if ap.application and ap.application.employee
                        else ""
                    ),
                    ap.stage.value,
                    ap.status.value,
                    ap.actioned_at.strftime("%Y-%m-%d %H:%M") if ap.actioned_at else "Pending",
                    ap.comments or "",
                ]
                for ap in rows
            ],
        )

    if report_type == "audit-logs":
        logs = (
            await db.execute(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(500))
        ).scalars().all()
        return (
            "System Audit Logs",
            ["Timestamp UTC", "Action", "Entity", "Entity ID", "User ID"],
            [
                [
                    l.created_at.strftime("%Y-%m-%d %H:%M") if l.created_at else "",
                    l.action,
                    l.entity_name,
                    str(l.entity_id)[:8],
                    str(l.user_id)[:8] if l.user_id else "System",
                ]
                for l in logs
            ],
        )

    raise HTTPException(status_code=400, detail=f"Unknown report type '{report_type}'.")
