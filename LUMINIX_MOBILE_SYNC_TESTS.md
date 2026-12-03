# Luminix Mobile Health Sync — Testing & Verification Matrix

## 1. Strict Honesty Tiers
- **Automated Backend Integration Tests (`pytest`)**: Tests FastAPI batch ingestion (`/api/health/sync/batches`), idempotency keys, payload/batch-size caps, malformed/NaN record error reporting in `health_sync_errors`, checkpoint retrieval, batch confirm, deletion reconciliation, multi-device overlap non-double-counting, expired/unauthorized token handling, IDOR isolation, and backward compatibility of existing Luminix routes.
- **Mobile Static / TypeScript & JS Verification**: Verifies TypeScript contract types (`src/types/healthBridge.ts`, `src/bridge/*.ts`), JS syntax (`npm run syntax-check`), and Swift compilation (`swiftc -parse`) where host toolchain permits.
- **Web Dashboard Browser Verification (`http://localhost:8000`)**: Verifies Connect Hub batches/checkpoints/reconciliation UI, Dashboard snapshot, and WS event updates.
- **Physical Device Tests (External Hardware Required)**: Live Android phone Health Connect & iPhone/Apple Watch HealthKit testing require physical hardware, signed provisioning, and Play Store / Apple Health runtime permissions. Never reported as passed without physical execution.

## 2. Mobile Bridge Communication Suite (`mobile/LuminixMobile/__tests__/UniversalHealthBridge.test.mjs`)
Executed via `cd mobile/LuminixMobile && npm test` (Node native `node:test` + custom ESM/TS hook against live `UniversalHealthBridge.ts`, `AndroidHealthProvider.ts`, `AppleHealthProvider.ts`, `NativeErrorMapper.ts`, `SecureTransferManager.ts`, `HealthConnectAdapter.js`, `HealthKitAdapter.js`, and `SyncManager.js`):
1. **Android Kotlin Bridge Flow**: Verified platform detection (`android`), `AndroidHealthProvider` selection, `NativeModules.LuminixHealthConnect` availability/init/revocation checks, paginated `Steps` reads, `SyncProgressEvent` emission, `POST /api/health/sync/batches` + `/confirm`.
2. **iOS Swift HealthKit Bridge Flow**: Verified platform detection (`ios`), `AppleHealthProvider` selection, `isHealthDataAvailable`, `requestReadAuthorization` read-opacity flag, `NativeEventEmitter` listener deduplication (`LuminixHealthKitSampleUpdated`), Watch-attributed HRV reads, and base64 `HKQueryAnchor` transmission.
3. **Native Error Mapping & Connections**: Verified Kotlin `HC_*` and Swift `HK_*` errors normalize to typed `NormalizedBridgeError` objects, plus `getConnectedSources()` and `disconnectProvider()`.
4. **Secure Auth, HTTPS & Interrupted Batch Recovery**: Verified `AuthManager` enforces HTTPS for non-local URLs, rejects expired JWTs, and recovers interrupted offline batches safely without losing queued records.

## 3. Backend Test Scenarios Executed Automated (`tests/test_universal_health_bridge.py`)
Executed via `.venv/bin/pytest tests/ -q` (**78 passed, 0 failed** across full backend suite; **9** tests in `tests/test_universal_health_bridge.py`):
- Batch upload happy path (gzip & JSON) & `GET /api/health/sync/batches/{batch_id}` lookup.
- Idempotency key replay protection (duplicate batch upload returns existing batch without duplicating DB rows).
- Mixed valid/invalid batch records storing per-record errors in `health_sync_errors` & querying `GET /api/health/sync/errors`.
- Checkpoint persistence & update (`GET /api/health/sync/checkpoint` + `POST /api/health/sync/confirm`).
- Deletion reconciliation (`POST /api/health/sync/reconcile` soft-deletes deleted external IDs and updates aggregates).
- Apple HealthKit Watch attribution, base64 anchor tracking, and sleep stage persistence.
- Expired / invalid JWT rejection (`HTTP 401`), `POST /v1/auth/refresh`, interrupted recovery, update reconciliation, and `GET /api/health/audit`.
- Cross-user BOLA/IDOR rejection (`HTTP 403`/`404`) and oversized batch count / record bounds rejection (`HTTP 400`).
