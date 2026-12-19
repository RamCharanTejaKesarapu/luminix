"""
Luminix Automation — Persistent Job Queue, Background Scheduler, Maintenance,
Security Monitoring, Stale-Job Recovery, and Dead-Letter Handling.
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import sqlite3
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import func, text

try:
    from database.db import (
        AutomationExecution,
        AutomationInsight,
        AutomationJob,
        AutomationNotification,
        AutomationReport,
        DatabaseBackupRecord,
        HealthAuditEvent,
        HealthOAuthToken,
        HealthSample,
        HealthSyncBatch,
        HealthSyncCursor,
        HealthSyncError,
        PasswordResetToken,
        SecurityLog,
        User,
        UserAutomationSettings,
        get_active_db_path,
        get_session,
        log_security_event,
    )
    from automation.sync_engine import (
        PERMANENT_ERROR_CATEGORIES,
        classify_error,
        get_provider_registry,
        recompute_aggregates,
    )
    from automation.intelligence import evaluate_luna_insights, get_or_create_settings
    from automation.notifications_reports import (
        dispatch_notification,
        generate_health_report,
        retry_pending_notifications,
    )
except ImportError:
    from backend.database.db import (
        AutomationExecution,
        AutomationInsight,
        AutomationJob,
        AutomationNotification,
        AutomationReport,
        DatabaseBackupRecord,
        HealthAuditEvent,
        HealthOAuthToken,
        HealthSample,
        HealthSyncBatch,
        HealthSyncCursor,
        HealthSyncError,
        PasswordResetToken,
        SecurityLog,
        User,
        UserAutomationSettings,
        get_active_db_path,
        get_session,
        log_security_event,
    )
    from backend.automation.sync_engine import (
        PERMANENT_ERROR_CATEGORIES,
        classify_error,
        get_provider_registry,
        recompute_aggregates,
    )
    from backend.automation.intelligence import evaluate_luna_insights, get_or_create_settings
    from backend.automation.notifications_reports import (
        dispatch_notification,
        generate_health_report,
        retry_pending_notifications,
    )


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
    """Runs SQLite integrity quick_check, query planner optimization, and table stats."""
    integrity = "unknown"
    db_connected = False
    tables_count = 0
    db_path = get_active_db_path()
    storage_bytes = 0
    if db_path and Path(db_path).exists():
        try:
            storage_bytes = int(Path(db_path).stat().st_size)
        except OSError:
            storage_bytes = 0
    with get_session() as s:
        try:
            row = s.execute(text("PRAGMA quick_check")).fetchone()
            integrity = row[0] if row else "ok"
            tables_count = int(
                s.execute(text("SELECT COUNT(*) FROM sqlite_master WHERE type='table'")).scalar() or 0
            )
            s.execute(text("PRAGMA optimize"))
            s.commit()
            db_connected = (integrity == "ok")
        except Exception as exc:
            integrity = f"error: {type(exc).__name__}"
    return {
        "connected": db_connected,
        "sqlite_integrity": integrity,
        "storage_bytes": storage_bytes,
        "tables_count": tables_count,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }


def create_and_verify_database_backup(backup_dir: Optional[Path] = None, keep_latest: int = 5) -> Dict[str, Any]:
    """
    Performs an online SQLite backup (`sqlite3.Connection.backup`), computes SHA-256,
    and executes a real restore-integrity check (`PRAGMA integrity_check` + table count)
    on the backup copy before recording verification in `database_backups`.
    """
    src_path = get_active_db_path()
    if not src_path or not Path(src_path).exists():
        return {"status": "skipped_no_file_db", "integrity_status": "skipped", "restore_tested": False}

    target_dir = Path(backup_dir) if backup_dir else (Path(src_path).parent / "backups")
    target_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dest_path = target_dir / f"luminix_backup_{ts}_{uuid.uuid4().hex[:6]}.sqlite"

    src_conn = sqlite3.connect(str(src_path))
    dst_conn = sqlite3.connect(str(dest_path))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    h = hashlib.sha256()
    with open(dest_path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    checksum = h.hexdigest()
    size_bytes = int(dest_path.stat().st_size)

    restore_ok = False
    integrity = "failed"
    tables_verified = 0
    verify_conn = sqlite3.connect(str(dest_path))
    try:
        chk = verify_conn.execute("PRAGMA integrity_check").fetchone()
        integrity = "verified" if (chk and chk[0] == "ok") else f"corrupt: {chk}"
        tbl_row = verify_conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table'").fetchone()
        tables_verified = int(tbl_row[0]) if tbl_row else 0
        restore_ok = (integrity == "verified" and tables_verified > 0)
    finally:
        verify_conn.close()

    with get_session() as s:
        rec = DatabaseBackupRecord(
            backup_path=str(dest_path),
            sha256_checksum=checksum,
            size_bytes=size_bytes,
            integrity_status=integrity,
            restore_tested=1 if restore_ok else 0,
            tables_verified=tables_verified,
            created_at=datetime.now(timezone.utc),
        )
        s.add(rec)
        s.commit()
        s.refresh(rec)

    # Prune older backup files beyond keep_latest
    backups = sorted(target_dir.glob("luminix_backup_*.sqlite"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in backups[max(1, keep_latest):]:
        try:
            stale.unlink()
        except OSError:
            pass

    return {
        "id": rec.id,
        "backup_path": str(dest_path),
        "sha256_checksum": checksum,
        "size_bytes": size_bytes,
        "integrity_status": integrity,
        "restore_tested": restore_ok,
        "tables_verified": tables_verified,
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
    }


def schedule_recurring_user_automations(reference_time: Optional[datetime] = None) -> Dict[str, Any]:
    """
    Enqueues timezone-aware daily, weekly, and monthly report jobs idempotently
    for active users without generating duplicate jobs for the same period.
    """
    now_utc = reference_time or datetime.now(timezone.utc)
    scheduled_counts = {"daily": 0, "weekly": 0, "monthly": 0}
    with get_session() as s:
        settings_rows = s.query(UserAutomationSettings).limit(500).all()
        user_ids = [r.user_id for r in settings_rows]

    for uid in user_ids:
        cfg = get_or_create_settings(uid)
        tz_name = cfg.get("timezone_name") or "UTC"
        try:
            tz = ZoneInfo(tz_name)
        except Exception:
            tz = ZoneInfo("UTC")
        local_now = now_utc.astimezone(tz)
        prefs = cfg.get("notifications", {})

        if prefs.get("daily_summary", True):
            day_key = local_now.strftime("%Y-%m-%d")
            enqueue_job(
                job_type="generate_report",
                user_id=uid,
                payload={"user_id": uid, "report_type": "daily", "skip_if_exists": True},
                idempotency_key=f"sched:daily:{uid}:{day_key}",
            )
            scheduled_counts["daily"] += 1

        if prefs.get("weekly_report", True) and local_now.weekday() == 0:
            iso_y, iso_w, _ = local_now.isocalendar()
            enqueue_job(
                job_type="generate_report",
                user_id=uid,
                payload={"user_id": uid, "report_type": "weekly", "skip_if_exists": True},
                idempotency_key=f"sched:weekly:{uid}:{iso_y}-W{iso_w:02d}",
            )
            scheduled_counts["weekly"] += 1

        if prefs.get("monthly_report", True) and local_now.day == 1:
            mon_key = local_now.strftime("%Y-%m")
            enqueue_job(
                job_type="generate_report",
                user_id=uid,
                payload={"user_id": uid, "report_type": "monthly", "skip_if_exists": True},
                idempotency_key=f"sched:monthly:{uid}:{mon_key}",
            )
            scheduled_counts["monthly"] += 1

    return {"scheduled": scheduled_counts, "evaluated_users": len(user_ids)}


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
        failed_batches = (
            s.query(HealthSyncBatch)
            .filter(HealthSyncBatch.status == "failed", HealthSyncBatch.created_at >= cutoff)
            .count()
        )
        sync_error_rows = (
            s.query(HealthSyncError)
            .filter(HealthSyncError.created_at >= cutoff)
            .count()
        )
        export_events = (
            s.query(HealthAuditEvent)
            .filter(HealthAuditEvent.event_type.in_(["export", "data_exported"]), HealthAuditEvent.created_at >= cutoff)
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
    if failed_batches > 0:
        alerts.append(f"{failed_batches} failed data-transfer batch(es) detected in the last {window_hours}h")
    if export_events >= 10:
        alerts.append(f"Unusual export frequency detected ({export_events} data exports in {window_hours}h)")

    return {
        "window_hours": window_hours,
        "failed_auth_events": failed_auth,
        "rate_limit_events": rate_limits,
        "waf_or_unauthorized_blocks": waf_blocks,
        "account_throttles": throttles,
        "revoked_permission_connections": revoked_perms,
        "expired_oauth_connections": expired_tokens,
        "failed_transfer_batches": failed_batches,
        "sync_error_records": sync_error_rows,
        "data_export_events": export_events,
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
        return {
            "new_insights": res.get("new_insights_count", 0),
            "duplicates_prevented": res.get("duplicates_prevented", 0),
            "ai_mode": res.get("ai_mode"),
        }

    def _handle_report(job: AutomationJob) -> Dict[str, Any]:
        uid = (job.payload_json or {}).get("user_id") or job.user_id
        rtype = (job.payload_json or {}).get("report_type", "daily")
        skip_dup = bool((job.payload_json or {}).get("skip_if_exists", False))
        rep = generate_health_report(user_id=str(uid), report_type=rtype, skip_if_exists=skip_dup)
        if not rep.get("already_generated") and rtype in ("weekly", "monthly"):
            dispatch_notification(
                user_id=str(uid),
                category=f"{rtype}_report",
                title=f"{rtype.capitalize()} Health Report Ready",
                message=f"Your Luminix {rtype} summary for {rep['period_start']} to {rep['period_end']} is ready.",
                dedup_key=f"{rtype}_report:{uid}:{rep['period_start']}",
            )
        return {"report_id": rep["id"], "report_type": rtype, "already_generated": bool(rep.get("already_generated"))}

    def _handle_maintenance(_job: AutomationJob) -> Dict[str, Any]:
        return run_maintenance_cycle()

    return {
        "process_health_aggregates": _handle_aggregates,
        "scheduled_ai_insights": _handle_insights,
        "ai_insights": _handle_insights,
        "generate_report": _handle_report,
        "maintenance_cycle": _handle_maintenance,
        "retry_failed_syncs": lambda _j: _retry_due_sync_cursors(),
        "check_expired_oauth_tokens": lambda _j: check_expired_oauth_tokens(),
        "enforce_data_retention": lambda _j: enforce_data_retention(),
        "security_monitoring_sweep": lambda _j: run_security_monitoring_sweep(),
        "database_backup": lambda _j: create_and_verify_database_backup(),
    }


def _record_execution(
    session,
    *,
    job: AutomationJob,
    started_at: datetime,
    status: str,
    error_category: Optional[str] = None,
    error_message: Optional[str] = None,
) -> None:
    finished_at = datetime.now(timezone.utc)
    dur_ms = round(max(0.0, (finished_at - started_at).total_seconds() * 1000.0), 2)
    session.add(
        AutomationExecution(
            job_id=job.id,
            job_type=job.job_type,
            user_id=job.user_id,
            worker_id=WORKER_ID,
            attempt_number=int(job.attempts or 1),
            status=status,
            duration_ms=dur_ms,
            error_category=error_category,
            error_message=error_message[:500] if error_message else None,
            started_at=started_at,
            finished_at=finished_at,
        )
    )


def run_pending_jobs(
    *,
    limit: int = 20,
    custom_handlers: Optional[Dict[str, Callable[[AutomationJob], Dict[str, Any]]]] = None,
) -> Dict[str, Any]:
    """
    Claims and executes due pending/retrying jobs with locking, exponential backoff,
    execution history logging, and dead-letter handling when max_attempts are exhausted.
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
            started_ts = datetime.now(timezone.utc)
            job.status = "running"
            job.locked_by = WORKER_ID
            job.started_at = started_ts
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
                _record_execution(
                    s,
                    job=job,
                    started_at=started_ts,
                    status="dead_letter",
                    error_category="unknown_job_type",
                    error_message=job.error_message,
                )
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
                _record_execution(s, job=job, started_at=started_ts, status="completed")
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
                    exec_status = "dead_letter"
                    dead_lettered += 1
                else:
                    backoff_sec = min(3600, 30 * (2 ** ((job.attempts or 1) - 1)))
                    job.status = "retrying"
                    job.scheduled_for = datetime.now(timezone.utc) + timedelta(seconds=backoff_sec)
                    exec_status = "retrying"
                    retrying += 1
                _record_execution(
                    s,
                    job=job,
                    started_at=started_ts,
                    status=exec_status,
                    error_category=err_cat,
                    error_message=job.error_message,
                )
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


