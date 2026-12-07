from typing import Any
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.api.deps import require_roles
from app.core.database import get_db
from app.models.enums import ApplicationStatus, UserRole
from app.models.models import AuditLog, Employee, LeaveApplication, PublicHoliday, Team, User

router = APIRouter(prefix="/reports", tags=["Reports & Audits"])

_ACTION_LABELS = {
    "SUBMIT_APPLICATION": "Leave Submitted",
    "APPROVE_APPLICATION": "Leave Approved",
    "REJECT_APPLICATION": "Leave Rejected",
    "CANCEL_APPLICATION": "Leave Cancelled",
    "TEAM_CAPACITY_OVERRIDE_AUTHORIZED": "Capacity Override Approved",
    "UPDATE_TEAM_CAPACITY_CONFIG": "Team Capacity Updated",
    "REASSIGN_EMPLOYEE_TEAM": "Team Reassigned",
    "UPDATE_EMPLOYEE": "Employee Updated",
    "TOGGLE_EMPLOYEE_STATUS": "Account Status Changed",
    "DELETE_EMPLOYEE": "Employee Deleted",
    "BULK_ALLOCATE_BALANCES": "Balances Allocated",
    "CHANGE_PASSWORD": "Password Changed",
    "HOLIDAY_LEAVE_RECALCULATION": "Holiday Recalculation",
    "GOVERNMENT_HOLIDAY_PUBLISHED": "Holiday Published",
    "GOVERNMENT_HOLIDAY_FLAGGED": "Holiday Flagged",
}

_ENTITY_TYPE_LABELS = {
    "LeaveApplication": "Leave Request",
    "Employee": "Employee",
    "Team": "Team",
    "LeaveBalance": "Leave Balance",
    "PublicHoliday": "Public Holiday",
    "User": "User Account",
}


def _norm_id(val: Any) -> str:
    return str(val).replace("-", "").lower() if val is not None else ""


def _humanize_key(key: str) -> str:
    return key.replace("_", " ").strip().title()


def _format_team_ref(team_id: Any, teams_by_id: dict[str, Team]) -> str:
    if not team_id:
        return "Unassigned"
    team = teams_by_id.get(_norm_id(team_id))
    return f"{team.name} ({team.code})" if team else "Previous Team"


def _format_actor(user_id: Any, users_by_id: dict[str, User]) -> str:
    if not user_id:
        return "Automated System"
    user = users_by_id.get(_norm_id(user_id))
    if not user:
        return "Removed User"
    if user.employee:
        return f"{user.employee.first_name} {user.employee.last_name} ({user.employee.employee_code})"
    return user.email


def _resolve_entity_label(
    log: AuditLog,
    employees_by_id: dict[str, Employee],
    users_by_id: dict[str, User],
    teams_by_id: dict[str, Team],
    apps_by_id: dict[str, LeaveApplication],
    holidays_by_id: dict[str, PublicHoliday],
) -> str:
    eid = _norm_id(log.entity_id)
    details = log.details or {}

    if log.entity_name == "Employee":
        emp = employees_by_id.get(eid)
        if emp:
            return f"{emp.first_name} {emp.last_name} ({emp.employee_code})"
        full_name = details.get("full_name")
        code = details.get("employee_code")
        if full_name and code:
            return f"{full_name} ({code})"
        if code:
            return f"Employee {code}"

    elif log.entity_name == "LeaveApplication":
        app = apps_by_id.get(eid)
        if app:
            owner = f"{app.employee.first_name} {app.employee.last_name}" if app.employee else "Staff"
            return f"{app.application_number} • {owner}"
        app_no = details.get("application_number") or details.get("app_no")
        if app_no:
            return f"Application {app_no}"

    elif log.entity_name == "Team":
        team = teams_by_id.get(eid)
        if team:
            return f"{team.name} ({team.code})"
        if details.get("team_name"):
            code = f" ({details['team_code']})" if details.get("team_code") else ""
            return f"{details['team_name']}{code}"

    elif log.entity_name == "PublicHoliday":
        holiday = holidays_by_id.get(eid)
        if holiday:
            return f"{holiday.name} ({holiday.holiday_date})"
        if details.get("name"):
            return str(details["name"])

    elif log.entity_name == "User":
        user = users_by_id.get(eid)
        if user:
            return _format_actor(eid, users_by_id)
        if details.get("email"):
            return str(details["email"])

    elif log.entity_name == "LeaveBalance":
        emp = employees_by_id.get(eid)
        if emp:
            return f"{emp.first_name} {emp.last_name} ({emp.employee_code})"
        if details.get("year") and details.get("employees_allocated") is not None:
            return f"All Active Staff ({details['year']} Policy)"

    label_prefix = _ENTITY_TYPE_LABELS.get(log.entity_name, log.entity_name)
    return f"{label_prefix} (Archived)"


