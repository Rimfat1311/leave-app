import os
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent.parent
ENV_FILE = str(BASE_DIR / ".env")
DEFAULT_DB = f"sqlite+aiosqlite:///{BASE_DIR.as_posix()}/leave_app.db"


class Settings(BaseSettings):
    PROJECT_NAME: str = "CX Leave Management System API"
    VERSION: str = "1.0.0"
    DATABASE_URL: str = DEFAULT_DB
    SECRET_KEY: str = "super_secure_random_key_replace_in_production_32bytes"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 120
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    UPLOAD_DIR: str = str(BASE_DIR / "uploads")
    HOLIDAY_DEFAULT_COUNTRY: str = "NG"
    HOLIDAY_SYNC_INTERVAL_MINUTES: int = 30
    HOLIDAY_ROLLING_YEARS: int = 5
    HOLIDAY_AUTO_PUBLISH_GOVT: bool = True

    # Security & Deployment Controls
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"
    ENABLE_API_DOCS: bool = True

    # Live Mail / SMTP Configuration
    FRONTEND_URL: str = "http://localhost:3000"
    EMAIL_NOTIFICATIONS_ENABLED: bool = True
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = "notifications@hbm.com"
    SMTP_FROM_NAME: str = "HBM Leave Management"
    SMTP_USE_TLS: bool = True
    SMTP_USE_SSL: bool = False

    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")


settings = Settings()
os.makedirs(settings.UPLOAD_DIR, exist_ok=True)