def cancel_automation_job(job_id: int) -> Dict[str, Any]:
    """Safely cancels a queued or retrying background job (refuses running/completed)."""
    now = datetime.now(timezone.utc)
    with get_session() as s:
        job = s.query(AutomationJob).filter(AutomationJob.id == job_id).first()
        if not job:
            return {"found": False, "cancelled": False, "detail": "Job not found"}
        if job.status in ("completed", "running", "cancelled"):
            return {
                "found": True,
                "cancelled": False,
                "status": job.status,
                "detail": f"Cannot cancel job in '{job.status}' state",
            }
        job.status = "cancelled"
        job.locked_by = None
        job.completed_at = now
        job.error_message = "Cancelled by administrator"
        _record_execution(
            s,
            job=job,
            started_at=now,
            status="cancelled",
            error_message="Cancelled by administrator",
        )
        s.commit()
        s.refresh(job)
        return {"found": True, "cancelled": True, "job": _job_to_dict(job)}


def run_maintenance_cycle(temp_dir: Optional[Path] = None, include_backup: bool = False) -> Dict[str, Any]:
    """Runs one full backend maintenance, recovery, token check, notification retry, and security sweep."""
    stale_res = recover_stale_jobs()
    token_res = check_expired_oauth_tokens()
    sync_retry_res = _retry_due_sync_cursors()
    notif_retry_res = retry_pending_notifications(limit=50)
    sched_res = schedule_recurring_user_automations()
    retention_res = enforce_data_retention(temp_dir=temp_dir)
    security_res = run_security_monitoring_sweep()
    queue_res = run_pending_jobs(limit=20)
    backup_res = create_and_verify_database_backup() if include_backup else None
    return {
        "stale_recovery": stale_res,
        "token_monitor": token_res,
        "sync_retries": sync_retry_res,
        "notification_retries": notif_retry_res,
        "recurring_scheduled": sched_res,
        "retention": retention_res,
        "security_sweep": security_res,
        "queue_run": queue_res,
        "backup": backup_res,
        "completed_at": datetime.now(timezone.utc).isoformat(),
    }


