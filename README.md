# HBM Customer Experience (CX) Leave Management System

Enterprise Leave Management System built with **FastAPI + SQLAlchemy 2.0 Async + PostgreSQL 16 + Alembic** (`cx-leave-management`) and **React + TypeScript + Vite + Tailwind CSS** (`leave-frontend`).

## Project Structure

- [`cx-leave-management`](./cx-leave-management) — FastAPI backend API, Alembic migrations, RBAC, capacity engine, holiday sync, notifications, and pytest suite.
- [`leave-frontend`](./leave-frontend) — React/TypeScript frontend (4 views: **Leave Dashboard**, **Apply for Leave**, **My Leave**, **Leave Management**).

---

## Development vs Production Configuration

| Concern | Local Development (`ENVIRONMENT=development`) | Production (`ENVIRONMENT=production`) |
| :--- | :--- | :--- |
| **Database** | SQLite (`sqlite+aiosqlite:///.../leave_app.db`) or local Postgres | **PostgreSQL required** (`postgresql+asyncpg://...`, SQLite rejected at startup) |
| **Schema** | `create_all()` + Alembic supported | **Alembic migrations only** (`alembic upgrade head`) |
| **Accounts & Seeding** | `python seed.py` seeds dev demo accounts | `seed.py --reference-only` only; **`admin@cxsystem.com` / sample staff forbidden** |
| **Admin Creation** | Dev seed or `provision_admin.py` | **`python provision_admin.py`** with strong password + first-login rotation |
| **Secrets** | Local `.env` | Strong random `SECRET_KEY` (>=32 chars, default secret rejected) |
| **Document Storage** | `STORAGE_BACKEND=local` (`uploads/`) | **`STORAGE_BACKEND=s3`** (R2/S3 private bucket) or **`local_persistent`** (Render Disk) |
| **CORS & Docs** | `http://localhost:3000`, `/api/docs` enabled | Strict Vercel origin(s), no wildcard `*`, no `localhost`, docs disabled by default |

---

## Production Deployment Guide

### 1. Database — Render PostgreSQL, Backup & Recovery
1. In Render, click **New + -> PostgreSQL**, select PostgreSQL 16, and provision the database.
2. Copy the **Internal Database URL** (for Render Web Services in the same region) or **External Database URL** (for running migrations from your workstation).
3. **Backup & Recovery Strategy:**
   - **Database Backups:** Enable automated daily snapshots in Render PostgreSQL AND run pre-migration logical backups via `pg_dump`:
     ```bash
     pg_dump "$EXTERNAL_DATABASE_URL" --format=custom --no-owner -f hbm_leave_backup_$(date +%F).dump
     ```
   - **Database Restore:** Restore into a clean target database with `pg_restore` and re-run `alembic upgrade head`:
     ```bash
     pg_restore --no-owner --dbname="$TARGET_DATABASE_URL" hbm_leave_backup_YYYY-MM-DD.dump
     ```
   - **Document Object Storage Backups (S3 / R2):** Enable bucket versioning + cross-region replication or periodic encrypted `rclone sync` to an offline cold-storage bucket for `leave-documents/` prefixes. Never store production documents on ephemeral container local disk.
   - **Application Configuration Backups:** Maintain an encrypted secret inventory (without committing `.env` to Git) listing `SECRET_KEY`, `DATABASE_URL`, `GMAIL_*`, and `S3_*` keys so a new Render service can be restored cleanly.
   - **Deployment Rollback Procedure:**
     1. Roll back Render Web Service and Vercel deployment to the previous verified release commit.
     2. If a database schema downgrade is required after restoring from pre-deploy snapshot, run `alembic downgrade <target_revision>` (prefer restoring the pre-migration `pg_dump` snapshot rather than dropping tables holding new records).

---

### 2. Backend — Render Web Service (`cx-leave-management`)

Configure a **Python 3.11** Web Service in Render:
- **Root Directory:** `cx-leave-management`
- **Runtime:** Python 3.11
- **Build Command:**
  ```bash
  pip install -r requirements.txt
  ```
- **Pre-Deploy Command (Migrations):**
  ```bash
  alembic upgrade head
  ```
