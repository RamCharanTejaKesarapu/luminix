# Luminix Universal Health Architecture

**Branch:** `feature/universal-health-ecosystem`  
**Scope:** End-to-end Android Health Connect + Apple HealthKit + Cloud Wearables + Mobile Bridge + Transfer Engine + FastAPI Backend + AI Automation + Control Center.

## 1. Repository Inspection Summary
- **Web Frontend:** Static modular HTML/Tailwind/Vanilla JS application in [frontend/index.html](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/index.html), [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js), [frontend/wearable.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/wearable.js), [frontend/automation.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/automation.js). Preserved web architecture without converting web views to React Native.
- **Mobile Companion App:** React Native + TypeScript/JavaScript + native Kotlin (Android) and Swift (iOS) in `mobile/LuminixMobile/`.
- **Backend:** FastAPI (`backend/api/main.py`, `auth_routes.py`, `health_routes.py`, `health_bridge_routes.py`, `automation_routes.py`) with WebSocket real-time events (`/ws/health-sync`).
- **Database:** SQLAlchemy ORM over SQLite (`backend/database/db.py`, initialized via `init_db()` and `run_health_bridge_migrations()`).

## 2. Platform Flows

```
ANDROID (Phone / Wear OS)
  Health Connect -> LuminixHealthConnectModule.kt + HealthSyncWorker.kt
  -> AndroidHealthProvider.ts -> UniversalHealthBridge.ts -> Data Normalizer
  -> LocalHealthDB Offline Queue -> SecureTransferManager.ts (HTTPS + Keychain/Keystore JWT)
  -> POST /api/health/sync/batches -> HealthSyncManager -> SQLite Persistence -> Ack & Confirm
  -> WebSocket dashboard_summary_updated -> Luminix Dashboard + Luna AI

APPLE (iPhone / Apple Watch)
  HealthKit -> LuminixHealthKitModule.swift + LuminixHealthKitObserver.swift
  -> AppleHealthProvider.ts -> UniversalHealthBridge.ts -> Data Normalizer
  -> LocalHealthDB Offline Queue -> SecureTransferManager.ts (HTTPS + Keychain JWT)
  -> POST /api/health/sync/batches -> HealthSyncManager -> SQLite Persistence -> Ack & Confirm
  -> WebSocket dashboard_summary_updated -> Luminix Dashboard + Luna AI

CLOUD WEARABLES (Fitbit / Garmin)
  Official OAuth2 / Partner APIs -> backend/health_bridge/adapters.py (FitbitAdapter / GarminAdapter)
  -> Mobile FitbitAdapter.ts / GarminAdapter.ts -> FastAPI Backend -> SQLite -> Dashboard & Luna AI
```

## 3. Core Database Schema (`backend/database/db.py`)
- **Health Core:** `health_connections`, `health_permissions`, `health_samples`, `health_sleep_sessions`, `health_activity_sessions`, `health_workouts`, `health_data_sources`, `health_oauth_tokens`, `health_aggregates`.
- **Transfer & Sync:** `health_sync_jobs`, `health_sync_batches` (includes `transfer_latency_ms`), `health_sync_checkpoints`, `health_sync_errors`, `health_sync_cursors`, `health_audit_events`.
- **Automation & Observability:** `user_automation_settings`, `automation_jobs`, `automation_executions`, `automation_insights`, `automation_notifications`, `automation_reports`, `database_backups`, `security_logs`.
