import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.api.v1 import (
    approvals, auth, balances, calendar,
    employees, leave_applications, leave_types, notifications, reports, teams
)
from app.core.config import settings
from app.core.database import Base, engine
from app.services.holiday_sync_service import (
    run_comprehensive_holiday_sync, start_holiday_background_worker
)
from app.services.notification_service import start_forecast_digest_worker


async def _run_sqlite_column_migrations(conn):
    """Safely adds missing columns to SQLite database tables without data loss."""
    if conn.dialect.name != "sqlite":
        return
    tables = {
        "public_holidays": [
            ("is_published", "BOOLEAN DEFAULT 1"),
            ("confirmation_status", "VARCHAR(30) DEFAULT 'PREDICTED'"),
            ("source_type", "VARCHAR(30) DEFAULT 'STATUTORY_LIBRARY'"),
            ("country_code", "VARCHAR(10) DEFAULT 'NG'"),
            ("jurisdiction", "VARCHAR(50) DEFAULT 'NATIONAL'"),
            ("source_details", "TEXT"),
            ("official_announcement_url", "TEXT"),
            ("detected_at", "TIMESTAMP"),
            ("last_synced_at", "TIMESTAMP")
        ],
        "teams": [
            ("max_concurrent_leave", "INTEGER DEFAULT 1"),
            ("min_active_staff", "INTEGER DEFAULT 1"),
            ("is_capacity_active", "BOOLEAN DEFAULT 1"),
            ("capacity_effective_date", "DATE")
        ],
        "leave_applications": [
            ("is_capacity_override", "BOOLEAN DEFAULT 0"),
            ("capacity_override_reason", "TEXT"),
            ("capacity_override_by", "CHAR(32)"),
            ("capacity_override_at", "TIMESTAMP"),
            ("capacity_warning", "TEXT")
        ]
    }
    for table_name, columns in tables.items():
        try:
            res = await conn.execute(text(f"PRAGMA table_info({table_name})"))
            existing_cols = {row[1] for row in res.fetchall()}
            for col_name, col_def in columns:
                if col_name not in existing_cols:
                    await conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))
        except Exception as e:
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Automatically create database tables and run migrations on startup
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await _run_sqlite_column_migrations(conn)

    # Start the continuous background holiday sync worker & weekly 30-day forecast digest worker
    worker_task = asyncio.create_task(start_holiday_background_worker())
    forecast_worker_task = asyncio.create_task(start_forecast_digest_worker())

    yield

    worker_task.cancel()
    forecast_worker_task.cancel()
    for t in (worker_task, forecast_worker_task):
        try:
            await t
        except asyncio.CancelledError:
            pass
    await engine.dispose()


cors_origins = [origin.strip() for origin in settings.CORS_ORIGINS.split(",") if origin.strip()]

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Standalone Customer Experience (CX) Leave Management System Backend API",
    lifespan=lifespan,
    docs_url="/api/docs" if settings.ENABLE_API_DOCS else None,
    redoc_url="/api/redoc" if settings.ENABLE_API_DOCS else None,
    openapi_url="/api/openapi.json" if settings.ENABLE_API_DOCS else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins or ["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# API V1 Router Attachments
api_prefix = "/api/v1"
app.include_router(auth.router, prefix=api_prefix)
app.include_router(employees.router, prefix=api_prefix)
app.include_router(leave_types.router, prefix=api_prefix)
app.include_router(leave_applications.router, prefix=api_prefix)
app.include_router(approvals.router, prefix=api_prefix)
app.include_router(balances.router, prefix=api_prefix)
app.include_router(calendar.router, prefix=api_prefix)
app.include_router(reports.router, prefix=api_prefix)
app.include_router(teams.router, prefix=api_prefix)
app.include_router(notifications.router, prefix=api_prefix)


@app.get("/health", tags=["Health Check"])
async def health_check():
    return {"status": "healthy", "service": "cx-leave-management-backend"}

