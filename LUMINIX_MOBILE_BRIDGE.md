# Luminix Universal Mobile Health Bridge

## 1. Shared TypeScript Contract & Adapters
- **Contracts:** [src/types/healthBridge.ts](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/src/types/healthBridge.ts) (`HealthProviderAdapter`, `UniversalHealthBridgeContract`, `CanonicalHealthRecord`, `ProviderAvailability`, `PermissionRequestResult`, `PermissionStatusResult`, `SyncBatchPayload`, `SyncBatchResult`, `NormalizedBridgeError`).
- **Four Independent Adapters (`src/bridge/`):**
  1. `AndroidHealthConnectAdapter` ([AndroidHealthProvider.ts](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/src/bridge/AndroidHealthProvider.ts)) — delegates exclusively to Android Kotlin `LuminixHealthConnect`.
  2. `AppleHealthKitAdapter` ([AppleHealthProvider.ts](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/src/bridge/AppleHealthProvider.ts)) — delegates exclusively to iOS Swift `LuminixHealthKit` / `LuminixHealthKitObserver`.
  3. `FitbitAdapter` ([FitbitAdapter.ts](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/src/bridge/FitbitAdapter.ts)) — wraps `/api/health/oauth/fitbit/authorize` and cloud Fitbit sync status.
  4. `GarminAdapter` ([GarminAdapter.ts](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/src/bridge/GarminAdapter.ts)) — wraps `/api/health/oauth/garmin/status` and Garmin Partner API readiness.

## 2. Shared Orchestrator ([UniversalHealthBridge.ts](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/src/bridge/UniversalHealthBridge.ts))
Exposes a single platform-agnostic API to UI screens and background sync:
- `getPlatform()` / `getProviderAdapter(providerId?)`
- `checkAvailability()` / `initializeProvider()`
- `requestPermissions()` / `getPermissionStatus()` / `getAvailableMetrics()`
- `fetchHealthRecords()` / `fetchHistoricalRecords(daysBack)`
- `startSynchronization()` / `getSynchronizationStatus()` / `cancelSynchronization()`
- `getConnectedSources()` / `disconnectProvider(connectionId)`
- `subscribeSyncEvents()` / `subscribeNativeHealthUpdates()`
- Uniform error normalization via [NativeErrorMapper.ts](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/src/bridge/NativeErrorMapper.ts) (`HC_*` and `HK_*` codes mapped to typed `BridgeNativeErrorCode`).

## 3. Verified Coverage
- Executed via `cd mobile/LuminixMobile && npm run syntax-check && npm test` -> **5/5 tests passed**.
