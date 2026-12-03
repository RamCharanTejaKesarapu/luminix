# Luminix Universal Health Data Bridge — Setup & Deployment Guide

## 1. Environment Variables
Add only needed server-side credentials to `.env` (never commit `.env` or embed secrets in `mobile/` or `frontend/`):

| Variable | Required For | Notes |
|---|---|---|
| `JWT_SECRET_KEY` | All auth & token encryption fallback | Required in production (strong random 32+ bytes) |
| `HEALTH_TOKEN_ENCRYPTION_KEY` | Encrypting Fitbit/Garmin OAuth tokens at rest | Optional; derives from `JWT_SECRET_KEY` if unset |
| `FITBIT_CLIENT_ID` / `FITBIT_CLIENT_SECRET` / `FITBIT_REDIRECT_URI` | Fitbit Web API OAuth2 | Register app at dev.fitbit.com (`activity heartrate sleep profile`) |
| `GARMIN_CONSUMER_KEY` / `GARMIN_CONSUMER_SECRET` | Garmin Health API | Requires approved Garmin Developer Partner account |
| `CORS_ALLOWED_ORIGINS` | Cross-origin web/mobile requests | Include production Netlify domain |

## 2. Backend Setup (FastAPI + SQLite)
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn backend.api.main:app --host 0.0.0.0 --port 8000 --reload
```
Database tables and SQLite column migrations initialize automatically in `init_db()`.

## 3. Android Setup (`mobile/LuminixMobile`)
1. Install Node dependencies:
   ```bash
   cd mobile/LuminixMobile && npm install
   ```
2. Ensure `android/app/src/main/AndroidManifest.xml` includes `android.permission.health.READ_*` declarations and `PermissionsRationaleActivity` intent filter (`androidx.health.ACTION_SHOW_PERPERMISSIONS_RATIONALE` / `android.intent.action.VIEW_PERMISSION_USAGE`).
3. On Android 9–13 devices, install Google Health Connect from Play Store; Android 14+ includes it in OS Settings.
4. For release builds: configure release keystore in `android/app/build.gradle`, complete Google Play Health Connect Data Access declaration, and link Luminix Privacy Policy (`/privacy`).
5. Run on physical device:
   ```bash
   npx react-native run-android
   ```

## 4. iOS Setup (`mobile/LuminixMobile`)
1. Install CocoaPods on macOS:
   ```bash
   cd mobile/LuminixMobile/ios && pod install
   ```
2. Open `LuminixMobile.xcworkspace` in Xcode:
   - Set unique **Bundle Identifier** and Apple Developer **Team**.
   - Enable **HealthKit** capability (`LuminixMobile.entitlements` includes `com.apple.developer.healthkit`) and **Background Modes** (`Background fetch`, `Background processing`).
   - Verify `Info.plist` includes `NSHealthShareUsageDescription` and `BGTaskSchedulerPermittedIdentifiers`.
3. Build & run on a **physical iPhone** (Apple Watch data syncs automatically via the paired iPhone's Health store; iOS Simulator does not expose real Apple Watch telemetry):
   ```bash
   npx react-native run-ios --device
   ```

## 5. Web Frontend (Netlify)
- `netlify.toml` publishes `frontend/`. Configure `API_BASE` / backend URL via deployment config so `/api/health/*` and `/v1/auth/*` reach the HTTPS FastAPI backend without exposing mobile-only native APIs in browser JS.
