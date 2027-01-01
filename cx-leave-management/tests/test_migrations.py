import os
from pathlib import Path
import sqlite3
import subprocess
import sys


def _run_alembic(args: list[str], db_path: Path) -> subprocess.CompletedProcess:
    backend_dir = Path(__file__).resolve().parent.parent
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.as_posix()}"
    env["ENVIRONMENT"] = "testing"
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(backend_dir),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def test_alembic_fresh_database_upgrade_head(tmp_path: Path):
    db_file = tmp_path / "fresh_alembic.db"
    res = _run_alembic(["upgrade", "head"], db_file)
    assert res.returncode == 0, res.stderr

    conn = sqlite3.connect(db_file)
    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "alembic_version" in tables
    assert "users" in tables
    assert "leave_documents" in tables
    assert "background_job_runs" in tables
    assert "quarterly_leave_compliance" in tables
    assert "quarterly_leave_deferral_requests" in tables
    assert "deferred_leave_ledger" in tables
    assert "password_reset_tokens" in tables
    assert "leave_coverage_assignments" in tables
    assert "handover_checklist_items" in tables

    user_cols = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
    assert {"must_change_password", "password_changed_at", "token_version"}.issubset(user_cols)

    doc_cols = {row[1] for row in conn.execute("PRAGMA table_info(leave_documents)")}
    assert {"storage_backend", "storage_key"}.issubset(doc_cols)
    conn.close()


def test_alembic_existing_schema_stamp_and_upgrade_preserves_data(tmp_path: Path):
    db_file = tmp_path / "legacy_existing.db"

    # Simulate pre-Alembic schema (0001 tables without 0002 hardening columns) + existing row
    res_base = _run_alembic(["upgrade", "0001_initial_schema"], db_file)
    assert res_base.returncode == 0, res_base.stderr

    conn = sqlite3.connect(db_file)
    conn.execute("DELETE FROM alembic_version")
    conn.execute(
        "INSERT INTO users (id, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?)",
        ("11111111111111111111111111111111", "existing@hbm.com", "hash123", "ADMIN", 1),
    )
    conn.commit()
    conn.close()

    # Stamp 0001 and upgrade to head cleanly without losing existing data
    res_stamp = _run_alembic(["stamp", "0001_initial_schema"], db_file)
    assert res_stamp.returncode == 0, res_stamp.stderr

    res_up = _run_alembic(["upgrade", "head"], db_file)
    assert res_up.returncode == 0, res_up.stderr

    conn = sqlite3.connect(db_file)
    row = conn.execute("SELECT email, must_change_password, token_version FROM users WHERE email='existing@hbm.com'").fetchone()
    assert row is not None
    assert row[0] == "existing@hbm.com"
    assert row[1] == 0
    assert row[2] == 0
    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"password_reset_tokens", "leave_coverage_assignments", "handover_checklist_items"}.issubset(tables)
    conn.close()
