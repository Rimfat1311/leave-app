"""Additive production-hardening columns and background job tracking table.

Revision ID: 0002_production_hardening
Revises: 0001_initial_schema
Create Date: 2026-12-07 09:05:00
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0002_production_hardening"
down_revision: Union[str, Sequence[str], None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _existing_columns(table_name: str) -> set[str]:
    inspector = sa.inspect(op.get_bind())
    return {col["name"] for col in inspector.get_columns(table_name)}


def _existing_tables() -> set[str]:
    inspector = sa.inspect(op.get_bind())
    return set(inspector.get_table_names())


def upgrade() -> None:
    user_cols = _existing_columns("users")
    with op.batch_alter_table("users") as batch_op:
        if "must_change_password" not in user_cols:
            batch_op.add_column(
                sa.Column("must_change_password", sa.Boolean(), nullable=False, server_default=sa.text("false"))
            )
        if "password_changed_at" not in user_cols:
            batch_op.add_column(
                sa.Column("password_changed_at", sa.DateTime(timezone=True), nullable=True)
            )

    doc_cols = _existing_columns("leave_documents")
    with op.batch_alter_table("leave_documents") as batch_op:
        if "storage_backend" not in doc_cols:
            batch_op.add_column(
                sa.Column("storage_backend", sa.String(30), nullable=False, server_default="local")
            )
        if "storage_key" not in doc_cols:
            batch_op.add_column(
                sa.Column("storage_key", sa.String(500), nullable=True)
            )

    if "background_job_runs" not in _existing_tables():
        op.create_table(
            "background_job_runs",
            sa.Column("job_name", sa.String(100), primary_key=True),
            sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("status", sa.String(30), nullable=False, server_default="IDLE"),
            sa.Column("last_summary", sa.Text(), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        )


def downgrade() -> None:
    if "background_job_runs" in _existing_tables():
        op.drop_table("background_job_runs")

    doc_cols = _existing_columns("leave_documents")
    with op.batch_alter_table("leave_documents") as batch_op:
        if "storage_key" in doc_cols:
            batch_op.drop_column("storage_key")
        if "storage_backend" in doc_cols:
            batch_op.drop_column("storage_backend")

    user_cols = _existing_columns("users")
    with op.batch_alter_table("users") as batch_op:
        if "password_changed_at" in user_cols:
            batch_op.drop_column("password_changed_at")
        if "must_change_password" in user_cols:
            batch_op.drop_column("must_change_password")
