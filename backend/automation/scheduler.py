"""
Luminix Automation — Persistent Job Queue, Background Scheduler, Maintenance,
Security Monitoring, Stale-Job Recovery, and Dead-Letter Handling.
"""

from __future__ import annotations

import asyncio
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from sqlalchemy import text

try:
    from database.db import (
        AutomationJob,
        AutomationNotification,
        AutomationReport,
        HealthSample,
        HealthSyncCursor,
        PasswordResetToken,
        SecurityLog,
        User,
        get_session,
        log_security_event,
    )
    from automation.sync_engine import (
        PERMANENT_ERROR_CATEGORIES,
        classify_error,
        get_provider_registry,
        recompute_aggregates,
    )
    from automation.intelligence import evaluate_luna_insights
    from automation.notifications_reports import dispatch_notification, generate_health_report
except ImportError:
    from backend.database.db import (
        AutomationJob,
        AutomationNotification,
        AutomationReport,
        HealthSample,
        HealthSyncCursor,
        PasswordResetToken,
        SecurityLog,
        User,
        get_session,
        log_security_event,
    )
    from backend.automation.sync_engine import (
        PERMANENT_ERROR_CATEGORIES,
        classify_error,
        get_provider_registry,
        recompute_aggregates,
    )
    from backend.automation.intelligence import evaluate_luna_insights
    from backend.automation.notifications_reports import dispatch_notification, generate_health_report


WORKER_ID = f"luminix-worker-{os.getpid()}-{uuid.uuid4().hex[:6]}"