def _format_employee_changes(changes: dict[str, Any], teams_by_id: dict[str, Team]) -> str:
    if not changes:
        return "Saved employee profile with no field changes."
    parts: list[str] = []
    for field, diff in changes.items():
        if not isinstance(diff, dict):
            parts.append(f"{_humanize_key(field)} updated to {diff}")
            continue
        old_val = diff.get("old")
        new_val = diff.get("new")
        if field == "team_id":
            parts.append(f"Team changed from {_format_team_ref(old_val, teams_by_id)} to {_format_team_ref(new_val, teams_by_id)}")
        else:
            parts.append(f"{_humanize_key(field)} changed from {old_val or 'None'} to {new_val or 'None'}")
    return "; ".join(parts) + "."


def _build_audit_summary(
    log: AuditLog,
    teams_by_id: dict[str, Team],
    apps_by_id: dict[str, LeaveApplication],
) -> str:
    details = log.details or {}
    action = log.action
    app = apps_by_id.get(_norm_id(log.entity_id)) if log.entity_name == "LeaveApplication" else None

    if action == "SUBMIT_APPLICATION":
        app_no = details.get("app_no") or (app.application_number if app else "leave request")
        days = details.get("days") or (float(app.total_days) if app else None)
        dates = f" ({app.start_date} to {app.end_date})" if app else ""
        days_text = f" for {days:g} working day(s)" if days is not None else ""
        return f"Submitted {app_no}{days_text}{dates}."

    if action in ("APPROVE_APPLICATION", "REJECT_APPLICATION"):
        verb = "Approved" if action == "APPROVE_APPLICATION" else "Rejected"
        reason_note = f" Reason: {details['reason']}" if details.get("reason") else ""
        if app:
            owner = f" for {app.employee.first_name} {app.employee.last_name}" if app.employee else ""
            lt_name = f" ({app.leave_type.name})" if app.leave_type else ""
            return f"{verb} {app.application_number}{lt_name} covering {app.start_date} to {app.end_date} ({float(app.total_days):g} days){owner}.{reason_note}"
        app_no = details.get("application_number") or "leave request"
        status_note = f" (status: {details['status'].replace('_', ' ').title()})" if details.get("status") else ""
        return f"{verb} {app_no}{status_note}.{reason_note}"

    if action == "CANCEL_APPLICATION":
        app_no = details.get("application_number") or (app.application_number if app else "leave request")
        days_rel = details.get("days_released")
        rel_text = f" and released {days_rel:g} reserved day(s)" if days_rel is not None else ""
        return f"Cancelled {app_no}{rel_text}."

    if action == "TEAM_CAPACITY_OVERRIDE_AUTHORIZED":
        app_no = details.get("application_number") or (app.application_number if app else "leave request")
        team_name = details.get("team_name") or "team"
        just = details.get("justification") or "No justification recorded"
        return f"Authorized capacity exception for {app_no} ({team_name}): {just}"

    if action == "UPDATE_TEAM_CAPACITY_CONFIG":
        team_name = details.get("team_name") or "Team"
        new_vals = details.get("new_values") or {}
        max_l = new_vals.get("max_concurrent_leave")
        min_s = new_vals.get("min_active_staff")
        active = "Enabled" if new_vals.get("is_capacity_active", True) else "Disabled"
        return f"Updated {team_name} limits: Max Concurrent Leave = {max_l}, Min Active Staff = {min_s} ({active})."

    if action == "REASSIGN_EMPLOYEE_TEAM":
        old_t = _format_team_ref(details.get("old_team_id"), teams_by_id)
        new_t = _format_team_ref(details.get("new_team_id"), teams_by_id)
        return f"Reassigned employee team from {old_t} to {new_t}."

    if action == "UPDATE_EMPLOYEE":
        return _format_employee_changes(details.get("changes") or {}, teams_by_id)

    if action == "TOGGLE_EMPLOYEE_STATUS":
        state_text = "Activated (login enabled)" if details.get("is_active") else "Deactivated (login disabled, excluded from capacity)"
        return f"Account status changed to {state_text}."

    if action == "DELETE_EMPLOYEE":
        role_val = details.get("role") or "CALL_CENTER"
        team_label = _format_team_ref(details.get("team_id"), teams_by_id)
        apps_cnt = details.get("deleted_applications_count", 0)
        mode = "Forced removal" if details.get("forced") else "Standard removal"
        return f"{mode} of {details.get('email', 'account')} ({role_val}, {team_label}); cleared {apps_cnt} leave record(s)."

    if action == "BULK_ALLOCATE_BALANCES":
        return f"Allocated {details.get('year', '')} leave policy entitlements to {details.get('employees_allocated', 0)} active employee(s)."

    if action == "CHANGE_PASSWORD":
        return f"Password updated for {details.get('email', 'user account')}."

    if action == "HOLIDAY_LEAVE_RECALCULATION":
        h_name = details.get("holiday_name", "Public holiday")
        h_date = details.get("holiday_date", "")
        refund = details.get("refunded_days", details.get("days_refunded"))
        refund_note = f"; refunded {refund} day(s)" if refund is not None else ""
        return f"Recalculated leave due to {h_name} ({h_date}){refund_note}."

    if action in ("GOVERNMENT_HOLIDAY_PUBLISHED", "GOVERNMENT_HOLIDAY_FLAGGED"):
        verb = "Auto-published" if details.get("is_published") else "Flagged"
        return f"{verb} holiday {details.get('name', '')} on {details.get('holiday_date', '')}."

    if not details:
        return f"{_ACTION_LABELS.get(action, _humanize_key(action))} completed."

    clean_parts = [
        f"{_humanize_key(k)}: {v}"
        for k, v in details.items()
        if v is not None and not str(k).endswith("_id")
    ]
    return "; ".join(clean_parts) if clean_parts else "Action recorded."


