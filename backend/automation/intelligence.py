"""
Luminix Automation — Sleep Intelligence, Activity & Fitness Intelligence,
Heart Health Monitoring, and Luna AI Automated Insights Engine.
"""

from __future__ import annotations

import re
import hashlib
import os
import statistics
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

try:
    from database.db import (
        AutomationInsight,
        HealthAggregate,
        HealthSample,
        HealthSyncCursor,
        UserAutomationSettings,
        get_session,
    )
except ImportError:
    from backend.database.db import (
        AutomationInsight,
        HealthAggregate,
        HealthSample,
        HealthSyncCursor,
        UserAutomationSettings,
        get_session,
    )

NON_MEDICAL_DISCLAIMER = (
    "Informational wellness intelligence only — consumer wearable data is not a medical-grade "
    "diagnosis. Consult a qualified clinician for medical advice."
)


def get_or_create_settings(user_id: str) -> Dict[str, Any]:
    with get_session() as s:
        row = s.query(UserAutomationSettings).filter(UserAutomationSettings.user_id == user_id).first()
        if not row:
            row = UserAutomationSettings(user_id=user_id)
            s.add(row)
            s.commit()
            s.refresh(row)
        return _settings_to_dict(row)


def update_user_settings(user_id: str, updates: Dict[str, Any]) -> Dict[str, Any]:
    allowed = {
        "timezone_name",
        "step_goal",
        "active_calories_goal",
        "sleep_goal_hours",
        "weekly_workout_goal",
        "workout_minutes_goal",
        "notify_daily_summary",
        "notify_sleep_summary",
        "notify_weekly_report",
        "notify_monthly_report",
        "notify_sync_status",
        "notify_device_alerts",
        "notify_activity_reminders",
        "email_authorized",
        "push_enabled",
        "push_token",
        "quiet_hours_start",
        "quiet_hours_end",
        "insights_enabled",
        "mask_sensitive_previews",
        "cooldown_minutes",
    }
    with get_session() as s:
        row = s.query(UserAutomationSettings).filter(UserAutomationSettings.user_id == user_id).first()
        if not row:
            row = UserAutomationSettings(user_id=user_id)
            s.add(row)
        for k, v in updates.items():
            if k in allowed and v is not None:
                if k == "timezone_name":
                    try:
                        ZoneInfo(str(v))
                    except Exception:
                        continue
                elif k in ("quiet_hours_start", "quiet_hours_end"):
                    v_str = str(v).strip()
                    if v_str == "":
                        setattr(row, k, None)
                        continue
                    if not re.match(r"^(?:[01]\d|2[0-3]):[0-5]\d$", v_str):
                        continue
                    v = v_str
                setattr(row, k, int(v) if isinstance(v, bool) else v)
        row.updated_at = datetime.now(timezone.utc)
        s.commit()
        s.refresh(row)
        return _settings_to_dict(row)


def _settings_to_dict(row: UserAutomationSettings) -> Dict[str, Any]:
    return {
        "user_id": row.user_id,
        "timezone_name": row.timezone_name or "UTC",
        "insights_enabled": bool(getattr(row, "insights_enabled", 1) if getattr(row, "insights_enabled", 1) is not None else 1),
        "goals": {
            "step_goal": row.step_goal,
            "active_calories_goal": row.active_calories_goal,
            "sleep_goal_hours": row.sleep_goal_hours,
            "weekly_workout_goal": row.weekly_workout_goal,
            "workout_minutes_goal": row.workout_minutes_goal,
        },
        "notifications": {
            "daily_summary": bool(row.notify_daily_summary),
            "sleep_summary": bool(row.notify_sleep_summary),
            "weekly_report": bool(row.notify_weekly_report),
            "monthly_report": bool(getattr(row, "notify_monthly_report", 1) if getattr(row, "notify_monthly_report", 1) is not None else 1),
            "sync_status": bool(row.notify_sync_status),
            "device_alerts": bool(row.notify_device_alerts),
            "activity_reminders": bool(row.notify_activity_reminders),
            "email_authorized": bool(row.email_authorized),
            "push_enabled": bool(row.push_enabled),
            "quiet_hours_start": getattr(row, "quiet_hours_start", None),
            "quiet_hours_end": getattr(row, "quiet_hours_end", None),
            "mask_sensitive_previews": bool(getattr(row, "mask_sensitive_previews", 1) if getattr(row, "mask_sensitive_previews", 1) is not None else 1),
            "cooldown_minutes": row.cooldown_minutes,
        },
    }


