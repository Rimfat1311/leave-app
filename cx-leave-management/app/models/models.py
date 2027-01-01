import uuid
from datetime import date, datetime, timezone
from sqlalchemy import (
    Boolean, Column, Date, DateTime, Enum as SAEnum, ForeignKey,
    Index, Integer, JSON, Numeric, String, Text, UniqueConstraint, Uuid
)
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID
from sqlalchemy.orm import backref, relationship
from app.core.database import Base
from app.models.enums import (
    ApplicationStatus, ApprovalStage, ApprovalStatus, TransactionType, UserRole,
    HolidayConfirmation, HolidaySourceType,
    QuarterlyComplianceStatus, DeferralRequestStatus, DeferredLedgerStatus, CoverageStatus,
)

# Cross-database compatible GUID and JSON types (native on PostgreSQL, fallback on SQLite)
GUID = Uuid().with_variant(PG_UUID(as_uuid=True), "postgresql")
JsonType = JSON().with_variant(JSONB, "postgresql")


class User(Base):
    __tablename__ = "users"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    role = Column(SAEnum(UserRole, name="user_role_enum"), nullable=False, default=UserRole.CALL_CENTER)
    is_active = Column(Boolean, default=True, nullable=False)
    must_change_password = Column(Boolean, default=False, nullable=False)
    password_changed_at = Column(DateTime(timezone=True), nullable=True)
    token_version = Column(Integer, default=0, nullable=False)
    external_user_id = Column(String(100), unique=True, nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    employee = relationship("Employee", back_populates="user", uselist=False, cascade="all, delete-orphan")


class Team(Base):
    __tablename__ = "teams"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    name = Column(String(100), unique=True, nullable=False)
    code = Column(String(50), unique=True, nullable=False)
    supervisor_id = Column(GUID, ForeignKey("employees.id", ondelete="SET NULL"), nullable=True)
    max_concurrent_leave = Column(Integer, default=1, nullable=False)
    min_active_staff = Column(Integer, default=1, nullable=False)
    is_capacity_active = Column(Boolean, default=True, nullable=False)
    capacity_effective_date = Column(Date, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    members = relationship("Employee", back_populates="team", foreign_keys="Employee.team_id")


class Employee(Base):
    __tablename__ = "employees"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    user_id = Column(GUID, ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    employee_code = Column(String(50), unique=True, nullable=False, index=True)
    first_name = Column(String(100), nullable=False)
    last_name = Column(String(100), nullable=False)
    team_id = Column(GUID, ForeignKey("teams.id", ondelete="SET NULL"), nullable=True)
    supervisor_id = Column(GUID, ForeignKey("employees.id", ondelete="SET NULL"), nullable=True)
    hire_date = Column(Date, nullable=False)
    external_employee_id = Column(String(100), unique=True, nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    user = relationship("User", back_populates="employee")
    team = relationship("Team", back_populates="members", foreign_keys=[team_id])
    supervisor = relationship("Employee", remote_side=[id], foreign_keys=[supervisor_id], backref="subordinates")
    balances = relationship("LeaveBalance", back_populates="employee", cascade="all, delete-orphan")
    applications = relationship("LeaveApplication", back_populates="employee", cascade="all, delete-orphan")


class LeaveType(Base):
    __tablename__ = "leave_types"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    code = Column(String(50), unique=True, nullable=False, index=True)
    name = Column(String(100), nullable=False)
    description = Column(Text, nullable=True)
    is_paid = Column(Boolean, default=True, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    requires_attachment = Column(Boolean, default=False, nullable=False)
    annual_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    requires_admin_final_approval = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    balances = relationship("LeaveBalance", back_populates="leave_type")
    applications = relationship("LeaveApplication", back_populates="leave_type")


class LeaveBalance(Base):
    __tablename__ = "leave_balances"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    employee_id = Column(GUID, ForeignKey("employees.id", ondelete="CASCADE"), nullable=False)
    leave_type_id = Column(GUID, ForeignKey("leave_types.id", ondelete="CASCADE"), nullable=False)
    year = Column(Integer, nullable=False)
    opening_balance = Column(Numeric(5, 2), default=0.00, nullable=False)
    accrued_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    used_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    pending_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    carry_forward_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        UniqueConstraint("employee_id", "leave_type_id", "year", name="uq_emp_leave_year"),
    )

    employee = relationship("Employee", back_populates="balances")
    leave_type = relationship("LeaveType", back_populates="balances")
    transactions = relationship("LeaveBalanceTransaction", back_populates="balance", cascade="all, delete-orphan")

    @property
    def remaining_days(self) -> float:
        from decimal import Decimal
        opening = Decimal(str(self.opening_balance or 0))
        accrued = Decimal(str(self.accrued_days or 0))
        cf = Decimal(str(self.carry_forward_days or 0))
        used = Decimal(str(self.used_days or 0))
        pending = Decimal(str(self.pending_days or 0))
        return float(opening + accrued + cf - used - pending)


class LeaveBalanceTransaction(Base):
    __tablename__ = "leave_balance_transactions"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    balance_id = Column(GUID, ForeignKey("leave_balances.id", ondelete="CASCADE"), nullable=False)
    transaction_type = Column(SAEnum(TransactionType, name="transaction_type_enum"), nullable=False)
    days = Column(Numeric(5, 2), nullable=False)
    reason = Column(String(255), nullable=False)
    reference_id = Column(GUID, nullable=True)
    performed_by = Column(GUID, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    balance = relationship("LeaveBalance", back_populates="transactions")


class LeaveApplication(Base):
    __tablename__ = "leave_applications"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    application_number = Column(String(50), unique=True, nullable=False, index=True)
    employee_id = Column(GUID, ForeignKey("employees.id", ondelete="CASCADE"), nullable=False)
    leave_type_id = Column(GUID, ForeignKey("leave_types.id"), nullable=False)
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    total_days = Column(Numeric(5, 2), nullable=False)
    reason = Column(Text, nullable=False)
    status = Column(
        SAEnum(ApplicationStatus, name="application_status_enum"),
        default=ApplicationStatus.SUBMITTED,
        nullable=False,
        index=True
    )
    rejection_reason = Column(Text, nullable=True)
    is_capacity_override = Column(Boolean, default=False, nullable=False)
    capacity_override_reason = Column(Text, nullable=True)
    capacity_override_by = Column(GUID, ForeignKey("users.id"), nullable=True)
    capacity_override_at = Column(DateTime(timezone=True), nullable=True)
    capacity_warning = Column(Text, nullable=True)
    is_deferred_leave = Column(Boolean, default=False, nullable=False)
    deferred_ledger_id = Column(GUID, ForeignKey("deferred_leave_ledger.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("ix_leave_emp_dates_status", "employee_id", "start_date", "end_date", "status"),
    )

    employee = relationship("Employee", back_populates="applications")
    leave_type = relationship("LeaveType", back_populates="applications")
    approvals = relationship("LeaveApproval", back_populates="application", cascade="all, delete-orphan", order_by="LeaveApproval.created_at")
    documents = relationship("LeaveDocument", back_populates="application", cascade="all, delete-orphan")


class LeaveApproval(Base):
    __tablename__ = "leave_approvals"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    application_id = Column(GUID, ForeignKey("leave_applications.id", ondelete="CASCADE"), nullable=False)
    stage = Column(SAEnum(ApprovalStage, name="approval_stage_enum"), nullable=False)
    approver_id = Column(GUID, ForeignKey("employees.id"), nullable=False)
    status = Column(SAEnum(ApprovalStatus, name="approval_status_enum"), default=ApprovalStatus.PENDING, nullable=False)
    comments = Column(Text, nullable=True)
    actioned_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    application = relationship("LeaveApplication", back_populates="approvals")


class LeaveDocument(Base):
    __tablename__ = "leave_documents"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    application_id = Column(GUID, ForeignKey("leave_applications.id", ondelete="CASCADE"), nullable=False)
    original_name = Column(String(255), nullable=False)
    stored_filename = Column(String(255), nullable=False)
    file_path = Column(String(500), nullable=False)
    storage_backend = Column(String(30), default="local", nullable=False)
    storage_key = Column(String(500), nullable=True)
    file_size = Column(Integer, nullable=False)
    mime_type = Column(String(100), nullable=False)
    uploaded_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    application = relationship("LeaveApplication", back_populates="documents")


class PublicHoliday(Base):
    __tablename__ = "public_holidays"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    name = Column(String(150), nullable=False)
    holiday_date = Column(Date, unique=True, nullable=False, index=True)
    is_recurring = Column(Boolean, default=False)
    is_published = Column(Boolean, default=True, nullable=False)
    confirmation_status = Column(
        SAEnum(HolidayConfirmation, name="holiday_confirmation_enum"),
        default=HolidayConfirmation.PREDICTED,
        nullable=False
    )
    source_type = Column(
        SAEnum(HolidaySourceType, name="holiday_source_type_enum"),
        default=HolidaySourceType.STATUTORY_LIBRARY,
        nullable=False
    )
    country_code = Column(String(10), default="NG", nullable=False)
    jurisdiction = Column(String(50), default="NATIONAL", nullable=False)
    source_details = Column(Text, nullable=True)
    official_announcement_url = Column(Text, nullable=True)
    detected_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    last_synced_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    user_id = Column(GUID, nullable=True)
    action = Column(String(100), nullable=False, index=True)
    entity_name = Column(String(50), nullable=False)
    entity_id = Column(GUID, nullable=False)
    details = Column(JsonType, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    user_id = Column(GUID, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    message = Column(Text, nullable=False)
    notification_type = Column(String(50), nullable=False, index=True)
    link_url = Column(String(255), nullable=True)
    is_read = Column(Boolean, default=False, nullable=False, index=True)
    email_sent = Column(Boolean, default=False, nullable=False)
    email_recipient = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)

    user = relationship("User", backref=backref("notifications", cascade="all, delete-orphan"))


class BackgroundJobRun(Base):
    __tablename__ = "background_job_runs"

    job_name = Column(String(100), primary_key=True)
    last_run_at = Column(DateTime(timezone=True), nullable=True)
    status = Column(String(30), nullable=False, default="IDLE")
    last_summary = Column(Text, nullable=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class QuarterlyLeaveCompliance(Base):
    __tablename__ = "quarterly_leave_compliance"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    employee_id = Column(GUID, ForeignKey("employees.id", ondelete="CASCADE"), nullable=False, index=True)
    year = Column(Integer, nullable=False)
    quarter = Column(Integer, nullable=False)
    required_days = Column(Numeric(5, 2), default=5.00, nullable=False)
    taken_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    remaining_days = Column(Numeric(5, 2), default=5.00, nullable=False)
    deferred_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    status = Column(
        SAEnum(QuarterlyComplianceStatus, name="quarterly_compliance_status_enum"),
        default=QuarterlyComplianceStatus.NOT_STARTED,
        nullable=False,
        index=True,
    )
    last_calculated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        UniqueConstraint("employee_id", "year", "quarter", name="uq_quarterly_emp_year_qtr"),
    )

    employee = relationship("Employee", backref=backref("quarterly_compliances", cascade="all, delete-orphan"))


class QuarterlyLeaveDeferralRequest(Base):
    __tablename__ = "quarterly_leave_deferral_requests"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    employee_id = Column(GUID, ForeignKey("employees.id", ondelete="CASCADE"), nullable=False, index=True)
    year = Column(Integer, nullable=False)
    quarter = Column(Integer, nullable=False)
    days_requested = Column(Numeric(5, 2), nullable=False)
    reason = Column(String(255), nullable=False)
    unavoidable_circumstances = Column(Text, nullable=False)
    proposed_start_date = Column(Date, nullable=False)
    proposed_end_date = Column(Date, nullable=False)
    declaration_accepted = Column(Boolean, default=False, nullable=False)
    evidence_storage_key = Column(String(500), nullable=True)
    evidence_original_name = Column(String(255), nullable=True)
    evidence_content_type = Column(String(100), nullable=True)
    evidence_file_size = Column(Integer, nullable=True)
    status = Column(
        SAEnum(DeferralRequestStatus, name="deferral_request_status_enum"),
        default=DeferralRequestStatus.PENDING,
        nullable=False,
        index=True,
    )
    reviewed_by = Column(GUID, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    review_comments = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    employee = relationship("Employee", backref=backref("deferral_requests", cascade="all, delete-orphan"))
    reviewer = relationship("User", foreign_keys=[reviewed_by])


class DeferredLeaveLedger(Base):
    __tablename__ = "deferred_leave_ledger"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    employee_id = Column(GUID, ForeignKey("employees.id", ondelete="CASCADE"), nullable=False, index=True)
    deferral_request_id = Column(GUID, ForeignKey("quarterly_leave_deferral_requests.id", ondelete="CASCADE"), nullable=False, unique=True)
    source_year = Column(Integer, nullable=False)
    source_quarter = Column(Integer, nullable=False)
    valid_year = Column(Integer, nullable=False)
    valid_quarter = Column(Integer, nullable=False)
    approved_days = Column(Numeric(5, 2), nullable=False)
    used_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    pending_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    expired_days = Column(Numeric(5, 2), default=0.00, nullable=False)
    status = Column(
        SAEnum(DeferredLedgerStatus, name="deferred_ledger_status_enum"),
        default=DeferredLedgerStatus.ACTIVE,
        nullable=False,
        index=True,
    )
    expires_at = Column(Date, nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    employee = relationship("Employee", backref=backref("deferred_ledgers", cascade="all, delete-orphan"))
    deferral_request = relationship("QuarterlyLeaveDeferralRequest", backref="ledger", uselist=False)

    @property
    def remaining_days(self) -> float:
        from decimal import Decimal
        approved = Decimal(str(self.approved_days or 0))
        used = Decimal(str(self.used_days or 0))
        pending = Decimal(str(self.pending_days or 0))
        expired = Decimal(str(self.expired_days or 0))
        return float(max(Decimal("0.00"), approved - used - pending - expired))


class QuarterlyLeaveNotificationLog(Base):
    __tablename__ = "quarterly_leave_notification_logs"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    employee_id = Column(GUID, ForeignKey("employees.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(GUID, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    year = Column(Integer, nullable=False)
    quarter = Column(Integer, nullable=False)
    days_before_end = Column(Integer, nullable=False)
    recipient_email = Column(String(255), nullable=False)
    email_sent = Column(Boolean, default=False, nullable=False)
    attempts = Column(Integer, default=1, nullable=False)
    error_summary = Column(String(255), nullable=True)
    sent_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    __table_args__ = (
        UniqueConstraint("employee_id", "year", "quarter", "days_before_end", name="uq_qtr_notif_emp_year_qtr_days"),
    )

    employee = relationship("Employee", backref=backref("quarterly_notification_logs", cascade="all, delete-orphan"))


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    user_id = Column(GUID, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(128), unique=True, nullable=False, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", backref=backref("password_reset_tokens", cascade="all, delete-orphan"))


class LeaveCoverageAssignment(Base):
    __tablename__ = "leave_coverage_assignments"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    application_id = Column(GUID, ForeignKey("leave_applications.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    employee_id = Column(GUID, ForeignKey("employees.id", ondelete="CASCADE"), nullable=False, index=True)
    relief_officer_id = Column(GUID, ForeignKey("employees.id", ondelete="SET NULL"), nullable=True, index=True)
    team_id = Column(GUID, ForeignKey("teams.id", ondelete="SET NULL"), nullable=True, index=True)
    supervisor_id = Column(GUID, ForeignKey("employees.id", ondelete="SET NULL"), nullable=True)
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    status = Column(
        SAEnum(CoverageStatus, name="coverage_status_enum"),
        default=CoverageStatus.PENDING_ASSIGNMENT,
        nullable=False,
        index=True,
    )
    assignment_remarks = Column(Text, nullable=True)
    response_remarks = Column(Text, nullable=True)
    override_unavailability = Column(Boolean, default=False, nullable=False)
    assigned_by = Column(GUID, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    assigned_at = Column(DateTime(timezone=True), nullable=True)
    responded_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("ix_coverage_dates_status", "start_date", "end_date", "status"),
    )

    application = relationship(
        "LeaveApplication",
        backref=backref("coverage_assignment", uselist=False, cascade="all, delete-orphan"),
    )
    employee = relationship("Employee", foreign_keys=[employee_id])
    relief_officer = relationship("Employee", foreign_keys=[relief_officer_id])
    supervisor = relationship("Employee", foreign_keys=[supervisor_id])
    team = relationship("Team")
    checklist_items = relationship(
        "HandoverChecklistItem",
        back_populates="coverage",
        cascade="all, delete-orphan",
        order_by="HandoverChecklistItem.created_at",
    )


class HandoverChecklistItem(Base):
    __tablename__ = "handover_checklist_items"

    id = Column(GUID, primary_key=True, default=uuid.uuid4)
    coverage_id = Column(GUID, ForeignKey("leave_coverage_assignments.id", ondelete="CASCADE"), nullable=False, index=True)
    application_id = Column(GUID, ForeignKey("leave_applications.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    category = Column(String(80), nullable=False, default="OPERATIONS")
    notes = Column(Text, nullable=True)
    is_completed = Column(Boolean, default=False, nullable=False)
    completed_by = Column(GUID, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    completed_by_name = Column(String(150), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    created_by = Column(GUID, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    coverage = relationship("LeaveCoverageAssignment", back_populates="checklist_items")