def enqueue_job(
    *,
    job_type: str,
    user_id: str = "system",
    payload: Optional[Dict[str, Any]] = None,
    idempotency_key: Optional[str] = None,
    max_attempts: int = 5,
    scheduled_for: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Enqueues an idempotent background automation job in SQLite."""
    now = datetime.now(timezone.utc)
    sched = scheduled_for or now
    with get_session() as s:
        if idempotency_key:
            existing = (
                s.query(AutomationJob)
                .filter(AutomationJob.idempotency_key == idempotency_key)
                .first()
            )
            if existing:
                return _job_to_dict(existing)

        job = AutomationJob(
            job_type=job_type,
            user_id=str(user_id),
            idempotency_key=idempotency_key,
            status="pending",
            attempts=0,
            max_attempts=max(1, max_attempts),
            payload_json=payload or {},
            scheduled_for=sched,
            dead_lettered=0,
            created_at=now,
        )
        s.add(job)
        s.commit()
        s.refresh(job)
        return _job_to_dict(job)


def _job_to_dict(job: AutomationJob) -> Dict[str, Any]:
    return {
        "id": job.id,
        "job_type": job.job_type,
        "user_id": job.user_id,
        "idempotency_key": job.idempotency_key,
        "status": job.status,
        "attempts": job.attempts,
        "max_attempts": job.max_attempts,
        "error_category": job.error_category,
        "error_message": job.error_message,
        "dead_lettered": bool(job.dead_lettered),
        "scheduled_for": job.scheduled_for.isoformat() if job.scheduled_for else None,
        "started_at": job.started_at.isoformat() if job.started_at else None,
        "completed_at": job.completed_at.isoformat() if job.completed_at else None,
        "created_at": job.created_at.isoformat() if job.created_at else None,
        "result": job.result_json,
    }


def recover_stale_jobs(stale_after_seconds: int = 300) -> Dict[str, Any]:
    """Recovers jobs left in 'running' state after crash/restart."""
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(seconds=stale_after_seconds)
    recovered = 0
    dead_lettered = 0

    with get_session() as s:
        stale = (
            s.query(AutomationJob)
            .filter(AutomationJob.status == "running", AutomationJob.started_at <= cutoff)
            .all()
        )
        for job in stale:
            job.locked_by = None
            if (job.attempts or 0) >= (job.max_attempts or 5):
                job.status = "dead_letter"
                job.dead_lettered = 1
                job.error_category = "stale_lock_exhausted"
                job.error_message = "Job exceeded max attempts after worker interruption."
                dead_lettered += 1
            else:
                job.status = "retrying"
                job.scheduled_for = now
                job.error_category = "worker_restart_recovery"
                job.error_message = "Recovered interrupted job for retry."
                recovered += 1
        s.commit()
    return {"recovered": recovered, "dead_lettered": dead_lettered}


def check_expired_oauth_tokens() -> Dict[str, Any]:
    """Detects expired OAuth tokens on sync cursors, halts retries, and logs masked security events."""
    now = datetime.now(timezone.utc)
    expired_events = 0

    with get_session() as s:
        cursors = (
            s.query(HealthSyncCursor)
            .filter(
                HealthSyncCursor.token_expires_at.isnot(None),
                HealthSyncCursor.token_expires_at <= now,
                HealthSyncCursor.last_status != "action_required",
            )
            .all()
        )
        for c in cursors:
            c.last_status = "action_required"
            c.last_error_category = "auth_expired"
            c.last_error_message = f"OAuth token expired for {c.provider}; re-authentication required."
            c.next_retry_at = None
            c.updated_at = now
            expired_events += 1
            user_id = c.user_id
            provider = c.provider
        s.commit()

    if expired_events > 0:
        log_security_event(
            client_ip="127.0.0.1",
            event_type="oauth_token_expired",
            path="/automation/scheduler/token-monitor",
            method="SYSTEM",
            status_code=401,
            details=f"Detected {expired_events} expired wearable/provider OAuth token(s).",
        )
    return {"expired_tokens_flagged": expired_events}


def enforce_data_retention(
    *,
    retention_days: int = 90,
    temp_dir: Optional[Path] = None,
    temp_max_age_hours: int = 24,
) -> Dict[str, Any]:
    """Cleans expired reset tokens, stale completed jobs/notifications, and aged temp files."""
    now = datetime.now(timezone.utc)
    cutoff_jobs = now - timedelta(days=retention_days)
    cutoff_tokens = now - timedelta(hours=24)
    removed_files = 0

    with get_session() as s:
        deleted_tokens = (
            s.query(PasswordResetToken)
            .filter(PasswordResetToken.expires_at < cutoff_tokens)
            .delete()
        )
        deleted_jobs = (
            s.query(AutomationJob)
            .filter(AutomationJob.status == "completed", AutomationJob.completed_at < cutoff_jobs)
            .delete()
        )
        deleted_notifs = (
            s.query(AutomationNotification)
            .filter(AutomationNotification.created_at < cutoff_jobs)
            .delete()
        )
        s.commit()

    if temp_dir and temp_dir.exists():
        cutoff_epoch = time.time() - (temp_max_age_hours * 3600)
        for item in temp_dir.iterdir():
            if item.is_file() and item.stat().st_mtime < cutoff_epoch:
                try:
                    item.unlink()
                    removed_files += 1
                except OSError:
                    pass

    return {
        "expired_reset_tokens_removed": deleted_tokens,
        "aged_jobs_removed": deleted_jobs,
        "aged_notifications_removed": deleted_notifs,
        "temp_files_removed": removed_files,
    }


def run_database_maintenance() -> Dict[str, Any]:
    """Runs SQLite integrity quick_check and query planner optimization."""
    integrity = "unknown"
    with get_session() as s:
        try:
            row = s.execute(text("PRAGMA quick_check")).fetchone()
            integrity = row[0] if row else "ok"
            s.execute(text("PRAGMA optimize"))
            s.commit()
        except Exception as exc:
            integrity = f"error: {type(exc).__name__}"
    return {"sqlite_integrity": integrity, "checked_at": datetime.now(timezone.utc).isoformat()}


def run_security_monitoring_sweep(window_hours: int = 24) -> Dict[str, Any]:
    """
    Phase 10: Summarizes failed auth attempts, rate-limit trips, unauthorized access,
    permission revocations, token expirations, and DB integrity without logging raw PHI or secrets.
    """
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=window_hours)

    with get_session() as s:
        logs = (
            s.query(SecurityLog)
            .filter(SecurityLog.created_at >= cutoff)
            .all()
        )
        failed_auth = sum(1 for l in logs if "failure" in (l.event_type or "") or l.status_code == 401)
        rate_limits = sum(1 for l in logs if "rate_limit" in (l.event_type or "") or l.status_code == 429)
        waf_blocks = sum(1 for l in logs if l.status_code == 403)
        throttles = sum(1 for l in logs if "throttle" in (l.event_type or ""))

        revoked_perms = (
            s.query(HealthSyncCursor)
            .filter(HealthSyncCursor.permission_status == "revoked")
            .count()
        )
        expired_tokens = (
            s.query(HealthSyncCursor)
            .filter(HealthSyncCursor.last_error_category == "auth_expired")
            .count()
        )

    integrity = run_database_maintenance()
    alerts: List[str] = []
    if failed_auth >= 10:
        alerts.append(f"Elevated failed authentication volume ({failed_auth} events in {window_hours}h)")
    if rate_limits >= 15:
        alerts.append(f"High rate-limit trip count ({rate_limits} events in {window_hours}h)")
    if expired_tokens > 0:
        alerts.append(f"{expired_tokens} provider connection(s) require OAuth token renewal")
    if revoked_perms > 0:
        alerts.append(f"{revoked_perms} provider connection(s) have revoked health permissions")

    return {
        "window_hours": window_hours,
        "failed_auth_events": failed_auth,
        "rate_limit_events": rate_limits,
        "waf_or_unauthorized_blocks": waf_blocks,
        "account_throttles": throttles,
        "revoked_permission_connections": revoked_perms,
        "expired_oauth_connections": expired_tokens,
        "database_integrity": integrity["sqlite_integrity"],
        "alerts": alerts,
        "evaluated_at": now.isoformat(),
    }


def _retry_due_sync_cursors() -> Dict[str, Any]:
    """Checks sync cursors due for retry and flags missed syncs or stale retry queues."""
    now = datetime.now(timezone.utc)
    due_count = 0
    dead_lettered = 0
    with get_session() as s:
        cursors = (
            s.query(HealthSyncCursor)
            .filter(
                HealthSyncCursor.last_status == "retrying",
                HealthSyncCursor.next_retry_at.isnot(None),
                HealthSyncCursor.next_retry_at <= now,
            )
            .all()
        )
        for c in cursors:
            due_count += 1
            c.consecutive_failures = (c.consecutive_failures or 0) + 1
            if c.consecutive_failures >= 5:
                c.last_status = "dead_letter"
                c.next_retry_at = None
                dead_lettered += 1
            else:
                backoff = min(3600, 30 * (2 ** (c.consecutive_failures - 1)))
                c.next_retry_at = now + timedelta(seconds=backoff)
                c.last_attempt_at = now
        s.commit()
    return {"retried_cursors": due_count, "dead_lettered_cursors": dead_lettered}


def _default_job_handlers() -> Dict[str, Callable[[AutomationJob], Dict[str, Any]]]:
    def _handle_aggregates(job: AutomationJob) -> Dict[str, Any]:
        uid = (job.payload_json or {}).get("user_id") or job.user_id
        if uid == "system":
            return {"processed_users": 0}
        return recompute_aggregates(str(uid))

    def _handle_insights(job: AutomationJob) -> Dict[str, Any]:
        uid = (job.payload_json or {}).get("user_id") or job.user_id
        use_ai = bool((job.payload_json or {}).get("use_ai", True))
        res = evaluate_luna_insights(str(uid), use_ai=use_ai)
        for insight in res.get("new_insights", []):
            cat_map = {"sleep": "sleep_summary", "activity": "daily_summary", "sync": "sync_failed"}
            notif_cat = cat_map.get(insight["category"])
            if notif_cat:
                dispatch_notification(
                    user_id=str(uid),
                    category=notif_cat,
                    title=insight["title"],
                    message=insight["summary"],
                    dedup_key=f"insight:{uid}:{insight['id']}",
                )
        return {"new_insights": res.get("new_insights_count", 0)}

    def _handle_report(job: AutomationJob) -> Dict[str, Any]:
        uid = (job.payload_json or {}).get("user_id") or job.user_id
        rtype = (job.payload_json or {}).get("report_type", "daily")
        rep = generate_health_report(user_id=str(uid), report_type=rtype)
        if rtype == "weekly":
            dispatch_notification(
                user_id=str(uid),
                category="weekly_report",
                title="Weekly Health Report Ready",
                message=f"Your Luminix weekly summary for {rep['period_start']} to {rep['period_end']} is ready.",
                dedup_key=f"weekly_report:{uid}:{rep['period_start']}",
            )
        return {"report_id": rep["id"], "report_type": rtype}

    def _handle_maintenance(_job: AutomationJob) -> Dict[str, Any]:
        return run_maintenance_cycle()

    return {
        "process_health_aggregates": _handle_aggregates,
        "scheduled_ai_insights": _handle_insights,
        "generate_report": _handle_report,
        "maintenance_cycle": _handle_maintenance,
        "retry_failed_syncs": lambda _j: _retry_due_sync_cursors(),
        "check_expired_oauth_tokens": lambda _j: check_expired_oauth_tokens(),
        "enforce_data_retention": lambda _j: enforce_data_retention(),
        "security_monitoring_sweep": lambda _j: run_security_monitoring_sweep(),
    }


def run_pending_jobs(
    *,
    limit: int = 20,
    custom_handlers: Optional[Dict[str, Callable[[AutomationJob], Dict[str, Any]]]] = None,
) -> Dict[str, Any]:
    """
    Claims and executes due pending/retrying jobs with locking, exponential backoff,
    and dead-letter handling when max_attempts are exhausted.
    """
    now = datetime.now(timezone.utc)
    handlers = _default_job_handlers()
    if custom_handlers:
        handlers.update(custom_handlers)

    executed = 0
    succeeded = 0
    retrying = 0
    dead_lettered = 0

    with get_session() as s:
        due_jobs = (
            s.query(AutomationJob)
            .filter(
                AutomationJob.status.in_(("pending", "retrying")),
                AutomationJob.dead_lettered == 0,
                AutomationJob.scheduled_for <= now,
            )
            .order_by(AutomationJob.scheduled_for.asc(), AutomationJob.id.asc())
            .limit(limit)
            .all()
        )
        job_ids = [j.id for j in due_jobs]

    for jid in job_ids:
        with get_session() as s:
            job = s.query(AutomationJob).filter(AutomationJob.id == jid).first()
            if not job or job.status not in ("pending", "retrying"):
                continue
            job.status = "running"
            job.locked_by = WORKER_ID
            job.started_at = datetime.now(timezone.utc)
            job.attempts = (job.attempts or 0) + 1
            s.commit()

            executed += 1
            handler = handlers.get(job.job_type)
            if not handler:
                job.status = "dead_letter"
                job.dead_lettered = 1
                job.locked_by = None
                job.error_category = "unknown_job_type"
                job.error_message = f"No handler registered for {job.job_type}"
                s.commit()
                dead_lettered += 1
                continue

            try:
                result = handler(job)
                job.status = "completed"
                job.result_json = result
                job.completed_at = datetime.now(timezone.utc)
                job.locked_by = None
                job.error_category = None
                job.error_message = None
                s.commit()
                succeeded += 1
            except Exception as exc:
                err_cat = classify_error(exc)
                job.locked_by = None
                job.error_category = err_cat
                job.error_message = str(exc)[:500]

                if err_cat in PERMANENT_ERROR_CATEGORIES or (job.attempts or 0) >= (job.max_attempts or 5):
                    job.status = "dead_letter"
                    job.dead_lettered = 1
                    dead_lettered += 1
                else:
                    backoff_sec = min(3600, 30 * (2 ** ((job.attempts or 1) - 1)))
                    job.status = "retrying"
                    job.scheduled_for = datetime.now(timezone.utc) + timedelta(seconds=backoff_sec)
                    retrying += 1
                s.commit()

    return {
        "executed": executed,
        "succeeded": succeeded,
        "retrying": retrying,
        "dead_lettered": dead_lettered,
    }


def requeue_dead_letter_job(job_id: int) -> Optional[Dict[str, Any]]:
    """Admin action: resets a dead-lettered or failed job back to pending."""
    now = datetime.now(timezone.utc)
    with get_session() as s:
        job = s.query(AutomationJob).filter(AutomationJob.id == job_id).first()
        if not job:
            return None
        job.status = "pending"
        job.dead_lettered = 0
        job.attempts = 0
        job.locked_by = None
        job.scheduled_for = now
        job.error_category = None
        job.error_message = None
        s.commit()
        s.refresh(job)
        return _job_to_dict(job)


def run_maintenance_cycle(temp_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Runs one full backend maintenance, recovery, token check, and security sweep."""
    stale_res = recover_stale_jobs()
    token_res = check_expired_oauth_tokens()
    sync_retry_res = _retry_due_sync_cursors()
    retention_res = enforce_data_retention(temp_dir=temp_dir)
    security_res = run_security_monitoring_sweep()
    queue_res = run_pending_jobs(limit=20)
    return {
        "stale_recovery": stale_res,
        "token_monitor": token_res,
        "sync_retries": sync_retry_res,
        "retention": retention_res,
        "security_sweep": security_res,
        "queue_run": queue_res,
        "completed_at": datetime.now(timezone.utc).isoformat(),
    }


def get_control_center_snapshot(user_id: Optional[str] = None, is_admin: bool = False) -> Dict[str, Any]:
    """
    Returns Phase 12 Automation Control Center telemetry.
    - Admin mode: system-wide job states, provider readiness, AI report & notification counts,
      and security monitoring summary (never exposes raw other-user health samples).
    - User mode: strictly scoped to user_id's own sync cursors, jobs, reports, and notifications.
    """
    providers = get_provider_registry()
    with get_session() as s:
        job_q = s.query(AutomationJob)
        cursor_q = s.query(HealthSyncCursor)
        report_q = s.query(AutomationReport)
        notif_q = s.query(AutomationNotification)

        if not is_admin:
            uid = str(user_id or "default")
            job_q = job_q.filter(AutomationJob.user_id == uid)
            cursor_q = cursor_q.filter(HealthSyncCursor.user_id == uid)
            report_q = report_q.filter(AutomationReport.user_id == uid)
            notif_q = notif_q.filter(AutomationNotification.user_id == uid)

        jobs = job_q.order_by(AutomationJob.created_at.desc()).limit(100).all()
        cursors = cursor_q.order_by(HealthSyncCursor.updated_at.desc()).limit(100).all()
        reports_total = report_q.count()
        latest_report = report_q.order_by(AutomationReport.generated_at.desc()).first()
        notifs = notif_q.order_by(AutomationNotification.created_at.desc()).limit(100).all()

        running = [j for j in jobs if j.status == "running"]
        pending = [j for j in jobs if j.status in ("pending", "retrying")]
        completed = [j for j in jobs if j.status == "completed"]
        failed = [j for j in jobs if j.status in ("failed", "dead_letter") or j.dead_lettered]

        last_successful_sync = None
        sync_times = [c.last_sync_at for c in cursors if c.last_sync_at is not None]
        if sync_times:
            last_successful_sync = max(sync_times).isoformat()

        notif_stats = {
            "total": len(notifs),
            "delivered": sum(1 for n in notifs if n.status == "delivered"),
            "queued": sum(1 for n in notifs if n.status == "queued"),
            "suppressed_cooldown": sum(1 for n in notifs if n.status == "suppressed_cooldown"),
        }

        cursor_summaries = [
            {
                "provider": c.provider,
                "status": c.last_status,
                "permission_status": c.permission_status,
                "last_sync_at": c.last_sync_at.isoformat() if c.last_sync_at else None,
                "consecutive_failures": c.consecutive_failures,
                "next_retry_at": c.next_retry_at.isoformat() if c.next_retry_at else None,
                "error_category": c.last_error_category,
                "error_message": c.last_error_message,
            }
            for c in cursors
        ]

    payload: Dict[str, Any] = {
        "scope": "admin" if is_admin else "user",
        "scheduler_active": _scheduler.is_running,
        "last_successful_sync": last_successful_sync,
        "jobs": {
            "running": len(running),
            "pending": len(pending),
            "completed": len(completed),
            "failed": len(failed),
            "recent": [_job_to_dict(j) for j in jobs[:20]],
        },
        "providers": providers,
        "sync_connections": cursor_summaries,
        "reports": {
            "total_generated": reports_total,
            "latest_generated_at": latest_report.generated_at.isoformat() if latest_report and latest_report.generated_at else None,
            "latest_type": latest_report.report_type if latest_report else None,
        },
        "notifications": notif_stats,
        "background_health": {
            "worker_id": WORKER_ID,
            "scheduler_running": _scheduler.is_running,
            "last_maintenance_at": _scheduler.last_maintenance_at,
        },
    }
    if is_admin:
        payload["security_monitor"] = run_security_monitoring_sweep()
    return payload


class AutomationScheduler:
    """Lightweight asyncio background supervisor for Luminix periodic maintenance."""

    def __init__(self, interval_seconds: float = 300.0):
        self.interval_seconds = interval_seconds
        self._task: Optional[asyncio.Task] = None
        self._stop_event: Optional[asyncio.Event] = None
        self.is_running: bool = False
        self.last_maintenance_at: Optional[str] = None

    async def start(self, temp_dir: Optional[Path] = None) -> None:
        if os.getenv("LUMINIX_DISABLE_SCHEDULER") == "1" or self.is_running:
            return
        self._stop_event = asyncio.Event()
        self.is_running = True
        recover_stale_jobs()
        self._task = asyncio.create_task(self._loop(temp_dir))

    async def stop(self) -> None:
        self.is_running = False
        if self._stop_event:
            self._stop_event.set()
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def _loop(self, temp_dir: Optional[Path]) -> None:
        while self._stop_event and not self._stop_event.is_set():
            try:
                await asyncio.to_thread(run_maintenance_cycle, temp_dir)
                self.last_maintenance_at = datetime.now(timezone.utc).isoformat()
            except Exception:
                pass
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=self.interval_seconds)
            except asyncio.TimeoutError:
                continue


_scheduler = AutomationScheduler()


def get_scheduler() -> AutomationScheduler:
    return _scheduler
