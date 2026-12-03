"""Health Analytics & Controlled Luna AI Context Service (Phases 11 & 12)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

try:
    from automation.intelligence import (
        NON_MEDICAL_DISCLAIMER,
        analyze_activity_intelligence,
        analyze_heart_health,
        analyze_sleep_intelligence,
        evaluate_luna_insights,
        get_or_create_settings,
    )
    from database.db import HealthAggregate, get_latest_health_samples, get_session
    from health_bridge.connection_manager import HealthConnectionManager
except ImportError:
    from backend.automation.intelligence import (
        NON_MEDICAL_DISCLAIMER,
        analyze_activity_intelligence,
        analyze_heart_health,
        analyze_sleep_intelligence,
        evaluate_luna_insights,
        get_or_create_settings,
    )
    from backend.database.db import HealthAggregate, get_latest_health_samples, get_session
    from backend.health_bridge.connection_manager import HealthConnectionManager


class HealthAnalyticsService:
    """Provides historical trends, period comparisons, and controlled AI health context."""

    @staticmethod
    def get_summary(user_id: str) -> Dict[str, Any]:
        latest = get_latest_health_samples(user_id=user_id)
        settings = get_or_create_settings(user_id)
        connections = HealthConnectionManager.list_connections(user_id)
        sleep = analyze_sleep_intelligence(user_id)
        activity = analyze_activity_intelligence(user_id)
        heart = analyze_heart_health(user_id)

        with get_session() as s:
            latest_daily = (
                s.query(HealthAggregate)
                .filter(HealthAggregate.user_id == user_id, HealthAggregate.period_type == "daily")
                .order_by(HealthAggregate.period_key.desc())
                .first()
            )

        return {
            "user_id": user_id,
            "has_real_data": bool(latest or latest_daily),
            "connected_count": sum(1 for c in connections if c["status"] == "connected"),
            "goals": settings["goals"],
            "activity": {
                "steps": latest_daily.steps if latest_daily and latest_daily.steps is not None else (int(latest["steps"]["value"]) if latest.get("steps") and latest["steps"].get("value") is not None else None),
                "distance_m": latest_daily.distance_m if latest_daily and latest_daily.distance_m is not None else (latest.get("distance", {}).get("value")),
                "active_calories": latest_daily.active_calories if latest_daily and latest_daily.active_calories is not None else (latest.get("active_calories", {}).get("value")),
                "total_calories": latest_daily.total_calories if latest_daily else None,
                "workout_duration_min": latest_daily.workout_duration_min if latest_daily else None,
                "latest_period": latest_daily.period_key if latest_daily else None,
            },
            "heart": {
                "latest_heart_rate": latest.get("heart_rate", {}).get("value"),
                "latest_heart_rate_at": latest.get("heart_rate", {}).get("timestamp"),
                "resting_heart_rate": latest.get("resting_heart_rate", {}).get("value") or (latest_daily.resting_heart_rate if latest_daily else None),
                "hrv_ms": latest.get("hrv", {}).get("value") or (latest_daily.hrv_avg if latest_daily else None),
                "spo2_pct": latest.get("spo2", {}).get("value"),
                "blood_pressure": latest.get("blood_pressure"),
                "trend_summary": heart,
            },
            "sleep": sleep,
            "activity_intelligence": activity,
            "disclaimer": NON_MEDICAL_DISCLAIMER,
            "retrieved_at": datetime.now(timezone.utc).isoformat(),
        }

    @staticmethod
    def get_trends(user_id: str, period_type: str = "daily", limit: int = 30) -> Dict[str, Any]:
        ptype = period_type.lower().strip()
        if ptype not in ("daily", "weekly", "monthly"):
            ptype = "daily"
        with get_session() as s:
            rows = (
                s.query(HealthAggregate)
                .filter(HealthAggregate.user_id == user_id, HealthAggregate.period_type == ptype)
                .order_by(HealthAggregate.period_key.desc())
                .limit(min(max(1, limit), 90))
                .all()
            )
        series = [
            {
                "period": r.period_key,
                "steps": r.steps,
                "distance_m": r.distance_m,
                "active_calories": r.active_calories,
                "total_calories": r.total_calories,
                "avg_heart_rate": r.avg_heart_rate,
                "resting_heart_rate": r.resting_heart_rate,
                "hrv_avg": r.hrv_avg,
                "sleep_duration_min": r.sleep_duration_min,
                "sleep_stages": r.sleep_stages_json,
                "workout_duration_min": r.workout_duration_min,
                "workout_count": r.workout_count,
            }
            for r in reversed(rows)
        ]
        comparison = None
        if len(series) >= 2:
            cur, prev = series[-1], series[-2]
            comparison = {
                "current_period": cur["period"],
                "previous_period": prev["period"],
                "steps_delta": (cur["steps"] - prev["steps"]) if (cur["steps"] is not None and prev["steps"] is not None) else None,
                "sleep_min_delta": round(cur["sleep_duration_min"] - prev["sleep_duration_min"], 1) if (cur["sleep_duration_min"] is not None and prev["sleep_duration_min"] is not None) else None,
                "rhr_delta": round(cur["resting_heart_rate"] - prev["resting_heart_rate"], 1) if (cur["resting_heart_rate"] is not None and prev["resting_heart_rate"] is not None) else None,
            }
        return {
            "user_id": user_id,
            "period_type": ptype,
            "count": len(series),
            "series": series,
            "comparison": comparison,
        }

    @staticmethod
    def build_luna_health_context(user_id: str) -> Dict[str, Any]:
        """
        Controlled AI context builder (Phase 12): supplies only authorized summary metrics,
        explicitly flags incomplete/missing signals, and enforces non-medical guardrails.
        """
        summary = HealthAnalyticsService.get_summary(user_id)
        insights = evaluate_luna_insights(user_id, use_ai=False)
        return {
            "has_synchronized_health_data": summary["has_real_data"],
            "activity_snapshot": summary["activity"],
            "heart_snapshot": {
                "latest_hr_bpm": summary["heart"]["latest_heart_rate"],
                "latest_hr_timestamp": summary["heart"]["latest_heart_rate_at"],
                "resting_hr_bpm": summary["heart"]["resting_heart_rate"],
                "hrv_ms": summary["heart"]["hrv_ms"],
                "spo2_pct": summary["heart"]["spo2_pct"],
                "note": "Latest measurement reflects last synced reading, not continuous real-time medical telemetry.",
            },
            "sleep_intelligence": summary["sleep"],
            "recent_insights": insights.get("insights", [])[:5],
            "ai_safety_guardrail": NON_MEDICAL_DISCLAIMER,
        }
