# Customer Experience (CX) Leave Application

Standalone Enterprise Leave Management System.

## Project Structure

- **[`cx-leave-management`](./cx-leave-management)**: Backend REST API built with FastAPI, SQLAlchemy 2.0 Async, PostgreSQL 16, and Docker.
- **[`leave-frontend`](./leave-frontend)**: Frontend application client directory.

## Backend Quick Start

```bash
cd cx-leave-management
docker compose up --build -d
docker compose exec api python seed.py
```

API interactive docs will be available at: `http://localhost:8000/api/docs`

