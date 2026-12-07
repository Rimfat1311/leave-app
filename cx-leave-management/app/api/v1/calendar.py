from datetime import date, datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict
from uuid import UUID
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import select, and_, extract
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, require_roles
from app.core.database import get_db
from app.models.enums import ApplicationStatus, HolidayConfirmation, HolidaySourceType, UserRole
from app.models.models import Employee, LeaveApplication, PublicHoliday, User
from app.services.holiday_sync_service import (
    process_verified_government_holiday, run_comprehensive_holiday_sync, sync_state
)

router = APIRouter(prefix="/calendar", tags=["Calendar & Holidays"])


class PublicHolidayCreate(BaseModel):
    name: str
    holiday_date: date
    is_recurring: bool = False


class PublicHolidayResponse(BaseModel):
    id: UUID
    name: str
    holiday_date: date
    is_recurring: bool
    is_published: bool = True
    confirmation_status: str = "PREDICTED"
    source_type: str = "STATUTORY_LIBRARY"
    country_code: str = "NG"
    jurisdiction: str = "NATIONAL"
    source_details: Optional[str] = None
    official_announcement_url: Optional[str] = None
    detected_at: Optional[datetime] = None
    last_synced_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class GovtAnnouncementPayload(BaseModel):
    name: str
    holiday_date: date
    announcement_url: Optional[str] = ""
    source_details: Optional[str] = "Federal Government of Nigeria Official Announcement"
    jurisdiction: Optional[str] = "NATIONAL"
    is_verified: bool = True
    auto_publish: bool = True


@router.get("/team-view")
async def get_team_calendar(
    start_date: date = Query(...),
    end_date: date = Query(...),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user)
):
    """Returns active and approved leaves across active staff in the organization for roster scheduling."""
    stmt = (
        select(LeaveApplication)
        .join(Employee, LeaveApplication.employee_id == Employee.id)
        .join(User, Employee.user_id == User.id)
        .where(
            User.is_active.is_(True),
            LeaveApplication.status.in_([
                ApplicationStatus.SUBMITTED,
                ApplicationStatus.SUPERVISOR_APPROVED,
                ApplicationStatus.ADMIN_APPROVED
            ]),
            LeaveApplication.start_date <= end_date,
            LeaveApplication.end_date >= start_date
        )
    )
    res = await db.execute(stmt)
    apps = res.scalars().all()
    return [
        {
            "application_id": str(a.id),
            "employee_id": str(a.employee_id),
            "start_date": a.start_date,
            "end_date": a.end_date,
            "status": a.status.value,
            "days": float(a.total_days)
        }
        for a in apps
    ]


@router.get("/public-holidays", response_model=list[PublicHolidayResponse])
async def list_public_holidays(
    year: Optional[int] = Query(None, description="Filter holidays by calendar year"),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user)
):
    stmt = select(PublicHoliday).order_by(PublicHoliday.holiday_date.asc())
    if year:
        stmt = stmt.where(extract("year", PublicHoliday.holiday_date) == year)
    res = await db.execute(stmt)
    return res.scalars().all()


@router.post("/public-holidays", response_model=PublicHolidayResponse)
async def create_public_holiday(
    payload: PublicHolidayCreate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN))
):
    holiday = PublicHoliday(
        name=payload.name,
        holiday_date=payload.holiday_date,
        is_recurring=payload.is_recurring,
        is_published=True,
        confirmation_status=HolidayConfirmation.OFFICIALLY_CONFIRMED,
        source_type=HolidaySourceType.MANUAL_ADMIN,
        country_code="NG",
        jurisdiction="NATIONAL",
        source_details="Manually added by HR Admin"
    )
    db.add(holiday)
    await db.commit()
    await db.refresh(holiday)
    return holiday


@router.post("/public-holidays/sync")
async def trigger_holiday_sync(
    country: str = Query("NG", description="Country code (ISO)"),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN))
):
    """
    Manually triggers comprehensive 3-tier holiday synchronization:
    Statutory library (5 rolling years) + Nager.Date API + Government monitoring.
    """
    res = await run_comprehensive_holiday_sync(db, country=country)
    return res


@router.get("/public-holidays/sync-status")
async def get_holiday_sync_status(
    _: User = Depends(get_current_user)
):
    """
    Returns telemetry and health status of the background holiday sync engine.
    """
    return sync_state


@router.post("/public-holidays/announce-government-holiday")
async def announce_government_holiday(
    payload: GovtAnnouncementPayload,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN))
):
    """
    Receives and processes verified government public holiday declarations:
    - Automatically publishes without requiring HR approval
    - Updates movable holiday dates safely
    - Recalculates affected leave applications and issues balance refunds
    """
    result = await process_verified_government_holiday(
        db=db,
        holiday_name=payload.name,
        holiday_date=payload.holiday_date,
        announcement_url=payload.announcement_url or "",
        source_details=payload.source_details or "Federal Government Declaration",
        jurisdiction=payload.jurisdiction or "NATIONAL",
        is_verified=payload.is_verified,
        auto_publish=payload.auto_publish
    )
    return result

