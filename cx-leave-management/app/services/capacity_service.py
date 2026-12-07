from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional
from uuid import UUID
from fastapi import HTTPException, status
from sqlalchemy import and_, or_, select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.core.database import for_update
from app.models.enums import ApplicationStatus, UserRole
from app.models.models import Employee, LeaveApplication, PublicHoliday, Team, User
from app.services.audit_service import log_audit_event
from app.services.leave_service import calculate_working_days


async def get_working_days_set(db: AsyncSession, start_date: date, end_date: date) -> List[date]:
    """Generates all dates between start_date and end_date excluding weekends and published holidays."""
    stmt = select(PublicHoliday.holiday_date).where(
        PublicHoliday.holiday_date.between(start_date, end_date),
        PublicHoliday.is_published.is_(True)
    )
    res = await db.execute(stmt)
    holiday_set = {row[0] for row in res.fetchall()}

    working_days = []
    curr = start_date
    one_day = timedelta(days=1)
    while curr <= end_date:
        if curr.weekday() < 5 and curr not in holiday_set:
            working_days.append(curr)
        curr += one_day
    return working_days


async def check_team_capacity(
    db: AsyncSession,
    employee_id: UUID,
    start_date: date,
    end_date: date,
    exclude_application_id: Optional[UUID] = None,
    include_pending: bool = True,
) -> Dict[str, Any]:
    """
    Evaluates team capacity for requested working dates:
    1. Identifies the employee's team.
    2. Retrieves team active capacity configuration.
    3. Finds all overlapping approved/pending leaves for team members on each working date.
    4. Evaluates if any date exceeds max_concurrent_leave or violates min_active_staff.
    """
    # 1. Fetch Employee with team
    stmt_emp = select(Employee).where(Employee.id == employee_id).options(selectinload(Employee.team))
    res_emp = await db.execute(stmt_emp)
    employee = res_emp.scalar_one_or_none()

    if not employee or not employee.team_id:
        return {
            "has_conflict": False,
            "team_id": None,
            "team_name": None,
            "team_code": None,
            "max_concurrent_leave": 0,
            "min_active_staff": 0,
            "total_members": 0,
            "exceeded_dates": [],
            "max_absent_on_any_day": 0,
            "warning_message": None
        }

    team = employee.team
    if not team.is_capacity_active:
        return {
            "has_conflict": False,
            "team_id": str(team.id),
            "team_name": team.name,
            "team_code": team.code,
            "max_concurrent_leave": team.max_concurrent_leave,
            "min_active_staff": team.min_active_staff,
            "total_members": 0,
            "exceeded_dates": [],
            "max_absent_on_any_day": 0,
            "warning_message": None
        }

    # 2. Get total active team members count (exclude deactivated accounts)
    stmt_members = (
        select(func.count(Employee.id))
        .join(User, Employee.user_id == User.id)
        .where(Employee.team_id == team.id, User.is_active.is_(True))
    )
    res_members = await db.execute(stmt_members)
    total_team_members = res_members.scalar() or 0

    # 3. Get requested working dates (excluding weekends & holidays)
    working_dates = await get_working_days_set(db, start_date, end_date)
    if not working_dates:
        return {
            "has_conflict": False,
            "team_id": str(team.id),
            "team_name": team.name,
            "team_code": team.code,
            "max_concurrent_leave": team.max_concurrent_leave,
            "min_active_staff": team.min_active_staff,
            "total_members": total_team_members,
            "exceeded_dates": [],
            "max_absent_on_any_day": 0,
            "warning_message": None
        }

    # 4. Fetch overlapping leaves for active team members.
    # Advisory checks (include_pending=True) warn on submitted requests too;
    # Approval lock checks (include_pending=False) only count already-approved leaves.
    capacity_statuses = [
        ApplicationStatus.SUPERVISOR_APPROVED,
        ApplicationStatus.ADMIN_APPROVED,
    ]
    if include_pending:
        capacity_statuses.append(ApplicationStatus.SUBMITTED)

    stmt_leaves = (
        select(LeaveApplication)
        .join(Employee, LeaveApplication.employee_id == Employee.id)
        .join(User, Employee.user_id == User.id)
        .where(
            Employee.team_id == team.id,
            User.is_active.is_(True),
            LeaveApplication.employee_id != employee_id,  # Exclude applicant's own records
            LeaveApplication.status.in_(capacity_statuses),
            LeaveApplication.start_date <= end_date,
            LeaveApplication.end_date >= start_date
        )
    )
    if exclude_application_id:
        stmt_leaves = stmt_leaves.where(LeaveApplication.id != exclude_application_id)

    res_leaves = await db.execute(stmt_leaves)
    existing_leaves = res_leaves.scalars().all()

    # 5. Check daily staffing per working date
    exceeded_dates = []
    max_absent_found = 0

    for d in working_dates:
        # Count distinct team members on leave on this date
        absent_emp_ids = {
            app.employee_id for app in existing_leaves
            if app.start_date <= d <= app.end_date
        }
        current_absent = len(absent_emp_ids)
        new_absent = current_absent + 1  # including the applicant
        if new_absent > max_absent_found:
            max_absent_found = new_absent

        remaining_staff = total_team_members - new_absent

        # Check if capacity rules are effective for this specific date
        is_effective = team.is_capacity_active
        if is_effective and team.capacity_effective_date:
            if d < team.capacity_effective_date:
                is_effective = False

        # Violates either max allowed concurrent leave or min active staff
        if is_effective and (new_absent > team.max_concurrent_leave or remaining_staff < team.min_active_staff):
            exceeded_dates.append(d.isoformat())

    has_conflict = len(exceeded_dates) > 0
    warning_message = None
    if has_conflict:
        warning_message = (
            f"TEAM CAPACITY NOTICE: Team '{team.name}' permits a maximum of {team.max_concurrent_leave} employee(s) "
            f"on simultaneous leave with at least {team.min_active_staff} active on duty. "
            f"Requested period overlaps with existing leave on {len(exceeded_dates)} working date(s) "
            f"({', '.join(exceeded_dates[:3])}{'...' if len(exceeded_dates) > 3 else ''}). "
            f"Your request may affect operational coverage and requires supervisor review."
        )

    return {
        "has_conflict": has_conflict,
        "team_id": str(team.id),
        "team_name": team.name,
        "team_code": team.code,
        "max_concurrent_leave": team.max_concurrent_leave,
        "min_active_staff": team.min_active_staff,
        "total_members": total_team_members,
        "exceeded_dates": exceeded_dates,
        "max_absent_on_any_day": max_absent_found,
        "warning_message": warning_message
    }


