# Luminix Android Health Connect Setup & Deployment Guide

## 1. Prerequisites
- Android Studio (Giraffe / Koala or newer), JDK 17, Android SDK `compileSdk = 34`, `minSdk = 26` (Android 8.0+), `targetSdk = 34`.
- Physical Android device (Android 14+ has Health Connect built into OS Settings; Android 8–13 requires Google Play Health Connect app `com.google.android.apps.healthdata`).
- Jetpack Health Connect dependency configured in `mobile/LuminixMobile/android/app/build.gradle`:
  - `androidx.health.connect:connect-client:1.1.0-alpha10`
  - `androidx.work:work-runtime-ktx:2.9.0`

## 2. Manifest & Permissions (`AndroidManifest.xml`)
Declares `<queries><package android:name="com.google.android.apps.healthdata" /></queries>`, `PermissionsRationaleActivity` (`ACTION_SHOW_PERMISSIONS_RATIONALE`), Android 14 `ViewPermissionUsageActivity` alias (`VIEW_PERMISSION_USAGE`), and read permissions:
- **Activity**: `READ_STEPS`, `READ_DISTANCE`, `READ_ACTIVE_CALORIES_BURNED`, `READ_TOTAL_CALORIES_BURNED`, `READ_BASAL_METABOLIC_RATE`, `READ_EXERCISE`, `READ_FLOORS_CLIMBED`
- **Heart**: `READ_HEART_RATE`, `READ_RESTING_HEART_RATE`, `READ_HEART_RATE_VARIABILITY`, `READ_OXYGEN_SATURATION`, `READ_BLOOD_PRESSURE`
- **Sleep**: `READ_SLEEP`
- **Body**: `READ_WEIGHT`, `READ_HEIGHT`, `READ_BODY_FAT`, `READ_BODY_TEMPERATURE`
- **Other**: `READ_BLOOD_GLUCOSE`, `READ_RESPIRATORY_RATE`, `READ_HYDRATION`, `READ_NUTRITION`, `READ_MENSTRUATION`
- **Background & History**: `READ_HEALTH_DATA_IN_BACKGROUND`, `READ_HEALTH_DATA_HISTORY`

## 3. Kotlin Adapter & WorkManager
- `LuminixHealthConnectModule.kt` & `LuminixHealthConnectPackage.kt`: Exposes `getSdkStatus()`, `openHealthConnectSettings()`, `openPlayStoreInstall()`, `getGrantedPermissions()`, paginated `readRecordsPaged()`, and incremental `getChanges()` / `getChangesToken()` to React Native.
- `HealthSyncWorker.kt`: Uses unique `PeriodicWorkRequest` (`luminix_health_bridge_periodic_sync`, 15 min minimum OS interval, `NetworkType.CONNECTED`, `BackoffPolicy.EXPONENTIAL`). Exact timing is subject to Android Doze, OEM battery savers, and OS job scheduling.

## 4. Development & Release Commands
```bash
cd mobile/LuminixMobile
npm install
npx react-native run-android --deviceId <DEVICE_SERIAL>
# Release AAB build (requires release keystore configured in gradle.properties):
cd android && ./gradlew bundleRelease
```

## 5. Production Play Store Requirements
- Declare Health Connect data-access policy in Google Play Console **Health Apps Declaration** (exact read scopes + purpose rationale matching `PermissionsRationaleActivity`).
- Enable ProGuard/R8 keep rules for `androidx.health.connect.*`.