def _compute_provider_diagnostics(
    *,
    providers_reg: Dict[str, Any],
    cursors: List[HealthSyncCursor],
    sync_errors: List[HealthSyncError],
) -> List[Dict[str, Any]]:
    """
    Computes genuine per-provider operational & authorization status without
    hardcoding green indicators.
    """
    try:
        from health_bridge.adapters import provider_registry as hb_registry
    except ImportError:
        from backend.health_bridge.adapters import provider_registry as hb_registry

    alias_to_key = {
        "android_health_connect": "health_connect",
        "health_connect": "health_connect",
        "apple_healthkit": "healthkit",
        "healthkit": "healthkit",
        "fitbit": "fitbit",
        "garmin": "garmin",
    }
    diagnostics: List[Dict[str, Any]] = []
    for key in ("health_connect", "healthkit", "fitbit", "garmin"):
        reg = providers_reg.get(key) or {}
        adapter = hb_registry.get(key)
        adapter_perms = adapter.get_supported_permissions() if adapter else {}
        matching_cursors = [
            c for c in cursors
            if alias_to_key.get((c.provider or "").lower(), (c.provider or "").lower()) == key
        ]
        matching_errs = [
            e for e in sync_errors
            if alias_to_key.get((e.provider or "").lower(), (e.provider or "").lower()) == key
        ]
        configured = bool(reg.get("configured", False))
        revoked = any(c.permission_status == "revoked" for c in matching_cursors)
        auth_expired = any(c.last_error_category == "auth_expired" or c.last_status == "action_required" for c in matching_cursors)
        dead_or_retrying = any(c.last_status in ("dead_letter", "retrying", "failed") for c in matching_cursors)

        if not configured:
            op_status = "unconfigured"
            auth_status = "credentials_missing"
        elif revoked:
            op_status = "action_required"
            auth_status = "revoked"
        elif auth_expired:
            op_status = "action_required"
            auth_status = "token_expired"
        elif dead_or_retrying or len(matching_errs) > 0:
            op_status = "degraded"
            auth_status = "granted" if any(c.permission_status == "granted" for c in matching_cursors) else "partial"
        elif matching_cursors:
            op_status = "operational"
            perm_vals = [c.permission_status for c in matching_cursors if c.permission_status]
            auth_status = perm_vals[0] if perm_vals else "granted"
        else:
            op_status = "standby"
            auth_status = "not_connected"

        sync_ok_times = [c.last_sync_at for c in matching_cursors if c.last_sync_at]
        err_times = [c.last_attempt_at for c in matching_cursors if c.last_error_category and c.last_attempt_at]
        if matching_errs:
            err_times.extend([e.created_at for e in matching_errs if e.created_at])

        diagnostics.append({
            "provider": key,
            "name": reg.get("name", key),
            "operational_status": op_status,
            "authorization_status": auth_status,
            "configured": configured,
            "last_successful_sync": max(sync_ok_times).isoformat() if sync_ok_times else None,
            "last_failed_sync": max(err_times).isoformat() if err_times else None,
            "available_metrics": reg.get("permissions") or adapter_perms,
            "recent_errors": [
                {
                    "error_code": e.error_code,
                    "error_message": e.error_message,
                    "metric_type": e.metric_type,
                    "created_at": e.created_at.isoformat() if e.created_at else None,
                }
                for e in matching_errs[:5]
            ],
        })
    return diagnostics


