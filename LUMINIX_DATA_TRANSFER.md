# Luminix Secure Mobile-to-Backend Data Transfer Specification

## 1. End-to-End Transfer Pipeline
1. **Native Read**: Kotlin `LuminixHealthConnectModule` / Swift `LuminixHealthKitModule` queries authorized records using date windows and incremental anchors/change tokens.
2. **Bridge Normalization (`src/bridge/UniversalHealthBridge.ts` + `HealthDataNormalizer.js`)**: Standardizes metrics into canonical units, UTC ISO-8601 timestamps, IANA timezones, `source_app`, `source_device`, and `source_record_id`.
3. **Validation & Local Protected Queue (`LocalHealthDB.js`)**: Rejects NaN/out-of-bounds/inverted intervals locally before queuing pending records in device storage with configurable retention.
4. **Chunked Batch Upload (`SecureTransferManager.ts`)**: Splits pending records into bounded batches (default `100` records per HTTP request, payload limit enforced) with unique `batch_id`, `idempotency_key`, `schema_version: "1.0"`, and HTTPS Bearer token from Keychain / Android Keystore-backed storage.
5. **FastAPI Transactional Persistence (`POST /api/health/sync/batches`)**:
   - Derives `user_id` strictly from verified JWT/cookie session (`get_optional_user` -> `_resolve_authorized_user_id`), rejecting mismatched payload `user_id` or missing credentials.
   - Persists valid records inside SQLAlchemy transaction (`health_samples`, `health_sleep_sessions`, `health_workouts`, `health_activity_sessions`).
   - Records batch metadata in `health_sync_batches`, per-record validation failures in `health_sync_errors`, and latest anchor/cursor in `health_sync_checkpoints`.
6. **Batch Confirmation & Reconciliation**:
   - Mobile client confirms persisted count via `POST /api/health/sync/confirm` before purging locally queued items.
   - Deletions and overlapping multi-device records are reconciled via `POST /api/health/sync/reconcile` without blind summation.
7. **Post-Commit Dashboard Update**:
   - WebSocket `/api/v1/health/live/ws` emits metadata-only events (`sync_completed`, `new_records`, `batch_confirmed`) strictly **after** DB commit. No raw sensitive records are pushed over WebSockets.

## 2. Batch Endpoint Reference
| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/health/sync/batches` | Ingest validated batch with `batch_id`, `idempotency_key`, `schema_version`, `records`, `cursor` |
| `GET` | `/api/health/sync/batches/{batch_id}` | Inspect batch status, inserted/deduplicated/rejected counts & record errors |
| `POST` | `/api/health/sync/confirm` | Mark batch acknowledged by client & update checkpoint state |
| `GET` | `/api/health/sync/checkpoint` | Retrieve per-provider incremental cursor/anchor & last synced timestamp |
| `POST` | `/api/health/sync/reconcile` | Process deleted record IDs and recompute non-overlapping multi-device aggregates |
| `GET` | `/api/health/sync/errors` | Retrieve user-scoped per-record validation/sync error logs |
| `GET` | `/api/health/audit` | Retrieve user-scoped DPDP audit trail (`connect`, `sync`, `batch_confirm`, `export`, `delete`) |
| `POST` | `/v1/auth/refresh` | Refresh active non-revoked JWT access token before expiry |

## 3. Migrations & Deployment Checklist
- **Schema Migration**: Call `run_health_bridge_migrations()` (`backend/database/db.py`, invoked automatically inside `init_db()`) to create all 14 Health Bridge tables and apply `ALTER TABLE health_samples` columns cleanly.
- **Mobile Production Transport**: `AuthManager.setApiBaseUrl()` enforces `https://` for all non-local endpoints; JWTs are stored exclusively in OS Keychain / Android Keystore when `react-native-keychain` is linked (`AsyncStorage` fallback disabled when Keychain is active).
- **Web Production (Netlify + FastAPI)**: Set `CORS` origins and `JWT_SECRET_KEY` / `HEALTH_TOKEN_ENCRYPTION_KEY` on the FastAPI backend host (`uvicorn` behind HTTPS reverse proxy) and configure frontend API base URL in [frontend/netlify.toml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/netlify.toml).
