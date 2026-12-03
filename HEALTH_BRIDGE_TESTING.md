# Luminix Universal Health Data Bridge — Testing & Verification Guide

## 1. Verification Tiers & Observed Results
We strictly separate automated/static/browser verification from physical hardware & external OAuth checks:

- **Backend Automated Unit & Integration Tests (`pytest`) — PASSED (`75 passed, 3 warnings in 29.89s`)**:
  - Command run after final edits: `.venv/bin/pytest tests/ -q`
  - Coverage in `tests/test_universal_health_bridge.py`:
    1. Provider capabilities catalog (`health_connect`, `healthkit`, `fitbit`, `garmin`), Fitbit unconfigured vs configured HMAC-signed OAuth state URL generation, tampered callback state rejection (`HTTP 400`), Garmin partner status readiness.
    2. Persistent connections CRUD, granular permission toggles, Apple HealthKit read-denial opacity note, and cross-user IDOR blocking (`HTTP 403` / `HTTP 404`).
    3. Unit conversions (`km` -> `m`, `°F` -> `°C`, `mmol/L` -> `mg/dL`, `lbs` -> `kg`, `hours` -> `min`), invalid bounds/negative/inverted-interval rejection, sleep stage & workout session projection, and idempotent re-sync deduplication.
    4. `null` empty-state preservation (never coerced to `0`), multi-device overlap reconciliation (`wearable` prioritized over `phone` without double-counting), and HTTP `200` verification of all 16+ metric/session/trend query routes.
    5. Controlled Luna AI health context injection (`POST /v1/luna/chat`) and truthful empty-state response.
    6. Symmetric authenticated encryption of Fitbit OAuth tokens in SQLite (`HealthOAuthToken`), DPDP JSON export, and confirmed permanent user-scoped erasure (`DELETE /api/health/data?confirm_erase=true`).
  - Zero regressions across all 69 pre-existing Luminix security, auth, BMI, pose, and automation tests.

- **Static / Syntax Verification — PASSED (`exit code 0`)**:
  - Mobile React Native companion (`mobile/LuminixMobile`): `npm run syntax-check` + `node --check index.js` passed on `App.js`, `index.js`, `src/navigation/AppNavigator.js`, all 13 upgraded service modules, and all 12 screen components.
  - Web frontend scripts: `node --check frontend/wearable.js && node --check frontend/app.js` passed after final UI edits.

- **Live Browser Verification (`http://localhost:8000`) — PASSED**:
  - Verified Dashboard snapshot (`#dashboard-health-bridge-snapshot`) renders genuine empty states and timestamped `Latest HR (10/2/2026): 72 bpm` without mislabeling general HR as Resting HR.
  - Verified Connect Hub (`#universal-health-bridge-console`) renders all 4 provider cards (`on_device_bridge`, `cloud_oauth2`, `cloud_partner_oauth`), Connected Sources (`0`), Reconciliation & Sync History, `DAILY`/`WEEKLY`/`MONTHLY` trends toggles, 5 granular permission toggles, Export JSON, and Erase Health Data controls with `200 OK` on all `/api/health/*` calls and zero `undefined` labels or bridge JS errors.

- **Physical Device / Live Cloud OAuth — EXTERNALLY BLOCKED**:
  - Live Android Health Connect APK build/install and Google Play Health Connect runtime permission sheet require a physical Android device or emulator with Play Services + Android SDK.
  - Live Apple HealthKit authorization sheet, `HKObserverQuery` background wakeups, and signed iOS build require an Apple Developer account with HealthKit entitlements + Xcode on iOS hardware.
  - Live Fitbit / Garmin cloud OAuth token exchanges require real developer app credentials (`FITBIT_CLIENT_ID`, `FITBIT_CLIENT_SECRET`, `GARMIN_CONSUMER_KEY`, `GARMIN_CONSUMER_SECRET`).

## 2. Re-Running Automated Verification Commands
```bash
.venv/bin/pytest tests/ -v
.venv/bin/pytest tests/test_universal_health_bridge.py -v
cd mobile/LuminixMobile && npm run syntax-check && node --check index.js
node --check frontend/wearable.js && node --check frontend/app.js
```

## 3. Physical Device End-to-End Checklist (For On-Device Sign-Off)
### Android (Physical Phone + Health Connect)
1. Verify Health Connect SDK check (`SdkAvailabilityStatus.SDK_AVAILABLE`) and Play Store prompt if update required.
2. Grant partial permissions (e.g., Steps + Heart Rate only); confirm Sleep shows empty/permission state cleanly without crashing.
3. Run Sync Now → verify steps, HR, sleep stages appear on Web Dashboard `/api/health/summary`.
4. Revoke Health Connect permission in Android OS Settings → trigger sync → confirm clear error/action prompt.

### iOS (Physical iPhone + Paired Apple Watch)
1. Build with `LuminixMobile.entitlements` (`com.apple.developer.healthkit`, background delivery) and `Info.plist` usage descriptions.
2. Approve HealthKit read sheet → verify app clearly notes Apple read-denial opacity (empty samples do not always mean read access was denied).
3. Sync Apple Watch HR, HRV, workouts, and sleep stages → verify `source_device` attribution and duplicate-safe re-sync.
4. Test `LuminixHealthKitObserver` (`HKObserverQuery`) background wakeup + foreground sync + DPDP export/deletion.
