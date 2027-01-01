"""Add user token_version, password_reset_tokens table, and query performance indexes.

Revision ID: 0004_security_and_password_reset
Revises: 0003_quarterly_leave_policy
Create Date: 2026-12-17 14:00:00.000000
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "0004_security_and_password_reset"
down_revision = "0003_quarterly_leave_policy"
branch_labels = None
depends_on = None


def _guid_type():
    return sa.Uuid().with_variant(postgresql.UUID(as_uuid=True), "postgresql")


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    user_cols = {c["name"] for c in inspector.get_columns("users")}
    if "token_version" not in user_cols:
        op.add_column(
            "users",
            sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"),
        )

    if not inspector.has_table("password_reset_tokens"):
        op.create_table(
            "password_reset_tokens",
            sa.Column("id", _guid_type(), nullable=False),
            sa.Column("user_id", _guid_type(), nullable=False),
            sa.Column("token_hash", sa.String(length=128), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_password_reset_tokens_user_id", "password_reset_tokens", ["user_id"])
        op.create_index("ix_password_reset_tokens_token_hash", "password_reset_tokens", ["token_hash"], unique=True)

    op.create_index(
        "ix_leave_applications_emp_status_dates",
        "leave_applications",
        ["employee_id", "status", "start_date", "end_date"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_audit_logs_created_at",
        "audit_logs",
        ["created_at"],
        unique=False,
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_index("ix_audit_logs_created_at", table_name="audit_logs", if_exists=True)
    op.drop_index("ix_leave_applications_emp_status_dates", table_name="leave_applications", if_exists=True)
    op.drop_index("ix_password_reset_tokens_token_hash", table_name="password_reset_tokens", if_exists=True)
    op.drop_index("ix_password_reset_tokens_user_id", table_name="password_reset_tokens", if_exists=True)
    op.drop_table("password_reset_tokens")
    op.drop_column("users", "token_version")
