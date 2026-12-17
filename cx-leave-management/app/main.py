import asyncio
from contextlib import asynccontextmanager
import fnmatch
import logging
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.v1 import (
    approvals, auth, balances, calendar,
    employees, leave_applications, leave_types, notifications, quarterly_leave, reports, teams
)
from app.core.config import redact_database_url, settings, validate_production_settings
from app.core.database import Base, engine, get_db
from app.services.holiday_sync_service import start_holiday_background_worker
from app.services.notification_service import start_forecast_digest_worker
from app.services.quarterly_leave_service import start_quarterly_compliance_worker

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("app.main")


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
    validate_production_settings(settings)
    redacted_url = redact_database_url(settings.get_async_db_config()[0])
    logger.info(
        "Starting %s in '%s' mode (DB: %s, Email: %s enabled=%s)",
        settings.PROJECT_NAME,
        settings.env_name,
        redacted_url,
        settings.email_provider_name,
        settings.EMAIL_NOTIFICATIONS_ENABLED,
    )

    # In development/testing, ensure schema exists; production relies strictly on Alembic migrations.
    if not settings.is_production:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await _run_sqlite_column_migrations(conn)

    background_tasks: list[asyncio.Task] = []
    if settings.ENABLE_BACKGROUND_WORKERS and not settings.is_testing:
        background_tasks.append(asyncio.create_task(start_holiday_background_worker()))
        background_tasks.append(asyncio.create_task(start_forecast_digest_worker()))
        background_tasks.append(asyncio.create_task(start_quarterly_compliance_worker()))

    yield

    for task in background_tasks:
        task.cancel()
    for task in background_tasks:
        try:
            await task
        except asyncio.CancelledError:
            pass
    await engine.dispose()


def create_app() -> FastAPI:
    cors_origins = settings.get_cors_origins()
    if not cors_origins and not settings.is_production:
        cors_origins = ["http://localhost:3000"]

    application = FastAPI(
        title=settings.PROJECT_NAME,
        version=settings.VERSION,
        description="Standalone Customer Experience (CX) Leave Management System Backend API",
        lifespan=lifespan,
        docs_url="/api/docs" if settings.api_docs_enabled else None,
        redoc_url="/api/redoc" if settings.api_docs_enabled else None,
        openapi_url="/api/openapi.json" if settings.api_docs_enabled else None,
    )

    allowed_hosts = settings.get_allowed_hosts()

    @application.middleware("http")
    async def enforce_trusted_hosts(request: Request, call_next):
        if request.url.path != "/health" and allowed_hosts and "*" not in allowed_hosts:
            host = (request.headers.get("host") or "").split(":")[0].lower()
            if not any(fnmatch.fnmatch(host, pattern.lower()) for pattern in allowed_hosts):
                return JSONResponse(status_code=400, content={"detail": "Invalid host header"})
        return await call_next(request)

    application.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept", "Origin"],
        expose_headers=["Content-Disposition"],
    )

    @application.middleware("http")
    async def add_security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if settings.is_production:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        logger.exception("Unhandled server error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": "An unexpected internal error occurred."},
        )

    api_prefix = "/api/v1"
    application.include_router(auth.router, prefix=api_prefix)
    application.include_router(employees.router, prefix=api_prefix)
    application.include_router(leave_types.router, prefix=api_prefix)
    application.include_router(leave_applications.router, prefix=api_prefix)
    application.include_router(approvals.router, prefix=api_prefix)
    application.include_router(balances.router, prefix=api_prefix)
    application.include_router(calendar.router, prefix=api_prefix)
    application.include_router(reports.router, prefix=api_prefix)
    application.include_router(teams.router, prefix=api_prefix)
    application.include_router(notifications.router, prefix=api_prefix)
    application.include_router(quarterly_leave.router, prefix=api_prefix)

    @application.get("/health", tags=["Health Check"])
    async def health_check(db: AsyncSession = Depends(get_db)):
        try:
            await db.execute(text("SELECT 1"))
        except Exception:
            logger.error("Health check database connectivity probe failed.")
            return JSONResponse(
                status_code=503,
                content={
                    "status": "unhealthy",
                    "service": "cx-leave-management-backend",
                    "database": "disconnected",
                },
            )
        return {
            "status": "healthy",
            "service": "cx-leave-management-backend",
            "database": "connected",
        }

    return application


app = create_app()

