# LUMINIX — Automation Ecosystem Architecture

## 1. Overview
Luminix's automation ecosystem minimizes manual user interaction while preserving strict privacy, non-medical truthfulness, multi-tenant authorization, and resilience across web, FastAPI backend, SQLite local vault, and React Native mobile bridges.

```text
Mobile / Wearable Sources (HealthKit, Health Connect, BLE, Fitbit, Garmin)
   │  App Open / Foreground Return / Periodic OS Scheduling + Change Cursors
   ▼
POST /api/v1/automation/sync/{provider}  &  POST /api/v1/health/sync
   │
   ├─► Validation & Unit Normalization (backend/automation/sync_engine.py)
   ├─► Deduplication & Deleted-Record Reconciliation (HealthSample.external_id, is_deleted)
   ├─► Multi-Device Overlap Reconciliation (SOURCE_PRIORITY, never blind-summing devices)
   ├─► Timezone & DST-Aware Aggregation (HealthAggregate: daily / weekly / monthly)
   │
   ▼
Intelligence & Dispatch Pipeline
   ├─► Sleep Intelligence (consistency, stages, <60m incomplete filtering, shift detection)
   ├─► Activity Intelligence (user-configurable goals, training load, recovery notes)
   ├─► Heart Health Monitor (5-sample personal baseline, single-reading outlier guard)
   ├─► Luna AI Insights (fingerprint deduplication, sanitized payload, offline fallback)
   ├─► Event Notifications (per-category toggles, cooldowns, dedup, opt-in email/push)
   └─► Daily / Weekly / Monthly Reports (period boundaries, timezone, generation timestamp)
   │
   ▼
Background Supervisor & Control Center
   ├─► AutomationScheduler (asyncio lifespan loop + SQLite AutomationJob queue)
   ├─► Retry / Backoff / Stale-Lock Recovery / Dead-Letter Queue
   ├─► Security Monitoring Sweep (failed auth, rate limits, OAuth expiry, DB integrity)
   └─► RBAC Admin Control Center (/api/v1/automation/admin/*) & User Status (/status)
```

## 2. Database Schema Extensions (`backend/database/db.py`)
- **`users.role`**: `'user'` (default) or `'admin'` for strict Control Center RBAC; protected against mass assignment in `update_user_profile`.
- **`health_samples`**: Extended with `external_id`, `is_deleted`, `updated_at`, and `metadata_json` (including sleep stage breakdowns).
- **`health_sync_cursors`**: Tracks per-user, per-provider `cursor_token`, `last_sync_at`, `last_status`, `consecutive_failures`, `next_retry_at`, `last_error_category`, `permission_status`, and `token_expires_at`.
- **`health_aggregates`**: Stores reconciled `daily` (`YYYY-MM-DD`), `weekly` (`YYYY-Www`), and `monthly` (`YYYY-MM`) metrics. Missing metrics remain `NULL`, never coerced to `0`.
- **`user_automation_settings`**: Stores user timezone, custom goals (`step_goal`, `active_calories_goal`, `sleep_goal_hours`, `weekly_workout_goal`, `workout_minutes_goal`), notification opt-ins, email/push authorization, and cooldowns.
- **`automation_jobs`**: Idempotent persistent job queue (`idempotency_key`, `status`, `attempts`, `max_attempts`, `locked_by`, `dead_lettered`, `scheduled_for`).
- **`automation_insights`**: Deduplicated insights keyed by SHA-256 `fingerprint`.
- **`automation_notifications`**: Event-driven notification ledger with `dedup_key`, `channel`, and `status`.
- **`automation_reports`**: Stored daily, weekly, and monthly reports with `period_start`, `period_end`, `timezone_name`, and `generated_at`.

All tables are included in `delete_user_account()` for full DPDP Act 2023 & GDPR Article 17 right-to-erasure cascading deletion.

## 3. Known Platform Limitations
- **iOS & Android Background Execution:** Operating systems throttle background execution (`BGAppRefreshTask`, Android `WorkManager` 15-minute minimum interval). Luminix uses open/foreground triggers plus OS-scheduled windows and never promises continuous background collection.
- **Fitbit & Garmin:** Require external developer credentials (`FITBIT_CLIENT_ID`/`SECRET`, Garmin Partner API approval) and user OAuth consent; without them, `/sync/{provider}` cleanly reports `action_required` (`credentials_required`).
- **Serverless Mode (`VERCEL` / `AWS_LAMBDA_FUNCTION_NAME`):** The in-process `AutomationScheduler` loop is automatically disabled in stateless serverless functions; use external cron triggers or dedicated worker processes in that deployment mode.
