import os
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent.parent
ENV_FILE = str(BASE_DIR / ".env")
DEFAULT_DB = f"sqlite+aiosqlite:///{BASE_DIR.as_posix()}/leave_app.db"
DEV_DEFAULT_SECRET = "super_secure_random_key_replace_in_production_32bytes"
_PLACEHOLDER_SECRETS = {
    DEV_DEFAULT_SECRET,
    "changeme",
    "secret",
    "replace_with_strong_random_secret",
    "replace_in_production",
}
_PLACEHOLDER_SMTP_PASSWORDS = {
    "your_smtp_app_password",
    "changeme",
    "password",
}
_PLACEHOLDER_GMAIL_VALUES = {
    "your_gmail_client_id",
    "your_gmail_client_secret",
    "your_gmail_refresh_token",
    "changeme",
    "replace_me",
}


def redact_database_url(url: str) -> str:
    """Returns a safe database URL with any embedded password masked."""
    try:
        parts = urlsplit(url)
        if parts.password is None:
            return url
        username = parts.username or ""
        host = parts.hostname or ""
        port = f":{parts.port}" if parts.port else ""
        netloc = f"{username}:***@{host}{port}" if username else f"{host}{port}"
        return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))
    except Exception:
        return "<redacted-database-url>"


def normalize_async_database_url(url: str, force_ssl: bool = False) -> tuple[str, dict]:
    """
    Normalizes Render/PostgreSQL URLs for SQLAlchemy AsyncPG and extracts SSL options.
    Converts `postgres://` or `postgresql://` into `postgresql+asyncpg://`.
    """
    raw = (url or "").strip()
    if raw.startswith("postgres://"):
        raw = "postgresql+asyncpg://" + raw[len("postgres://"):]
    elif raw.startswith("postgresql://") and not raw.startswith("postgresql+asyncpg://"):
        raw = "postgresql+asyncpg://" + raw[len("postgresql://"):]

    connect_args: dict = {}
    if raw.startswith("postgresql+asyncpg://"):
        parts = urlsplit(raw)
        query_items = parse_qsl(parts.query, keep_blank_values=True)
        filtered_query = []
        ssl_mode = None
        for k, v in query_items:
            if k.lower() in ("sslmode", "ssl"):
                ssl_mode = (v or "").lower()
            else:
                filtered_query.append((k, v))

        if force_ssl or ssl_mode in ("require", "verify-ca", "verify-full", "true", "1"):
            connect_args["ssl"] = "require" if ssl_mode in (None, "", "require", "true", "1") else ssl_mode

        raw = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(filtered_query), parts.fragment))

    return raw, connect_args


