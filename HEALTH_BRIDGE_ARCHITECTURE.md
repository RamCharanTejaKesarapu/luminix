# Luminix Universal Health Data Bridge — System Architecture

## 1. Overview & Baseline Assessment
Luminix is a privacy-first AI health and biomechanics platform combining:
- **Web Frontend**: Vanilla JavaScript SPA (`frontend/index.html`, `app.js`, `wearable.js`, `auth.js`, `nutrition.js`, `gym.js`, `yoga.js`, `styles.css`) hosted via FastAPI static routes locally and Netlify (`netlify.toml`) in production.
- **Backend Core**: FastAPI (`backend/api/main.py`) + SQLAlchemy 2.0 (`backend/database/db.py`, SQLite `backend/data/health_intel.sqlite`) + PyJWT/Argon2id authentication (`backend/auth/`, `backend/api/auth_routes.py`) + `SecurityFirewallMiddleware`.
- **Existing Health & Automation Pipeline**: `backend/api/health_routes.py`, `backend/api/automation_routes.py`, `backend/automation/sync_engine.py`, `backend/automation/intelligence.py`, `backend/analysis_module/heart_risk_engine.py`.
- **Mobile Companion Bridge**: React Native 0.73.4 application under `mobile/LuminixMobile/` bridging native iOS Apple HealthKit and Android Health Connect to the Luminix FastAPI backend using existing Luminix user accounts.

## 2. End-to-End Topology

```
┌───────────────────────────┐    ┌───────────────────────────┐    ┌───────────────────────────┐
│   iPhone / Apple Watch    │    │ Android Phone / Wear OS   │    │  Fitbit / Garmin Cloud    │
│   (Apple HealthKit)       │    │ (Google Health Connect)   │    │  (Official OAuth2 / API)  │
└─────────────┬─────────────┘    └─────────────┬─────────────┘    └─────────────┬─────────────┘
              │ Native Objective-C/Swift       │ Native Kotlin/SDK              │ Server-side OAuth2
              ▼                                ▼                                │
┌────────────────────────────────────────────────────────────┐                  │
│          Luminix Mobile Bridge (React Native)              │                  │
│  AuthManager • PermissionManager • HealthDataNormalizer    │                  │
│  HealthDataValidator • LocalHealthDB • SyncManager         │                  │
└─────────────────────────────┬──────────────────────────────┘                  │
                              │ HTTPS + Bearer JWT / WSS                        │
                              ▼                                                 ▼
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│                        FastAPI Universal Health Bridge (`/api/health`)                   │
│                                                                                          │
│  HealthConnectionManager • HealthPermissionManager • HealthSyncManager                   │
│  HealthDataNormalizer • HealthDeduplicationService • HealthRepository                    │
│  HealthAnalyticsService • HealthNotificationService • ProviderAdapters                   │
└─────────────────────────────┬──────────────────────────────┬─────────────────────────────┘
                              │ SQLAlchemy ORM               │ Live WebSocket Events
                              ▼                              ▼
┌──────────────────────────────────────┐    ┌──────────────────────────────────────────────┐
│  SQLite Vault (10+ Health Tables)    │    │  Luminix Web SPA (`wearable.js`, `app.js`)   │
│  health_connections, permissions,    │    │  Connect Hub • Dashboard • Luna AI Context   │
│  samples, sleep, activity, workouts, │    │  (Never fakes metrics or accesses native OS  │
│  sync_jobs, cursors, sources, audit  │    │   HealthKit/Health Connect from browser JS)  │
└──────────────────────────────────────┘    └──────────────────────────────────────────────┘
```

## 3. Modular Backend Services (`backend/health_bridge/`)
- **`HealthProviderInterface`**: Abstract contract defining capability metadata, incremental sync, permission state, and normalization hooks.
- **`HealthConnectAdapter` / `HealthKitAdapter` / `FitbitAdapter` / `GarminAdapter`**: Provider-specific metadata, OAuth2 token handling (Fitbit), partner API readiness (Garmin), and payload mapping.
- **`HealthPermissionManager`**: Tracks per-user, per-provider category permissions and explicit DPDP consent events.
- **`HealthDataNormalizer`**: Converts all incoming metrics into canonical Luminix units (`m`, `kcal`, `bpm`, `ms`, `min`, `mmHg`, `%`, `kg`, `cm`, `°C`, `mg/dL`, `mL`, `breaths/min`) while preserving original values/units in `metadata_json` and rejecting invalid/NaN values without zero-coercion.
- **`HealthDeduplicationService`**: Prevents duplicate insertion via deterministic idempotency keys (`provider + external_id` or SHA-256 hash) and reconciles multi-device overlapping cumulative totals via `SOURCE_PRIORITY` without double-counting.
- **`HealthRepository`**: Multi-tenant user-scoped persistence across all 10+ health tables, date-range pagination, full JSON export, and DPDP deletion.
- **`HealthSyncManager`**: Orchestrates incremental sync batches, cursor tokens, soft deletions, structured sleep/activity/workout projections, and `health_sync_jobs` records.
- **`HealthAnalyticsService`**: Computes daily/weekly/monthly trends, period comparisons, multi-source conflict explanations, and controlled Luna AI health context.
- **`HealthConnectionManager` & `HealthNotificationService`**: Persists connections in `health_connections` and broadcasts authenticated WebSocket events (`sync_completed`, `new_records`, `device_connected`, `permission_changed`).

## 4. Separation of Web & Native Mobile Capabilities
- Browser JavaScript on Netlify or desktop **never** attempts to call Apple HealthKit or Android Health Connect directly.
- Web supports: Web Bluetooth GATT sensors (where browser supports it), Wi-Fi Mobile Companion (`/companion`), provider OAuth2 connections (Fitbit when configured), historical analytics, multi-source reconciliation, and Luna AI diagnostics.
- Mobile (`mobile/LuminixMobile/`) handles native HealthKit (`react-native-health` + Swift `HKObserverQuery`) and Health Connect (`react-native-health-connect` + Kotlin `WorkManager`), authenticating against `/v1/auth/login` with the exact same Luminix user identity.
