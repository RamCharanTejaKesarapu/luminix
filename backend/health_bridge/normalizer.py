"""Canonical Health Data Normalizer & Physiological/Quality Validator (Phase 6)."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

try:
    from automation.sync_engine import METRIC_ALIASES, PHYSIOLOGICAL_BOUNDS, parse_iso_utc
except ImportError:
    from backend.automation.sync_engine import METRIC_ALIASES, PHYSIOLOGICAL_BOUNDS, parse_iso_utc


EXTENDED_ALIASES: Dict[str, str] = {
    **METRIC_ALIASES,
    "steps_count": "steps",
    "walking_distance": "distance",
    "running_distance": "distance",
    "cycling_distance": "distance",
    "active_energy_burned": "active_calories",
    "basal_energy_burned": "basal_metabolic_rate",
    "bmr": "basal_metabolic_rate",
    "flights_climbed": "floors_climbed",
    "floors": "floors_climbed",
    "walking_hr_average": "walking_heart_rate_avg",
    "heart_rate_recovery": "heart_rate_recovery",
    "body_mass": "weight",
    "body_weight": "weight",
    "body_fat_percentage": "body_fat",
    "glucose": "blood_glucose",
    "water": "hydration",
    "dietary_water": "hydration",
    "sleep_stage": "sleep_duration",
    "menstrual_flow": "menstrual_cycle",
    "menstruation_period": "menstrual_cycle",
}

EXTENDED_BOUNDS: Dict[str, Tuple[float, float]] = {
    **PHYSIOLOGICAL_BOUNDS,
    "walking_heart_rate_avg": (35.0, 210.0),
    "heart_rate_recovery": (0.0, 120.0),
    "floors_climbed": (0.0, 1000.0),
    "weight": (15.0, 400.0),  # kg
    "height": (50.0, 275.0),  # cm
    "body_fat": (2.0, 75.0),  # %
    "basal_metabolic_rate": (400.0, 6000.0),  # kcal/day
    "blood_glucose": (20.0, 800.0),  # mg/dL
    "hydration": (0.0, 20000.0),  # mL
    "nutrition_calories": (0.0, 15000.0),  # kcal
    "menstrual_cycle": (0.0, 10.0),
    "vo2_max": (10.0, 95.0),
}

STANDARD_UNITS: Dict[str, str] = {
    "steps": "count",
    "distance": "m",
    "active_calories": "kcal",
    "total_calories": "kcal",
    "basal_metabolic_rate": "kcal",
    "floors_climbed": "count",
    "heart_rate": "bpm",
    "resting_heart_rate": "bpm",
    "walking_heart_rate_avg": "bpm",
    "heart_rate_recovery": "bpm",
    "hrv": "ms",
    "sleep_duration": "min",
    "workout_duration": "min",
    "blood_pressure": "mmHg",
    "spo2": "%",
    "respiratory_rate": "breaths/min",
    "weight": "kg",
    "height": "cm",
    "body_fat": "%",
    "body_temperature": "°C",
    "blood_glucose": "mg/dL",
    "hydration": "mL",
    "nutrition_calories": "kcal",
    "menstrual_cycle": "level",
    "vo2_max": "mL/kg/min",
}


class HealthDataNormalizer:
    """Converts provider-specific records into the canonical Luminix Health Record schema."""

    @staticmethod
    def validate_timezone(tz_name: Optional[str]) -> str:
        if not tz_name:
            return "UTC"
        try:
            ZoneInfo(str(tz_name))
            return str(tz_name)
        except Exception:
            return "UTC"

    @staticmethod
    def convert_glucose_mgdl_to_mmoll(mg_dl: float) -> float:
        return round(mg_dl / 18.0182, 2)

    @classmethod
    def normalize_record(
        cls,
        raw: Dict[str, Any],
        default_user_id: str = "default",
        default_source: str = "healthkit",
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        if not isinstance(raw, dict):
            return None, "invalid_payload_type"

        raw_metric = str(raw.get("metric") or raw.get("metric_type") or "").lower().strip()
        if not raw_metric:
            return None, "missing_metric"
        metric = EXTENDED_ALIASES.get(raw_metric, raw_metric)

        now = datetime.now(timezone.utc)
        raw_ts = raw.get("timestamp") or raw.get("start_time") or raw.get("startTime") or raw.get("end_time") or raw.get("endTime")
        ts = parse_iso_utc(raw_ts)
        if raw_ts is not None and ts is None:
            return None, "invalid_timestamp"
        if ts is None:
            ts = now
        if ts > now + timedelta(hours=24):
            return None, "future_timestamp_rejected"

        start_ts = parse_iso_utc(raw.get("start_time") or raw.get("startTime"))
        end_ts = parse_iso_utc(raw.get("end_time") or raw.get("endTime"))
        if start_ts and end_ts and end_ts < start_ts:
            return None, "invalid_time_interval"

        tz_name = cls.validate_timezone(raw.get("timezone") or raw.get("timezone_name"))
        user_id = str(default_user_id if default_user_id != "default" else (raw.get("userId") or raw.get("user_id") or "default"))
        source = str(raw.get("source_provider") or raw.get("source") or default_source).lower().strip()
        source_app = raw.get("source_app") or raw.get("sourceApp")
        device_id = raw.get("source_device") or raw.get("device_id") or raw.get("deviceId") or raw.get("device")
        raw_unit = str(raw.get("unit") or "").strip()
        unit_lower = raw_unit.lower()
        metadata = dict(raw.get("metadata") or raw.get("metadata_json") or {})

        if raw_unit:
            metadata.setdefault("original_unit", raw_unit)

        if metric == "blood_pressure":
            try:
                sys_f = float(raw.get("systolic"))
                dia_f = float(raw.get("diastolic"))
            except (TypeError, ValueError):
                return None, "invalid_blood_pressure_values"
            if not (math.isfinite(sys_f) and math.isfinite(dia_f)):
                return None, "non_finite_blood_pressure"
            if not (55.0 <= sys_f <= 275.0 and 30.0 <= dia_f <= 175.0 and dia_f < sys_f):
                return None, "blood_pressure_out_of_range"
            return {
                "user_id": user_id,
                "metric": "blood_pressure",
                "value": None,
                "unit": "mmHg",
                "systolic": round(sys_f, 1),
                "diastolic": round(dia_f, 1),
                "timestamp": ts,
                "start_time": start_ts,
                "end_time": end_ts,
                "timezone_name": tz_name,
                "source": source,
                "source_app": str(source_app) if source_app else None,
                "device_id": str(device_id) if device_id else None,
                "quality": str(raw.get("quality") or "cuff_or_device_measured"),
                "external_id": raw.get("source_record_id") or raw.get("external_id") or raw.get("externalId"),
                "metadata_json": metadata or None,
            }, None

        raw_val = raw.get("value")
        if raw_val is None:
            return None, "missing_value"
        try:
            val = float(raw_val)
        except (TypeError, ValueError):
            return None, "non_numeric_value"
        if not math.isfinite(val):
            return None, "non_finite_value"

        metadata.setdefault("original_value", val)

        # Unit standardization (Phase 6.2)
        if metric == "distance":
            if unit_lower in ("km", "kilometer", "kilometers"):
                val *= 1000.0
            elif unit_lower in ("mi", "mile", "miles"):
                val *= 1609.344
            elif unit_lower in ("ft", "feet"):
                val *= 0.3048
        elif metric == "body_temperature":
            if unit_lower in ("f", "°f", "degf", "fahrenheit") or (not unit_lower and val > 50.0):
                val = (val - 32.0) * 5.0 / 9.0
        elif metric in ("sleep_duration", "workout_duration"):
            if unit_lower in ("h", "hr", "hrs", "hour", "hours"):
                val *= 60.0
            elif unit_lower in ("s", "sec", "secs", "second", "seconds"):
                val /= 60.0
            elif not unit_lower and metric == "sleep_duration" and val <= 24.0:
                val *= 60.0
        elif metric == "spo2":
            if 0.0 < val <= 1.0:
                val *= 100.0
        elif metric == "weight":
            if unit_lower in ("lb", "lbs", "pound", "pounds"):
                val *= 0.45359237
        elif metric == "height":
            if unit_lower in ("m", "meter", "meters"):
                val *= 100.0
            elif unit_lower in ("in", "inch", "inches"):
                val *= 2.54
        elif metric == "blood_glucose":
            if unit_lower in ("mmol/l", "mmoll", "mmol"):
                val *= 18.0182
        elif metric == "hydration":
            if unit_lower in ("l", "liter", "liters", "litre", "litres"):
                val *= 1000.0
            elif unit_lower in ("oz", "fl oz", "fl_oz"):
                val *= 29.5735

        std_unit = STANDARD_UNITS.get(metric, raw_unit or None)
        bounds = EXTENDED_BOUNDS.get(metric)
        quality = str(raw.get("quality") or "device_measured")
        if bounds and not (bounds[0] <= val <= bounds[1]):
            return None, f"{metric}_out_of_physiological_range"

        if raw.get("sleep_stages") and isinstance(raw.get("sleep_stages"), dict):
            metadata["sleep_stages"] = raw["sleep_stages"]
        if raw.get("workout_type"):
            metadata["workout_type"] = str(raw["workout_type"])

        return {
            "user_id": user_id,
            "metric": metric,
            "value": round(val, 4),
            "unit": std_unit,
            "systolic": None,
            "diastolic": None,
            "timestamp": ts,
            "start_time": start_ts,
            "end_time": end_ts,
            "timezone_name": tz_name,
            "source": source,
            "source_app": str(source_app) if source_app else None,
            "device_id": str(device_id) if device_id else None,
            "quality": quality,
            "external_id": raw.get("source_record_id") or raw.get("external_id") or raw.get("externalId"),
            "metadata_json": metadata or None,
        }, None

    @classmethod
    def normalize_batch(
        cls,
        raw_records: List[Dict[str, Any]],
        default_user_id: str,
        default_source: str,
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        valid: List[Dict[str, Any]] = []
        rejected: List[Dict[str, Any]] = []
        for idx, item in enumerate(raw_records or []):
            norm, err = cls.normalize_record(item, default_user_id=default_user_id, default_source=default_source)
            if err or not norm:
                rejected.append({"index": idx, "reason": err or "invalid_sample"})
            else:
                valid.append(norm)
        return valid, rejected
