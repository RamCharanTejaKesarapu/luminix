# LUMINIX — Automation Operations Runbook

## 1. Scheduled Background Jobs & Triggers

| Job / Mechanism | Trigger / Cadence | Handler | Idempotency & Locking | Retry / Recovery |
| :--- | :--- | :--- | :--- | :--- |
| **In-App Mobile Open / Foreground Sync** | App launch & `AppState` `'active'` (min 30s debounce) | `SyncManager.syncNow()` | `isSyncing` mutex + `cursor_token` | Exponential backoff (`5s * 2^n`, max 5m); halts on `401`/`403` |
| **On-Ingest Metric & Intelligence Pipeline** | `POST /api/v1/health/sync` & `POST /api/v1/automation/sync/{provider}` | `process_sync_batch()` + `evaluate_luna_insights()` | SHA-256 `external_id` & `fingerprint` | Rejects malformed samples individually; preserves cursor |
| **In-Process Backend Maintenance Loop** | Every 300s via FastAPI `lifespan` (`AutomationScheduler`) | `run_maintenance_cycle()` | `locked_by` worker ID + `idempotency_key` | Reclaims stale locks >300s via `recover_stale_jobs()` |
| **OAuth Token Expiration Monitor** | Every maintenance cycle (300s) | `check_expired_oauth_tokens()` | Cursor `last_status = 'action_required'` | Halts retries & writes masked `SecurityLog` event |
| **Data Retention & Cleanup** | Every maintenance cycle (300s) | `enforce_data_retention()` | Atomic SQLite deletes + age checks | Removes expired reset tokens (>24h), old jobs/notifs (>90d), temp files (>24h) |
| **Database Integrity & Optimization** | Every maintenance cycle (300s) | `run_database_maintenance()` | Read/optimize `PRAGMA quick_check` & `PRAGMA optimize` | Catches DB errors safely without crashing API |
| **Security Monitoring Sweep** | Every maintenance cycle (300s) & on-demand admin API | `run_security_monitoring_sweep()` | Read-only 24h aggregation | Flags auth spikes, rate-limit trips, revoked permissions, expired tokens |
| **Weekly Security & Netlify Check** | Cron `CRON_TZ=Asia/Kolkata 0 12 * * 6` | Antigravity sidecar `weekly-luminix-security-netlify-check` | Scoped read/test permissions | Reports failing tests, git drift, and Netlify deploy parity |
| **Monthly Engineering & Security Audit** | Cron `CRON_TZ=Asia/Kolkata 0 12 2 * *` | Antigravity sidecar `monthly-luminix-security-audit` | Scoped audit output in `docs/audits/` | Generates `MONTHLY_AUDIT_YYYY_MM.md` |

## 2. Error Classification & Retry Strategy
- **Transient Errors (`transient_network`, `timeout`, `rate_limited`, `server_error`, `database_error`):**
  - Retried automatically with exponential backoff (`30s * 2^(attempt-1)`, capped at `3600s`).
  - Jobs exhausting `max_attempts` (default `5`) transition to `dead_letter` (`dead_lettered = 1`).
- **Permanent Authorization Errors (`auth_expired`, `permission_revoked`, `credentials_required`, `forbidden`):**
  - Retries halt immediately (`last_status = 'action_required'`, `next_retry_at = NULL`).
  - Sync cursor is preserved so no progress is lost once the user re-authorizes.

## 3. Dead-Letter Recovery & Control Center Operations
- Inspect system status: `GET /api/v1/automation/admin/control-center` (requires `role = "admin"`).
- Requeue a dead-lettered job: `POST /api/v1/automation/admin/jobs/{job_id}/retry`.
- Trigger immediate maintenance sweep: `POST /api/v1/automation/admin/jobs/run-maintenance`.
- Inspect 24h security telemetry: `GET /api/v1/automation/admin/security-monitor`.
