from collections.abc import AsyncGenerator
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from app.core.config import settings

db_url, db_connect_args = settings.get_async_db_config()
is_sqlite = db_url.startswith("sqlite")

engine_kwargs: dict = {"echo": False, "pool_pre_ping": True}
if is_sqlite:
    merged_connect_args = dict(db_connect_args or {})
    merged_connect_args.setdefault("timeout", 30)
    engine_kwargs["connect_args"] = merged_connect_args
elif db_connect_args:
    engine_kwargs["connect_args"] = db_connect_args
if not is_sqlite:
    engine_kwargs.update({
        "pool_size": settings.DB_POOL_SIZE,
        "max_overflow": settings.DB_MAX_OVERFLOW,
        "pool_recycle": settings.DB_POOL_RECYCLE,
    })

engine = create_async_engine(
    db_url,
    **engine_kwargs,
)

if is_sqlite:
    @event.listens_for(engine.sync_engine, "connect")
    def _configure_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


class Base(DeclarativeBase):
    pass


def for_update(stmt, session: AsyncSession):
    """Applies row-level locking for_update() on PostgreSQL, safely omitted on SQLite."""
    if session.bind and session.bind.dialect.name == "sqlite":
        return stmt
    return stmt.with_for_update()


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()

