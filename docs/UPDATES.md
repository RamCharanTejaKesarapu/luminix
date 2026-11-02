# Luminix Project Updates & Changelog

This document tracks all feature releases, architecture enhancements, hardware integrations, and bug fixes across the Luminix platform.

---

## [2026-11-02] — Real-Time Smart Device Live Sync, Telemetry Pipeline & Mobile QR Bridge

**Commit**: `2c778fe`  
**Status**: Verified & Active  
**Author**: Antigravity Assistant & Luminix Medical Engineering  

### 📋 Overview
Implemented an end-to-end real-time bidirectional telemetry synchronization bridge between external smart devices (mobile phones, smartwatches, and BLE fitness bands) and the Luminix Sanctuary dashboard. Enabled live walking step tracking, dynamic LAN IP discovery, 1-second camera QR scanning, and full dependency setup for the native HealthKit & Health Connect mobile bridge.

---

### 🔧 Detailed Changes by Component

#### 1. Real-Time Telemetry Polling Engine (`frontend/wearable.js`)
* **Live Polling Frequency**: Reduced poll interval for companion devices from 60 seconds to **3 seconds**, syncing with the mobile companion's 3.5-second transmission rate.
* **Live Status & Activity Tickers**:
  * Added dynamic `wearable-last-sync-ago` ticker updating every second (`just now`, `1s ago`, `2s ago`).
  * Added `wearable-live-packet-count` counter tracking total telemetry frames received this session.
  * Added dynamic connection quality badge (`3s LIVE` vs `60s SYNC`).
* **Clean State Transitions**:
  * Full cleanup of timers (`_liveSecondsAgoInterval`, `_countdownInterval`) and packet counters on device disconnect.
  * Exposed `window._fetchLiveTelemetry` globally for manual 1-click refreshes from inline UI.

#### 2. Mobile Companion QR Code & Dynamic LAN IP (`frontend/wearable.js`)
* **Dynamic Network Discovery**: Removed hardcoded fallback IP (`10.36.98.140`); automatically queries the host machine's active LAN interface (`10.36.106.65`) from the backend.
* **1-Second Camera QR Code**: Integrated an instant camera-scannable QR code into the **Connect Mobile Phone (Wi-Fi Companion)** modal. Users point an iPhone or Android camera at their computer screen to launch `/companion` without typing URLs.
* **Direct Desktop Input**: Kept direct step entry and quick increment buttons (`+500`, `+1k`, `5k`, `10k`) for rapid manual input.

#### 3. Backend Telemetry & Host Network Endpoints (`backend/api/main.py`)
* **`get_local_ip()`**: Improved LAN IP discovery using dynamic socket query with automated hostname fallback; removed hardcoded IP constants.
* **`GET /v1/bluetooth/state`**: Now includes `"host_ip"` in response so the frontend always has the current reachable address.
* **`POST /v1/telemetry/sync`**:
  * Added `sleep_quality` (`BEST`, `GOOD`, `NOT WELL`) to `TelemetryPayload`.
  * Returns atomic `packets` count of total telemetry frames ingested.
* **`GET /v1/telemetry/live`**: Serves full live state with connection status, step counts, calories, distance, battery, and motion magnitude.

#### 4. React Native Mobile Health Bridge (`mobile/LuminixMobile/`)
* **Dependency Installation**: Ran `npm install` to install all 680 packages into `node_modules` and generated `package-lock.json`.
* **Cross-Platform Health Integrations Ready**:
  * Apple HealthKit: `react-native-health` (^1.14.0)
  * Google Health Connect: `react-native-health-connect` (^1.2.1)
  * Direct BLE Smartwatches: `react-native-ble-plx` (^3.1.2)
  * Local Storage: `@react-native-async-storage/async-storage` (^1.21.0)
* **CLI Validation**: Verified `react-native` and `metro` command-line tools.

#### 5. Documentation & Launch Configuration (`README.md`)
* Updated launch command from `--host 127.0.0.1` to `--host 0.0.0.0` so mobile phones and external devices on the same Wi-Fi network can connect to `/companion`.

---

### 🧪 Verification & Test Results
* **Backend Import**: Tested cleanly via Python 3.14 without syntax or import errors.
* **Endpoint Validation (`TestClient`)**:
  * `GET /v1/bluetooth/state`: `200 OK` (returns `host_ip: 10.36.106.65`).
  * `POST /v1/telemetry/sync`: `200 OK` (synced payload with steps, calories, distance).
  * `GET /v1/telemetry/live`: `200 OK` (returns `connected: True, steps: 4520, is_live: True`).
  * `GET /companion`: `200 OK` (served 34KB responsive HTML interface).

---

### 📱 How to Use
1. Run `uvicorn backend.api.main:app --host 0.0.0.0 --port 8000 --reload`
2. Open `http://localhost:8000` in your computer browser.
3. Open **Wearable Hub** &rarr; **Connect Mobile Phone (Wi-Fi Companion)**.
4. Scan the QR code on your iPhone or Android camera to start live step tracking.