async def validate_approval_capacity_with_lock(
    db: AsyncSession,
    application: LeaveApplication,
    approver_user: User,
    override: bool = False,
    justification: Optional[str] = None
) -> Dict[str, Any]:
    """
    CRITICAL ENTERPRISE REQUIREMENT:
    Validates capacity atomically during approval with database row locking.
    Prevents race conditions if two supervisors approve simultaneous requests.
    Supports authorized override with mandatory business justification and audit log.
    """
    # 1. Fetch employee to find team
    stmt_emp = select(Employee).where(Employee.id == application.employee_id)
    res_emp = await db.execute(stmt_emp)
    employee = res_emp.scalar_one_or_none()

    if not employee or not employee.team_id:
        return {"validated": True, "capacity_check": None}

    # 2. Lock the team row using SELECT ... FOR UPDATE (when on PostgreSQL or safe equivalent)
    team_stmt = select(Team).where(Team.id == employee.team_id)
    team_stmt = for_update(team_stmt, db)
    team_res = await db.execute(team_stmt)
    team = team_res.scalar_one_or_none()

    if not team or not team.is_capacity_active:
        return {"validated": True, "capacity_check": None}

    # 3. Check capacity against already-approved leaves (excluding this application itself)
    capacity_check = await check_team_capacity(
        db=db,
        employee_id=application.employee_id,
        start_date=application.start_date,
        end_date=application.end_date,
        exclude_application_id=application.id,
        include_pending=False,
    )

    if capacity_check["has_conflict"]:
        if not override:
            dates_str = ", ".join(capacity_check["exceeded_dates"][:4])
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Team Leave Capacity Exceeded for team '{team.name}'. "
                    f"Maximum simultaneous leave is {team.max_concurrent_leave} (exceeded on: {dates_str}). "
                    f"Approval requires an authorized capacity override with business justification."
                )
            )

        # OVERRIDE FLOW
        # 1. Verify approver has Supervisor or Admin role
        if approver_user.role not in [UserRole.SUPERVISOR, UserRole.ADMIN]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only authorized Supervisors and HR Administrators can authorize a team capacity override."
            )

        # 2. Require mandatory justification
        if not justification or not justification.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A valid business justification is mandatory for authorizing a capacity override."
            )

        # 3. Apply override metadata
        application.is_capacity_override = True
        application.capacity_override_reason = justification.strip()
        application.capacity_override_by = approver_user.id
        application.capacity_override_at = datetime.now(timezone.utc)

        # 4. Record audit log
        await log_audit_event(
            db,
            approver_user.id,
            "TEAM_CAPACITY_OVERRIDE_AUTHORIZED",
            "LeaveApplication",
            application.id,
            {
                "team_id": str(team.id),
                "team_name": team.name,
                "team_code": team.code,
                "max_concurrent_leave": team.max_concurrent_leave,
                "min_active_staff": team.min_active_staff,
                "exceeded_dates": capacity_check["exceeded_dates"],
                "justification": justification.strip(),
                "application_number": application.application_number,
                "resulting_absence_count": capacity_check["max_absent_on_any_day"]
            }
        )

        # 5. Notify HR Administrators of authorized capacity override exception
        from app.services.notification_service import notify_hr_of_capacity_override
        await notify_hr_of_capacity_override(
            db=db,
            application=application,
            approver=approver_user,
            justification=justification.strip()
        )

    return {"validated": True, "capacity_check": capacity_check}


