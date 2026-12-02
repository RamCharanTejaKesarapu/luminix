# LUMINIX — Automation Setup Guide

## 1. Backend Environment Variables
Configure optional integrations in `.env` (never commit secrets):

| Variable | Purpose | Required? |
| :--- | :--- | :--- |
| `JWT_SECRET_KEY` | Signs user & admin JWT tokens | Recommended (auto-generated if omitted) |
| `GEMINI_API_KEY` | Enables Gemini enrichment for Luna automated insights | Optional (falls back to rule engine) |
| `SMTP_HOST`, `SMTP_FROM` or `SENDGRID_API_KEY` | Enables authorized email notification delivery | Optional |
| `FITBIT_CLIENT_ID`, `FITBIT_CLIENT_SECRET` | Enables Fitbit Web API OAuth sync | Optional (external account required) |
| `GARMIN_CONSUMER_KEY`, `GARMIN_CONSUMER_SECRET` | Enables Garmin Health API partner sync | Optional (partner approval required) |
| `LUMINIX_DISABLE_SCHEDULER` | Set to `1` to disable the in-process FastAPI background loop (e.g., tests or external worker) | Optional |

## 2. Running the Backend with Automation Scheduler
```bash
cd /Users/ramcharanteja/Downloads/mine/projects/luminix
source .venv/bin/activate
uvicorn backend.api.main:app --host 0.0.0.0 --port 8000 --reload
```
On startup, `init_db()` migrates SQLite tables automatically and `AutomationScheduler` starts recovering any stale jobs and running periodic maintenance every 5 minutes (`300s`).

## 3. Admin Role Provisioning (Control Center RBAC)
Regular users default to `role = "user"` and receive HTTP `403` on `/api/v1/automation/admin/*`. To grant administrative access to a local SQLite account:
```bash
.venv/bin/python -c "
from backend.database.db import User, get_session
with get_session() as s:
    u = s.query(User).filter(User.email == 'admin@example.com').first()
    if u: u.role = 'admin'; s.commit()
"
```

## 4. Mobile Health Bridge Setup (`mobile/LuminixMobile`)
1. Install dependencies (already present in `mobile/LuminixMobile/node_modules`):
   ```bash
   cd mobile/LuminixMobile && npm install
   ```
2. **iOS (HealthKit):** Enable the HealthKit capability in Xcode and add `NSHealthShareUsageDescription` to `Info.plist`. `App.js` invokes `SyncManager.initializeAutoSync(15)` on mount.
3. **Android (Health Connect):** Declare Health Connect permissions in `AndroidManifest.xml` (`android.permission.health.READ_*`). `HealthConnectAdapter` uses `getChangesToken` / `getChanges` for incremental upserts and deletions.
4. **Cloud Wearables (Fitbit / Garmin):** Configure backend OAuth env vars and query `GET /api/v1/automation/providers/oauth-status` from `ExternalProviderBridge.js`.

## 5. Scheduled Antigravity Sidecar Automations
Two cron sidecars are configured under `~/.gemini/config/sidecars/`:
- **`Weekly Luminix Security & Netlify Check`** (`weekly-luminix-security-netlify-check`): Every Saturday at 12:00 PM `Asia/Kolkata`.
- **`Monthly Luminix Engineering & Security Audit`** (`monthly-luminix-security-audit`): 2nd of every month at 12:00 PM `Asia/Kolkata`.
Enable them in the Antigravity Automations dashboard (`sidecar://dashboard`).
