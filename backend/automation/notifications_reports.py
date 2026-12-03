"""
Luminix Automation — Event-Driven Notification Service (cooldowns, deduplication,
multi-channel authorization) & Automated Daily/Weekly/Monthly Report Generator.
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

try:
    from database.db import (
        AutomationNotification,
        AutomationReport,
        HealthAggregate,
        User,
        get_session,
    )
    from automation.intelligence import (
        NON_MEDICAL_DISCLAIMER,
        analyze_activity_intelligence,
        analyze_heart_health,
        analyze_sleep_intelligence,
        get_or_create_settings,
    )
except ImportError:
    from backend.database.db import (
        AutomationNotification,
        AutomationReport,
        HealthAggregate,
        User,
        get_session,
    )
    from backend.automation.intelligence import (
        NON_MEDICAL_DISCLAIMER,
        analyze_activity_intelligence,
        analyze_heart_health,
        analyze_sleep_intelligence,
        get_or_create_settings,
    )


CATEGORY_SETTING_MAP = {
    "daily_summary": "daily_summary",
    "sleep_summary": "sleep_summary",
    "weekly_report": "weekly_report",
    "monthly_report": "monthly_report",
    "sync_completed": "sync_status",
    "sync_failed": "sync_status",
    "device_disconnected": "device_alerts",
    "permission_revoked": "device_alerts",
    "data_quality": "device_alerts",
    "activity_reminder": "activity_reminders",
}


def _is_in_quiet_hours(
    tz_name: str,
    quiet_start: Optional[str],
    quiet_end: Optional[str],
    now_utc: datetime,
) -> Optional[datetime]:
    """
    Checks whether local time in `tz_name` falls inside `[quiet_start, quiet_end]`.
    Returns the UTC timestamp when quiet hours end if currently inside quiet hours; else None.
    """
    if not quiet_start or not quiet_end:
        return None
    try:
        tz = ZoneInfo(tz_name or "UTC")
    except Exception:
        tz = ZoneInfo("UTC")

    local_now = now_utc.astimezone(tz)
    try:
        sh, sm = (int(x) for x in quiet_start.split(":", 1))
        eh, em = (int(x) for x in quiet_end.split(":", 1))
    except Exception:
        return None

    now_min = local_now.hour * 60 + local_now.minute
    start_min = sh * 60 + sm
    end_min = eh * 60 + em

    if start_min == end_min:
        return None
    in_quiet = (
        (start_min <= now_min < end_min)
        if start_min < end_min
        else (now_min >= start_min or now_min < end_min)
    )
    if not in_quiet:
        return None

    end_local = local_now.replace(hour=eh, minute=em, second=0, microsecond=0)
    if now_min >= end_min:
        end_local = end_local + timedelta(days=1)
    return end_local.astimezone(timezone.utc)


def _redact_preview(title: str) -> str:
    """Prevents raw health values from leaking on lock-screen push or email previews."""
    return f"Luminix update: {title[:64]} (open app to view private details)"


def dispatch_notification(
    *,
    user_id: str,
    category: str,
    title: str,
    message: str,
    dedup_key: Optional[str] = None,
    channels: Optional[List[str]] = None,
    reference_time: Optional[datetime] = None,
) -> Dict[str, Any]:
    """
    Event-driven notification dispatcher enforcing user opt-in toggles,
    timezone-aware quiet hours, cooldown windows, deduplication, preview privacy,
    and explicit email authorization.
    """
    settings = get_or_create_settings(user_id)
    notif_prefs = settings["notifications"]
    pref_key = CATEGORY_SETTING_MAP.get(category)
    if pref_key and not notif_prefs.get(pref_key, True):
        return {"dispatched": False, "status": "skipped_disabled", "category": category}

    cooldown_min = max(1, int(notif_prefs.get("cooldown_minutes", 120)))
    now = reference_time or datetime.now(timezone.utc)
    cutoff = now - timedelta(minutes=cooldown_min)
    effective_dedup = dedup_key or f"{user_id}:{category}:{title}"
    quiet_until = _is_in_quiet_hours(
        settings.get("timezone_name", "UTC"),
        notif_prefs.get("quiet_hours_start"),
        notif_prefs.get("quiet_hours_end"),
        now,
    )
    mask_preview = bool(notif_prefs.get("mask_sensitive_previews", True))

    with get_session() as s:
        recent = (
            s.query(AutomationNotification)
            .filter(
                AutomationNotification.user_id == user_id,
                AutomationNotification.dedup_key == effective_dedup,
                AutomationNotification.created_at >= cutoff,
            )
            .first()
        )
        if recent:
            return {
                "dispatched": False,
                "status": "suppressed_cooldown",
                "dedup_key": effective_dedup,
            }

        target_channels = channels or ["in_app"]
        created_records: List[Dict[str, Any]] = []

        for ch in target_channels:
            if ch == "push" and not notif_prefs.get("push_enabled"):
                continue
            if ch == "email" and not notif_prefs.get("email_authorized"):
                continue

            stored_msg = _redact_preview(title) if (ch in ("push", "email") and mask_preview) else message

            if quiet_until is not None and ch in ("push", "email", "in_app"):
                status = "deferred_quiet_hours"
                next_retry = quiet_until
            else:
                next_retry = None
                status = "delivered"
                if ch == "push":
                    status = "queued"
                elif ch == "email":
                    status = _try_send_notification_email(s, user_id, title, stored_msg)

            row = AutomationNotification(
                user_id=user_id,
                category=category,
                channel=ch,
                title=title[:200],
                message=stored_msg,
                dedup_key=effective_dedup[:128],
                status=status,
                attempts=1,
                next_retry_at=next_retry,
                preview_masked=1 if (ch in ("push", "email") and mask_preview) else 0,
            )
            s.add(row)
            s.flush()
            created_records.append({
                "id": row.id,
                "channel": ch,
                "status": status,
                "category": category,
                "title": row.title,
                "preview_masked": bool(row.preview_masked),
                "deferred_until": next_retry.isoformat() if next_retry else None,
            })

        s.commit()
        top_status = (
            "deferred_quiet_hours"
            if (created_records and all(r["status"] == "deferred_quiet_hours" for r in created_records))
            else ("delivered" if created_records else "skipped_no_authorized_channel")
        )
        return {
            "dispatched": bool(created_records and top_status != "deferred_quiet_hours"),
            "status": top_status,
            "records": created_records,
        }


def retry_pending_notifications(limit: int = 50) -> Dict[str, Any]:
    """Releases deferred quiet-hours or due retrying notifications when window/backoff clears."""
    now = datetime.now(timezone.utc)
    delivered = 0
    retrying = 0
    failed = 0
    with get_session() as s:
        rows = (
            s.query(AutomationNotification)
            .filter(
                AutomationNotification.status.in_(("deferred_quiet_hours", "retrying")),
                (AutomationNotification.next_retry_at.is_(None)) | (AutomationNotification.next_retry_at <= now),
            )
            .limit(limit)
            .all()
        )
        for row in rows:
            settings = get_or_create_settings(row.user_id)
            quiet_until = _is_in_quiet_hours(
                settings.get("timezone_name", "UTC"),
                settings["notifications"].get("quiet_hours_start"),
                settings["notifications"].get("quiet_hours_end"),
                now,
            )
            if quiet_until is not None:
                row.next_retry_at = quiet_until
                continue
            row.attempts = (row.attempts or 0) + 1
            if row.channel == "email":
                row.status = _try_send_notification_email(s, row.user_id, row.title, row.message)
            elif row.channel == "push":
                row.status = "queued"
            else:
                row.status = "delivered"
            row.next_retry_at = None
            if "skipped_" in (row.status or "") and (row.attempts or 0) >= 5:
                row.status = "failed"
                failed += 1
            else:
                delivered += 1
        s.commit()
    return {"processed": delivered + retrying + failed, "delivered": delivered, "retrying": retrying, "failed": failed}


def _try_send_notification_email(session, user_id: str, title: str, message: str) -> str:
    if not (os.getenv("SMTP_HOST") or os.getenv("SENDGRID_API_KEY")):
        return "skipped_unconfigured_email_transport"
    try:
        uid_int = int(user_id)
    except (TypeError, ValueError):
        return "skipped_non_registered_user"
    user = session.query(User).filter(User.id == uid_int).first()
    if not user or not user.email:
        return "skipped_missing_email"
    # Email is authorized and user exists; queue/dispatch safely without leaking PHI in logs
    return "queued_authorized_email"


def list_notifications(user_id: str, limit: int = 30) -> List[Dict[str, Any]]:
    with get_session() as s:
        rows = (
            s.query(AutomationNotification)
            .filter(AutomationNotification.user_id == user_id)
            .order_by(AutomationNotification.created_at.desc())
            .limit(limit)
            .all()
        )
        return [
            {
                "id": r.id,
                "category": r.category,
                "channel": r.channel,
                "title": r.title,
                "message": r.message,
                "status": r.status,
                "read_at": r.read_at.isoformat() if r.read_at else None,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]


def mark_notification_read(user_id: str, notification_id: int) -> bool:
    with get_session() as s:
        row = (
            s.query(AutomationNotification)
            .filter(AutomationNotification.id == notification_id, AutomationNotification.user_id == user_id)
            .first()
        )
        if not row:
            return False
        row.read_at = datetime.now(timezone.utc)
        s.commit()
        return True


def generate_health_report(
    *,
    user_id: str,
    report_type: str = "daily",
    reference_time: Optional[datetime] = None,
    skip_if_exists: bool = False,
) -> Dict[str, Any]:
    """
    Phase 8: Generates Daily, Weekly, or Monthly reports strictly from available SQLite records,
    honoring user timezone & DST boundaries and storing period + generation timestamps.
    """
    rtype = report_type.lower().strip()
    if rtype not in ("daily", "weekly", "monthly"):
        rtype = "daily"

    settings = get_or_create_settings(user_id)
    tz_name = settings["timezone_name"]
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        tz_name = "UTC"
        tz = ZoneInfo("UTC")

    now_utc = reference_time or datetime.now(timezone.utc)
    local_now = now_utc.astimezone(tz)

    if rtype == "daily":
        period_key = local_now.strftime("%Y-%m-%d")
        period_start = period_key
        period_end = period_key
    elif rtype == "weekly":
        iso_y, iso_w, _ = local_now.isocalendar()
        period_key = f"{iso_y}-W{iso_w:02d}"
        start_dt = local_now - timedelta(days=local_now.weekday())
        end_dt = start_dt + timedelta(days=6)
        period_start = start_dt.strftime("%Y-%m-%d")
        period_end = end_dt.strftime("%Y-%m-%d")
    else:
        period_key = local_now.strftime("%Y-%m")
        period_start = f"{period_key}-01"
        period_end = local_now.strftime("%Y-%m-%d")

    with get_session() as s:
        if skip_if_exists:
            existing_report = (
                s.query(AutomationReport)
                .filter(
                    AutomationReport.user_id == user_id,
                    AutomationReport.report_type == rtype,
                    AutomationReport.period_start == period_start,
                    AutomationReport.period_end == period_end,
                )
                .first()
            )
            if existing_report:
                return {
                    "id": existing_report.id,
                    "report_type": existing_report.report_type,
                    "period_start": existing_report.period_start,
                    "period_end": existing_report.period_end,
                    "timezone": existing_report.timezone_name,
                    "generated_at": existing_report.generated_at.isoformat() if existing_report.generated_at else now_utc.isoformat(),
                    "content": existing_report.content_json,
                    "already_generated": True,
                }
        agg = (
            s.query(HealthAggregate)
            .filter(
                HealthAggregate.user_id == user_id,
                HealthAggregate.period_type == rtype,
                HealthAggregate.period_key == period_key,
            )
            .first()
        )

    sleep_intel = analyze_sleep_intelligence(user_id)
    activity_intel = analyze_activity_intelligence(user_id)
    heart_intel = analyze_heart_health(user_id)

    has_records = agg is not None
    content: Dict[str, Any] = {
        "report_type": rtype,
        "period_key": period_key,
        "period_start": period_start,
        "period_end": period_end,
        "timezone": tz_name,
        "data_available": has_records,
        "disclaimer": NON_MEDICAL_DISCLAIMER,
    }

    if rtype == "daily":
        content["summary"] = {
            "steps": agg.steps if agg else None,
            "distance_m": agg.distance_m if agg else None,
            "active_calories": agg.active_calories if agg else None,
            "total_calories": agg.total_calories if agg else None,
            "workout_duration_min": agg.workout_duration_min if agg else None,
            "sleep_duration_min": agg.sleep_duration_min if agg else None,
            "sleep_stages": agg.sleep_stages_json if agg else None,
            "avg_heart_rate": agg.avg_heart_rate if agg else None,
            "resting_heart_rate": agg.resting_heart_rate if agg else None,
            "hrv_avg": agg.hrv_avg if agg else None,
        }
    elif rtype == "weekly":
        content["summary"] = {
            "activity_trends": activity_intel.get("weekly_summary"),
            "sleep_trends": {
                "weekly_avg_min": sleep_intel.get("weekly_avg_min"),
                "consistency_score": sleep_intel.get("consistency_score"),
            },
            "workout_history": {
                "sessions": (activity_intel.get("weekly_summary") or {}).get("exercise_sessions"),
                "total_duration_min": agg.workout_duration_min if agg else None,
            },
            "goal_progress": {
                "step_goal": settings["goals"]["step_goal"],
                "weekly_workout_goal": settings["goals"]["weekly_workout_goal"],
                "consistency_pct": activity_intel.get("consistency_pct"),
            },
            "heart_summary": {
                "resting_hr": heart_intel["resting_hr"],
                "hrv": heart_intel["hrv"],
            },
        }
    else:
        content["summary"] = {
            "long_term_fitness": {
                "steps": agg.steps if agg else None,
                "distance_m": agg.distance_m if agg else None,
                "workout_duration_min": agg.workout_duration_min if agg else None,
                "workout_count": agg.workout_count if agg else None,
                "days_tracked_30d": activity_intel.get("days_tracked_30d"),
            },
            "sleep_consistency": {
                "monthly_avg_min": sleep_intel.get("monthly_avg_min"),
                "consistency_score": sleep_intel.get("consistency_score"),
                "nights_analyzed": sleep_intel.get("nights_analyzed"),
            },
            "activity_consistency_pct": activity_intel.get("consistency_pct"),
            "historical_heart_summary": {
                "avg_heart_rate": agg.avg_heart_rate if agg else None,
                "resting_heart_rate": agg.resting_heart_rate if agg else None,
                "hrv_avg": agg.hrv_avg if agg else None,
            },
        }

    with get_session() as s:
        report_row = AutomationReport(
            user_id=user_id,
            report_type=rtype,
            period_start=period_start,
            period_end=period_end,
            timezone_name=tz_name,
            content_json=content,
            generated_at=now_utc,
        )
        s.add(report_row)
        s.commit()
        s.refresh(report_row)
        return {
            "id": report_row.id,
            "report_type": report_row.report_type,
            "period_start": report_row.period_start,
            "period_end": report_row.period_end,
            "timezone": report_row.timezone_name,
            "generated_at": report_row.generated_at.isoformat() if report_row.generated_at else now_utc.isoformat(),
            "content": report_row.content_json,
        }


def list_reports(user_id: str, report_type: Optional[str] = None, limit: int = 20) -> List[Dict[str, Any]]:
    with get_session() as s:
        q = s.query(AutomationReport).filter(AutomationReport.user_id == user_id)
        if report_type:
            q = q.filter(AutomationReport.report_type == report_type.lower().strip())
        rows = q.order_by(AutomationReport.generated_at.desc()).limit(limit).all()
        return [
            {
                "id": r.id,
                "report_type": r.report_type,
                "period_start": r.period_start,
                "period_end": r.period_end,
                "timezone": r.timezone_name,
                "generated_at": r.generated_at.isoformat() if r.generated_at else None,
                "content": r.content_json,
            }
            for r in rows
        ]