def get_control_center_snapshot(user_id: Optional[str] = None, is_admin: bool = False) -> Dict[str, Any]:
    """
    Returns Section 17 Automation Control Center telemetry across all 6 subsystems
    computed strictly from real SQLite state (zero hardcoded operational status):
    Mobile Providers, Background Jobs, Data Transfer, AI Automation, Notifications, and Database.
    """
    providers = get_provider_registry()
    with get_session() as s:
        job_q = s.query(AutomationJob)
        exec_q = s.query(AutomationExecution)
        cursor_q = s.query(HealthSyncCursor)
        batch_q = s.query(HealthSyncBatch)
        err_q = s.query(HealthSyncError)
        insight_q = s.query(AutomationInsight)
        report_q = s.query(AutomationReport)
        notif_q = s.query(AutomationNotification)

        if not is_admin:
            uid = str(user_id or "default")
            job_q = job_q.filter(AutomationJob.user_id == uid)
            exec_q = exec_q.filter(AutomationExecution.user_id == uid)
            cursor_q = cursor_q.filter(HealthSyncCursor.user_id == uid)
            batch_q = batch_q.filter(HealthSyncBatch.user_id == uid)
            err_q = err_q.filter(HealthSyncError.user_id == uid)
            insight_q = insight_q.filter(AutomationInsight.user_id == uid)
            report_q = report_q.filter(AutomationReport.user_id == uid)
            notif_q = notif_q.filter(AutomationNotification.user_id == uid)

        jobs = job_q.order_by(AutomationJob.created_at.desc()).limit(100).all()
        executions = exec_q.order_by(AutomationExecution.started_at.desc()).limit(25).all()
        cursors = cursor_q.order_by(HealthSyncCursor.updated_at.desc()).limit(100).all()
        batches = batch_q.order_by(HealthSyncBatch.created_at.desc()).limit(200).all()
        sync_errors = err_q.order_by(HealthSyncError.created_at.desc()).limit(50).all()
        insights_total = insight_q.count()
        latest_insight = insight_q.order_by(AutomationInsight.created_at.desc()).first()
        reports_total = report_q.count()
        latest_report = report_q.order_by(AutomationReport.generated_at.desc()).first()
        notifs = notif_q.order_by(AutomationNotification.created_at.desc()).limit(100).all()
        backups = (
            s.query(DatabaseBackupRecord)
            .order_by(DatabaseBackupRecord.created_at.desc())
            .limit(5)
            .all()
        )

        running = [j for j in jobs if j.status == "running"]
        pending = [j for j in jobs if j.status in ("pending", "retrying")]
        completed = [j for j in jobs if j.status == "completed"]
        failed = [j for j in jobs if j.status in ("failed", "dead_letter") or j.dead_lettered]
        total_retries = sum(max(0, (j.attempts or 0) - 1) for j in jobs)

        last_successful_sync = None
        sync_times = [c.last_sync_at for c in cursors if c.last_sync_at is not None]
        if sync_times:
            last_successful_sync = max(sync_times).isoformat()

        notif_stats = {
            "total": len(notifs),
            "delivered": sum(1 for n in notifs if n.status == "delivered"),
            "queued": sum(1 for n in notifs if n.status == "queued"),
            "deferred_quiet_hours": sum(1 for n in notifs if n.status == "deferred_quiet_hours"),
            "retrying": sum(1 for n in notifs if n.status == "retrying"),
            "failed": sum(1 for n in notifs if n.status == "failed"),
            "suppressed_cooldown": sum(1 for n in notifs if n.status == "suppressed_cooldown"),
        }

        ai_jobs = [j for j in jobs if j.job_type in ("scheduled_ai_insights", "ai_insights")]
        latencies = [float(b.transfer_latency_ms) for b in batches if getattr(b, "transfer_latency_ms", None) is not None]
        avg_latency = round(sum(latencies) / len(latencies), 2) if latencies else None

        data_transfer_stats = {
            "upload_batches": len(batches),
            "persisted_batches": sum(1 for b in batches if b.status in ("persisted", "confirmed")),
            "failed_batches": sum(1 for b in batches if b.status == "failed"),
            "partial_batches": sum(1 for b in batches if b.status == "partial"),
            "pending_transfers": sum(1 for b in batches if b.status in ("persisted", "partial") and b.confirmed_at is None),
            "records_received": sum(int(b.record_count or 0) for b in batches),
            "records_persisted": sum(int(b.inserted_count or 0) + int(b.updated_count or 0) for b in batches),
            "failed_records": sum(int(b.rejected_count or 0) for b in batches),
            "duplicates_detected": sum(int(b.deduplicated_count or 0) for b in batches),
            "avg_transfer_latency_ms": avg_latency,
        }

        ai_automation_stats = {
            "last_analysis_at": (
                max([j.completed_at for j in ai_jobs if j.completed_at]).isoformat()
                if any(j.completed_at for j in ai_jobs)
                else (latest_insight.created_at.isoformat() if latest_insight and latest_insight.created_at else None)
            ),
            "pending_analysis": sum(1 for j in ai_jobs if j.status in ("pending", "retrying", "running")),
            "successful_analysis": sum(1 for j in ai_jobs if j.status == "completed"),
            "failed_analysis": sum(1 for j in ai_jobs if j.status in ("failed", "dead_letter") or j.dead_lettered),
            "generated_insights": insights_total,
            "duplicates_prevented": sum(
                int((j.result_json or {}).get("duplicates_prevented", 0))
                for j in ai_jobs
                if isinstance(j.result_json, dict)
            ),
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

        execution_history = [
            {
                "id": ex.id,
                "job_id": ex.job_id,
                "job_type": ex.job_type,
                "worker_id": ex.worker_id,
                "attempt_number": ex.attempt_number,
                "status": ex.status,
                "duration_ms": ex.duration_ms,
                "error_category": ex.error_category,
                "started_at": ex.started_at.isoformat() if ex.started_at else None,
                "finished_at": ex.finished_at.isoformat() if ex.finished_at else None,
            }
            for ex in executions
        ]

        backup_summaries = [
            {
                "id": b.id,
                "backup_path": Path(b.backup_path).name if b.backup_path else None,
                "sha256_checksum": b.sha256_checksum[:16] + "..." if b.sha256_checksum else None,
                "size_bytes": b.size_bytes,
                "integrity_status": b.integrity_status,
                "restore_tested": bool(b.restore_tested),
                "tables_verified": b.tables_verified,
                "created_at": b.created_at.isoformat() if b.created_at else None,
            }
            for b in backups
        ]

        provider_diagnostics = _compute_provider_diagnostics(
            providers_reg=providers,
            cursors=cursors,
            sync_errors=sync_errors,
        )

    db_health = run_database_maintenance()
    payload: Dict[str, Any] = {
        "scope": "admin" if is_admin else "user",
        "scheduler_active": _scheduler.is_running,
        "last_successful_sync": last_successful_sync,
        "jobs": {
            "running": len(running),
            "pending": len(pending),
            "completed": len(completed),
            "failed": len(failed),
            "total_retries": total_retries,
            "worker_status": "active" if _scheduler.is_running else "standby",
            "recent": [_job_to_dict(j) for j in jobs[:20]],
            "execution_history": execution_history,
        },
        "providers": providers,
        "provider_diagnostics": provider_diagnostics,
        "sync_connections": cursor_summaries,
        "data_transfer": data_transfer_stats,
        "ai_automation": ai_automation_stats,
        "reports": {
            "total_generated": reports_total,
            "latest_generated_at": latest_report.generated_at.isoformat() if latest_report and latest_report.generated_at else None,
            "latest_type": latest_report.report_type if latest_report else None,
        },
        "notifications": notif_stats,
        "database": {
            "connected": db_health["connected"],
            "integrity_status": db_health["sqlite_integrity"],
            "storage_bytes": db_health["storage_bytes"],
            "tables_count": db_health["tables_count"],
            "failed_jobs": len(failed),
            "recent_backups": backup_summaries,
            "backup_verification_status": backup_summaries[0]["integrity_status"] if backup_summaries else "no_backups_yet",
            "checked_at": db_health["checked_at"],
        },
        "background_health": {
            "worker_id": WORKER_ID,
            "scheduler_running": _scheduler.is_running,
            "last_maintenance_at": _scheduler.last_maintenance_at,
        },
    }
    if not is_admin:
        payload["notifications"]["preferences"] = get_or_create_settings(str(user_id or "default"))["notifications"]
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
        self._cycle_count: int = 0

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
                include_bkp = (self._cycle_count % 12 == 0)
                await asyncio.to_thread(run_maintenance_cycle, temp_dir, include_bkp)
                self._cycle_count += 1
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
