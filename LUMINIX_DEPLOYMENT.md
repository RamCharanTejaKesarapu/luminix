# Luminix Ecosystem Deployment Guide

## 1. Backend Deployment (FastAPI + SQLite / Workers)
1. Provision HTTPS termination in front of FastAPI (`uvicorn backend.api.main:app --host 0.0.0.0 --port 8000`).
2. Set required production environment variables (`JWT_SECRET_KEY`, `HEALTH_TOKEN_ENCRYPTION_KEY`, `ENVIRONMENT=production`, plus optional `FITBIT_*`, `GARMIN_*`, `GEMINI_API_KEY`, `SMTP_HOST`).
3. Run idempotent migrations before or on boot: `run_health_bridge_migrations()`.
4. Ensure writable persistent storage for SQLite (`backend/data/health_intel.sqlite`) and verified backup artifacts (`backend/data/backups/`).

## 2. Web Deployment (Netlify)
- Existing web bundle under `frontend/` and configuration in [frontend/netlify.toml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/netlify.toml) remain intact.
- Point API origin / proxy rewrites in Netlify config to the HTTPS FastAPI backend host and ensure CORS allows the production frontend origin.

## 3. Android Production Checklist
- Configure `minSdkVersion >= 26`, target Android Health Connect permissions in [AndroidManifest.xml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/android/app/src/main/AndroidManifest.xml), and package release `.aab` with a private Play App Signing keystore (not committed to git).
- Complete Google Play Health Connect declaration form for each requested `android.permission.health.*` data type before store rollout.

## 4. iOS Production Checklist
- Set Apple Team ID, production Bundle Identifier, and Provisioning Profile inside [LuminixMobile.xcodeproj](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/ios/LuminixMobile.xcodeproj/project.pbxproj) with the **HealthKit** capability (`LuminixMobile.entitlements`) enabled in Apple Developer Portal.
- Verify `NSHealthShareUsageDescription` in `Info.plist` and test on physical iPhone + paired Apple Watch prior to TestFlight / App Store submission.