def analyze_sleep_intelligence(user_id: str) -> Dict[str, Any]:
    """Phase 3: Sleep duration, stages, night-over-night comparison, consistency, and pattern shifts."""
    settings = get_or_create_settings(user_id)
    goal_min = settings["goals"]["sleep_goal_hours"] * 60.0

    with get_session() as s:
        daily_rows = (
            s.query(HealthAggregate)
            .filter(
                HealthAggregate.user_id == user_id,
                HealthAggregate.period_type == "daily",
                HealthAggregate.sleep_duration_min.isnot(None),
            )
            .order_by(HealthAggregate.period_key.desc())
            .limit(30)
            .all()
        )

    # Filter out fragmentary/incomplete sleep logs (< 60 min) from baseline trends
    complete_nights = [r for r in daily_rows if (r.sleep_duration_min or 0) >= 60.0]
    incomplete_count = len(daily_rows) - len(complete_nights)

    if not complete_nights:
        return {
            "available": False,
            "status": "insufficient_or_incomplete_data",
            "incomplete_records_ignored": incomplete_count,
            "latest_duration_min": None,
            "sleep_stages": None,
            "consistency_score": None,
            "pattern_shift": None,
            "disclaimer": NON_MEDICAL_DISCLAIMER,
        }

    latest = complete_nights[0]
    prev = complete_nights[1] if len(complete_nights) > 1 else None
    delta_prev_min = round(latest.sleep_duration_min - prev.sleep_duration_min, 1) if prev else None

    recent_7 = [r.sleep_duration_min for r in complete_nights[:7]]
    avg_7 = round(sum(recent_7) / len(recent_7), 1)
    avg_30 = round(sum(r.sleep_duration_min for r in complete_nights) / len(complete_nights), 1)

    consistency_score = None
    stddev_min = None
    if len(recent_7) >= 3:
        stddev_min = round(statistics.pstdev(recent_7), 1)
        # Higher score when night-to-night variance is low
        consistency_score = max(0, min(100, int(round(100 - (stddev_min / 1.5)))))

    pattern_shift = None
    if len(recent_7) >= 4:
        baseline_prev = sum(recent_7[1:]) / len(recent_7[1:])
        diff_from_baseline = latest.sleep_duration_min - baseline_prev
        if abs(diff_from_baseline) >= 45.0:
            direction = "longer" if diff_from_baseline > 0 else "shorter"
            pattern_shift = {
                "detected": True,
                "direction": direction,
                "delta_minutes": round(diff_from_baseline, 1),
                "message": f"Latest sleep ({round(latest.sleep_duration_min / 60, 1)}h) was {abs(round(diff_from_baseline))} min {direction} than your recent average.",
            }

    return {
        "available": True,
        "status": "ok" if len(complete_nights) >= 3 else "calibrating",
        "latest_date": latest.period_key,
        "latest_duration_min": latest.sleep_duration_min,
        "latest_duration_hours": round(latest.sleep_duration_min / 60.0, 2),
        "goal_hours": settings["goals"]["sleep_goal_hours"],
        "goal_met": latest.sleep_duration_min >= goal_min,
        "sleep_stages": latest.sleep_stages_json,
        "delta_vs_previous_min": delta_prev_min,
        "weekly_avg_min": avg_7,
        "monthly_avg_min": avg_30,
        "consistency_stddev_min": stddev_min,
        "consistency_score": consistency_score,
        "nights_analyzed": len(complete_nights),
        "incomplete_records_ignored": incomplete_count,
        "pattern_shift": pattern_shift,
        "disclaimer": NON_MEDICAL_DISCLAIMER,
    }


