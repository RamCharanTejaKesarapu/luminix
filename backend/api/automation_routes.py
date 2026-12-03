"""
Luminix Automation API Router — Synchronization, Goals, Intelligence Insights,
Reports, Notifications, and RBAC-Protected Automation Control Center.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

try:
    from api.auth_routes import get_current_user, get_optional_user
    from api.health_routes import _resolve_authorized_user_id
    from automation.intelligence import (
        analyze_activity_intelligence,
        analyze_heart_health,
        analyze_sleep_intelligence,
        evaluate_luna_insights,
        get_or_create_settings,
        list_user_insights,
        update_user_settings,
    )
    from automation.notifications_reports import (
        dispatch_notification,
        generate_health_report,
        list_notifications,
        list_reports,
        mark_notification_read,
        retry_pending_notifications,
    )
    from automation.scheduler import (
        cancel_automation_job,
        create_and_verify_database_backup,
        enqueue_job,
        get_control_center_snapshot,
        requeue_dead_letter_job,
        run_database_maintenance,
        run_maintenance_cycle,
        run_pending_jobs,
        run_security_monitoring_sweep,
    )
    from automation.sync_engine import (
        get_provider_registry,
        parse_iso_utc,
        process_sync_batch,
        record_sync_failure,
    )
    from database.db import HealthSyncCursor, get_session
except ImportError:
    from backend.api.auth_routes import get_current_user, get_optional_user
    from backend.api.health_routes import _resolve_authorized_user_id
    from backend.automation.intelligence import (
        analyze_activity_intelligence,
        analyze_heart_health,
        analyze_sleep_intelligence,
        evaluate_luna_insights,
        get_or_create_settings,
        list_user_insights,
        update_user_settings,
    )
    from backend.automation.notifications_reports import (
        dispatch_notification,
        generate_health_report,
        list_notifications,
        list_reports,
        mark_notification_read,
        retry_pending_notifications,
    )
    from backend.automation.scheduler import (
        cancel_automation_job,
        create_and_verify_database_backup,
        enqueue_job,
        get_control_center_snapshot,
        requeue_dead_letter_job,
        run_database_maintenance,
        run_maintenance_cycle,
        run_pending_jobs,
        run_security_monitoring_sweep,
    )
    from backend.automation.sync_engine import (
        get_provider_registry,
        parse_iso_utc,
        process_sync_batch,
        record_sync_failure,
    )
    from backend.database.db import HealthSyncCursor, get_session


router = APIRouter(prefix="/api/v1/automation", tags=["automation"])


def require_admin(current_user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
    """Enforces RBAC for administrative Automation Control Center endpoints."""
    if (current_user.get("role") or "user").lower() != "admin":
        raise HTTPException(
            status_code=403,
            detail="Administrator role required for Automation Control Center operations.",
        )
    return current_user


class ProviderSyncRequest(BaseModel):
    userId: Optional[str] = "default"
    samples: Optional[List[Dict[str, Any]]] = []
    deleted_ids: Optional[List[str]] = []
    cursor_token: Optional[str] = None
    permission_status: Optional[str] = None
    token_expires_at: Optional[str] = None
    simulate_error: Optional[str] = None
    use_ai: bool = True


class AutomationSettingsUpdateRequest(BaseModel):
    user_id: Optional[str] = "default"
    timezone_name: Optional[str] = Field(None, max_length=64)
    step_goal: Optional[int] = Field(None, ge=500, le=100000)
    active_calories_goal: Optional[float] = Field(None, ge=50, le=15000)
    sleep_goal_hours: Optional[float] = Field(None, ge=3.0, le=16.0)
    weekly_workout_goal: Optional[int] = Field(None, ge=1, le=28)
    workout_minutes_goal: Optional[int] = Field(None, ge=15, le=2000)
    notify_daily_summary: Optional[bool] = None
    notify_sleep_summary: Optional[bool] = None
    notify_weekly_report: Optional[bool] = None
    notify_monthly_report: Optional[bool] = None
    notify_sync_status: Optional[bool] = None
    notify_device_alerts: Optional[bool] = None
    notify_activity_reminders: Optional[bool] = None
    email_authorized: Optional[bool] = None
    push_enabled: Optional[bool] = None
    push_token: Optional[str] = Field(None, max_length=512)
    quiet_hours_start: Optional[str] = Field(None, max_length=8)
    quiet_hours_end: Optional[str] = Field(None, max_length=8)
    insights_enabled: Optional[bool] = None
    mask_sensitive_previews: Optional[bool] = None
    cooldown_minutes: Optional[int] = Field(None, ge=1, le=1440)


class ReportGenerateRequest(BaseModel):
    user_id: Optional[str] = "default"
    report_type: str = Field("daily", pattern="^(daily|weekly|monthly)$")


@router.get("/status")
def get_user_automation_status(
    user_id: str = Query("default"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Returns automation status, sync cursors, and jobs strictly scoped to the requesting user."""
    effective_uid = _resolve_authorized_user_id(user_id, current_user)
    return get_control_center_snapshot(user_id=effective_uid, is_admin=False)


