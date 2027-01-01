"""Add leave coverage assignments and handover checklist items tables.

Revision ID: 0005_coverage_handover_and_analytics
Revises: 0004_security_and_password_reset
Create Date: 2026-12-17 15:00:00.000000
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "0005_coverage_handover_and_analytics"
down_revision = "0004_security_and_password_reset"
branch_labels = None
depends_on = None


def _guid_type():
    return sa.Uuid().with_variant(postgresql.UUID(as_uuid=True), "postgresql")


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    coverage_status_enum = sa.Enum(
        "PENDING_ASSIGNMENT",
        "ASSIGNED",
        "ACCEPTED",
        "DECLINED",
        "COMPLETED",
        "CANCELLED",
        name="coverage_status_enum",
    )

    if not inspector.has_table("leave_coverage_assignments"):
        op.create_table(
            "leave_coverage_assignments",
            sa.Column("id", _guid_type(), nullable=False),
            sa.Column("application_id", _guid_type(), nullable=False),
            sa.Column("employee_id", _guid_type(), nullable=False),
            sa.Column("relief_officer_id", _guid_type(), nullable=True),
            sa.Column("team_id", _guid_type(), nullable=True),
            sa.Column("supervisor_id", _guid_type(), nullable=True),
            sa.Column("start_date", sa.Date(), nullable=False),
            sa.Column("end_date", sa.Date(), nullable=False),
            sa.Column("status", coverage_status_enum, nullable=False, server_default="PENDING_ASSIGNMENT"),
            sa.Column("assignment_remarks", sa.Text(), nullable=True),
            sa.Column("response_remarks", sa.Text(), nullable=True),
            sa.Column("override_unavailability", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("assigned_by", _guid_type(), nullable=True),
            sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
            sa.ForeignKeyConstraint(["application_id"], ["leave_applications.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["employee_id"], ["employees.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["relief_officer_id"], ["employees.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["team_id"], ["teams.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["supervisor_id"], ["employees.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["assigned_by"], ["users.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("application_id"),
        )
        op.create_index("ix_leave_coverage_assignments_employee_id", "leave_coverage_assignments", ["employee_id"])
        op.create_index("ix_leave_coverage_assignments_relief_officer_id", "leave_coverage_assignments", ["relief_officer_id"])
        op.create_index("ix_leave_coverage_assignments_team_id", "leave_coverage_assignments", ["team_id"])
        op.create_index("ix_leave_coverage_assignments_status", "leave_coverage_assignments", ["status"])
        op.create_index("ix_coverage_dates_status", "leave_coverage_assignments", ["start_date", "end_date", "status"])

    if not inspector.has_table("handover_checklist_items"):
        op.create_table(
            "handover_checklist_items",
            sa.Column("id", _guid_type(), nullable=False),
            sa.Column("coverage_id", _guid_type(), nullable=False),
            sa.Column("application_id", _guid_type(), nullable=False),
            sa.Column("title", sa.String(length=200), nullable=False),
            sa.Column("category", sa.String(length=80), nullable=False, server_default="OPERATIONS"),
            sa.Column("notes", sa.Text(), nullable=True),
            sa.Column("is_completed", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("completed_by", _guid_type(), nullable=True),
            sa.Column("completed_by_name", sa.String(length=150), nullable=True),
            sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_by", _guid_type(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["coverage_id"], ["leave_coverage_assignments.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["application_id"], ["leave_applications.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["completed_by"], ["users.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_handover_checklist_items_coverage_id", "handover_checklist_items", ["coverage_id"])
        op.create_index("ix_handover_checklist_items_application_id", "handover_checklist_items", ["application_id"])


def downgrade() -> None:
    op.drop_index("ix_handover_checklist_items_application_id", table_name="handover_checklist_items", if_exists=True)
    op.drop_index("ix_handover_checklist_items_coverage_id", table_name="handover_checklist_items", if_exists=True)
    op.drop_table("handover_checklist_items")

    op.drop_index("ix_coverage_dates_status", table_name="leave_coverage_assignments", if_exists=True)
    op.drop_index("ix_leave_coverage_assignments_status", table_name="leave_coverage_assignments", if_exists=True)
    op.drop_index("ix_leave_coverage_assignments_team_id", table_name="leave_coverage_assignments", if_exists=True)
    op.drop_index("ix_leave_coverage_assignments_relief_officer_id", table_name="leave_coverage_assignments", if_exists=True)
    op.drop_index("ix_leave_coverage_assignments_employee_id", table_name="leave_coverage_assignments", if_exists=True)
    op.drop_table("leave_coverage_assignments")
