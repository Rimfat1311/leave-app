from datetime import date, datetime
from typing import List, Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field
from app.models.enums import (
    DeferralRequestStatus,
    DeferredLedgerStatus,
    QuarterlyComplianceStatus,
)


class QuarterlyComplianceItem(BaseModel):
    id: UUID
    employee_id: UUID
    employee_name: str
    employee_code: str
    team_name: Optional[str] = None
    year: int
    quarter: int
    required_days: float
    taken_days: float
    remaining_days: float
    deferred_days: float
    status: QuarterlyComplianceStatus
    last_calculated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class DeferralRequestResponse(BaseModel):
    id: UUID
    employee_id: UUID
    employee_name: Optional[str] = None
    employee_code: Optional[str] = None
    year: int
    quarter: int
    days_requested: float
    reason: str
    unavoidable_circumstances: str
    proposed_start_date: date
    proposed_end_date: date
    declaration_accepted: bool
    has_evidence: bool
    evidence_original_name: Optional[str] = None
    status: DeferralRequestStatus
    reviewed_by: Optional[UUID] = None
    reviewed_at: Optional[datetime] = None
    review_comments: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class DeferredLedgerResponse(BaseModel):
    id: UUID
    employee_id: UUID
    deferral_request_id: UUID
    source_year: int
    source_quarter: int
    valid_year: int
    valid_quarter: int
    approved_days: float
    used_days: float
    pending_days: float
    expired_days: float
    remaining_days: float
    status: DeferredLedgerStatus
    expires_at: date

    model_config = ConfigDict(from_attributes=True)


class EmployeeQuarterlyStatusResponse(BaseModel):
    year: int
    current_quarter: int
    annual_missed_rule: str
    compliances: List[QuarterlyComplianceItem]
    deferral_requests: List[DeferralRequestResponse]
    deferred_ledgers: List[DeferredLedgerResponse]


class DeferralReviewRequest(BaseModel):
    action: str = Field(..., pattern="^(APPROVE|REJECT)$")
    comments: Optional[str] = Field(default=None, max_length=1000)


class QuarterlyNotificationLogResponse(BaseModel):
    id: UUID
    employee_id: UUID
    employee_name: Optional[str] = None
    year: int
    quarter: int
    days_before_end: int
    recipient_email: str
    email_sent: bool
    attempts: int
    error_summary: Optional[str] = None
    sent_at: datetime

    model_config = ConfigDict(from_attributes=True)