- **Start Command:**
  ```bash
  uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips="*"
  ```
- **Health Check Path:** `/health` (verifies API + PostgreSQL `SELECT 1` connectivity).

#### Required Render Environment Variables
| Variable | Value / Notes |
| :--- | :--- |
| `ENVIRONMENT` | `production` |
| `DATABASE_URL` | Render PostgreSQL Internal URL (`postgres://...` / `postgresql://...` is auto-normalized to `postgresql+asyncpg://`) |
| `DB_SSL_REQUIRE` | `true` (if using External URL or TLS-enforced Postgres) |
| `DB_POOL_SIZE` | `5` (tune to Render Postgres plan connection limit) |
| `DB_MAX_OVERFLOW` | `5` |
| `SECRET_KEY` | Generate with `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `CORS_ORIGINS` | Your exact Vercel URL, e.g. `https://your-app.vercel.app` (no `*`, no `localhost`) |
| `ALLOWED_HOSTS` | `your-render-service.onrender.com,localhost,127.0.0.1` |
| `FRONTEND_URL` | `https://your-app.vercel.app` |
| `ENABLE_API_DOCS` | `false` |
| `ENABLE_BACKGROUND_WORKERS` | `true` (safe across instances via PostgreSQL advisory locks + `background_job_runs`) |
| `AUTH_RATE_LIMIT_PER_MINUTE` | `10` |
| `STORAGE_BACKEND` | `s3` (recommended) or `local_persistent` (if a Render Persistent Disk is mounted) |
| `S3_BUCKET_NAME` | Private bucket name (e.g. Cloudflare R2 or AWS S3) |
| `S3_REGION` | `auto` (R2) or AWS region (e.g. `eu-west-1`) |
| `S3_ENDPOINT_URL` | R2/B2 S3 endpoint URL (omit for standard AWS S3) |
| `S3_ACCESS_KEY_ID` | Object storage access key |
| `S3_SECRET_ACCESS_KEY` | Object storage secret key |
| `EMAIL_NOTIFICATIONS_ENABLED` | `true` |
| `EMAIL_PROVIDER` | `gmail_api` (recommended on Render Free over HTTPS port `443`) or `smtp` |
| `GMAIL_CLIENT_ID` | Google Cloud OAuth 2.0 Client ID (required when `EMAIL_PROVIDER=gmail_api`) |
| `GMAIL_CLIENT_SECRET` | Google Cloud OAuth 2.0 Client Secret |
| `GMAIL_REFRESH_TOKEN` | OAuth 2.0 Refresh Token authorized for `https://www.googleapis.com/auth/gmail.send` |
| `GMAIL_SENDER_EMAIL` | Your Gmail address used as the sender |
| `SMTP_FROM_NAME` | Sender display name (e.g. `HBM Leave Management`) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` | Optional SMTP fallback (only required when `EMAIL_PROVIDER=smtp`) |

> **Important (Document Storage):** Keep your S3/R2 bucket **private** (no public ACLs or public URLs). Documents are validated by extension, streaming size (`<= 10 MB`), and magic-byte file signature, and served strictly through `GET /api/v1/leave-applications/documents/{id}/download` after RBAC verification.

#### Gmail API (OAuth 2.0) Setup for Render Free (HTTPS Port 443)
Render Free blocks outbound SMTP ports (`465` and `587`), so configure `EMAIL_PROVIDER=gmail_api`:
1. **Google Cloud Console:** Create or select a project, then go to **APIs & Services -> Library** and enable **Gmail API**.
2. **OAuth Consent Screen:**
   - Choose **External** (or **Internal** for Google Workspace).
   - Add the scope `https://www.googleapis.com/auth/gmail.send`.
   - **Important:** While the OAuth Consent Screen is in **Testing** mode, Google expires refresh tokens after **7 days** (and only listed Test Users can authorize). For long-lived production tokens, **Publish** the OAuth app in **Audience / OAuth consent screen** (for your own single sender account, you can authorize it via the "Advanced -> Go to app" prompt without full Google verification).
