# Luminix Mobile Architecture — Universal Android + Apple Health Data Bridge

## 1. Existing Repository Topology (Inspected)
- **Web Frontend**: Vanilla HTML/Tailwind/JS SPA (`frontend/`) with existing Connect module (`frontend/wearable.js`), Editorial Dashboard (`frontend/app.js`), Chart.js, and WebSocket listener.
- **Backend API**: FastAPI (`backend/api/main.py`) with modular routers:
  - `auth_router` (`/v1/auth/*` — Argon2id + PyJWT + HttpOnly session cookies)
  - `health_router` (`/api/v1/health/*` — WebSocket `/api/v1/health/live/ws`, BLE, heart risk engine)
  - `health_bridge_router` (`/api/health/*` — Universal Health Bridge CRUD, batch sync, checkpoints, export, erasure)
  - `automation_router` (`/api/v1/automation/*` — durable job scheduler & sync engine)
- **Database**: SQLAlchemy 2.0 + SQLite (`backend/database/db.py`) with `users`, `health_samples`, `health_connections`, `health_permissions`, `health_sleep_sessions`, `health_activity_sessions`, `health_workouts`, `health_sync_jobs`, `health_sync_cursors`, `health_sync_batches`, `health_sync_checkpoints`, `health_sync_errors`, `health_data_sources`, `health_audit_events`, and `health_oauth_tokens`.
- **Mobile Application**: Bare React Native `0.73.4` (`mobile/LuminixMobile/`) — NOT Expo Go — with dedicated Android Kotlin (`android/`) and iOS Swift (`ios/`) native modules.

## 2. Logical Bridge Layers
```
Android Kotlin Module (LuminixHealthConnectModule.kt) ─┐
                                                        ├──► UniversalHealthBridge.ts
iOS Swift Module (LuminixHealthKitModule.swift) ────────┘
                                                                       │
                                                       TypeScript Contracts (healthBridge.ts)
                                                                       │
                                                        HealthDataNormalizer & Validator
                                                                       │
                                                     LocalHealthDB (Encrypted/Protected Queue)
                                                                       │
                                                       SecureTransferManager (Batch Uploader)
                                                                       │
                                                  HTTPS JSON/Gzip ──► FastAPI /api/health/sync/batches
                                                                       │
                                                   SQLAlchemy Transaction ─► DB Tables & Aggregates
                                                                       │
                                              WebSocket Event ─► Web Dashboard & Mobile Screens
```

## 3. Core Safety & Honesty Rules
- All health metrics originate strictly from physical provider SDKs or authenticated user inputs — zero fabricated telemetry.
- Read-only HealthKit & Health Connect requests unless user explicitly initiates workout write-back.
- User identity is derived strictly server-side from verified JWT Bearer / session cookie (`_resolve_authorized_user_id`); client-supplied `user_id` mismatches are rejected with HTTP `403`.
- Missing signals stay `null` and render explicit empty/unavailable UI copy.
