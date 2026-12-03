# Luminix iOS Apple HealthKit Setup & Deployment Guide

## 1. Prerequisites
- macOS with Xcode 15+, CocoaPods, Apple Developer Program membership (required for HealthKit capability & provisioning profiles), physical iPhone (HealthKit data & Apple Watch sync require real hardware for full verification).
- Deployment Target: `iOS 15.0+`.

## 2. Xcode Configuration, Capability, Entitlements & Info.plist
- `ios/LuminixMobile.xcodeproj/project.pbxproj`:
  - Sets `IPHONEOS_DEPLOYMENT_TARGET = 15.0`, `PRODUCT_BUNDLE_IDENTIFIER = com.luminixmobile.app`, `SWIFT_VERSION = 5.0`, `CODE_SIGN_ENTITLEMENTS = LuminixMobile/LuminixMobile.entitlements`, `SWIFT_OBJC_BRIDGING_HEADER = "LuminixMobile/LuminixMobile-Bridging-Header.h"`, `com.apple.HealthKit` + `com.apple.BackgroundModes` capabilities, and links `HealthKit.framework`.
- `ios/LuminixMobile/LuminixMobile.entitlements`:
  - `com.apple.developer.healthkit`: `true`
  - `com.apple.developer.healthkit.background-delivery`: `true`
- `ios/LuminixMobile/Info.plist`:
  - `NSHealthShareUsageDescription`: Clear user disclosure explaining why Luminix reads selected categories (never write-access unless user saves workouts).
  - `UIBackgroundModes`: `fetch`, `processing` + `BGTaskSchedulerPermittedIdentifiers` (`com.luminixmobile.healthsync`, registered in `ios/LuminixMobile/AppDelegate.swift`).
- In Xcode: Open `ios/LuminixMobile.xcworkspace` (after `pod install`), select your Apple Developer Team under **Signing & Capabilities**, confirm **HealthKit** (+ **Background Delivery**) and **Background Modes** (`Background fetch`, `Background processing`) are active.

## 3. Native Swift Integration (`LuminixHealthKitModule.swift` & `LuminixHealthKitObserver.swift`)
- Exposes React Native methods via `LuminixHealthKitModule.m`:
  - `isHealthDataAvailable()`
  - `requestReadAuthorization(categories)` (read-only `HKObjectType` sets covering Activity, Heart, Sleep stages `awake`/`asleepREM`/`asleepCore`/`asleepDeep`/`inBed`, Body, Metabolic/Nutrition/Menstrual)
  - `getAuthorizationRequestStatus(categories)` (returns `"shouldRequest"` / `"unnecessary"` while keeping `readAuthorizationOpaque: true`)
  - `fetchQuantitySamples(identifier, startDateIso, endDateIso, limit)`
  - `fetchSleepSamples(startDateIso, endDateIso, limit)`
  - `fetchWorkouts(startDateIso, endDateIso, limit)` (`HKWorkout` energy, distance, activity type, Watch vs iPhone attribution)
  - `fetchAnchoredChanges(identifier, anchorBase64, limit)` (`HKAnchoredObjectQuery` preserving deleted object UUIDs & base64 anchors persisted via `LocalHealthDB` & `/api/health/sync/checkpoint`)
- `LuminixHealthKitObserver.swift`: Registers `HKObserverQuery` + `enableBackgroundDelivery` across steps, distance, active energy, HR, resting HR, HRV, SpO2, respiratory rate, BP, body mass, `.sleepAnalysis`, and `.workoutType`, emitting `LuminixHealthKitSampleUpdated` events cleanly.

## 4. Apple Privacy Limitations
- Apple deliberately conceals whether a user denied **read** permissions (`authorizationStatus(for:)` reflects **write** sharing status only).
- Luminix never falsely reports denied read access as granted or displays `0` as a confirmed measurement; empty arrays trigger clear `"No data returned (either zero recorded samples or Health read permission disabled in Apple Health > Sharing)"` status copy.
- HealthKit records include iPhone sensors as well as paired Apple Watch or third-party Health apps; attribution is preserved from `HKSourceRevision.source.name` & `HKDevice.model`.

## 5. Build Commands
```bash
cd mobile/LuminixMobile
npm install
cd ios && pod install && cd ..
npx react-native run-ios --device "<YOUR_IPHONE_NAME>"
```
