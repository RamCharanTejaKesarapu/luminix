# Luminix Automation Ecosystem Architecture

## 1. Eight Core Automations Implemented
1. **Automation 01 — Automatic Health Synchronization (`backend/automation/sync_engine.py`, `backend/health_bridge/sync_manager.py`, Mobile `WorkManager` / `HKObserverQuery`)**:
   - Event triggers on app open, foreground resume, manual Sync Now, supported native change observers, and background schedules.
   - Multi-device overlap reconciliation prioritizes direct BP / HealthKit / Health Connect without double-counting cumulative steps/calories across simultaneous wearables.
2. **Automation 02 — Luna AI Health Insights (`backend/automation/intelligence.py`)**:
   - Deterministic sleep/activity/heart trend baselines + optional Gemini enrichment (`generate_content_with_fallback`, gated by `GEMINI_API_KEY` & sanitized aggregate inputs).
   - Tracks `confidence`, `data_quality` (`high`/`medium`/`low`), SHA-256 `fingerprint`, `expires_at` refresh window, and `duplicates_prevented` without making medical diagnoses.
3. **Automation 03 — Smart Notifications (`backend/automation/notifications_reports.py`)**:
   - Supports `in_app`, `push`, and explicitly authorized `email` delivery channels (`email_authorized=True`).
   - Enforces timezone-aware quiet hours (`quiet_hours_start`..`quiet_hours_end` -> `deferred_quiet_hours`), cooldown windows, deduplication, default preview masking (`mask_sensitive_previews=1`), and exponential retry (`retry_pending_notifications`).
4. **Automation 04 — Daily, Weekly & Monthly Reports (`backend/automation/notifications_reports.py`)**:
   - Computes local period boundaries (`ZoneInfo(timezone_name)`) using SQLite aggregates strictly; missing metrics remain `null`, never fabricated.
   - Idempotent recurring scheduling (`schedule_recurring_user_automations` + `skip_if_exists=True`) prevents duplicate reports for the same period.
5. **Automation 05 — Durable Backend Job Queue (`backend/automation/scheduler.py`)**:
   - SQLite `automation_jobs` + `automation_executions` tables with worker locks, exponential backoff, dead-letter handling (`dead_lettered=1`), crash-recovery (`recover_stale_jobs`), admin retry/cancel (`requeue_dead_letter_job`, `cancel_automation_job`), and asyncio periodic supervisor (`AutomationScheduler`).
6. **Automation 06 — Automated Security Monitoring (`run_security_monitoring_sweep`)**:
   - Audits 401 auth failures, 429 rate-limit trips, 403 WAF blocks, expired OAuth tokens, revoked provider permissions, failed transfer batches (`health_sync_batches`), sync errors (`health_sync_errors`), and unusual export bursts (`health_audit_events`).
7. **Automation 07 — Database Management, Backups & Verification (`run_database_maintenance`, `create_and_verify_database_backup`)**:
   - Executes `PRAGMA quick_check`, `PRAGMA optimize`, `sqlite3.Connection.backup`, SHA-256 checksum computation, and real temporary restore verification (`PRAGMA integrity_check` + table count recorded in `database_backups`).
8. **Automation 08 — Testing, Monitoring & Control Center (`backend/api/automation_routes.py`, `frontend/automation.js`)**:
   - Dedicated protected view (`#view-control-center`) displaying all 6 subsystems (**Mobile Providers**, **Background Jobs**, **Data Transfer**, **AI Automation**, **Notifications**, **Database**) strictly from live SQLite telemetry with user-level RBAC isolation.
