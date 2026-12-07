"""Initial baseline schema matching original application models.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-07 09:00:00
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from app.models.models import GUID, JsonType

revision: str = "0001_initial_schema"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    user_role_enum = sa.Enum("CALL_CENTER", "SUPERVISOR", "ADMIN", name="user_role_enum")
    transaction_type_enum = sa.Enum(
        "OPENING", "ACCRUAL", "RESERVATION", "DEDUCTION", "REVERSAL", "ADJUSTMENT", "CARRY_FORWARD",
        name="transaction_type_enum",
    )
    app_status_enum = sa.Enum(
        "DRAFT", "SUBMITTED", "SUPERVISOR_APPROVED", "ADMIN_APPROVED", "REJECTED", "CANCELLED", "WITHDRAWN",
        name="application_status_enum",
    )
    approval_stage_enum = sa.Enum("SUPERVISOR", "ADMIN", name="approval_stage_enum")
    approval_status_enum = sa.Enum("PENDING", "APPROVED", "REJECTED", name="approval_status_enum")
    holiday_confirmation_enum = sa.Enum(
        "PREDICTED", "OFFICIALLY_CONFIRMED", "PENDING_VERIFICATION",
        name="holiday_confirmation_enum",
    )
    holiday_source_enum = sa.Enum(
        "GOVERNMENT_ANNOUNCEMENT", "EXTERNAL_API", "STATUTORY_LIBRARY", "MANUAL_ADMIN",
        name="holiday_source_type_enum",
    )

    op.create_table(
        "users",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("email", sa.String(255), nullable=False),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("role", user_role_enum, nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("external_user_id", sa.String(100), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)
    op.create_index("ix_users_external_user_id", "users", ["external_user_id"], unique=True)

    op.create_table(
        "teams",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("name", sa.String(100), nullable=False, unique=True),
        sa.Column("code", sa.String(50), nullable=False, unique=True),
        sa.Column("supervisor_id", GUID, nullable=True),
        sa.Column("max_concurrent_leave", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("min_active_staff", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("is_capacity_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("capacity_effective_date", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "employees",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("user_id", GUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("employee_code", sa.String(50), nullable=False),
        sa.Column("first_name", sa.String(100), nullable=False),
        sa.Column("last_name", sa.String(100), nullable=False),
        sa.Column("team_id", GUID, sa.ForeignKey("teams.id", ondelete="SET NULL"), nullable=True),
        sa.Column("supervisor_id", GUID, sa.ForeignKey("employees.id", ondelete="SET NULL"), nullable=True),
        sa.Column("hire_date", sa.Date(), nullable=False),
        sa.Column("external_employee_id", sa.String(100), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_employees_employee_code", "employees", ["employee_code"], unique=True)
    op.create_index("ix_employees_external_employee_id", "employees", ["external_employee_id"], unique=True)

    # Defer teams.supervisor_id FK until employees exists (skipped on SQLite without batch)
    if op.get_bind().dialect.name != "sqlite":
        op.create_foreign_key(
            "fk_teams_supervisor_id_employees",
            "teams",
            "employees",
            ["supervisor_id"],
            ["id"],
            ondelete="SET NULL",
        )

    op.create_table(
        "leave_types",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("is_paid", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("requires_attachment", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("annual_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
        sa.Column("requires_admin_final_approval", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_leave_types_code", "leave_types", ["code"], unique=True)

    op.create_table(
        "leave_balances",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("employee_id", GUID, sa.ForeignKey("employees.id", ondelete="CASCADE"), nullable=False),
        sa.Column("leave_type_id", GUID, sa.ForeignKey("leave_types.id", ondelete="CASCADE"), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("opening_balance", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
        sa.Column("accrued_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
        sa.Column("used_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
        sa.Column("pending_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
        sa.Column("carry_forward_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("employee_id", "leave_type_id", "year", name="uq_emp_leave_year"),
    )

    op.create_table(
        "leave_balance_transactions",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("balance_id", GUID, sa.ForeignKey("leave_balances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("transaction_type", transaction_type_enum, nullable=False),
        sa.Column("days", sa.Numeric(5, 2), nullable=False),
        sa.Column("reason", sa.String(255), nullable=False),
        sa.Column("reference_id", GUID, nullable=True),
        sa.Column("performed_by", GUID, sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "leave_applications",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("application_number", sa.String(50), nullable=False),
        sa.Column("employee_id", GUID, sa.ForeignKey("employees.id", ondelete="CASCADE"), nullable=False),
        sa.Column("leave_type_id", GUID, sa.ForeignKey("leave_types.id"), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("total_days", sa.Numeric(5, 2), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", app_status_enum, nullable=False),
        sa.Column("rejection_reason", sa.Text(), nullable=True),
        sa.Column("is_capacity_override", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("capacity_override_reason", sa.Text(), nullable=True),
        sa.Column("capacity_override_by", GUID, sa.ForeignKey("users.id"), nullable=True),
        sa.Column("capacity_override_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("capacity_warning", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_leave_applications_application_number", "leave_applications", ["application_number"], unique=True)
    op.create_index("ix_leave_applications_status", "leave_applications", ["status"], unique=False)
    op.create_index("ix_leave_emp_dates_status", "leave_applications", ["employee_id", "start_date", "end_date", "status"], unique=False)

    op.create_table(
        "leave_approvals",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("application_id", GUID, sa.ForeignKey("leave_applications.id", ondelete="CASCADE"), nullable=False),
        sa.Column("stage", approval_stage_enum, nullable=False),
        sa.Column("approver_id", GUID, sa.ForeignKey("employees.id"), nullable=False),
        sa.Column("status", approval_status_enum, nullable=False),
        sa.Column("comments", sa.Text(), nullable=True),
        sa.Column("actioned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "leave_documents",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("application_id", GUID, sa.ForeignKey("leave_applications.id", ondelete="CASCADE"), nullable=False),
        sa.Column("original_name", sa.String(255), nullable=False),
        sa.Column("stored_filename", sa.String(255), nullable=False),
        sa.Column("file_path", sa.String(500), nullable=False),
        sa.Column("file_size", sa.Integer(), nullable=False),
        sa.Column("mime_type", sa.String(100), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "public_holidays",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("name", sa.String(150), nullable=False),
        sa.Column("holiday_date", sa.Date(), nullable=False),
        sa.Column("is_recurring", sa.Boolean(), nullable=True),
        sa.Column("is_published", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("confirmation_status", holiday_confirmation_enum, nullable=False),
        sa.Column("source_type", holiday_source_enum, nullable=False),
        sa.Column("country_code", sa.String(10), nullable=False, server_default="NG"),
        sa.Column("jurisdiction", sa.String(50), nullable=False, server_default="NATIONAL"),
        sa.Column("source_details", sa.Text(), nullable=True),
        sa.Column("official_announcement_url", sa.Text(), nullable=True),
        sa.Column("detected_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_public_holidays_holiday_date", "public_holidays", ["holiday_date"], unique=True)

    op.create_table(
        "audit_logs",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("user_id", GUID, nullable=True),
        sa.Column("action", sa.String(100), nullable=False),
        sa.Column("entity_name", sa.String(50), nullable=False),
        sa.Column("entity_id", GUID, nullable=False),
        sa.Column("details", JsonType, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_audit_logs_action", "audit_logs", ["action"], unique=False)
    op.create_index("ix_audit_logs_created_at", "audit_logs", ["created_at"], unique=False)

    op.create_table(
        "notifications",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("user_id", GUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("notification_type", sa.String(50), nullable=False),
        sa.Column("link_url", sa.String(255), nullable=True),
        sa.Column("is_read", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("email_sent", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("email_recipient", sa.String(255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_notifications_user_id", "notifications", ["user_id"], unique=False)
    op.create_index("ix_notifications_notification_type", "notifications", ["notification_type"], unique=False)
    op.create_index("ix_notifications_is_read", "notifications", ["is_read"], unique=False)
    op.create_index("ix_notifications_created_at", "notifications", ["created_at"], unique=False)


def downgrade() -> None:
    op.drop_table("notifications")
    op.drop_table("audit_logs")
    op.drop_table("public_holidays")
    op.drop_table("leave_documents")
    op.drop_table("leave_approvals")
    op.drop_table("leave_applications")
    op.drop_table("leave_balance_transactions")
    op.drop_table("leave_balances")
    op.drop_table("leave_types")
    if op.get_bind().dialect.name != "sqlite":
        op.drop_constraint("fk_teams_supervisor_id_employees", "teams", type_="foreignkey")
    op.drop_table("employees")
    op.drop_table("teams")
    op.drop_table("users")
