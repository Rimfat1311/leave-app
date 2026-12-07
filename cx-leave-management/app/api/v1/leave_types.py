from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, require_roles
from app.core.database import get_db
from app.models.enums import UserRole
from app.models.models import LeaveType, User
from app.schemas.leave import LeaveTypeCreate, LeaveTypeResponse

router = APIRouter(prefix="/leave-types", tags=["Leave Types"])


@router.get("", response_model=list[LeaveTypeResponse])
async def list_leave_types(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user)
):
    stmt = select(LeaveType).where(LeaveType.is_active.is_(True))
    res = await db.execute(stmt)
    return res.scalars().all()


@router.post("", response_model=LeaveTypeResponse, status_code=status.HTTP_201_CREATED)
async def create_leave_type(
    payload: LeaveTypeCreate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_roles(UserRole.ADMIN))
):
    exists = await db.execute(select(LeaveType).where(LeaveType.code == payload.code.upper()))
    if exists.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Leave type code already exists")

    new_type = LeaveType(
        code=payload.code.upper(),
        name=payload.name,
        description=payload.description,
        is_paid=payload.is_paid,
        annual_days=payload.annual_days,
        requires_attachment=payload.requires_attachment,
        requires_admin_final_approval=payload.requires_admin_final_approval
    )
    db.add(new_type)
    await db.commit()
    await db.refresh(new_type)
    return new_type

