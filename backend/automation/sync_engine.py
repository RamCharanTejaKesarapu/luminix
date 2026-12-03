"""
Luminix Automation — Health Data Synchronization, Validation, Unit Normalization,
Deduplication, Multi-Device Overlap Reconciliation, and Failure Recovery Engine.
"""

from __future__ import annotations

import hashlib
import math
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

try:
    from database.db import (
        HealthAggregate,
        HealthSample,
        HealthSyncCursor,
        UserAutomationSettings,
        get_session,
    )
except ImportError:
    from backend.database.db import (
        HealthAggregate,
        HealthSample,
        HealthSyncCursor,
        UserAutomationSettings,
        get_session,
    )


# Priority order when multiple devices report overlapping cumulative totals for the same window.
SOURCE_PRIORITY: Dict[str, int] = {
    "direct_bp_device": 100,
    "ble_omron": 100,
    "healthkit": 90,
    "apple_watch": 90,
    "health_connect": 85,
    "wear_os": 85,
    "garmin": 80,
    "fitbit": 75,
    "ble_sensor": 60,
    "mobile_companion": 50,
}

METRIC_ALIASES: Dict[str, str] = {
    "step_count": "steps",
    "step": "steps",
    "walking_running_distance": "distance",
    "calories": "active_calories",
    "active_energy": "active_calories",
    "total_calories_burned": "total_calories",
    "hr": "heart_rate",
    "resting_hr": "resting_heart_rate",
    "heart_rate_variability": "hrv",
    "hrv_rmssd": "hrv",
    "sleep": "sleep_duration",
    "sleep_analysis": "sleep_duration",
    "workout": "workout_duration",
    "exercise_time": "workout_duration",
    "oxygen_saturation": "spo2",
    "temp": "body_temperature",
}

PHYSIOLOGICAL_BOUNDS: Dict[str, Tuple[float, float]] = {
    "heart_rate": (25.0, 250.0),
    "resting_heart_rate": (28.0, 140.0),
    "hrv": (2.0, 350.0),
    "spo2": (60.0, 100.0),
    "body_temperature": (30.0, 44.0),  # °C after normalization
    "respiratory_rate": (4.0, 65.0),
    "steps": (0.0, 250000.0),
    "distance": (0.0, 500000.0),  # meters after normalization
    "active_calories": (0.0, 20000.0),
    "total_calories": (0.0, 25000.0),
    "sleep_duration": (0.0, 1440.0),  # minutes after normalization
    "workout_duration": (0.0, 1440.0),  # minutes after normalization
}

PERMANENT_ERROR_CATEGORIES = {"auth_expired", "permission_revoked", "credentials_required", "forbidden"}
TRANSIENT_ERROR_CATEGORIES = {"transient_network", "rate_limited", "server_error", "database_error", "timeout"}
MAX_SYNC_RETRIES = 5


def get_provider_registry() -> Dict[str, Dict[str, Any]]:
    """Returns supported sync providers and real credential/platform readiness."""
    fitbit_ready = bool(os.getenv("FITBIT_CLIENT_ID") and os.getenv("FITBIT_CLIENT_SECRET"))
    garmin_ready = bool(os.getenv("GARMIN_CONSUMER_KEY") and os.getenv("GARMIN_CONSUMER_SECRET"))
    return {
        "healthkit": {
            "id": "healthkit",
            "name": "Apple HealthKit & Apple Watch",
            "mode": "on_device_bridge",
            "supports_incremental": True,
            "supports_deleted_reconciliation": True,
            "background_capability": "OS-scheduled BGAppRefreshTask / HKObserverQuery (not continuous)",
            "configured": True,
            "external_requirements": ["iOS device with HealthKit entitlement and user permission grant"],
        },
        "health_connect": {
            "id": "health_connect",
            "name": "Android Health Connect & Wear OS",
            "mode": "on_device_bridge",
            "supports_incremental": True,
            "supports_deleted_reconciliation": True,
            "background_capability": "WorkManager periodic sync (min 15 min) + getChanges token",
            "configured": True,
            "external_requirements": ["Android 9+ with Health Connect and user permission grant"],
        },
        "fitbit": {
            "id": "fitbit",
            "name": "Fitbit Web API",
            "mode": "cloud_oauth2",
            "supports_incremental": True,
            "supports_deleted_reconciliation": False,
            "background_capability": "Scheduled backend pull when OAuth2 token is authorized",
            "configured": fitbit_ready,
            "external_requirements": ["FITBIT_CLIENT_ID", "FITBIT_CLIENT_SECRET", "User OAuth2 consent"],
        },
        "garmin": {
            "id": "garmin",
            "name": "Garmin Health API",
            "mode": "cloud_partner_oauth",
            "supports_incremental": True,
            "supports_deleted_reconciliation": False,
            "background_capability": "Partner push/ping webhook or scheduled backfill",
            "configured": garmin_ready,
            "external_requirements": [
                "Garmin Developer Partner approval",
                "GARMIN_CONSUMER_KEY",
                "GARMIN_CONSUMER_SECRET",
            ],
        },
        "ble_omron": {
            "id": "ble_omron",
            "name": "Direct BLE Medical Devices",
            "mode": "ble_direct",
            "supports_incremental": False,
            "supports_deleted_reconciliation": False,
            "background_capability": "Foreground / companion BLE GATT pairing",
            "configured": True,
            "external_requirements": ["Physical BLE peripheral within range"],
        },
    }


