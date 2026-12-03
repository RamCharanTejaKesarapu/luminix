# Luminix Automation Operations Runbook

## 1. Scheduled Automation Cadence
Implemented in [backend/automation/scheduler.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/automation/scheduler.py) via `AutomationScheduler` (`run_maintenance_cycle`):
- **Every cycle (default 300s):**
  1. `recover_stale_jobs()` — unlocks interrupted `running` jobs for retry or dead-letters after `max_attempts`.
  2. `check_expired_oauth_tokens()` — halts syncing on expired OAuth cursors (`action_required`) and logs masked security events.
  3. `_retry_due_sync_cursors()` — advances backoff retries for transient sync failures.
  4. `retry_pending_notifications()` — delivers notifications deferred during user quiet hours once quiet hours end.
  5. `schedule_recurring_user_automations()` — idempotently queues timezone-aware daily, weekly (Monday), and monthly (1st of month) reports.
  6. `enforce_data_retention()` — prunes expired password reset tokens, aged completed jobs/notifications (>90 days), and stale temporary export files (never deletes user health records outside policy/erasure).
  7. `run_security_monitoring_sweep()` — aggregates failed auth, WAF blocks, failed batches, sync errors, revoked permissions, and export spikes.
  8. `run_pending_jobs(limit=20)` — processes due queue items and logs execution metrics into `automation_executions`.
- **Every 12th cycle (~hourly) & on-demand admin action:**
  - `create_and_verify_database_backup()` runs online `sqlite3.backup`, calculates SHA-256, verifies restore integrity via `PRAGMA integrity_check`, and retains the latest 5 backups in `backend/data/backups/`.

## 2. Admin Recovery Procedures
- **Retry dead-letter job:** Control Center UI `Retry` button or `POST /api/v1/automation/admin/jobs/{job_id}/retry`.
- **Cancel queued job:** Control Center UI `Cancel` button or `POST /api/v1/automation/admin/jobs/{job_id}/cancel`.
- **Verify backup immediately:** Control Center UI `Verify Backup` button or `POST /api/v1/automation/admin/database/backup`.
- **Manual maintenance pass:** `POST /api/v1/automation/admin/jobs/run-maintenance`.