class Settings(BaseSettings):
    PROJECT_NAME: str = "CX Leave Management System API"
    VERSION: str = "1.0.0"
    ENVIRONMENT: str = "development"

    DATABASE_URL: str = DEFAULT_DB
    DB_POOL_SIZE: int = 5
    DB_MAX_OVERFLOW: int = 5
    DB_POOL_RECYCLE: int = 1800
    DB_SSL_REQUIRE: bool = False

    SECRET_KEY: str = DEV_DEFAULT_SECRET
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 120
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # Document Storage Configuration
    STORAGE_BACKEND: str = "local"  # 'local' (dev/test), 'local_persistent' (Render disk), or 's3'
    UPLOAD_DIR: str = str(BASE_DIR / "uploads")
    S3_BUCKET_NAME: str = ""
    S3_REGION: str = "auto"
    S3_ENDPOINT_URL: str = ""
    S3_ACCESS_KEY_ID: str = ""
    S3_SECRET_ACCESS_KEY: str = ""
    S3_KEY_PREFIX: str = "leave-documents"

    HOLIDAY_DEFAULT_COUNTRY: str = "NG"
    HOLIDAY_SYNC_INTERVAL_MINUTES: int = 30
    HOLIDAY_ROLLING_YEARS: int = 5
    HOLIDAY_AUTO_PUBLISH_GOVT: bool = True

    # Mandatory Quarterly Leave Policy Configuration
    QUARTERLY_REQUIRED_DAYS: int = 5
    QUARTERLY_PRORATA_ENABLED: bool = True
    QUARTERLY_REMINDER_DAYS_BEFORE_END: str = "14,7,2"
    QUARTERLY_ANNUAL_MISSED_RULE: str = "no_additional_entitlement"  # no_additional_entitlement | cap_carryover_5 | cap_total_5 | none

    # Security & Deployment Controls
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"
    ALLOWED_HOSTS: str = "localhost,127.0.0.1,testserver,test,*.onrender.com"
    ENABLE_API_DOCS: bool | None = None
    ENABLE_BACKGROUND_WORKERS: bool = True
    AUTH_RATE_LIMIT_PER_MINUTE: int = 10

    # Email Delivery Configuration ('gmail_api' default in production; 'smtp' explicit fallback)
    FRONTEND_URL: str = "http://localhost:3000"
    EMAIL_NOTIFICATIONS_ENABLED: bool = True
    EMAIL_PROVIDER: str = ""
    GMAIL_CLIENT_ID: str = ""
    GMAIL_CLIENT_SECRET: str = ""
    GMAIL_REFRESH_TOKEN: str = ""
    GMAIL_SENDER_EMAIL: str = ""
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = "notifications@hbm.com"
    SMTP_FROM_NAME: str = "HBM Leave Management"
    SMTP_USE_TLS: bool = True
    SMTP_USE_SSL: bool = False
    SMTP_MAX_RETRIES: int = 3
    SMTP_RETRY_DELAY_SECONDS: float = 1.5

    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    @property
    def env_name(self) -> str:
        return (self.ENVIRONMENT or "development").strip().lower()

    @property
    def is_production(self) -> bool:
        return self.env_name == "production"

    @property
    def is_testing(self) -> bool:
        return self.env_name == "testing"

    @property
    def email_provider_name(self) -> str:
        explicit = (self.EMAIL_PROVIDER or "").strip().lower()
        if explicit:
            return explicit
        if self.is_production or (self.GMAIL_CLIENT_ID or "").strip():
            return "gmail_api"
        return "smtp"

    @property
    def api_docs_enabled(self) -> bool:
        if self.ENABLE_API_DOCS is not None:
            return self.ENABLE_API_DOCS
        return not self.is_production

    def get_async_db_config(self) -> tuple[str, dict]:
        return normalize_async_database_url(self.DATABASE_URL, force_ssl=self.DB_SSL_REQUIRE)

    def get_cors_origins(self) -> list[str]:
        return [origin.strip().rstrip("/") for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    def get_allowed_hosts(self) -> list[str]:
        return [h.strip() for h in self.ALLOWED_HOSTS.split(",") if h.strip()]


def validate_production_settings(cfg: Settings) -> None:
    """
    Validates critical security, database, storage, and CORS settings in production.
    Raises ValueError on misconfiguration so production fails closed at startup.
    """
    if not cfg.is_production:
        return

    errors: list[str] = []

    secret = (cfg.SECRET_KEY or "").strip()
    if len(secret) < 32 or secret in _PLACEHOLDER_SECRETS:
        errors.append("SECRET_KEY must be a strong, unique random value of at least 32 characters in production.")

    db_url, _ = cfg.get_async_db_config()
    if not db_url.startswith("postgresql+asyncpg://"):
        errors.append("Production DATABASE_URL must use PostgreSQL (SQLite is forbidden in production).")

    origins = cfg.get_cors_origins()
    if not origins:
        errors.append("CORS_ORIGINS must specify at least one approved frontend origin in production.")
    if any(o == "*" for o in origins):
        errors.append("Wildcard '*' in CORS_ORIGINS is forbidden with credentialed requests in production.")
    if any("localhost" in o.lower() or "127.0.0.1" in o for o in origins):
        errors.append("CORS_ORIGINS must not include localhost/127.0.0.1 in production.")

    if "localhost" in (cfg.FRONTEND_URL or "").lower() or "127.0.0.1" in (cfg.FRONTEND_URL or ""):
        errors.append("FRONTEND_URL must point to the deployed frontend URL, not localhost, in production.")

    backend = (cfg.STORAGE_BACKEND or "").strip().lower()
    if backend == "s3":
        if not (cfg.S3_BUCKET_NAME and cfg.S3_ACCESS_KEY_ID and cfg.S3_SECRET_ACCESS_KEY):
            errors.append("S3 storage requires S3_BUCKET_NAME, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY in production.")
    elif backend == "local_persistent":
        if not (cfg.UPLOAD_DIR or "").strip():
            errors.append("UPLOAD_DIR must be set to a mounted persistent disk path when STORAGE_BACKEND=local_persistent.")
    else:
        errors.append(
            "STORAGE_BACKEND must be 's3' (object storage) or 'local_persistent' (mounted Render persistent disk) in production."
        )

    if cfg.EMAIL_NOTIFICATIONS_ENABLED:
        provider = cfg.email_provider_name
        if provider == "gmail_api":
            if not (
                (cfg.GMAIL_CLIENT_ID or "").strip()
                and (cfg.GMAIL_CLIENT_SECRET or "").strip()
                and (cfg.GMAIL_REFRESH_TOKEN or "").strip()
                and (cfg.GMAIL_SENDER_EMAIL or "").strip()
            ):
                errors.append(
                    "GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, and GMAIL_SENDER_EMAIL "
                    "must be configured when EMAIL_PROVIDER=gmail_api and EMAIL_NOTIFICATIONS_ENABLED=true in production."
                )
            elif any(
                val.strip().lower() in _PLACEHOLDER_GMAIL_VALUES
                for val in (cfg.GMAIL_CLIENT_ID, cfg.GMAIL_CLIENT_SECRET, cfg.GMAIL_REFRESH_TOKEN)
                if val
            ):
                errors.append("Gmail OAuth credentials cannot use placeholder values in production.")
        elif provider == "smtp":
            if not (cfg.SMTP_HOST and cfg.SMTP_USER and cfg.SMTP_PASSWORD):
                errors.append("SMTP_HOST, SMTP_USER, and SMTP_PASSWORD must be configured when EMAIL_NOTIFICATIONS_ENABLED=true in production.")
            elif cfg.SMTP_PASSWORD in _PLACEHOLDER_SMTP_PASSWORDS:
                errors.append("SMTP_PASSWORD cannot be a placeholder value in production.")
        else:
            errors.append("EMAIL_PROVIDER must be 'gmail_api' or 'smtp'.")

    if errors:
        raise ValueError("Production configuration validation failed:\n- " + "\n- ".join(errors))


settings = Settings()
if (settings.STORAGE_BACKEND or "local").lower() in ("local", "local_persistent") and settings.UPLOAD_DIR:
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)

