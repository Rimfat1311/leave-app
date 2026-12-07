# Customer Experience (CX) Leave Management System Backend

Production-ready backend API for the standalone Customer Experience (CX) Leave Management System built with **Python (FastAPI)**, **SQLAlchemy 2.0 (Asyncio)**, **PostgreSQL 16**, **Pydantic v2**, and **Docker**.

---

## 🚀 Key Architectural Highlights

- **Role-Based Access Control (RBAC)**: Streamlined into three distinct roles:
  - `CALL_CENTER`: CX staff and call center agents who submit leave requests, view their own entitlements, and upload documents.
  - `SUPERVISOR`: Team leads and supervisors who review and approve/reject leave requests for their direct reports.
  - `ADMIN`: HR administrators, department managers, and system admins who manage policies, teams, manual balance adjustments, overrides, and final stage authorizations.
- **Atomic Balance Reservation & Concurrency Protection**:
  - Automatically queries and reserves `pending_days` atomically using row-level locking (`SELECT ... FOR UPDATE`).
  - Guarantees that employees cannot submit overlapping or double-booked leave requests exceeding available entitlement.
- **Two-Stage Approval State Machine**:
  - `SUBMITTED` ➔ `SUPERVISOR_APPROVED` ➔ `ADMIN_APPROVED` (with final balance deduction executed exactly once in an ACID transaction).
  - Any rejection safely releases reserved pending days back to the employee's available entitlement with an immutable audit log.
- **Calendar & Public Holiday Engine**:
  - Dynamic working day calculator excluding weekends (Saturdays & Sundays) and recorded public holidays.

---

## 📁 Project Structure

```text
cx-leave-management/
├── Dockerfile                  # Container definition with Python 3.11-slim
├── docker-compose.yml          # Multi-container orchestration (FastAPI + PostgreSQL)
├── requirements.txt            # Python dependencies (FastAPI, SQLAlchemy, Pydantic, etc.)
├── .env.example                # Template environment configuration
├── .env                        # Active environment variables
├── seed.py                     # Initial seed script (admin user, leave types, holidays)
├── app/
│   ├── main.py                 # Application bootstrap, CORS, router mounts, OpenAPI docs
│   ├── core/
│   │   ├── config.py           # Typed settings via pydantic-settings
│   │   ├── database.py         # Async engine & sessionmaker
│   │   └── security.py         # Argon2id password hashing & JWT token management
│   ├── models/
│   │   ├── enums.py            # UserRole, ApplicationStatus, ApprovalStage, etc.
│   │   └── models.py           # Normalized SQLAlchemy 2.0 relational models
│   ├── schemas/
│   │   ├── auth.py             # Auth & token schemas
│   │   ├── employee.py         # Employee & profile schemas
│   │   ├── leave.py            # Leave application, calculation, & balance schemas
│   │   └── approval.py         # Approval action schemas
│   ├── services/
│   │   ├── leave_service.py    # Working days, overlap check, submission, approval logic
│   │   └── audit_service.py    # Immutable audit logging helper
│   └── api/
│       ├── deps.py             # Auth & RBAC dependencies
│       └── v1/
│           ├── auth.py         # /login, /refresh-token, /me
│           ├── employees.py    # /employees, status toggle, assign
│           ├── leave_types.py  # /leave-types catalog
│           ├── leave_applications.py # /leave-applications, calculation, uploads, cancel
│           ├── approvals.py    # /approvals/pending, /action, /history
│           ├── balances.py     # /balances/my-balances, /adjust, /transactions
│           ├── calendar.py     # /calendar/team-view, /public-holidays
│           └── reports.py      # /reports/utilization, /audit-logs
└── tests/                      # Pytest unit & integration test suites
```

---

## 🛠️ Quick Start with Docker

### 1. Launch Services
Run the following from this directory:
```bash
docker compose up --build -d
```

### 2. Run Database Seeding
Populate the database with the initial Administrator account, default leave types, and public holidays:
```bash
docker compose exec api python seed.py
```

### 3. Access API & Interactive Documentation
- **Interactive Swagger UI**: [http://localhost:8000/api/docs](http://localhost:8000/api/docs)
- **ReDoc Documentation**: [http://localhost:8000/api/redoc](http://localhost:8000/api/redoc)
- **Health Check**: [http://localhost:8000/health](http://localhost:8000/health)

---

## 🔑 Administrator Provisioning

- **Local Development:** `python seed.py` seeds local demo data and dev accounts when `ENVIRONMENT=development`.
- **Production:** Run `alembic upgrade head`, `python seed.py --reference-only`, and provision your HR Administrator securely via:
  ```bash
  python provision_admin.py --email hr.admin@yourcompany.com --first-name HR --last-name Admin --code ADM-001
  ```

---

## 🧪 Running Tests
To run the automated test suite inside the container:
```bash
docker compose exec api pytest
```
Or locally (with active virtual environment):
```bash
pytest
```