@router.get("/providers/oauth-status")
def get_providers_oauth_status(
    user_id: str = Query("default"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Returns supported providers, real credential configuration, and user sync cursor/token status."""
    effective_uid = _resolve_authorized_user_id(user_id, current_user)
    registry = get_provider_registry()
    with get_session() as s:
        cursors = s.query(HealthSyncCursor).filter(HealthSyncCursor.user_id == effective_uid).all()
        cursor_map = {
            c.provider: {
                "status": c.last_status,
                "permission_status": c.permission_status,
                "cursor_token": c.cursor_token,
                "last_sync_at": c.last_sync_at.isoformat() if c.last_sync_at else None,
                "token_expires_at": c.token_expires_at.isoformat() if c.token_expires_at else None,
                "consecutive_failures": c.consecutive_failures,
                "next_retry_at": c.next_retry_at.isoformat() if c.next_retry_at else None,
                "last_error_category": c.last_error_category,
            }
            for c in cursors
        }
    return {"user_id": effective_uid, "providers": registry, "connections": cursor_map}


@router.post("/sync/{provider}")
def sync_provider_records(
    provider: str,
    payload: ProviderSyncRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """
    Runs incremental synchronization for a supported provider (HealthKit, Health Connect,
    Fitbit, Garmin, BLE), updates aggregates, evaluates insights, and handles failures safely.
    """
    prov = provider.lower().strip()
    registry = get_provider_registry()
    if prov not in registry:
        raise HTTPException(status_code=400, detail=f"Unsupported provider: {prov}")

    effective_uid = _resolve_authorized_user_id(payload.userId, current_user)

    if payload.simulate_error:
        failure = record_sync_failure(
            user_id=effective_uid,
            provider=prov,
            error_message=payload.simulate_error,
        )
        dispatch_notification(
            user_id=effective_uid,
            category="permission_revoked" if failure["error_category"] == "permission_revoked" else "sync_failed",
            title=f"Sync issue with {registry[prov]['name']}",
            message=f"Sync paused ({failure['error_category']}). Pending cursor preserved.",
            dedup_key=f"sync_err:{effective_uid}:{prov}:{failure['error_category']}",
        )
        return {"success": False, **failure}

    if prov in ("fitbit", "garmin") and not registry[prov]["configured"] and not payload.samples:
        failure = record_sync_failure(
            user_id=effective_uid,
            provider=prov,
            error_message=f"{prov} API credentials not configured in environment.",
        )
        return {
            "success": False,
            "external_requirements": registry[prov]["external_requirements"],
            **failure,
        }

    token_exp = parse_iso_utc(payload.token_expires_at) if payload.token_expires_at else None
    result = process_sync_batch(
        user_id=effective_uid,
        provider=prov,
        samples=payload.samples or [],
        deleted_ids=payload.deleted_ids or [],
        cursor_token=payload.cursor_token,
        permission_status=payload.permission_status,
        token_expires_at=token_exp,
    )

    if result.get("success"):
        intel = evaluate_luna_insights(effective_uid, use_ai=payload.use_ai)
        if result["inserted"] > 0 or result["updated"] > 0 or result["deleted"] > 0:
            dispatch_notification(
                user_id=effective_uid,
                category="sync_completed",
                title=f"{registry[prov]['name']} synced",
                message=(
                    f"Processed {result['inserted']} new, {result['updated']} updated, "
                    f"and {result['deleted']} removed records."
                ),
                dedup_key=f"sync_ok:{effective_uid}:{prov}:{datetime.now(timezone.utc).strftime('%Y-%m-%dT%H')}",
            )
        result["insights_generated"] = intel.get("new_insights_count", 0)
    else:
        cat = "permission_revoked" if result.get("error_category") == "permission_revoked" else "sync_failed"
        dispatch_notification(
            user_id=effective_uid,
            category=cat,
            title=f"Action required for {registry[prov]['name']}",
            message=f"Synchronization paused ({result.get('error_category')}). Please re-authorize.",
            dedup_key=f"sync_action:{effective_uid}:{prov}:{result.get('error_category')}",
        )

    return result


@router.get("/goals")
def get_automation_goals(
    user_id: str = Query("default"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    effective_uid = _resolve_authorized_user_id(user_id, current_user)
    return get_or_create_settings(effective_uid)


@router.put("/goals")
def update_automation_goals(
    req: AutomationSettingsUpdateRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    effective_uid = _resolve_authorized_user_id(req.user_id, current_user)
    updates = {k: v for k, v in req.model_dump().items() if k != "user_id" and v is not None}
    return update_user_settings(effective_uid, updates)


@router.get("/insights")
def get_health_insights(
    user_id: str = Query("default"),
    limit: int = Query(25, ge=1, le=100),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    effective_uid = _resolve_authorized_user_id(user_id, current_user)
    return {
        "user_id": effective_uid,
        "sleep": analyze_sleep_intelligence(effective_uid),
        "activity": analyze_activity_intelligence(effective_uid),
        "heart": analyze_heart_health(effective_uid),
        "insights": list_user_insights(effective_uid, limit=limit),
    }


@router.post("/insights/evaluate")
def trigger_insight_evaluation(
    user_id: str = Query("default"),
    use_ai: bool = Query(True),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    effective_uid = _resolve_authorized_user_id(user_id, current_user)
    return evaluate_luna_insights(effective_uid, use_ai=use_ai)


@router.get("/reports")
def get_automation_reports(
    user_id: str = Query("default"),
    report_type: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=50),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    effective_uid = _resolve_authorized_user_id(user_id, current_user)
    return {
        "user_id": effective_uid,
        "reports": list_reports(effective_uid, report_type=report_type, limit=limit),
    }


@router.post("/reports/generate")
def create_automation_report(
    req: ReportGenerateRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    effective_uid = _resolve_authorized_user_id(req.user_id, current_user)
    report = generate_health_report(user_id=effective_uid, report_type=req.report_type)
    if req.report_type in ("weekly", "monthly"):
        dispatch_notification(
            user_id=effective_uid,
            category=f"{req.report_type}_report",
            title=f"{req.report_type.capitalize()} Health Report Generated",
            message=f"{req.report_type.capitalize()} report ({report['period_start']} to {report['period_end']}) is ready.",
            dedup_key=f"{req.report_type}_report:{effective_uid}:{report['period_start']}",
        )
    return report


@router.get("/notifications")
def get_user_notifications(
    user_id: str = Query("default"),
    limit: int = Query(30, ge=1, le=100),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    effective_uid = _resolve_authorized_user_id(user_id, current_user)
    return {
        "user_id": effective_uid,
        "notifications": list_notifications(effective_uid, limit=limit),
    }


@router.post("/notifications/{notification_id}/read")
def ack_user_notification(
    notification_id: int,
    user_id: str = Query("default"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    effective_uid = _resolve_authorized_user_id(user_id, current_user)
    ok = mark_notification_read(effective_uid, notification_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {"status": "read", "id": notification_id}


# ── Admin-Only Automation Control Center (RBAC Enforced) ──────────────────────

@router.get("/admin/control-center")
def admin_control_center(
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Administrative Automation Control Center view (system-wide health without exposing PHI)."""
    return get_control_center_snapshot(is_admin=True)


@router.post("/admin/jobs/run-maintenance")
def admin_run_maintenance(
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Triggers an immediate maintenance, token-expiry, security sweep, and pending-job pass."""
    return run_maintenance_cycle()


@router.post("/admin/jobs/{job_id}/retry")
def admin_retry_job(
    job_id: int,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Requeues a dead-lettered or failed job and runs pending jobs."""
    job = requeue_dead_letter_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Automation job not found")
    run_res = run_pending_jobs(limit=10)
    return {"requeued": job, "queue_run": run_res}


@router.post("/admin/jobs/{job_id}/cancel")
def admin_cancel_job(
    job_id: int,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Safely cancels a pending or retrying automation job."""
    res = cancel_automation_job(job_id)
    if not res.get("found"):
        raise HTTPException(status_code=404, detail="Automation job not found")
    return res


@router.post("/admin/database/backup")
def admin_trigger_backup(
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Runs an online SQLite backup and temporary restore integrity verification."""
    return create_and_verify_database_backup()


@router.get("/admin/database/health")
def admin_database_health(
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Returns live SQLite connectivity, integrity check, table count, and storage size."""
    snap = get_control_center_snapshot(is_admin=True)
    return snap.get("database") or run_database_maintenance()


@router.post("/admin/notifications/retry")
def admin_retry_notifications(
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Releases notifications deferred by quiet hours or scheduled for retry."""
    return retry_pending_notifications(limit=50)


@router.get("/admin/security-monitor")
def admin_security_monitor(
    window_hours: int = Query(24, ge=1, le=168),
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Returns Phase 10 automated security monitoring metrics (redacted, zero PHI)."""
    return run_security_monitoring_sweep(window_hours=window_hours)
