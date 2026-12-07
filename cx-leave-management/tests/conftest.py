import asyncio
import os
import shutil
import tempfile
from pathlib import Path
import pytest

_TEST_TMP_DIR = Path(tempfile.mkdtemp(prefix="cx_leave_test_"))
_TEST_DB_PATH = _TEST_TMP_DIR / "test_leave_app.db"
_TEST_UPLOAD_DIR = _TEST_TMP_DIR / "uploads"
_TEST_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

# Override environment BEFORE importing app.core.config / app.core.database
# so pytest never touches production/dev leave_app.db, uploads/, or Gmail SMTP.
os.environ["ENVIRONMENT"] = "testing"
os.environ["STORAGE_BACKEND"] = "local"
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["UPLOAD_DIR"] = str(_TEST_UPLOAD_DIR)
os.environ["EMAIL_NOTIFICATIONS_ENABLED"] = "false"
os.environ["ENABLE_BACKGROUND_WORKERS"] = "false"

from app.core.database import engine  # noqa: E402
from seed import seed  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def isolated_test_database():
    """Creates and seeds an isolated temporary SQLite database for each pytest session."""
    asyncio.run(seed())
    yield
    try:
        asyncio.run(engine.dispose())
    except Exception:
        pass
    shutil.rmtree(_TEST_TMP_DIR, ignore_errors=True)