async def get_team_operational_coverage(db: AsyncSession) -> List[Dict[str, Any]]:
    """
    Returns operational coverage summary across all teams for the Leave Dashboard:
    - Total members
    - Currently on leave today
    - Available staff
    - Maximum simultaneous leave capacity
    - Capacity utilization %
    - Dates with potential shortages
    """
    stmt_teams = select(Team).order_by(Team.name.asc())
    res_teams = await db.execute(stmt_teams)
    teams = res_teams.scalars().all()

    today = date.today()
    coverage_list = []

    for t in teams:
        # Total active members (exclude deactivated accounts)
        stmt_m = (
            select(func.count(Employee.id))
            .join(User, Employee.user_id == User.id)
            .where(Employee.team_id == t.id, User.is_active.is_(True))
        )
        res_m = await db.execute(stmt_m)
        total_members = res_m.scalar() or 0

        # Active team members on approved leave today
        stmt_today_leave = (
            select(func.count(func.distinct(LeaveApplication.employee_id)))
            .join(Employee, LeaveApplication.employee_id == Employee.id)
            .join(User, Employee.user_id == User.id)
            .where(
                Employee.team_id == t.id,
                User.is_active.is_(True),
                LeaveApplication.status == ApplicationStatus.ADMIN_APPROVED,
                LeaveApplication.start_date <= today,
                LeaveApplication.end_date >= today
            )
        )
        res_today = await db.execute(stmt_today_leave)
        on_leave_today = res_today.scalar() or 0

        available_today = max(0, total_members - on_leave_today)
        utilization = 0.0
        if t.max_concurrent_leave > 0:
            utilization = round((on_leave_today / t.max_concurrent_leave) * 100, 1)

        coverage_list.append({
            "team_id": str(t.id),
            "team_name": t.name,
            "team_code": t.code,
            "max_concurrent_leave": t.max_concurrent_leave,
            "min_active_staff": t.min_active_staff,
            "is_capacity_active": t.is_capacity_active,
            "capacity_effective_date": str(t.capacity_effective_date) if t.capacity_effective_date else None,
            "total_members": total_members,
            "on_leave_today": on_leave_today,
            "available_today": available_today,
            "utilization_pct": utilization,
            "has_shortage_today": available_today < t.min_active_staff or on_leave_today > t.max_concurrent_leave
        })

    return coverage_list