def analyze_activity_intelligence(user_id: str) -> Dict[str, Any]:
    """Phase 4: Daily/weekly/monthly activity, configurable goals, training volume & recovery."""
    settings = get_or_create_settings(user_id)
    goals = settings["goals"]

    with get_session() as s:
        daily_rows = (
            s.query(HealthAggregate)
            .filter(HealthAggregate.user_id == user_id, HealthAggregate.period_type == "daily")
            .order_by(HealthAggregate.period_key.desc())
            .limit(30)
            .all()
        )
        weekly_rows = (
            s.query(HealthAggregate)
            .filter(HealthAggregate.user_id == user_id, HealthAggregate.period_type == "weekly")
            .order_by(HealthAggregate.period_key.desc())
            .limit(4)
            .all()
        )

    if not daily_rows:
        return {
            "available": False,
            "goals": goals,
            "latest_day": None,
            "weekly_summary": None,
            "consistency_pct": None,
            "recovery_observation": "Insufficient activity history to assess recovery.",
        }

    latest = daily_rows[0]
    last_7 = daily_rows[:7]
    step_days = [r.steps for r in last_7 if r.steps is not None]
    cal_days = [r.active_calories for r in last_7 if r.active_calories is not None]
    workout_mins = [r.workout_duration_min for r in last_7 if r.workout_duration_min is not None]
    workout_sessions = sum(r.workout_count or 0 for r in last_7)

    goal_hits = sum(1 for st in step_days if st >= goals["step_goal"])
    consistency_pct = round((goal_hits / len(step_days)) * 100, 1) if step_days else None

    weekly_steps = sum(step_days) if step_days else None
    weekly_workout_min = round(sum(workout_mins), 1) if workout_mins else None

    calorie_trend = None
    if len(cal_days) >= 2:
        calorie_trend = round(cal_days[0] - (sum(cal_days[1:]) / len(cal_days[1:])), 1)

    recovery_obs = "Balanced training load."
    if weekly_workout_min is not None and weekly_workout_min > goals["workout_minutes_goal"] * 1.5:
        recovery_obs = "High weekly training volume detected; consider prioritizing sleep and low-intensity recovery."
    elif workout_sessions == 0 and step_days and (sum(step_days) / len(step_days)) < goals["step_goal"] * 0.5:
        recovery_obs = "Light activity week; gradual movement sessions can build consistency."

    return {
        "available": True,
        "goals": goals,
        "latest_day": {
            "date": latest.period_key,
            "steps": latest.steps,
            "step_goal_progress_pct": round((latest.steps / goals["step_goal"]) * 100, 1) if latest.steps is not None and goals["step_goal"] > 0 else None,
            "distance_m": latest.distance_m,
            "active_calories": latest.active_calories,
            "total_calories": latest.total_calories,
            "workout_duration_min": latest.workout_duration_min,
        },
        "weekly_summary": {
            "period_key": weekly_rows[0].period_key if weekly_rows else None,
            "total_steps": weekly_steps,
            "avg_daily_steps": round(weekly_steps / len(step_days)) if weekly_steps is not None and step_days else None,
            "exercise_sessions": workout_sessions,
            "workout_duration_min": weekly_workout_min,
            "workout_goal_progress_pct": round((workout_sessions / goals["weekly_workout_goal"]) * 100, 1) if goals["weekly_workout_goal"] > 0 else None,
            "calorie_trend_delta": calorie_trend,
        },
        "consistency_pct": consistency_pct,
        "days_tracked_30d": len(daily_rows),
        "recovery_observation": recovery_obs,
    }


