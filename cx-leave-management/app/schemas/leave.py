from datetime import date, datetime
from decimal import Decimal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field
from app.models.enums import ApplicationStatus, ApprovalStage, ApprovalStatus


class LeaveTypeCreate(BaseModel):
    code: str
    name: str
    description: str | None = None
    is_paid: bool = True
    annual_days: Decimal = Field(default=Decimal("20.00"), ge=0)
    requires_attachment: bool = False
    requires_admin_final_approval: bool = True


class LeaveTypeResponse(LeaveTypeCreate):
    id: UUID
    is_active: bool

    model_config = ConfigDict(from_attributes=True)


class LeaveApplicationCreate(BaseModel):
    leave_type_id: UUID
    start_date: date
    end_date: date
    reason: str
    is_deferred_leave: bool = False
    deferred_ledger_id: UUID | None = None


class CalculateDaysRequest(BaseModel):
    start_date: date
    end_date: date


class CalculateDaysResponse(BaseModel):
    start_date: date
    end_date: date
    business_days: Decimal


class ApprovalDetailResponse(BaseModel):
    id: UUID
    stage: ApprovalStage
    status: ApprovalStatus
    approver_id: UUID
    comments: str | None = None
    actioned_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class LeaveApplicationResponse(BaseModel):
    id: UUID
    application_number: str
    employee_id: UUID
    leave_type_id: UUID
    start_date: date
    end_date: date
    total_days: Decimal
    reason: str
    status: ApplicationStatus
    rejection_reason: str | None = None
    is_capacity_override: bool = False
    capacity_override_reason: str | None = None
    capacity_warning: str | None = None
    is_deferred_leave: bool = False
    deferred_ledger_id: UUID | None = None
    created_at: datetime
    approvals: list[ApprovalDetailResponse] = []

    model_config = ConfigDict(from_attributes=True)


class LeaveBalanceResponse(BaseModel):
    id: UUID
    leave_type_code: str
    leave_type_name: str
    year: int
    opening_balance: Decimal
    accrued_days: Decimal
    used_days: Decimal
    pending_days: Decimal
    carry_forward_days: Decimal
    remaining_days: float

    model_config = ConfigDict(from_attributes=True)


class BalanceAdjustmentRequest(BaseModel):
    employee_id: UUID
    leave_type_id: UUID
    year: int
    days: Decimal
    reason: str


class BalanceTransactionResponse(BaseModel):
    id: UUID
    balance_id: UUID
    transaction_type: str
    days: Decimal
    reason: str
    reference_id: UUID | None = None
    performed_by: UUID
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class BalanceAllocationRequest(BaseModel):
    employee_id: UUID | None = None
    year: int | None = None
    leave_type_id: UUID | None = None


class BalanceAllocationResponse(BaseModel):
    message: str
    allocated_count: int
    year: int
    balances: list[LeaveBalanceResponse] = []