@router.get("/utilization")
async def get_leave_utilization(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR))
):
    stmt = select(
        Employee.first_name,
        Employee.last_name,
        Employee.employee_code,
        func.coalesce(func.sum(LeaveApplication.total_days), 0).label("total_leave_days_taken")
    ).outerjoin(
        LeaveApplication,
        (LeaveApplication.employee_id == Employee.id) & (LeaveApplication.status == ApplicationStatus.ADMIN_APPROVED)
    ).group_by(Employee.id, Employee.first_name, Employee.last_name, Employee.employee_code)

    res = await db.execute(stmt)
    return [
        {
            "employee_code": row[2],
            "employee_name": f"{row[0]} {row[1]}",
            "approved_days_taken": float(row[3])
        }
        for row in res.fetchall()
    ]


@router.get("/audit-logs")
async def get_audit_logs(
    limit: int = Query(default=50, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN))
):
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)
    res = await db.execute(stmt)
    logs = res.scalars().all()

    emp_res = await db.execute(select(Employee).options(selectinload(Employee.user)))
    employees_by_id = {_norm_id(e.id): e for e in emp_res.scalars().all()}

    user_res = await db.execute(select(User).options(selectinload(User.employee)))
    users_by_id = {_norm_id(u.id): u for u in user_res.scalars().all()}

    team_res = await db.execute(select(Team))
    teams_by_id = {_norm_id(t.id): t for t in team_res.scalars().all()}

    app_res = await db.execute(
        select(LeaveApplication).options(
            selectinload(LeaveApplication.employee),
            selectinload(LeaveApplication.leave_type),
        )
    )
    apps_by_id = {_norm_id(a.id): a for a in app_res.scalars().all()}

    hol_res = await db.execute(select(PublicHoliday))
    holidays_by_id = {_norm_id(h.id): h for h in hol_res.scalars().all()}

    return [
        {
            "id": str(log.id),
            "user_id": str(log.user_id) if log.user_id else None,
            "actor_name": _format_actor(log.user_id, users_by_id),
            "action": log.action,
            "action_label": _ACTION_LABELS.get(log.action, _humanize_key(log.action)),
            "entity_name": log.entity_name,
            "entity_type_label": _ENTITY_TYPE_LABELS.get(log.entity_name, log.entity_name),
            "entity_id": str(log.entity_id),
            "entity_label": _resolve_entity_label(
                log,
                employees_by_id,
                users_by_id,
                teams_by_id,
                apps_by_id,
                holidays_by_id,
            ),
            "summary": _build_audit_summary(log, teams_by_id, apps_by_id),
            "details": log.details,
            "created_at": log.created_at,
        }
        for log in logs
    ]