def parse_iso_utc(raw_ts: Any) -> Optional[datetime]:
    """Parses ISO-8601 strings or datetimes into timezone-aware UTC datetimes."""
    if raw_ts is None:
        return None
    if isinstance(raw_ts, datetime):
        return raw_ts.astimezone(timezone.utc) if raw_ts.tzinfo else raw_ts.replace(tzinfo=timezone.utc)
    if isinstance(raw_ts, str):
        s = raw_ts.strip()
        if not s:
            return None
        try:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
            return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def classify_error(exc_or_msg: Any, status_code: Optional[int] = None) -> str:
    """Categorizes sync/job failures into permanent vs transient classes."""
    if status_code in (401,):
        return "auth_expired"
    if status_code in (403,):
        return "permission_revoked"
    if status_code == 429:
        return "rate_limited"
    if status_code and status_code >= 500:
        return "server_error"

    msg = str(exc_or_msg).lower()
    if any(k in msg for k in ("permission", "revoked", "denied", "unauthorized scope")):
        return "permission_revoked"
    if any(k in msg for k in ("token expired", "invalid_grant", "401", "expired oauth")):
        return "auth_expired"
    if any(k in msg for k in ("credential", "client_id", "not configured")):
        return "credentials_required"
    if any(k in msg for k in ("rate limit", "429", "too many requests")):
        return "rate_limited"
    if any(k in msg for k in ("timeout", "timed out")):
        return "timeout"
    if any(k in msg for k in ("network", "connection", "dns", "unreachable", "offline", "econn")):
        return "transient_network"
    if any(k in msg for k in ("sqlite", "database", "locked", "operationalerror")):
        return "database_error"
    return "transient_network"


