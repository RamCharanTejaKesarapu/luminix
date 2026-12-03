# Luminix Automation Setup Guide

## 1. Environment Variables
Set these in your shell or deployment environment (never commit real secrets):
- `JWT_SECRET_KEY`: HMAC-SHA256 signing secret for user & admin session tokens.
- `HEALTH_TOKEN_ENCRYPTION_KEY`: Symmetric key for encrypting OAuth tokens (`health_oauth_tokens`).
- `GEMINI_API_KEY` *(optional)*: Enables optional Luna Gemini narrative synthesis (falls back cleanly to deterministic rule engine when absent).
- `FITBIT_CLIENT_ID`, `FITBIT_CLIENT_SECRET`, `FITBIT_REDIRECT_URI` *(optional external dependency)*: Enables Fitbit Web API OAuth2 flow.
- `GARMIN_CONSUMER_KEY`, `GARMIN_CONSUMER_SECRET` *(optional external dependency)*: Enables Garmin Health Partner API.
- `SMTP_HOST` / `SENDGRID_API_KEY` *(optional)*: Required to deliver authorized outbound email notifications.
- `LUMINIX_DISABLE_SCHEDULER=1` *(optional)*: Disables background asyncio maintenance supervisor in stateless/test processes.

## 2. Database Initialization & Migrations
Schema initialization is idempotent on FastAPI startup (`init_db()`), or manually runnable via Python:
```bash
.venv/bin/python -c "from backend.database.db import run_health_bridge_migrations; print(run_health_bridge_migrations('./backend/data/health_intel.sqlite'))"
```

## 3. Starting Backend & Control Center
```bash
.venv/bin/uvicorn backend.api.main:app --host 0.0.0.0 --port 8000
```
Open `http://localhost:8000`, sign in, and open `CONTROL` (top bar or mobile menu `08 Automation Control Center`).
- Standard authenticated users (`role='user'`) view their own scoped sync, AI insights, notifications, and transfers.
- Administrators (`role='admin'`) unlock system-wide Control Center telemetry (`GET /api/v1/automation/admin/control-center`), manual maintenance (`POST /api/v1/automation/admin/jobs/run-maintenance`), job retry/cancel, notification queue flush, and online database backup verification (`POST /api/v1/automation/admin/database/backup`).
