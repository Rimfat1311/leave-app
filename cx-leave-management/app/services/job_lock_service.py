from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta, timezone
import logging
from typing import Any
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.models import BackgroundJobRun

logger = logging.getLogger("background_jobs")


async def run_coordinated_job(
    db: AsyncSession,
    job_name: str,
    advisory_lock_id: int,
    min_interval_seconds: int,
    runner: Callable[[AsyncSession], Awaitable[Any]],
) -> dict[str, Any]:
    """
    Executes a background job with:
    1. PostgreSQL session advisory locking (prevents concurrent multi-instance runs).
    2. Persistent cooldown tracking in `background_job_runs` (prevents duplicate runs across restarts).
    """
    is_postgres = bool(db.bind and db.bind.dialect.name == "postgresql")
    lock_acquired = True

    if is_postgres:
        lock_res = await db.execute(
            text("SELECT pg_try_advisory_lock(:lock_id)"),
            {"lock_id": advisory_lock_id},
        )
        lock_acquired = bool(lock_res.scalar())

    if not lock_acquired:
        logger.info("Skipped job '%s': advisory lock held by another worker.", job_name)
        return {"status": "SKIPPED_LOCKED"}

    try:
        now = datetime.now(timezone.utc)
        job_row = await db.get(BackgroundJobRun, job_name)

        if job_row and job_row.last_run_at:
            last_run = job_row.last_run_at
            if last_run.tzinfo is None:
                last_run = last_run.replace(tzinfo=timezone.utc)
            if (now - last_run) < timedelta(seconds=min_interval_seconds):
                logger.info("Skipped job '%s': ran recently at %s.", job_name, last_run.isoformat())
                return {"status": "SKIPPED_COOLDOWN"}

        if not job_row:
            job_row = BackgroundJobRun(job_name=job_name, status="RUNNING")
            db.add(job_row)
            await db.flush()

        result = await runner(db)
        job_row.last_run_at = datetime.now(timezone.utc)
        job_row.status = "SUCCESS"
        job_row.last_summary = str(result.get("status", "OK")) if isinstance(result, dict) else "OK"
        await db.commit()
        return {"status": "EXECUTED", "result": result}
    except Exception as exc:
        logger.error("Coordinated job '%s' failed: %s", job_name, exc)
        await db.rollback()
        return {"status": "FAILED", "error": str(exc)}
    finally:
        if is_postgres and lock_acquired:
            try:
                await db.execute(
                    text("SELECT pg_advisory_unlock(:lock_id)"),
                    {"lock_id": advisory_lock_id},
                )
            except Exception:
                pass