3. **Create OAuth Credentials:** Go to **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID -> Web application**, and add `https://developers.google.com/oauthplayground` as an Authorized redirect URI.
4. **Obtain Refresh Token Securely (Local Only — Never Paste in Chat or Git):**
   - Open [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground).
   - Click the gear icon (**OAuth 2.0 configuration**), check **Use your own OAuth credentials**, and enter your `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET`.
   - Enter scope `https://www.googleapis.com/auth/gmail.send`, click **Authorize APIs**, sign in with your Gmail sender account, and click **Exchange authorization code for tokens** to copy the `refresh_token`.
5. **Configure Render & Test:**
   - Add `EMAIL_PROVIDER=gmail_api`, `EMAIL_NOTIFICATIONS_ENABLED=true`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, and `GMAIL_SENDER_EMAIL` in **Render -> Environment**.
   - As an Admin, check `GET /api/v1/notifications/email-config-status` and trigger `POST /api/v1/notifications/test-email` with `{"to_email": "your-email@gmail.com"}`.

---

### 3. Initial Migrations, Reference Data & Admin Provisioning

#### Fresh Production Database
Run once against the target Render PostgreSQL database (via Render Shell or locally with `EXTERNAL_DATABASE_URL`):
```bash
cd cx-leave-management
alembic upgrade head
python seed.py --reference-only
python provision_admin.py --email hr.admin@yourcompany.com --first-name HR --last-name Admin --code ADM-001
```
`provision_admin.py` prompts securely for a strong password (`>= 10` chars with uppercase, lowercase, digit, and symbol) and sets `must_change_password=true` so the administrator sets a personal password at first login.

#### Already-Populated Database (Safe Non-Destructive Migration)
If the database already has tables created prior to Alembic:
```bash
cd cx-leave-management
alembic stamp 0001_initial_schema
alembic upgrade head
```

#### Safely Rotating an Existing Administrator Password

**Option A — Inside Render Shell (uses Render's internal `DATABASE_URL`):**
```bash
cd /app
# 1. Verify connectivity and account existence without making changes
python provision_admin.py --email admin@cxsystem.com --rotate-existing --dry-run

# 2. Rotate password interactively (type CONFIRM when prompted; password characters are hidden)
python provision_admin.py --email admin@cxsystem.com --rotate-existing
```

**Option B — From Local Windows PowerShell (uses Render's External Database URL with TLS/SSL):**
```powershell
cd cx-leave-management
# 1. Dry-run check against Render External Database URL (do not commit the URL)
python provision_admin.py --email admin@cxsystem.com --rotate-existing --dry-run --database-url "<RENDER_EXTERNAL_DATABASE_URL>"

# 2. Rotate password (type CONFIRM when prompted; password characters are intentionally hidden)
python provision_admin.py --email admin@cxsystem.com --rotate-existing --database-url "<RENDER_EXTERNAL_DATABASE_URL>"
```
`provision_admin.py` verifies database connectivity before prompting, displays only the target hostname and database name (never credentials), requires `CONFIRM` before modifying a production/existing administrator, and supports `PROVISION_ADMIN_PASSWORD` for non-interactive automation (`--yes` skips the `CONFIRM` prompt).

---

### 4. Frontend — Vercel (`leave-frontend`)

Import `Rimfat1311/leave-app` in Vercel:
- **Root Directory:** `leave-frontend`
- **Framework Preset:** `Vite`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Environment Variables:**
  - `VITE_API_BASE_URL` = `https://your-render-backend.onrender.com/api/v1`

Redeploy Vercel after setting `VITE_API_BASE_URL`, then ensure `CORS_ORIGINS` and `FRONTEND_URL` on Render match the deployed `https://...vercel.app` domain.

---

## Local Development Quick Start

### Backend
```bash
cd cx-leave-management
python -m venv .venv
# Windows: .venv\Scripts\activate
pip install -r requirements.txt
alembic upgrade head
python seed.py
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd leave-frontend
npm install
npm run dev -- --port 3000
```

### Verification Commands
```bash
# Backend automated test suite (isolated temp SQLite + mocked email)
cd cx-leave-management
pytest tests/ -v

# Frontend lint + TypeScript + production bundle
cd leave-frontend
npm run lint
npm run build
```