def analyze_heart_health(user_id: str) -> Dict[str, Any]:
    """
    Phase 5: Resting HR & HRV trend analysis with personalized baselines,
    data-quality checks, and single-reading anomaly protection.
    """
    with get_session() as s:
        hr_rows = (
            s.query(HealthSample)
            .filter(
                HealthSample.user_id == user_id,
                HealthSample.metric == "heart_rate",
                (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
            )
            .order_by(HealthSample.timestamp.desc())
            .limit(60)
            .all()
        )
        rhr_rows = (
            s.query(HealthSample)
            .filter(
                HealthSample.user_id == user_id,
                HealthSample.metric == "resting_heart_rate",
                (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
            )
            .order_by(HealthSample.timestamp.desc())
            .limit(30)
            .all()
        )
        hrv_rows = (
            s.query(HealthSample)
            .filter(
                HealthSample.user_id == user_id,
                HealthSample.metric == "hrv",
                (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
            )
            .order_by(HealthSample.timestamp.desc())
            .limit(30)
            .all()
        )

    rhr_vals = [float(r.value) for r in rhr_rows if r.value is not None]
    hrv_vals = [float(r.value) for r in hrv_rows if r.value is not None]
    hr_vals = [float(r.value) for r in hr_rows if r.value is not None]

    # Data-quality check: detect low-quality/motion-artifact tags or sparse samples
    low_quality_count = sum(
        1 for r in (hr_rows + rhr_rows + hrv_rows)
        if (r.quality or "").lower() in ("low", "motion_artifact", "unverified")
    )

    rhr_baseline = round(sum(rhr_vals[1:]) / len(rhr_vals[1:]), 1) if len(rhr_vals) >= 5 else None
    hrv_baseline = round(sum(hrv_vals[1:]) / len(hrv_vals[1:]), 1) if len(hrv_vals) >= 5 else None

    unusual_changes: List[Dict[str, Any]] = []
    # Single-reading guard: require >= 2 consecutive elevated/suppressed readings before raising a trend notice
    if rhr_baseline is not None and len(rhr_vals) >= 2:
        if rhr_vals[0] >= rhr_baseline + 10.0 and rhr_vals[1] >= rhr_baseline + 8.0:
            unusual_changes.append({
                "metric": "resting_heart_rate",
                "type": "sustained_elevation",
                "latest": rhr_vals[0],
                "baseline": rhr_baseline,
                "message": f"Sustained resting heart rate elevation ({rhr_vals[0]} bpm vs {rhr_baseline} bpm baseline).",
            })
        elif abs(rhr_vals[0] - rhr_baseline) >= 15.0:
            unusual_changes.append({
                "metric": "resting_heart_rate",
                "type": "single_outlier_held_for_confirmation",
                "latest": rhr_vals[0],
                "baseline": rhr_baseline,
                "message": "Single elevated reading observed; awaiting subsequent reading before alerting.",
            })

    if hrv_baseline is not None and len(hrv_vals) >= 2:
        if hrv_vals[0] <= hrv_baseline * 0.72 and hrv_vals[1] <= hrv_baseline * 0.78:
            unusual_changes.append({
                "metric": "hrv",
                "type": "sustained_suppression",
                "latest": hrv_vals[0],
                "baseline": hrv_baseline,
                "message": f"Sustained HRV dip ({hrv_vals[0]} ms vs {hrv_baseline} ms baseline).",
            })

    return {
        "available": bool(hr_vals or rhr_vals or hrv_vals),
        "resting_hr": {
            "latest": rhr_vals[0] if rhr_vals else None,
            "baseline": rhr_baseline,
            "baseline_status": "personalized" if rhr_baseline is not None else "calibrating_needs_5_samples",
            "sample_count": len(rhr_vals),
        },
        "hrv": {
            "latest": hrv_vals[0] if hrv_vals else None,
            "baseline": hrv_baseline,
            "baseline_status": "personalized" if hrv_baseline is not None else "calibrating_needs_5_samples",
            "sample_count": len(hrv_vals),
        },
        "exercise_and_general_hr": {
            "latest": hr_vals[0] if hr_vals else None,
            "avg": round(sum(hr_vals) / len(hr_vals), 1) if hr_vals else None,
            "min": min(hr_vals) if hr_vals else None,
            "max": max(hr_vals) if hr_vals else None,
            "sample_count": len(hr_vals),
        },
        "data_quality": {
            "low_quality_samples": low_quality_count,
            "total_samples": len(hr_rows) + len(rhr_rows) + len(hrv_rows),
        },
        "unusual_changes": unusual_changes,
        "disclaimer": NON_MEDICAL_DISCLAIMER,
    }


def _store_deduplicated_insight(
    *,
    user_id: str,
    category: str,
    title: str,
    summary: str,
    severity: str,
    source: str,
    data_period: str,
    confidence: float = 0.8,
    data_quality: str = "medium",
    ttl_hours: int = 168,
) -> Optional[Dict[str, Any]]:
    fp_raw = f"{user_id}|{category}|{title}|{data_period}"
    fingerprint = hashlib.sha256(fp_raw.encode("utf-8")).hexdigest()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=max(1, ttl_hours))

    with get_session() as s:
        existing = (
            s.query(AutomationInsight)
            .filter(AutomationInsight.user_id == user_id, AutomationInsight.fingerprint == fingerprint)
            .order_by(AutomationInsight.created_at.desc())
            .first()
        )
        if existing:
            exp = getattr(existing, "expires_at", None)
            if exp and exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if exp is None or exp > now:
                return None
        row = AutomationInsight(
            user_id=user_id,
            category=category,
            fingerprint=fingerprint,
            title=title[:200],
            summary=summary,
            severity=severity,
            source=source,
            data_period=data_period,
            confidence=round(float(confidence), 2),
            data_quality=data_quality,
            expires_at=expires,
        )
        s.add(row)
        s.commit()
        s.refresh(row)
        return {
            "id": row.id,
            "category": row.category,
            "title": row.title,
            "summary": row.summary,
            "severity": row.severity,
            "source": row.source,
            "data_period": row.data_period,
            "confidence": getattr(row, "confidence", None),
            "data_quality": getattr(row, "data_quality", "medium"),
            "expires_at": row.expires_at.isoformat() if getattr(row, "expires_at", None) else None,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }


def evaluate_luna_insights(user_id: str, use_ai: bool = True) -> Dict[str, Any]:
    """
    Phase 6: Evaluates sleep, activity, heart, and sync health to produce deduplicated
    insights, optionally enriched by Luna Gemini (with sanitized metrics only).
    """
    settings = get_or_create_settings(user_id)
    sleep_info = analyze_sleep_intelligence(user_id)
    activity_info = analyze_activity_intelligence(user_id)
    heart_info = analyze_heart_health(user_id)

    if not settings.get("insights_enabled", True):
        return {
            "user_id": user_id,
            "insights_enabled": False,
            "new_insights_count": 0,
            "duplicates_prevented": 0,
            "new_insights": [],
            "ai_mode": "disabled_by_user",
            "sleep": sleep_info,
            "activity": activity_info,
            "heart": heart_info,
        }

    candidates: List[Dict[str, Any]] = []
    today_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    if sleep_info.get("pattern_shift"):
        ps = sleep_info["pattern_shift"]
        nights = int(sleep_info.get("nights_analyzed") or 0)
        candidates.append({
            "category": "sleep",
            "title": f"Sleep pattern shifted ({ps['direction']})",
            "summary": ps["message"],
            "severity": "notice",
            "period": sleep_info.get("latest_date") or today_key,
            "confidence": 0.9 if nights >= 7 else 0.72,
            "data_quality": "high" if nights >= 7 else "medium",
        })
    elif sleep_info.get("incomplete_records_ignored", 0) > 0 and not sleep_info.get("available"):
        candidates.append({
            "category": "sleep",
            "title": "Incomplete sleep data detected",
            "summary": "Only fragmentary sleep records (<60 min) are available; no sleep trend conclusion drawn.",
            "severity": "info",
            "period": today_key,
            "confidence": 0.55,
            "data_quality": "low",
        })

    if activity_info.get("available"):
        wk = activity_info.get("weekly_summary") or {}
        latest_day = activity_info.get("latest_day") or {}
        days_tracked = int(activity_info.get("days_tracked_30d") or 0)
        q_act = "high" if days_tracked >= 7 else "medium"
        if latest_day.get("step_goal_progress_pct") is not None and latest_day["step_goal_progress_pct"] >= 100:
            candidates.append({
                "category": "activity",
                "title": "Daily step goal achieved",
                "summary": f"Reached {latest_day['steps']} steps ({latest_day['step_goal_progress_pct']}% of your configured goal).",
                "severity": "positive",
                "period": latest_day.get("date") or today_key,
                "confidence": 0.95,
                "data_quality": q_act,
            })
        if wk.get("workout_goal_progress_pct") is not None:
            candidates.append({
                "category": "activity",
                "title": "Weekly fitness progress",
                "summary": f"{wk.get('exercise_sessions', 0)} workout sessions logged ({wk.get('workout_goal_progress_pct')}% of your weekly target). {activity_info.get('recovery_observation', '')}".strip(),
                "severity": "info",
                "period": wk.get("period_key") or today_key,
                "confidence": 0.88 if days_tracked >= 5 else 0.7,
                "data_quality": q_act,
            })

    for ch in heart_info.get("unusual_changes", []):
        if ch.get("type") != "single_outlier_held_for_confirmation":
            candidates.append({
                "category": "heart",
                "title": f"Heart trend observation: {ch['metric'].replace('_', ' ')}",
                "summary": f"{ch['message']} {NON_MEDICAL_DISCLAIMER}",
                "severity": "attention",
                "period": today_key,
                "confidence": 0.85,
                "data_quality": "high",
            })

    # Check missed sync > 48 hours
    with get_session() as s:
        cursors = s.query(HealthSyncCursor).filter(HealthSyncCursor.user_id == user_id).all()
        now = datetime.now(timezone.utc)
        for c in cursors:
            if c.last_sync_at:
                last_sync = c.last_sync_at if c.last_sync_at.tzinfo else c.last_sync_at.replace(tzinfo=timezone.utc)
                if (now - last_sync) > timedelta(hours=48):
                    candidates.append({
                        "category": "sync",
                        "title": f"Missed sync from {c.provider}",
                        "summary": f"No successful health sync from {c.provider} in over 48 hours.",
                        "severity": "notice",
                        "period": today_key,
                    })

    # Optional Gemini enrichment (strictly sanitized aggregate payload only)
    ai_source = "rule_engine"
    ai_summary = None
    if use_ai and os.getenv("GEMINI_API_KEY") and (sleep_info.get("available") or activity_info.get("available") or heart_info.get("available")):
        try:
            try:
                from analysis_module.gemini_integration import generate_content_with_fallback
            except ImportError:
                from backend.analysis_module.gemini_integration import generate_content_with_fallback
            sanitized_context = {
                "sleep_hours": sleep_info.get("latest_duration_hours"),
                "sleep_consistency_score": sleep_info.get("consistency_score"),
                "daily_steps": (activity_info.get("latest_day") or {}).get("steps"),
                "step_goal": activity_info["goals"]["step_goal"],
                "resting_hr": heart_info["resting_hr"]["latest"],
                "hrv_ms": heart_info["hrv"]["latest"],
            }
            prompt = (
                "Provide 2 concise wellness observations (max 60 words total, non-diagnostic) "
                f"from these sanitized metrics: {sanitized_context}"
            )
            ai_summary = generate_content_with_fallback(prompt)
            if ai_summary:
                ai_source = "luna_gemini"
                candidates.append({
                    "category": "luna_ai",
                    "title": "Luna AI Daily Wellness Synthesis",
                    "summary": ai_summary,
                    "severity": "info",
                    "period": today_key,
                })
        except Exception:
            # Graceful fallback when AI fails
            ai_source = "rule_engine_fallback"

    newly_created: List[Dict[str, Any]] = []
    duplicates_prevented = 0
    for cand in candidates:
        stored = _store_deduplicated_insight(
            user_id=user_id,
            category=cand["category"],
            title=cand["title"],
            summary=cand["summary"],
            severity=cand["severity"],
            source=ai_source if cand["category"] == "luna_ai" else "rule_engine",
            data_period=cand["period"],
            confidence=cand.get("confidence", 0.8),
            data_quality=cand.get("data_quality", "medium"),
        )
        if stored:
            newly_created.append(stored)
        else:
            duplicates_prevented += 1

    return {
        "user_id": user_id,
        "insights_enabled": True,
        "new_insights_count": len(newly_created),
        "duplicates_prevented": duplicates_prevented,
        "new_insights": newly_created,
        "ai_mode": ai_source,
        "sleep": sleep_info,
        "activity": activity_info,
        "heart": heart_info,
    }


def list_user_insights(user_id: str, limit: int = 25) -> List[Dict[str, Any]]:
    with get_session() as s:
        rows = (
            s.query(AutomationInsight)
            .filter(AutomationInsight.user_id == user_id)
            .order_by(AutomationInsight.created_at.desc())
            .limit(limit)
            .all()
        )
        return [
            {
                "id": r.id,
                "category": r.category,
                "title": r.title,
                "summary": r.summary,
                "severity": r.severity,
                "source": r.source,
                "data_period": r.data_period,
                "confidence": getattr(r, "confidence", None),
                "data_quality": getattr(r, "data_quality", "medium"),
                "expires_at": r.expires_at.isoformat() if getattr(r, "expires_at", None) else None,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