def normalize_and_validate_sample(
    raw: Dict[str, Any],
    default_user_id: str = "default",
    default_source: str = "healthkit",
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """
    Validates incoming health sample, normalizes metric names and units,
    and checks physiological & timestamp plausibility.
    """
    if not isinstance(raw, dict):
        return None, "invalid_payload_type"

    raw_metric = str(raw.get("metric") or "").lower().strip()
    if not raw_metric:
        return None, "missing_metric"
    metric = METRIC_ALIASES.get(raw_metric, raw_metric)

    now = datetime.now(timezone.utc)
    ts = parse_iso_utc(raw.get("timestamp") or raw.get("startTime") or raw.get("endTime"))
    if raw.get("timestamp") is not None and ts is None:
        return None, "invalid_timestamp"
    if ts is None:
        ts = now
    if ts > now + timedelta(hours=24):
        return None, "future_timestamp_rejected"

    start_ts = parse_iso_utc(raw.get("startTime"))
    end_ts = parse_iso_utc(raw.get("endTime"))
    if start_ts and end_ts and end_ts < start_ts:
        return None, "invalid_time_interval"

    user_id = str(default_user_id if default_user_id != "default" else (raw.get("userId") or "default"))
    source = str(raw.get("source") or default_source).lower().strip()
    device_id = raw.get("device_id") or raw.get("deviceId") or raw.get("device")
    unit = (raw.get("unit") or "").strip()
    unit_lower = unit.lower()

    if metric == "blood_pressure":
        sys_val = raw.get("systolic")
        dia_val = raw.get("diastolic")
        try:
            sys_f = float(sys_val)
            dia_f = float(dia_val)
        except (TypeError, ValueError):
            return None, "invalid_blood_pressure_values"
        if not (math.isfinite(sys_f) and math.isfinite(dia_f)):
            return None, "non_finite_blood_pressure"
        if not (55.0 <= sys_f <= 275.0 and 30.0 <= dia_f <= 175.0 and dia_f < sys_f):
            return None, "blood_pressure_out_of_range"
        normalized = {
            "user_id": user_id,
            "metric": "blood_pressure",
            "value": None,
            "unit": "mmHg",
            "systolic": round(sys_f, 1),
            "diastolic": round(dia_f, 1),
            "timestamp": ts,
            "start_time": start_ts,
            "end_time": end_ts,
            "source": source,
            "device_id": str(device_id) if device_id else None,
            "quality": str(raw.get("quality") or "cuff_or_device_measured"),
            "external_id": raw.get("external_id") or raw.get("externalId"),
            "metadata_json": raw.get("metadata") or raw.get("metadata_json"),
        }
        return normalized, None

    raw_val = raw.get("value")
    if raw_val is None:
        return None, "missing_value"
    try:
        val = float(raw_val)
    except (TypeError, ValueError):
        return None, "non_numeric_value"
    if not math.isfinite(val):
        return None, "non_finite_value"

    # Unit normalization
    if metric == "distance":
        if unit_lower in ("km", "kilometer", "kilometers"):
            val = val * 1000.0
        elif unit_lower in ("mi", "mile", "miles"):
            val = val * 1609.344
        unit = "m"
    elif metric == "body_temperature":
        if unit_lower in ("f", "°f", "degf", "fahrenheit") or (not unit_lower and val > 50.0):
            val = (val - 32.0) * 5.0 / 9.0
        unit = "°C"
    elif metric in ("sleep_duration", "workout_duration"):
        if unit_lower in ("h", "hr", "hrs", "hour", "hours"):
            val = val * 60.0
        elif unit_lower in ("s", "sec", "secs", "second", "seconds"):
            val = val / 60.0
        elif not unit_lower and metric == "sleep_duration" and val <= 24.0:
            val = val * 60.0
        unit = "min"
    elif metric in ("heart_rate", "resting_heart_rate"):
        unit = "bpm"
    elif metric == "hrv":
        unit = "ms"
    elif metric == "spo2":
        if 0.0 < val <= 1.0:
            val = val * 100.0
        unit = "%"
    elif metric in ("active_calories", "total_calories"):
        unit = "kcal"
    elif metric == "steps":
        unit = "count"
    elif metric == "respiratory_rate":
        unit = "breaths/min"

    bounds = PHYSIOLOGICAL_BOUNDS.get(metric)
    if bounds and not (bounds[0] <= val <= bounds[1]):
        return None, f"{metric}_out_of_physiological_range"

    metadata = raw.get("metadata") or raw.get("metadata_json") or {}
    if raw.get("sleep_stages") and isinstance(raw.get("sleep_stages"), dict):
        metadata = dict(metadata)
        metadata["sleep_stages"] = raw["sleep_stages"]

    return {
        "user_id": user_id,
        "metric": metric,
        "value": round(val, 4),
        "unit": unit or None,
        "systolic": None,
        "diastolic": None,
        "timestamp": ts,
        "start_time": start_ts,
        "end_time": end_ts,
        "source": source,
        "source_app": raw.get("source_app") or raw.get("sourceApp"),
        "timezone_name": raw.get("timezone_name") or raw.get("timezone") or "UTC",
        "device_id": str(device_id) if device_id else None,
        "quality": str(raw.get("quality") or "device_measured"),
        "external_id": raw.get("external_id") or raw.get("externalId"),
        "metadata_json": metadata or None,
    }, None


def _compute_dedup_key(norm: Dict[str, Any]) -> str:
    if norm.get("external_id"):
        return str(norm["external_id"])[:250]
    ts_iso = norm["timestamp"].isoformat()
    raw_key = f"{norm['user_id']}|{norm['metric']}|{norm['source']}|{norm.get('device_id') or ''}|{ts_iso}"
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()[:48]


def _get_user_timezone(user_id: str) -> str:
    with get_session() as s:
        settings = s.query(UserAutomationSettings).filter(UserAutomationSettings.user_id == user_id).first()
        if settings and settings.timezone_name:
            return settings.timezone_name
    return "UTC"


def _local_period_keys(ts_utc: datetime, tz_name: str) -> Tuple[str, str, str]:
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        tz = ZoneInfo("UTC")
    local_dt = ts_utc.astimezone(tz)
    day_key = local_dt.strftime("%Y-%m-%d")
    iso_year, iso_week, _ = local_dt.isocalendar()
    week_key = f"{iso_year}-W{iso_week:02d}"
    month_key = local_dt.strftime("%Y-%m")
    return day_key, week_key, month_key


def _reconcile_cumulative_day(rows: List[HealthSample]) -> Optional[float]:
    """
    Reconciles cumulative daily totals across potentially overlapping devices/sources.
    Never blindly sums two devices reporting the same day's steps/calories/distance.
    """
    if not rows:
        return None
    by_source_device: Dict[Tuple[str, str], List[HealthSample]] = {}
    for r in rows:
        key = (r.source or "unknown", r.device_id or "primary")
        by_source_device.setdefault(key, []).append(r)

    per_device_totals: List[Tuple[int, float]] = []
    for (src, _dev), dev_rows in by_source_device.items():
        # If distinct non-overlapping interval windows exist with start_time < end_time, sum intervals;
        # otherwise treat snapshots as cumulative day totals and take max.
        intervals = [
            r for r in dev_rows
            if r.start_time is not None and r.end_time is not None and r.end_time > r.start_time and r.value is not None
        ]
        if len(intervals) > 1:
            intervals.sort(key=lambda r: (r.start_time, r.end_time))
            total = 0.0
            last_end: Optional[datetime] = None
            for r in intervals:
                if last_end is None or r.start_time >= last_end:
                    total += float(r.value or 0.0)
                    last_end = r.end_time
                elif r.end_time > last_end:
                    # Partial overlap: take higher interval value instead of double-counting
                    total = max(total, float(r.value or 0.0))
                    last_end = r.end_time
            dev_total = total
        else:
            vals = [float(r.value) for r in dev_rows if r.value is not None]
            if not vals:
                continue
            dev_total = max(vals)
        priority = SOURCE_PRIORITY.get(src, 40)
        per_device_totals.append((priority, dev_total))

    if not per_device_totals:
        return None
    # Select highest-priority source; tie-break by max completeness
    per_device_totals.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return per_device_totals[0][1]


def _reconcile_sleep_day(rows: List[HealthSample]) -> Tuple[Optional[float], Optional[Dict[str, float]]]:
    """Deduplicates overlapping sleep records on the same day and aggregates available stages."""
    if not rows:
        return None, None
    sorted_rows = sorted(
        [r for r in rows if r.value is not None],
        key=lambda r: (SOURCE_PRIORITY.get(r.source or "", 40), float(r.value or 0.0)),
        reverse=True,
    )
    if not sorted_rows:
        return None, None

    # Deduplicate overlapping windows when start/end timestamps exist; otherwise keep top-priority record
    accepted: List[HealthSample] = []
    for r in sorted_rows:
        if r.start_time and r.end_time:
            overlaps = any(
                a.start_time and a.end_time and not (r.end_time <= a.start_time or r.start_time >= a.end_time)
                for a in accepted
            )
            if not overlaps:
                accepted.append(r)
        elif not accepted:
            accepted.append(r)

    total_min = sum(float(r.value or 0.0) for r in accepted)
    stages: Dict[str, float] = {}
    for r in accepted:
        meta = r.metadata_json or {}
        st = meta.get("sleep_stages") if isinstance(meta, dict) else None
        if isinstance(st, dict):
            for k, v in st.items():
                if isinstance(v, (int, float)) and math.isfinite(v) and v >= 0:
                    stages[k] = round(stages.get(k, 0.0) + float(v), 2)
    return round(total_min, 2), (stages or None)


def recompute_aggregates(user_id: str, timezone_name: Optional[str] = None) -> Dict[str, Any]:
    """
    Recomputes daily, weekly, and monthly aggregates strictly from valid non-deleted samples.
    Missing metrics remain None (never coerced to 0).
    """
    tz_name = timezone_name or _get_user_timezone(user_id)
    now_utc = datetime.now(timezone.utc)

    with get_session() as s:
        samples = (
            s.query(HealthSample)
            .filter(
                HealthSample.user_id == user_id,
                (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
            )
            .order_by(HealthSample.timestamp.asc())
            .all()
        )

        # Clear existing aggregates for clean recomputation
        s.query(HealthAggregate).filter(HealthAggregate.user_id == user_id).delete()

        if not samples:
            s.commit()
            return {"days": 0, "weeks": 0, "months": 0}

        daily_buckets: Dict[str, Dict[str, List[HealthSample]]] = {}
        day_to_week: Dict[str, str] = {}
        day_to_month: Dict[str, str] = {}

        for row in samples:
            ts = row.timestamp
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
            day_k, week_k, month_k = _local_period_keys(ts, tz_name)
            day_to_week[day_k] = week_k
            day_to_month[day_k] = month_k
            daily_buckets.setdefault(day_k, {}).setdefault(row.metric, []).append(row)

        daily_records: Dict[str, HealthAggregate] = {}
        for day_k, by_metric in sorted(daily_buckets.items()):
            steps_val = _reconcile_cumulative_day(by_metric.get("steps", []))
            dist_val = _reconcile_cumulative_day(by_metric.get("distance", []))
            act_cal_val = _reconcile_cumulative_day(by_metric.get("active_calories", []))
            tot_cal_val = _reconcile_cumulative_day(by_metric.get("total_calories", []))
            workout_min = _reconcile_cumulative_day(by_metric.get("workout_duration", []))
            workout_cnt = len(by_metric.get("workout_duration", [])) if by_metric.get("workout_duration") else None

            hr_vals = [float(r.value) for r in by_metric.get("heart_rate", []) if r.value is not None]
            rhr_vals = [float(r.value) for r in by_metric.get("resting_heart_rate", []) if r.value is not None]
            hrv_vals = [float(r.value) for r in by_metric.get("hrv", []) if r.value is not None]
            sleep_min, sleep_stages = _reconcile_sleep_day(by_metric.get("sleep_duration", []))

            agg = HealthAggregate(
                user_id=user_id,
                period_type="daily",
                period_key=day_k,
                timezone_name=tz_name,
                steps=int(round(steps_val)) if steps_val is not None else None,
                distance_m=round(dist_val, 2) if dist_val is not None else None,
                active_calories=round(act_cal_val, 2) if act_cal_val is not None else None,
                total_calories=round(tot_cal_val, 2) if tot_cal_val is not None else None,
                avg_heart_rate=round(sum(hr_vals) / len(hr_vals), 1) if hr_vals else None,
                resting_heart_rate=round(sum(rhr_vals) / len(rhr_vals), 1) if rhr_vals else None,
                hrv_avg=round(sum(hrv_vals) / len(hrv_vals), 1) if hrv_vals else None,
                sleep_duration_min=sleep_min,
                sleep_stages_json=sleep_stages,
                workout_duration_min=round(workout_min, 2) if workout_min is not None else None,
                workout_count=workout_cnt,
                updated_at=now_utc,
            )
            s.add(agg)
            daily_records[day_k] = agg

        def _rollup(period_type: str, mapping: Dict[str, str]) -> int:
            grouped: Dict[str, List[HealthAggregate]] = {}
            for d_key, p_key in mapping.items():
                grouped.setdefault(p_key, []).append(daily_records[d_key])
            for p_key, items in sorted(grouped.items()):
                def _sum_opt(attr: str) -> Optional[float]:
                    vals = [getattr(i, attr) for i in items if getattr(i, attr) is not None]
                    return round(sum(vals), 2) if vals else None

                def _avg_opt(attr: str) -> Optional[float]:
                    vals = [getattr(i, attr) for i in items if getattr(i, attr) is not None]
                    return round(sum(vals) / len(vals), 1) if vals else None

                steps_sum = _sum_opt("steps")
                wc_sum = _sum_opt("workout_count")
                s.add(
                    HealthAggregate(
                        user_id=user_id,
                        period_type=period_type,
                        period_key=p_key,
                        timezone_name=tz_name,
                        steps=int(steps_sum) if steps_sum is not None else None,
                        distance_m=_sum_opt("distance_m"),
                        active_calories=_sum_opt("active_calories"),
                        total_calories=_sum_opt("total_calories"),
                        avg_heart_rate=_avg_opt("avg_heart_rate"),
                        resting_heart_rate=_avg_opt("resting_heart_rate"),
                        hrv_avg=_avg_opt("hrv_avg"),
                        sleep_duration_min=_avg_opt("sleep_duration_min"),
                        workout_duration_min=_sum_opt("workout_duration_min"),
                        workout_count=int(wc_sum) if wc_sum is not None else None,
                        metrics_json={"days_with_data": len(items)},
                        updated_at=now_utc,
                    )
                )
            return len(grouped)

        week_cnt = _rollup("weekly", day_to_week)
        month_cnt = _rollup("monthly", day_to_month)
        s.commit()
        return {"days": len(daily_records), "weeks": week_cnt, "months": month_cnt}


def process_sync_batch(
    *,
    user_id: str,
    provider: str,
    samples: Optional[List[Dict[str, Any]]] = None,
    deleted_ids: Optional[List[str]] = None,
    cursor_token: Optional[str] = None,
    permission_status: Optional[str] = None,
    token_expires_at: Optional[datetime] = None,
) -> Dict[str, Any]:
    """
    Full Phase 1-2 sync pipeline:
    Validate -> Normalize -> Deduplicate / Update -> Reconcile Deletions -> Update Cursor -> Recompute Aggregates.
    """
    now = datetime.now(timezone.utc)
    inserted = 0
    updated = 0
    deduplicated = 0
    rejected: List[Dict[str, Any]] = []
    deleted_count = 0

    with get_session() as s:
        cursor = (
            s.query(HealthSyncCursor)
            .filter(HealthSyncCursor.user_id == user_id, HealthSyncCursor.provider == provider)
            .first()
        )
        if not cursor:
            cursor = HealthSyncCursor(user_id=user_id, provider=provider, metric_type="all")
            s.add(cursor)

        if permission_status == "revoked":
            cursor.last_attempt_at = now
            cursor.last_status = "action_required"
            cursor.permission_status = "revoked"
            cursor.last_error_category = "permission_revoked"
            cursor.last_error_message = f"User permission revoked for {provider}. Re-authorization required."
            cursor.next_retry_at = None
            cursor.updated_at = now
            s.commit()
            return {
                "success": False,
                "status": "action_required",
                "error_category": "permission_revoked",
                "inserted": 0,
                "updated": 0,
                "deduplicated": 0,
                "deleted": 0,
                "rejected": [],
                "cursor_token": cursor.cursor_token,
            }

        if token_expires_at and token_expires_at <= now:
            cursor.last_attempt_at = now
            cursor.last_status = "action_required"
            cursor.last_error_category = "auth_expired"
            cursor.last_error_message = f"OAuth token expired for {provider}."
            cursor.token_expires_at = token_expires_at
            cursor.next_retry_at = None
            cursor.updated_at = now
            s.commit()
            return {
                "success": False,
                "status": "action_required",
                "error_category": "auth_expired",
                "inserted": 0,
                "updated": 0,
                "deduplicated": 0,
                "deleted": 0,
                "rejected": [],
                "cursor_token": cursor.cursor_token,
            }

        for idx, raw_item in enumerate(samples or []):
            norm, err = normalize_and_validate_sample(raw_item, default_user_id=user_id, default_source=provider)
            if err or not norm:
                rejected.append({"index": idx, "reason": err or "invalid_sample"})
                continue

            ext_id = _compute_dedup_key(norm)
            norm["external_id"] = ext_id

            existing = (
                s.query(HealthSample)
                .filter(
                    HealthSample.user_id == user_id,
                    HealthSample.external_id == ext_id,
                    (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
                )
                .first()
            )
            if existing:
                changed = (
                    existing.value != norm["value"]
                    or existing.systolic != norm["systolic"]
                    or existing.diastolic != norm["diastolic"]
                    or existing.unit != norm["unit"]
                    or existing.quality != norm["quality"]
                    or existing.metadata_json != norm["metadata_json"]
                )
                if changed:
                    existing.value = norm["value"]
                    existing.systolic = norm["systolic"]
                    existing.diastolic = norm["diastolic"]
                    existing.unit = norm["unit"]
                    existing.quality = norm["quality"]
                    existing.metadata_json = norm["metadata_json"]
                    existing.updated_at = now
                    updated += 1
                else:
                    deduplicated += 1
            else:
                s.add(
                    HealthSample(
                        user_id=norm["user_id"],
                        metric=norm["metric"],
                        value=norm["value"],
                        unit=norm["unit"],
                        systolic=norm["systolic"],
                        diastolic=norm["diastolic"],
                        timestamp=norm["timestamp"],
                        start_time=norm["start_time"],
                        end_time=norm["end_time"],
                        source=norm["source"],
                        source_app=norm.get("source_app"),
                        timezone_name=norm.get("timezone_name") or "UTC",
                        device_id=norm["device_id"],
                        quality=norm["quality"],
                        external_id=ext_id,
                        is_deleted=0,
                        updated_at=now,
                        metadata_json=norm["metadata_json"],
                    )
                )
                inserted += 1

        if deleted_ids:
            to_delete = (
                s.query(HealthSample)
                .filter(
                    HealthSample.user_id == user_id,
                    HealthSample.external_id.in_([str(x) for x in deleted_ids]),
                    (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
                )
                .all()
            )
            for row in to_delete:
                row.is_deleted = 1
                row.updated_at = now
                deleted_count += 1

        new_cursor = cursor_token or now.isoformat()
        cursor.cursor_token = new_cursor
        cursor.last_sync_at = now
        cursor.last_attempt_at = now
        cursor.last_status = "ok"
        cursor.consecutive_failures = 0
        cursor.next_retry_at = None
        cursor.last_error_category = None
        cursor.last_error_message = None
        if permission_status:
            cursor.permission_status = permission_status
        elif cursor.permission_status == "unknown":
            cursor.permission_status = "granted"
        if token_expires_at:
            cursor.token_expires_at = token_expires_at
        cursor.updated_at = now
        s.commit()

    aggregates_summary = recompute_aggregates(user_id=user_id)
    return {
        "success": True,
        "status": "ok",
        "provider": provider,
        "inserted": inserted,
        "updated": updated,
        "deduplicated": deduplicated,
        "deleted": deleted_count,
        "rejected": rejected,
        "cursor_token": new_cursor,
        "aggregates": aggregates_summary,
    }


def record_sync_failure(
    *,
    user_id: str,
    provider: str,
    error_message: str,
    status_code: Optional[int] = None,
) -> Dict[str, Any]:
    """Records a sync failure, classifies it, and sets exponential backoff or permanent halt."""
    now = datetime.now(timezone.utc)
    category = classify_error(error_message, status_code=status_code)
    is_permanent = category in PERMANENT_ERROR_CATEGORIES

    with get_session() as s:
        cursor = (
            s.query(HealthSyncCursor)
            .filter(HealthSyncCursor.user_id == user_id, HealthSyncCursor.provider == provider)
            .first()
        )
        if not cursor:
            cursor = HealthSyncCursor(user_id=user_id, provider=provider, metric_type="all")
            s.add(cursor)

        cursor.last_attempt_at = now
        cursor.last_error_category = category
        cursor.last_error_message = error_message[:500]
        cursor.updated_at = now

        if is_permanent:
            cursor.last_status = "action_required"
            cursor.next_retry_at = None
            if category == "permission_revoked":
                cursor.permission_status = "revoked"
        else:
            cursor.consecutive_failures = (cursor.consecutive_failures or 0) + 1
            if cursor.consecutive_failures >= MAX_SYNC_RETRIES:
                cursor.last_status = "dead_letter"
                cursor.next_retry_at = None
            else:
                backoff_seconds = min(3600, 30 * (2 ** (cursor.consecutive_failures - 1)))
                cursor.last_status = "retrying"
                cursor.next_retry_at = now + timedelta(seconds=backoff_seconds)

        s.commit()
        return {
            "provider": provider,
            "status": cursor.last_status,
            "error_category": category,
            "consecutive_failures": cursor.consecutive_failures,
            "next_retry_at": cursor.next_retry_at.isoformat() if cursor.next_retry_at else None,
            "cursor_preserved": cursor.cursor_token,
        }
