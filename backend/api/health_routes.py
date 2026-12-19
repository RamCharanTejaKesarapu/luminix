"""
LUMINIX — Health Device Integration & Mobile Bridge Router
Architectural Specification: 13 HTTP Endpoints + 1 WebSocket Channel
1.  POST /api/v1/health/connect (Device & Session Authentication)
2.  GET  /api/v1/health/permissions (Permissions Matrix Query)
3.  POST /api/v1/health/sync (Incremental Batch Sync & Deduplication + Auto Risk Evaluation)
4.  POST /api/v1/health/samples (Single Sample Ingestion)
5.  POST /api/v1/health/batch (Multi-Sample Raw Ingestion)
6.  GET  /api/v1/health/latest (Latest Available Vitals & Strict BP Status)
7.  GET  /api/v1/health/history (Historical Metric Samples Time-Series)
8.  GET  /api/v1/health/summary (Aggregated Daily Health Summary)
9.  GET  /api/v1/health/devices (Registered Wearables & Direct BLE Cuffs)
10. GET  /api/v1/health/sources (Supported Bridge Sources & Readiness Status)
11. POST /api/v1/health/live/start (Start Live Continuous Sensor Session)
12. POST /api/v1/health/live/stop (Stop Live Continuous Sensor Session)
13. POST /api/v1/health/risk-analysis (Execute Multi-Signal Heart Risk Engine)
+ 14. WebSocket /api/v1/health/live/ws (1 Hz Live Telemetry Stream)
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional, Set

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

try:
    from analysis_module.heart_risk_engine import (
        HeartRiskEngine,
        HeatRiskEngine,
        compute_measurement_age_string,
    )
    from database.db import (
        get_health_sample_history,
        get_latest_health_samples,
        get_user_by_id,
        save_health_samples,
    )
except ImportError:
    from backend.analysis_module.heart_risk_engine import (
        HeartRiskEngine,
        HeatRiskEngine,
        compute_measurement_age_string,
    )
    from backend.database.db import (
        get_health_sample_history,
        get_latest_health_samples,
        get_user_by_id,
        save_health_samples,
    )

from collections import defaultdict

try:
    from api.auth_routes import get_optional_user
    from auth.jwt_utils import decode_access_token
except ImportError:
    from backend.api.auth_routes import get_optional_user
    from backend.auth.jwt_utils import decode_access_token

router = APIRouter(prefix="/api/v1/health", tags=["health_bridge"])


def _resolve_authorized_user_id(
    requested_user_id: Optional[str],
    current_user: Optional[Dict[str, Any]],
) -> str:
    """Enforces strict multi-tenant authorization scoping:
    - If caller is authenticated: bind to current_user['id']. Reject attempts to access other users.
    - If caller is unauthenticated: only 'default' (guest demo) is permitted. Reject user-specific requests.
    """
    if current_user:
        auth_id = str(current_user["id"])
        if requested_user_id and requested_user_id not in (auth_id, "default"):
            raise HTTPException(
                status_code=403,
                detail="Access denied: You are not authorized to access another user's health telemetry."
            )
        return auth_id
    else:
        if requested_user_id and requested_user_id not in ("default", ""):
            raise HTTPException(
                status_code=401,
                detail="Authentication required to access user-specific health telemetry."
            )
        return "default"


# ── Pydantic Request & Response Schemas ─────────────────────────────────────

class HealthConnectRequest(BaseModel):
    device_name: Optional[str] = Field("Luminix Mobile Bridge", description="Device or bridge identifier")
    device_id: Optional[str] = Field(None, description="Optional hardware device ID")
    device_type: Optional[str] = Field("smartwatch", description="smartwatch, phone, direct_bp_device, ble_sensor")
    source: str = Field("healthkit", description="healthkit, health_connect, direct_bp_device, ble_sensor, ble_omron")
    platform: Optional[str] = Field(None, description="ios, android, ble, web")
    app_version: Optional[str] = Field(None, description="Luminix mobile companion version")
    user_id: Optional[str] = "default"


class HealthSampleItem(BaseModel):
    userId: Optional[str] = None
    metric: str
    value: Optional[float] = None
    unit: Optional[str] = None
    systolic: Optional[float] = None
    diastolic: Optional[float] = None
    timestamp: Optional[str] = None
    startTime: Optional[str] = None
    endTime: Optional[str] = None
    source: Optional[str] = "healthkit"
    device: Optional[str] = None
    device_id: Optional[str] = None
    quality: Optional[str] = "device_measured"


class HealthBatchRequest(BaseModel):
    userId: Optional[str] = "default"
    source: Optional[str] = "healthkit"
    device: Optional[str] = None
    samples: List[HealthSampleItem] = []


class HealthSyncRequest(BaseModel):
    userId: Optional[str] = "default"
    sync_mode: Optional[str] = "incremental"
    lastSyncTimestamp: Optional[str] = None
    source: Optional[str] = "healthkit"
    samples: Optional[List[HealthSampleItem]] = []


class HeartRiskAnalysisRequest(BaseModel):
    user_id: Optional[str] = "default"
    temperature_f: Optional[float] = None
    relative_humidity: Optional[float] = None
    ambient_temp_c: Optional[float] = None
    humidity_percent: Optional[float] = None
    current_heart_rate: Optional[float] = None
    heart_rate: Optional[float] = None
    baseline_heart_rate: Optional[float] = None
    hrv: Optional[float] = None
    hrv_ms: Optional[float] = None
    activity_state: Optional[str] = None
    activity_level: Optional[str] = None
    body_temp_f: Optional[float] = None
    body_temp_c: Optional[float] = None
    spo2: Optional[float] = None
    respiratory_rate: Optional[float] = None
    systolic: Optional[float] = None
    diastolic: Optional[float] = None
    bp_age_seconds: Optional[float] = None
    signal_confidence: Optional[float] = 0.95
    sensor_contact: Optional[bool] = True
    motion_artifact: Optional[bool] = False


# Alias for backward compatibility
HeatRiskAnalysisRequest = HeartRiskAnalysisRequest


class LiveSessionRequest(BaseModel):
    userId: Optional[str] = "default"
    sessionType: Optional[str] = "monitoring"  # "monitoring", "workout"
    source: Optional[str] = "healthkit"
    device: Optional[str] = None


# ── Active In-Memory Registry & Live State ─────────────────────────────────
# Real Device Policy: Zero pre-seeded or fake devices. Only devices that physically connect
# via POST /api/v1/health/connect or authenticate via BLE/Companion are registered.
_registered_devices: Dict[str, Dict[str, Any]] = {}

_active_live_sessions: Dict[str, Dict[str, Any]] = {}


# ── WebSocket Manager for Live Monitoring (Section 5 & 13) ──────────────────

class LiveConnectionManager:
    def __init__(self):
        self.active_connections: Set[WebSocket] = set()
        self.user_connections: Dict[str, Set[WebSocket]] = defaultdict(set)
        self.socket_user_map: Dict[WebSocket, str] = {}

    async def connect(self, websocket: WebSocket, user_id: str = "default"):
        await websocket.accept()
        self.active_connections.add(websocket)
        self.user_connections[user_id].add(websocket)
        self.socket_user_map[websocket] = user_id

    def disconnect(self, websocket: WebSocket):
        self.active_connections.discard(websocket)
        user_id = self.socket_user_map.pop(websocket, None)
        if user_id and user_id in self.user_connections:
            self.user_connections[user_id].discard(websocket)
            if not self.user_connections[user_id]:
                del self.user_connections[user_id]

    async def broadcast_to_user(self, user_id: str, data: Dict[str, Any]):
        """Broadcasts live packet strictly to sockets authorized for this user_id."""
        targets = list(self.user_connections.get(user_id, set()))
        dead = []
        for connection in targets:
            try:
                await connection.send_text(json.dumps(data))
            except Exception:
                dead.append(connection)
        for d in dead:
            self.disconnect(d)

    async def broadcast(self, data: Dict[str, Any]):
        target_user = data.get("user_id")
        if target_user and target_user in self.user_connections:
            await self.broadcast_to_user(target_user, data)
            return
        dead = []
        for connection in list(self.active_connections):
            try:
                await connection.send_text(json.dumps(data))
            except Exception:
                dead.append(connection)
        for d in dead:
            self.active_connections.discard(d)


live_manager = LiveConnectionManager()


# ── REST API Endpoints ──────────────────────────────────────────────────────

def _devices_for_user(uid: str) -> List[Dict[str, Any]]:
    target = str(uid or "default")
    return [d for d in _registered_devices.values() if str(d.get("user_id") or "default") == target]


@router.post("/connect")
def connect_health_source(
    payload: HealthConnectRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Connects and registers a mobile health bridge or direct device."""
    effective_user_id = _resolve_authorized_user_id(payload.user_id, current_user)
    dev_name = payload.device_name or "Luminix Mobile Bridge"
    dev_id = payload.device_id or dev_name.lower().replace(" ", "_")
    reg_key = f"{effective_user_id}:{dev_id}"
    _registered_devices[reg_key] = {
        "id": dev_id,
        "name": dev_name,
        "device_type": payload.device_type,
        "source": payload.source,
        "platform": payload.platform or ("iOS" if payload.source == "healthkit" else "Android"),
        "user_id": effective_user_id,
        "connected_at": datetime.now(timezone.utc).isoformat(),
        "status": "connected",
    }
    return {
        "status": "connected",
        "device_id": dev_id,
        "name": dev_name,
        "source": payload.source,
        "bridge": "Luminix Mobile Health Bridge",
        "protocol": "Luminix Mobile Health Bridge v1.0",
        "connected_at": datetime.now(timezone.utc).isoformat(),
    }


