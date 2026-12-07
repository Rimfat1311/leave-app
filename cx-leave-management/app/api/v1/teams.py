from datetime import date
from typing import List, Optional
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.api.deps import get_current_user, require_roles
from app.core.database import get_db
from app.models.enums import UserRole
from app.models.models import Employee, Team, User
from app.services.audit_service import log_audit_event
from app.services.capacity_service import (
    check_team_capacity,
    get_team_capacity_forecast,
    get_team_operational_coverage,
)

router = APIRouter(prefix="/teams", tags=["Team Capacity & Management"])


class TeamCapacityUpdate(BaseModel):
    max_concurrent_leave: Optional[int] = None
    min_active_staff: Optional[int] = None
    is_capacity_active: Optional[bool] = None
    capacity_effective_date: Optional[date] = None


class CheckCapacityRequest(BaseModel):
    employee_id: Optional[UUID] = None
    start_date: date
    end_date: date


class TeamMemberResponse(BaseModel):
    id: UUID
    employee_code: str
    first_name: str
    last_name: str

    model_config = ConfigDict(from_attributes=True)


class TeamResponse(BaseModel):
    id: UUID
    name: str
    code: str
    supervisor_id: Optional[UUID] = None
    max_concurrent_leave: int
    min_active_staff: int
    is_capacity_active: bool
    capacity_effective_date: Optional[date] = None
    member_count: int = 0
    members: List[TeamMemberResponse] = []

    model_config = ConfigDict(from_attributes=True)


def _serialize_team(t: Team) -> TeamResponse:
    active_members = sorted(
        [m for m in t.members if m.user and m.user.is_active],
        key=lambda m: (m.first_name or "", m.last_name or "")
    )
    return TeamResponse(
        id=t.id,
        name=t.name,
        code=t.code,
        supervisor_id=t.supervisor_id,
        max_concurrent_leave=t.max_concurrent_leave,
        min_active_staff=t.min_active_staff,
        is_capacity_active=t.is_capacity_active,
        capacity_effective_date=t.capacity_effective_date,
        member_count=len(active_members),
        members=[TeamMemberResponse.model_validate(m) for m in active_members],
    )


@router.get("", response_model=List[TeamResponse])
async def list_teams(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user)
):
    """Lists all teams with capacity configurations and active members."""
    stmt = (
        select(Team)
        .options(selectinload(Team.members).selectinload(Employee.user))
        .order_by(Team.name.asc())
    )
    res = await db.execute(stmt)
    teams = res.scalars().all()
    return [_serialize_team(t) for t in teams]


@router.get("/operational-coverage")
async def get_operational_coverage(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user)
):
    """Returns live team operational coverage summary for Dashboard."""
    return await get_team_operational_coverage(db)


@router.get("/forecasting")
async def get_capacity_forecasting(
    days: int = Query(default=30, ge=30, le=90),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN, UserRole.SUPERVISOR))
):
    """
    Capacity Forecasting Endpoint (Phase 9):
    Returns projected staffing levels and identifies prospective capacity shortages
    across 30, 60, or 90 days.
    """
    return await get_team_capacity_forecast(db, days=days)


@router.post("/check-capacity")
async def check_capacity_endpoint(
    payload: CheckCapacityRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Evaluates team capacity for requested dates and returns warnings
    without creating or submitting an application.
    """
    emp_id = payload.employee_id
    if not emp_id:
        if not current_user.employee:
            raise HTTPException(status_code=400, detail="Current user has no associated employee profile")
        emp_id = current_user.employee.id

    return await check_team_capacity(
        db=db,
        employee_id=emp_id,
        start_date=payload.start_date,
        end_date=payload.end_date
    )


@router.post("/{team_id}/reassign-employee/{employee_id}")
async def reassign_employee_team(
    team_id: UUID,
    employee_id: UUID,
    db: AsyncSession = Depends(get_db),
    admin_user: User = Depends(require_roles(UserRole.ADMIN))
):
    """Reassigns an employee to a CX operational team."""
    team = await db.get(Team, team_id)
    if not team:
        raise HTTPException(status_code=404, detail="Team not found")

    emp = await db.get(Employee, employee_id)
    if not emp:
        raise HTTPException(status_code=404, detail="Employee not found")

    old_team_id = emp.team_id
    emp.team_id = team.id
    await log_audit_event(
        db,
        admin_user.id,
        "REASSIGN_EMPLOYEE_TEAM",
        "Employee",
        emp.id,
        {
            "employee_code": emp.employee_code,
            "old_team_id": str(old_team_id) if old_team_id else None,
            "new_team_id": str(team.id),
            "team_code": team.code,
        }
    )
    await db.commit()
    return {"message": f"Reassigned {emp.first_name} {emp.last_name} to {team.name}"}


@router.get("/{team_id}", response_model=TeamResponse)
async def get_team(
    team_id: UUID,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user)
):
    stmt = (
        select(Team)
        .where(Team.id == team_id)
        .options(selectinload(Team.members).selectinload(Employee.user))
    )
    res = await db.execute(stmt)
    t = res.scalar_one_or_none()
    if not t:
        raise HTTPException(status_code=404, detail="Team not found")

    return _serialize_team(t)


@router.patch("/{team_id}/capacity", response_model=TeamResponse)
async def update_team_capacity(
    team_id: UUID,
    payload: TeamCapacityUpdate,
    db: AsyncSession = Depends(get_db),
    admin_user: User = Depends(require_roles(UserRole.ADMIN))
):
    """Allows authorized HR Administrators to configure team capacity limits without code changes."""
    stmt = (
        select(Team)
        .where(Team.id == team_id)
        .options(selectinload(Team.members).selectinload(Employee.user))
    )
    res = await db.execute(stmt)
    t = res.scalar_one_or_none()
    if not t:
        raise HTTPException(status_code=404, detail="Team not found")

    old_values = {
        "max_concurrent_leave": t.max_concurrent_leave,
        "min_active_staff": t.min_active_staff,
        "is_capacity_active": t.is_capacity_active,
        "capacity_effective_date": str(t.capacity_effective_date) if t.capacity_effective_date else None
    }

    if payload.max_concurrent_leave is not None:
        if payload.max_concurrent_leave < 0:
            raise HTTPException(status_code=400, detail="Max concurrent leave cannot be negative")
        t.max_concurrent_leave = payload.max_concurrent_leave

    if payload.min_active_staff is not None:
        if payload.min_active_staff < 0:
            raise HTTPException(status_code=400, detail="Min active staff cannot be negative")
        t.min_active_staff = payload.min_active_staff

    if payload.is_capacity_active is not None:
        t.is_capacity_active = payload.is_capacity_active

    if payload.capacity_effective_date is not None:
        t.capacity_effective_date = payload.capacity_effective_date

    await log_audit_event(
        db,
        admin_user.id,
        "UPDATE_TEAM_CAPACITY_CONFIG",
        "Team",
        t.id,
        {
            "team_code": t.code,
            "team_name": t.name,
            "old_values": old_values,
            "new_values": {
                "max_concurrent_leave": t.max_concurrent_leave,
                "min_active_staff": t.min_active_staff,
                "is_capacity_active": t.is_capacity_active,
                "capacity_effective_date": str(t.capacity_effective_date) if t.capacity_effective_date else None
            }
        }
    )

    await db.commit()
    res_refreshed = await db.execute(
        select(Team)
        .where(Team.id == team_id)
        .options(selectinload(Team.members).selectinload(Employee.user))
    )
    return _serialize_team(res_refreshed.scalar_one())