async def get_team_capacity_forecast(
    db: AsyncSession,
    days: int = 30
) -> Dict[str, Any]:
    """
    Capacity Forecasting Engine (Phase 9):
    Projects staffing levels and highlights prospective capacity shortages for 30, 60, or 90 days ahead.
    Calculates for every working day (excluding weekends and published statutory/government holidays):
    - Approved absences (ApplicationStatus.ADMIN_APPROVED, SUPERVISOR_APPROVED)
    - Relevant pending requests (ApplicationStatus.SUBMITTED)
    - Projected active staff
    - Minimum duty violations
    - Concurrent leave threshold breaches
    """
    if days not in [30, 60, 90]:
        days = 30

    today = date.today()
    forecast_end = today + timedelta(days=days)

    working_days = await get_working_days_set(db, today, forecast_end)

    stmt_teams = (
        select(Team)
        .options(selectinload(Team.members).selectinload(Employee.user))
        .order_by(Team.name.asc())
    )
    res_teams = await db.execute(stmt_teams)
    teams = res_teams.scalars().all()

    active_statuses = [
        ApplicationStatus.SUBMITTED,
        ApplicationStatus.SUPERVISOR_APPROVED,
        ApplicationStatus.ADMIN_APPROVED
    ]
    stmt_leaves = (
        select(LeaveApplication)
        .options(selectinload(LeaveApplication.employee).selectinload(Employee.user))
        .where(
            LeaveApplication.status.in_(active_statuses),
            LeaveApplication.start_date <= forecast_end,
            LeaveApplication.end_date >= today
        )
    )
    res_leaves = await db.execute(stmt_leaves)
    all_leaves = res_leaves.scalars().all()

    team_forecasts = []
    total_shortages_across_all = 0

    for team in teams:
        active_members = [m for m in team.members if m.user and m.user.is_active]
        total_members = len(active_members)
        team_leaves = [
            l for l in all_leaves
            if l.employee and l.employee.user and l.employee.user.is_active and l.employee.team_id == team.id
        ]

        daily_breaches = []
        max_absent_in_window = 0

        for d in working_days:
            # Check effective date
            is_effective = team.is_capacity_active
            if is_effective and team.capacity_effective_date:
                if d < team.capacity_effective_date:
                    is_effective = False

            # Find absent members on this date
            day_leaves = [l for l in team_leaves if l.start_date <= d <= l.end_date]
            absent_emps = {}
            for l in day_leaves:
                if l.employee_id not in absent_emps:
                    absent_emps[l.employee_id] = {
                        "employee_id": str(l.employee_id),
                        "employee_name": f"{l.employee.first_name} {l.employee.last_name}" if l.employee else "Unknown",
                        "status": l.status.value,
                        "application_number": l.application_number
                    }

            absent_count = len(absent_emps)
            if absent_count > max_absent_in_window:
                max_absent_in_window = absent_count

            projected_active = max(0, total_members - absent_count)

            # Check breach conditions
            concurrent_breach = is_effective and (absent_count > team.max_concurrent_leave)
            duty_breach = is_effective and (projected_active < team.min_active_staff)

            if concurrent_breach or duty_breach:
                daily_breaches.append({
                    "date": d.isoformat(),
                    "day_name": d.strftime("%A"),
                    "total_members": total_members,
                    "absent_count": absent_count,
                    "projected_active_staff": projected_active,
                    "max_concurrent_leave": team.max_concurrent_leave,
                    "min_active_staff": team.min_active_staff,
                    "concurrent_breach": concurrent_breach,
                    "duty_breach": duty_breach,
                    "absent_employees": list(absent_emps.values())
                })

        total_shortages_across_all += len(daily_breaches)

        team_forecasts.append({
            "team_id": str(team.id),
            "team_name": team.name,
            "team_code": team.code,
            "total_members": total_members,
            "max_concurrent_leave": team.max_concurrent_leave,
            "min_active_staff": team.min_active_staff,
            "is_capacity_active": team.is_capacity_active,
            "capacity_effective_date": str(team.capacity_effective_date) if team.capacity_effective_date else None,
            "total_breach_days": len(daily_breaches),
            "max_absent_in_horizon": max_absent_in_window,
            "daily_breaches": daily_breaches
        })

    return {
        "horizon_days": days,
        "start_date": today.isoformat(),
        "end_date": forecast_end.isoformat(),
        "total_working_days": len(working_days),
        "total_shortages_count": total_shortages_across_all,
        "has_shortages": total_shortages_across_all > 0,
        "teams": team_forecasts
    }