@router.post("/disconnect")
def disconnect_health_source(
    device_id: Optional[str] = None,
    user_id: str = Query("default"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Disconnects an active registered health device or clears active links for the authorized user."""
    effective_user_id = _resolve_authorized_user_id(user_id, current_user)
    for k in list(_registered_devices.keys()):
        item = _registered_devices.get(k, {})
        if str(item.get("user_id") or "default") != effective_user_id:
            continue
        if not device_id or k in (device_id, f"{effective_user_id}:{device_id}") or item.get("id") == device_id:
            del _registered_devices[k]
    user_devices = _devices_for_user(effective_user_id)
    return {
        "status": "disconnected",
        "message": "Real device successfully unlinked. Zero active telemetry.",
        "connected_devices": user_devices,
    }


@router.get("/permissions")
def get_supported_health_permissions() -> Dict[str, Any]:
    """Returns supported health metric permissions across HealthKit and Health Connect."""
    return {
        "categories": {
            "activity": ["steps", "distance", "active_calories", "exercise", "workouts", "walking", "running", "cycling"],
            "cardiovascular": ["heart_rate", "resting_heart_rate", "hrv", "blood_pressure", "spo2", "vo2_max"],
            "respiratory": ["respiratory_rate"],
            "sleep": ["sleep_duration", "sleep_start_end", "awake", "rem", "deep", "light_core"],
            "body": ["weight", "body_temperature", "body_fat", "blood_glucose"],
            "other": ["workouts", "calories", "recovery_metrics"],
        },
        "platforms": {
            "ios": {"bridge": "Apple HealthKit", "framework": "HealthKit.framework", "sdk": "react-native-health"},
            "android": {"bridge": "Google Health Connect", "package": "androidx.health.connect.client", "sdk": "react-native-health-connect"},
            "direct": {"bridge": "BLE Health Peripheral", "standards": ["GATT Heart Rate 0x180D", "GATT Blood Pressure 0x1810"]},
        },
    }


@router.post("/sync")
def sync_health_records(
    payload: HealthSyncRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """
    Incremental synchronization from mobile local DB to Luminix backend.
    Architectural Pipeline: FETCH → Sync → Validate → Risk Engine → Return updated risk
    """
    user_id = _resolve_authorized_user_id(payload.userId, current_user)
    try:
        from automation.sync_engine import process_sync_batch
        from automation.intelligence import evaluate_luna_insights
    except ImportError:
        from backend.automation.sync_engine import process_sync_batch
        from backend.automation.intelligence import evaluate_luna_insights

    sample_dicts = []
    if payload.samples:
        for s in payload.samples:
            d = s.model_dump()
            d["userId"] = user_id
            if not d.get("timestamp"):
                d["timestamp"] = datetime.now(timezone.utc).isoformat()
            sample_dicts.append(d)

    sync_res = process_sync_batch(
        user_id=user_id,
        provider=(payload.source or "healthkit").lower().strip(),
        samples=sample_dicts,
        cursor_token=payload.lastSyncTimestamp,
    )
    saved = sync_res.get("inserted", 0)
    if saved > 0 or sync_res.get("updated", 0) > 0:
        try:
            evaluate_luna_insights(user_id=user_id, use_ai=False)
        except Exception:
            pass

    now_iso = datetime.now(timezone.utc).isoformat()

    # Automatically execute Multi-Signal Heart Risk Engine after sync
    latest = get_latest_health_samples(user_id=user_id)
    hr = latest.get("heart_rate", {}).get("value")
    hrv = latest.get("hrv", {}).get("value")
    temp = latest.get("body_temperature", {}).get("value")
    spo2 = latest.get("spo2", {}).get("value")
    resp = latest.get("respiratory_rate", {}).get("value")
    bp_sample = latest.get("blood_pressure")
    systolic = bp_sample.get("systolic") if bp_sample else None
    diastolic = bp_sample.get("diastolic") if bp_sample else None
    bp_timestamp = bp_sample.get("timestamp") if bp_sample else None
    bp_source = bp_sample.get("source") if bp_sample else None

    risk_evaluation = HeartRiskEngine.evaluate(
        heart_rate=hr,
        hrv=hrv,
        temperature_c=temp,
        spo2=spo2,
        respiratory_rate=resp,
        systolic=systolic,
        diastolic=diastolic,
        bp_timestamp=bp_timestamp,
        bp_source=bp_source,
    )

    return {
        "success": True,
        "synced": True,
        "inserted": saved,
        "updated": sync_res.get("updated", 0),
        "deduplicated": sync_res.get("deduplicated", 0),
        "rejected": sync_res.get("rejected", []),
        "saved_count": saved,
        "next_sync_cursor": sync_res.get("cursor_token") or now_iso,
        "aggregates": sync_res.get("aggregates"),
        "source": payload.source,
        "user_id": user_id,
        "risk_evaluation": risk_evaluation,
        "latest_vitals": latest,
    }


@router.post("/samples")
def ingest_health_sample(
    sample: HealthSampleItem,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Ingests a single normalized health sample."""
    user_id = _resolve_authorized_user_id(sample.userId, current_user)
    d = sample.model_dump()
    d["userId"] = user_id
    save_health_samples([d], user_id=user_id)
    return {"status": "saved", "metric": sample.metric, "timestamp": sample.timestamp}


@router.post("/batch")
def ingest_health_batch(
    batch: HealthBatchRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Ingests a batch of normalized health samples from Luminix Mobile Bridge."""
    user_id = _resolve_authorized_user_id(batch.userId, current_user)
    if not batch.samples:
        return {"status": "empty", "saved_count": 0}

    sample_dicts = []
    for s in batch.samples:
        d = s.model_dump()
        d["userId"] = user_id
        sample_dicts.append(d)
    saved = save_health_samples(sample_dicts, user_id=user_id)

    return {
        "status": "saved",
        "saved_count": saved,
        "source": batch.source,
        "device": batch.device,
        "user_id": user_id,
        "ingested_at": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/latest")
def get_latest_health_metrics(
    user_id: str = Query("default"),
    ambient_temp: float = Query(28.0),
    humidity: float = Query(55.0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """
    Returns the latest available snapshot for each vital and executes the Heat Risk Engine.
    Strictly displays genuine Blood Pressure age/timestamp (no estimated or fake BP).
    """
    effective_user_id = _resolve_authorized_user_id(user_id, current_user)
    latest = get_latest_health_samples(user_id=effective_user_id)

    # Extract vitals for risk engine
    hr = latest.get("heart_rate", {}).get("value")
    hrv = latest.get("hrv", {}).get("value")
    temp = latest.get("body_temperature", {}).get("value")
    spo2 = latest.get("spo2", {}).get("value")
    resp = latest.get("respiratory_rate", {}).get("value")

    # Strict Blood Pressure Handling (Section 6)
    bp_sample = latest.get("blood_pressure")
    systolic = bp_sample.get("systolic") if bp_sample else None
    diastolic = bp_sample.get("diastolic") if bp_sample else None
    bp_timestamp = bp_sample.get("timestamp") if bp_sample else None
    bp_source = bp_sample.get("source") if bp_sample else None

    # Determine activity level from steps/calories
    steps = latest.get("steps", {}).get("value", 0) or 0
    activity_level = "MODERATE" if steps > 5000 else "LOW"

    # Evaluate Multi-Signal Heart Risk & Cardio Load
    risk_evaluation = HeartRiskEngine.evaluate(
        heart_rate=hr,
        hrv=hrv,
        temperature_c=temp,
        activity_level=activity_level,
        spo2=spo2,
        respiratory_rate=resp,
        systolic=systolic,
        diastolic=diastolic,
        bp_timestamp=bp_timestamp,
        bp_source=bp_source,
        ambient_temp_c=ambient_temp,
        humidity_percent=humidity,
    )

    # Enrich every metric with provenance age string and time string
    for m_key, m_val in latest.items():
        if isinstance(m_val, dict) and m_val.get("timestamp"):
            ts = m_val["timestamp"]
            m_val["age_str"] = compute_measurement_age_string(ts)
            try:
                dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
                m_val["time_str"] = dt.strftime("%H:%M:%S")
            except Exception:
                m_val["time_str"] = "--:--:--"

    # Strict Blood Pressure enrichment
    bp_status = risk_evaluation.get("blood_pressure_status", {})
    if bp_sample:
        latest["blood_pressure"]["is_recent"] = bp_status.get("has_recent_bp", False)
        latest["blood_pressure"]["age_seconds"] = bp_status.get("bp_age_seconds")
        latest["blood_pressure"]["age_str"] = bp_status.get("bp_age")
        latest["blood_pressure"]["status_text"] = bp_status.get("bp_display", "No recent measurement")
        latest["blood_pressure"]["display"] = bp_status.get("bp_display", "No recent measurement")
    else:
        latest["blood_pressure"] = {
            "metric": "blood_pressure",
            "is_recent": False,
            "age_seconds": None,
            "age_str": "No recent measurement",
            "status_text": "No recent measurement",
            "display": "No recent measurement",
            "systolic": None,
            "diastolic": None,
            "source": "None",
        }

    user_devices = _devices_for_user(effective_user_id)
    return {
        "user_id": effective_user_id,
        "is_device_connected": len(user_devices) > 0,
        "connected_devices": user_devices,
        "metrics": latest,
        "risk_evaluation": risk_evaluation,
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/history")
def get_metric_history(
    user_id: str = Query("default"),
    metric: str = Query("heart_rate"),
    limit: int = Query(50, le=200),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Returns time-series historical records for dashboard charts."""
    effective_user_id = _resolve_authorized_user_id(user_id, current_user)
    history = get_health_sample_history(user_id=effective_user_id, metric=metric, limit=limit)
    return {
        "user_id": effective_user_id,
        "metric": metric,
        "count": len(history),
        "history": history,
    }


@router.get("/summary")
def get_health_summary(
    user_id: str = Query("default"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Returns aggregated day summary for activity, sleep, and cardiovascular metrics."""
    effective_user_id = _resolve_authorized_user_id(user_id, current_user)
    latest = get_latest_health_samples(user_id=effective_user_id)
    try:
        from automation.intelligence import get_or_create_settings
    except ImportError:
        from backend.automation.intelligence import get_or_create_settings
    user_goals = get_or_create_settings(effective_user_id)["goals"]

    steps = latest.get("steps", {}).get("value")
    dist = latest.get("distance", {}).get("value")
    cals = latest.get("active_calories", {}).get("value")
    hr = latest.get("heart_rate", {}).get("value")
    hrv = latest.get("hrv", {}).get("value")
    sleep_row = latest.get("sleep_duration", {})
    sleep = sleep_row.get("value")
    if sleep is not None and (sleep_row.get("unit") or "").lower() == "min":
        sleep_hours = round(float(sleep) / 60.0, 2)
    else:
        sleep_hours = sleep
    bp = latest.get("blood_pressure")

    return {
        "user_id": effective_user_id,
        "activity": {
            "steps": int(steps) if steps is not None else None,
            "step_goal": user_goals["step_goal"],
            "distance_km": round(float(dist) / 1000.0, 3) if dist is not None and (latest.get("distance", {}).get("unit") or "").lower() == "m" else (float(dist) if dist is not None else None),
            "calories_burned": float(cals) if cals is not None else None,
        },
        "cardiovascular": {
            "latest_hr": hr,
            "latest_hrv": hrv,
            "has_bp": (bp is not None and bp.get("systolic") is not None),
        },
        "sleep": {
            "duration_hours": sleep_hours,
            "quality_rating": ("GOOD" if sleep_hours >= user_goals["sleep_goal_hours"] * 0.875 else "FAIR") if sleep_hours is not None else None,
        },
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/devices")
def get_connected_devices(
    user_id: str = Query("default"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Returns the list of registered devices and sources for the authorized user."""
    effective_user_id = _resolve_authorized_user_id(user_id, current_user)
    user_devices = _devices_for_user(effective_user_id)
    return {"devices": user_devices, "count": len(user_devices)}


@router.get("/sources")
def get_available_sources() -> Dict[str, Any]:
    """Returns supported sources for the Luminix Health Data Layer."""
    return {
        "sources": [
            {"id": "healthkit", "name": "Apple HealthKit", "platform": "iOS", "status": "active"},
            {"id": "health_connect", "name": "Google Health Connect", "platform": "Android", "status": "active"},
            {"id": "direct_bp_device", "name": "Dedicated BLE Blood Pressure Monitor", "platform": "BLE Direct", "status": "active"},
            {"id": "ble_omron", "name": "Omron Evolv BLE Blood Pressure", "platform": "BLE Direct", "status": "active"},
            {"id": "ble_sensor", "name": "Generic BLE Heart Rate & Cadence Sensor", "platform": "Web Bluetooth / Native BLE", "status": "active"},
        ]
    }


@router.post("/live/start")
def start_live_monitoring(
    payload: LiveSessionRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Initializes a live telemetry monitoring session."""
    user_id = _resolve_authorized_user_id(payload.userId, current_user)
    # STRICT REAL DEVICE REQUIREMENT: Cannot start live session if no real device is connected for this user
    if len(_devices_for_user(user_id)) == 0:
        raise HTTPException(
            status_code=400,
            detail="No health device currently connected. Pair an authentic wearable or mobile bridge first."
        )
    session_id = f"session_{user_id}_{int(datetime.now(timezone.utc).timestamp())}"
    _active_live_sessions[user_id] = {
        "session_id": session_id,
        "user_id": user_id,
        "session_type": payload.sessionType or "monitoring",
        "source": payload.source or "healthkit",
        "device": payload.device or "Active Wearable",
        "started_at": datetime.now(timezone.utc).isoformat(),
        "status": "active",
    }
    return {
        "status": "started",
        "session_id": session_id,
        "websocket_url": "/api/v1/health/live/ws",
        "message": "Live monitoring session initialized. Connect via WebSocket for real-time telemetry stream.",
    }


@router.post("/live/stop")
def stop_live_monitoring(
    user_id: str = Query("default"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Concludes an active live telemetry session."""
    effective_user_id = _resolve_authorized_user_id(user_id, current_user)
    if effective_user_id in _active_live_sessions:
        _active_live_sessions[effective_user_id]["status"] = "concluded"
        _active_live_sessions[effective_user_id]["ended_at"] = datetime.now(timezone.utc).isoformat()
    return {"status": "stopped", "user_id": effective_user_id}


@router.get("/risk-analysis")
def run_heat_risk_analysis(
    user_id: str = Query("default"),
    ambient_temp: float = Query(28.0),
    humidity: float = Query(55.0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Runs the Multi-Signal Heart Risk Engine on active vitals and environmental metrics."""
    effective_user_id = _resolve_authorized_user_id(user_id, current_user)
    latest = get_latest_health_samples(user_id=effective_user_id)

    hr = latest.get("heart_rate", {}).get("value")
    hrv = latest.get("hrv", {}).get("value")
    temp = latest.get("body_temperature", {}).get("value")
    spo2 = latest.get("spo2", {}).get("value")
    resp = latest.get("respiratory_rate", {}).get("value")

    bp_sample = latest.get("blood_pressure")
    systolic = bp_sample.get("systolic") if bp_sample else None
    diastolic = bp_sample.get("diastolic") if bp_sample else None
    bp_timestamp = bp_sample.get("timestamp") if bp_sample else None
    bp_source = bp_sample.get("source") if bp_sample else None

    return HeartRiskEngine.evaluate(
        heart_rate=hr,
        hrv=hrv,
        temperature_c=temp,
        spo2=spo2,
        respiratory_rate=resp,
        systolic=systolic,
        diastolic=diastolic,
        bp_timestamp=bp_timestamp,
        bp_source=bp_source,
        ambient_temp_c=ambient_temp,
        humidity_percent=humidity,
    )


@router.post("/risk-analysis")
def post_heat_risk_analysis(
    payload: Optional[HeartRiskAnalysisRequest] = None,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """
    Runs the Multi-Signal Heart Risk Engine with specified inputs or latest user vitals.
    Architectural Primary Route: POST /api/v1/health/risk-analysis
    """
    req = payload or HeartRiskAnalysisRequest()
    user_id = _resolve_authorized_user_id(req.user_id, current_user)
    latest = get_latest_health_samples(user_id=user_id)

    amb_c = req.ambient_temp_c
    if amb_c is None and req.temperature_f is not None:
        amb_c = (req.temperature_f - 32.0) * 5.0 / 9.0
    if amb_c is None:
        amb_c = 28.0

    hum = req.humidity_percent
    if hum is None and req.relative_humidity is not None:
        hum = req.relative_humidity
    if hum is None:
        hum = 55.0

    hr = req.current_heart_rate if req.current_heart_rate is not None else req.heart_rate
    if hr is None:
        hr = latest.get("heart_rate", {}).get("value")

    hrv = req.hrv if req.hrv is not None else req.hrv_ms
    if hrv is None:
        hrv = latest.get("hrv", {}).get("value")

    base_hr = req.baseline_heart_rate if req.baseline_heart_rate is not None else 68.0

    b_temp = req.body_temp_c
    if b_temp is None and req.body_temp_f is not None:
        b_temp = (req.body_temp_f - 32.0) * 5.0 / 9.0
    if b_temp is None:
        b_temp = latest.get("body_temperature", {}).get("value")

    act = req.activity_state or req.activity_level or "MODERATE"
    spo2 = req.spo2 if req.spo2 is not None else latest.get("spo2", {}).get("value")
    resp = req.respiratory_rate if req.respiratory_rate is not None else latest.get("respiratory_rate", {}).get("value")

    bp_sample = latest.get("blood_pressure")
    systolic = req.systolic if req.systolic is not None else (bp_sample.get("systolic") if bp_sample else None)
    diastolic = req.diastolic if req.diastolic is not None else (bp_sample.get("diastolic") if bp_sample else None)

    bp_ts = None
    if req.bp_age_seconds is not None:
        bp_ts = (datetime.now(timezone.utc) - timedelta(seconds=req.bp_age_seconds)).isoformat()
    elif bp_sample:
        bp_ts = bp_sample.get("timestamp")

    bp_src = bp_sample.get("source") if bp_sample else "direct_device"

    return HeartRiskEngine.evaluate(
        heart_rate=hr,
        hrv=hrv,
        baseline_hr=base_hr,
        temperature_c=b_temp,
        activity_level=act,
        spo2=spo2,
        respiratory_rate=resp,
        systolic=systolic,
        diastolic=diastolic,
        bp_timestamp=bp_ts,
        bp_source=bp_src,
        ambient_temp_c=amb_c,
        humidity_percent=hum,
        signal_confidence=req.signal_confidence if req.signal_confidence is not None else 0.95,
        sensor_contact=req.sensor_contact if req.sensor_contact is not None else True,
        motion_artifact=req.motion_artifact if req.motion_artifact is not None else False,
    )


# ── Live Monitoring WebSocket Pipeline (Section 5 & 13) ─────────────────────

@router.websocket("/live/ws")
async def health_live_websocket(
    websocket: WebSocket,
    token: Optional[str] = Query(None),
):
    """
    Bi-directional streaming WebSocket for real-time live sensor telemetry.
    Channel-isolated and authenticated: only authorized user sockets receive that user's live vitals.
    """
    auth_user_id = "default"
    # Resolve token from query param or cookie
    raw_token = token or websocket.cookies.get("access_token")
    if raw_token:
        payload = decode_access_token(raw_token)
        if not payload or "sub" not in payload:
            await websocket.close(code=4401, reason="Invalid or expired session token.")
            return
        try:
            uid_int = int(payload["sub"])
        except (TypeError, ValueError):
            await websocket.close(code=4401, reason="Invalid session subject.")
            return
        user_record = get_user_by_id(uid_int)
        if not user_record:
            await websocket.close(code=4401, reason="User account not found.")
            return
        if "token_version" in payload:
            current_version = getattr(user_record, "token_version", 1) or 1
            if int(payload["token_version"]) != int(current_version):
                await websocket.close(code=4401, reason="Session has been revoked.")
                return
        auth_user_id = str(user_record.id)

    await live_manager.connect(websocket, auth_user_id)
    try:
        while True:
            raw_data = await websocket.receive_text()
            if len(raw_data) > 65536:
                continue  # Enforce 64KB max packet limit

            try:
                msg = json.loads(raw_data)
            except Exception:
                continue

            msg_type = msg.get("type", "sample")

            if msg_type in ("telemetry", "sample", "live_packet"):
                # Enforce server-side user identity to prevent spoofing
                user_id = auth_user_id
                samples = msg.get("samples", [])
                if samples:
                    save_health_samples(samples, user_id=user_id)

                # Extract latest vitals for instant real-time risk check
                hr = msg.get("heartRate")
                hrv = msg.get("hrv")
                temp = msg.get("temperature")
                spo2 = msg.get("spo2")
                resp = msg.get("respiratoryRate")
                bp = msg.get("bloodPressure")

                # Extract from nested samples payload if top-level fields not present
                if samples:
                    for s in samples:
                        if not isinstance(s, dict):
                            continue
                        m = str(s.get("metric", "")).lower().strip()
                        v = s.get("value")
                        if (m == "heart_rate" or m == "resting_heart_rate") and hr is None and v is not None:
                            hr = float(v)
                        elif m == "hrv" and hrv is None and v is not None:
                            hrv = float(v)
                        elif m in ("body_temperature", "temperature") and temp is None and v is not None:
                            temp = float(v)
                        elif m == "spo2" and spo2 is None and v is not None:
                            spo2 = float(v)
                        elif m == "respiratory_rate" and resp is None and v is not None:
                            resp = float(v)
                        elif m == "blood_pressure" and bp is None:
                            bp = {
                                "systolic": s.get("systolic"),
                                "diastolic": s.get("diastolic"),
                                "timestamp": s.get("timestamp"),
                                "source": s.get("source", "health_bridge"),
                            }

                sys_val = bp.get("systolic") if isinstance(bp, dict) else None
                dia_val = bp.get("diastolic") if isinstance(bp, dict) else None
                bp_ts = bp.get("timestamp") if isinstance(bp, dict) else None

                risk = HeatRiskEngine.evaluate(
                    heart_rate=hr,
                    hrv=hrv,
                    temperature_c=temp,
                    activity_level=msg.get("activityLevel", "MODERATE"),
                    spo2=spo2,
                    respiratory_rate=resp,
                    systolic=sys_val,
                    diastolic=dia_val,
                    bp_timestamp=bp_ts,
                    ambient_temp_c=msg.get("ambientTemp", 28.0),
                    humidity_percent=msg.get("humidity", 55.0),
                )

                # Broadcast live telemetry update and risk assessment strictly to this user's channel
                broadcast_packet = {
                    "type": "live_update",
                    "user_id": user_id,
                    "telemetry": {
                        "heartRate": hr,
                        "intensity": msg.get("intensity", "AEROBIC"),
                        "caloriesBurned": msg.get("caloriesBurned"),
                        "cadence": msg.get("cadence"),
                        "temperature": temp,
                        "spo2": spo2,
                        "respiratoryRate": resp,
                        "bloodPressure": bp,
                    },
                    "risk": risk,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
                await live_manager.broadcast_to_user(user_id, broadcast_packet)

            elif msg_type == "ping":
                await websocket.send_text(json.dumps({"type": "pong", "timestamp": datetime.now(timezone.utc).isoformat()}))

    except WebSocketDisconnect:
        live_manager.disconnect(websocket)
    except Exception:
        live_manager.disconnect(websocket)
