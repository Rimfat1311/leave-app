"""Mandatory quarterly leave compliance, deferral, deferred ledger, and reminder log tables.

Revision ID: 0003_quarterly_leave_policy
Revises: 0002_production_hardening
Create Date: 2026-12-16 09:40:00
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0003_quarterly_leave_policy"
down_revision: Union[str, Sequence[str], None] = "0002_production_hardening"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _existing_columns(table_name: str) -> set[str]:
    inspector = sa.inspect(op.get_bind())
    return {col["name"] for col in inspector.get_columns(table_name)}


def _existing_tables() -> set[str]:
    inspector = sa.inspect(op.get_bind())
    return set(inspector.get_table_names())


def upgrade() -> None:
    tables = _existing_tables()

    if "quarterly_leave_compliance" not in tables:
        op.create_table(
            "quarterly_leave_compliance",
            sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
            sa.Column("employee_id", sa.Uuid(), sa.ForeignKey("employees.id", ondelete="CASCADE"), nullable=False),
            sa.Column("year", sa.Integer(), nullable=False),
            sa.Column("quarter", sa.Integer(), nullable=False),
            sa.Column("required_days", sa.Numeric(5, 2), nullable=False, server_default="5.00"),
            sa.Column("taken_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
            sa.Column("remaining_days", sa.Numeric(5, 2), nullable=False, server_default="5.00"),
            sa.Column("deferred_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
            sa.Column(
                "status",
                sa.Enum(
                    "NOT_STARTED",
                    "IN_PROGRESS",
                    "COMPLETED",
                    "EXCEPTION_REQUESTED",
                    "EXCEPTION_PENDING",
                    "EXCEPTION_APPROVED",
                    "EXCEPTION_REJECTED",
                    "NON_COMPLIANT",
                    name="quarterly_compliance_status_enum",
                ),
                nullable=False,
                server_default="NOT_STARTED",
            ),
            sa.Column("last_calculated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
            sa.UniqueConstraint("employee_id", "year", "quarter", name="uq_quarterly_emp_year_qtr"),
        )
        op.create_index("ix_quarterly_leave_compliance_employee_id", "quarterly_leave_compliance", ["employee_id"])
        op.create_index("ix_quarterly_leave_compliance_status", "quarterly_leave_compliance", ["status"])

    if "quarterly_leave_deferral_requests" not in tables:
        op.create_table(
            "quarterly_leave_deferral_requests",
            sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
            sa.Column("employee_id", sa.Uuid(), sa.ForeignKey("employees.id", ondelete="CASCADE"), nullable=False),
            sa.Column("year", sa.Integer(), nullable=False),
            sa.Column("quarter", sa.Integer(), nullable=False),
            sa.Column("days_requested", sa.Numeric(5, 2), nullable=False),
            sa.Column("reason", sa.String(255), nullable=False),
            sa.Column("unavoidable_circumstances", sa.Text(), nullable=False),
            sa.Column("proposed_start_date", sa.Date(), nullable=False),
            sa.Column("proposed_end_date", sa.Date(), nullable=False),
            sa.Column("declaration_accepted", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("evidence_storage_key", sa.String(500), nullable=True),
            sa.Column("evidence_original_name", sa.String(255), nullable=True),
            sa.Column("evidence_content_type", sa.String(100), nullable=True),
            sa.Column("evidence_file_size", sa.Integer(), nullable=True),
            sa.Column(
                "status",
                sa.Enum("PENDING", "APPROVED", "REJECTED", name="deferral_request_status_enum"),
                nullable=False,
                server_default="PENDING",
            ),
            sa.Column("reviewed_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("review_comments", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index("ix_quarterly_leave_deferral_requests_employee_id", "quarterly_leave_deferral_requests", ["employee_id"])
        op.create_index("ix_quarterly_leave_deferral_requests_status", "quarterly_leave_deferral_requests", ["status"])

    if "deferred_leave_ledger" not in tables:
        op.create_table(
            "deferred_leave_ledger",
            sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
            sa.Column("employee_id", sa.Uuid(), sa.ForeignKey("employees.id", ondelete="CASCADE"), nullable=False),
            sa.Column(
                "deferral_request_id",
                sa.Uuid(),
                sa.ForeignKey("quarterly_leave_deferral_requests.id", ondelete="CASCADE"),
                nullable=False,
                unique=True,
            ),
            sa.Column("source_year", sa.Integer(), nullable=False),
            sa.Column("source_quarter", sa.Integer(), nullable=False),
            sa.Column("valid_year", sa.Integer(), nullable=False),
            sa.Column("valid_quarter", sa.Integer(), nullable=False),
            sa.Column("approved_days", sa.Numeric(5, 2), nullable=False),
            sa.Column("used_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
            sa.Column("pending_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
            sa.Column("expired_days", sa.Numeric(5, 2), nullable=False, server_default="0.00"),
            sa.Column(
                "status",
                sa.Enum("ACTIVE", "EXHAUSTED", "EXPIRED", name="deferred_ledger_status_enum"),
                nullable=False,
                server_default="ACTIVE",
            ),
            sa.Column("expires_at", sa.Date(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index("ix_deferred_leave_ledger_employee_id", "deferred_leave_ledger", ["employee_id"])
        op.create_index("ix_deferred_leave_ledger_status", "deferred_leave_ledger", ["status"])

    if "quarterly_leave_notification_logs" not in tables:
        op.create_table(
            "quarterly_leave_notification_logs",
            sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
            sa.Column("employee_id", sa.Uuid(), sa.ForeignKey("employees.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("year", sa.Integer(), nullable=False),
            sa.Column("quarter", sa.Integer(), nullable=False),
            sa.Column("days_before_end", sa.Integer(), nullable=False),
            sa.Column("recipient_email", sa.String(255), nullable=False),
            sa.Column("email_sent", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("attempts", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("error_summary", sa.String(255), nullable=True),
            sa.Column("sent_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("employee_id", "year", "quarter", "days_before_end", name="uq_qtr_notif_emp_year_qtr_days"),
        )
        op.create_index("ix_quarterly_leave_notification_logs_employee_id", "quarterly_leave_notification_logs", ["employee_id"])

    if "leave_applications" in tables:
        app_cols = _existing_columns("leave_applications")
        if "is_deferred_leave" not in app_cols:
            op.add_column(
                "leave_applications",
                sa.Column("is_deferred_leave", sa.Boolean(), nullable=False, server_default=sa.false()),
            )
        if "deferred_ledger_id" not in app_cols:
            op.add_column(
                "leave_applications",
                sa.Column("deferred_ledger_id", sa.Uuid(), nullable=True),
            )


def downgrade() -> None:
    # Additive migration: preserve existing data and tables on downgrade where possible.
    pass
