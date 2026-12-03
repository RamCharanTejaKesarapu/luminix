"""Health Synchronization Manager with Job Tracking, Structured Projections, & Cursor Recovery."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

try:
    from automation.sync_engine import process_sync_batch, record_sync_failure, parse_iso_utc
    from database.db import (
        HealthActivitySession,
        HealthAuditEvent,
        HealthConnection,
        HealthSleepSession,
        HealthSyncCursor,
        HealthSyncJob,
        HealthWorkout,
        get_session,
    )
    from health_bridge.adapters import provider_registry
    from health_bridge.deduplication import HealthDeduplicationService
    from health_bridge.normalizer import HealthDataNormalizer
    from health_bridge.notifications import HealthNotificationService
except ImportError:
    from backend.automation.sync_engine import process_sync_batch, record_sync_failure, parse_iso_utc
    from backend.database.db import (
        HealthActivitySession,
        HealthAuditEvent,
        HealthConnection,
        HealthSleepSession,
        HealthSyncCursor,
        HealthSyncJob,
        HealthWorkout,
        get_session,
    )
    from backend.health_bridge.adapters import provider_registry
    from backend.health_bridge.deduplication import HealthDeduplicationService
    from backend.health_bridge.normalizer import HealthDataNormalizer
    from backend.health_bridge.notifications import HealthNotificationService


class HealthSyncManager:
    """Coordinates full incremental sync, job telemetry, and sleep/activity/workout projections."""

    @staticmethod
    def run_sync(
        *,
        user_id: str,
        provider: str,
        samples: Optional[List[Dict[str, Any]]] = None,
        deleted_ids: Optional[List[str]] = None,
        cursor_token: Optional[str] = None,
        sync_mode: str = "incremental",
        permission_status: Optional[str] = None,
        token_expires_at: Optional[str] = None,
    ) -> Dict[str, Any]:
        now = datetime.now(timezone.utc)
        prov = (provider or "healthkit").lower().strip()
        job_id = f"sync_{uuid.uuid4().hex[:14]}"
        adapter = provider_registry.get(prov)
        raw_list = samples or []

        # Pre-normalize through provider adapter if registered
        prepared = [adapter.normalize_incoming_record(r, user_id) for r in raw_list] if adapter else list(raw_list)
        norm_valid, norm_rejected = HealthDataNormalizer.normalize_batch(prepared, user_id, prov)

        # Convert normalized dicts back to sync_engine input while preserving extended fields
        engine_samples: List[Dict[str, Any]] = []
        for item in norm_valid:
            engine_samples.append({
                "userId": item["user_id"],
                "metric": item["metric"],
                "value": item["value"],
                "unit": item["unit"],
                "systolic": item["systolic"],
                "diastolic": item["diastolic"],
                "timestamp": item["timestamp"].isoformat(),
                "startTime": item["start_time"].isoformat() if item["start_time"] else None,
                "endTime": item["end_time"].isoformat() if item["end_time"] else None,
                "source": item["source"],
                "device": item["device_id"],
                "quality": item["quality"],
                "external_id": HealthDeduplicationService.compute_dedup_key(item),
                "metadata": item["metadata_json"],
            })

        tok_exp_dt = parse_iso_utc(token_expires_at) if token_expires_at else None
        res = process_sync_batch(
            user_id=user_id,
            provider=prov,
            samples=engine_samples,
            deleted_ids=deleted_ids or [],
            cursor_token=cursor_token,
            permission_status=permission_status,
            token_expires_at=tok_exp_dt,
        )

        # Project sleep sessions, workouts, and daily activity sessions
        if res.get("success"):
            HealthSyncManager._project_structured_sessions(user_id=user_id, provider=prov, items=norm_valid, deleted_ids=deleted_ids or [])

        # Persist job history and update matching connection last_sync_at
        with get_session() as s:
            job = HealthSyncJob(
                job_id=job_id,
                user_id=user_id,
                provider=prov,
                sync_mode=sync_mode,
                status="completed" if res.get("success") else res.get("status", "failed"),
                records_received=len(raw_list),
                records_inserted=res.get("inserted", 0),
                records_updated=res.get("updated", 0),
                records_deduplicated=res.get("deduplicated", 0),
                records_rejected=len(norm_rejected) + len(res.get("rejected", [])),
                records_deleted=res.get("deleted", 0),
                cursor_token=res.get("cursor_token"),
                error_category=res.get("error_category"),
                error_message=None if res.get("success") else str(res.get("error_category") or "sync_failed"),
                started_at=now,
                completed_at=datetime.now(timezone.utc),
            )
            s.add(job)
            if res.get("success"):
                conns = s.query(HealthConnection).filter(HealthConnection.user_id == user_id, HealthConnection.provider == prov).all()
                for c in conns:
                    c.last_sync_at = now
                    c.updated_at = now
            s.add(
                HealthAuditEvent(
                    user_id=user_id,
                    event_type="sync",
                    provider=prov,
                    actor=user_id,
                    details_json={
                        "job_id": job_id,
                        "received": len(raw_list),
                        "inserted": res.get("inserted", 0),
                        "deduplicated": res.get("deduplicated", 0),
                        "rejected": len(norm_rejected),
                    },
                )
            )
            s.commit()

        all_rejected = norm_rejected + res.get("rejected", [])
        if res.get("success"):
            HealthNotificationService.emit_ws_event(
                user_id,
                "sync_completed",
                {
                    "job_id": job_id,
                    "provider": prov,
                    "inserted": res.get("inserted", 0),
                    "updated": res.get("updated", 0),
                    "deduplicated": res.get("deduplicated", 0),
                },
            )
            if res.get("inserted", 0) > 0:
                HealthNotificationService.emit_ws_event(
                    user_id,
                    "new_records",
                    {"provider": prov, "count": res["inserted"]},
                )

        return {
            **res,
            "job_id": job_id,
            "records_received": len(raw_list),
            "rejected": all_rejected,
            "records_rejected": len(all_rejected),
        }

    @staticmethod
    def _project_structured_sessions(
        *,
        user_id: str,
        provider: str,
        items: List[Dict[str, Any]],
        deleted_ids: List[str],
    ) -> None:
        now = datetime.now(timezone.utc)
        with get_session() as s:
            for item in items:
                ext_id = HealthDeduplicationService.compute_dedup_key(item)
                m = item["metric"]
                meta = item.get("metadata_json") or {}

                if m == "sleep_duration":
                    st = item.get("start_time") or item["timestamp"]
                    en = item.get("end_time") or item["timestamp"]
                    stages = meta.get("sleep_stages") if isinstance(meta, dict) else {}
                    stages = stages if isinstance(stages, dict) else {}
                    existing = s.query(HealthSleepSession).filter(HealthSleepSession.user_id == user_id, HealthSleepSession.external_id == ext_id).first()
                    if not existing:
                        s.add(
                            HealthSleepSession(
                                user_id=user_id,
                                external_id=ext_id,
                                source_provider=item["source"],
                                source_app=item.get("source_app"),
                                source_device=item.get("device_id"),
                                start_time=st,
                                end_time=en,
                                timezone_name=item.get("timezone_name", "UTC"),
                                duration_min=item["value"],
                                awake_min=stages.get("awake") or stages.get("awake_min"),
                                light_core_min=stages.get("light") or stages.get("core") or stages.get("light_core_min"),
                                deep_min=stages.get("deep") or stages.get("deep_min"),
                                rem_min=stages.get("rem") or stages.get("rem_min"),
                                quality_status=item.get("quality", "device_measured"),
                                metadata_json=meta or None,
                                updated_at=now,
                            )
                        )
                elif m == "workout_duration":
                    st = item.get("start_time") or item["timestamp"]
                    en = item.get("end_time")
                    existing = s.query(HealthWorkout).filter(HealthWorkout.user_id == user_id, HealthWorkout.external_id == ext_id).first()
                    if not existing:
                        s.add(
                            HealthWorkout(
                                user_id=user_id,
                                external_id=ext_id,
                                source_provider=item["source"],
                                source_app=item.get("source_app"),
                                source_device=item.get("device_id"),
                                workout_type=str(meta.get("workout_type") or "workout"),
                                start_time=st,
                                end_time=en,
                                timezone_name=item.get("timezone_name", "UTC"),
                                duration_min=item["value"],
                                distance_m=meta.get("distance_m"),
                                calories_kcal=meta.get("calories_kcal"),
                                avg_heart_rate=meta.get("avg_heart_rate"),
                                max_heart_rate=meta.get("max_heart_rate"),
                                metadata_json=meta or None,
                                updated_at=now,
                            )
                        )
                elif m in ("steps", "distance", "active_calories", "total_calories", "floors_climbed"):
                    day_str = item["timestamp"].strftime("%Y-%m-%d")
                    act = (
                        s.query(HealthActivitySession)
                        .filter(
                            HealthActivitySession.user_id == user_id,
                            HealthActivitySession.source_provider == item["source"],
                            HealthActivitySession.period_date == day_str,
                        )
                        .first()
                    )
                    if not act:
                        act = HealthActivitySession(
                            user_id=user_id,
                            external_id=f"{item['source']}:{day_str}",
                            source_provider=item["source"],
                            source_app=item.get("source_app"),
                            source_device=item.get("device_id"),
                            period_date=day_str,
                            timezone_name=item.get("timezone_name", "UTC"),
                            updated_at=now,
                        )
                        s.add(act)
                    if m == "steps" and item["value"] is not None:
                        act.steps = max(act.steps or 0, int(round(item["value"])))
                    elif m == "distance" and item["value"] is not None:
                        act.distance_m = max(act.distance_m or 0.0, float(item["value"]))
                    elif m == "active_calories" and item["value"] is not None:
                        act.active_calories = max(act.active_calories or 0.0, float(item["value"]))
                    elif m == "total_calories" and item["value"] is not None:
                        act.total_calories = max(act.total_calories or 0.0, float(item["value"]))
                    elif m == "floors_climbed" and item["value"] is not None:
                        act.floors_climbed = max(act.floors_climbed or 0.0, float(item["value"]))
                    act.updated_at = now

            if deleted_ids:
                s.query(HealthSleepSession).filter(HealthSleepSession.user_id == user_id, HealthSleepSession.external_id.in_(deleted_ids)).update({"is_deleted": 1, "updated_at": now}, synchronize_session=False)
                s.query(HealthWorkout).filter(HealthWorkout.user_id == user_id, HealthWorkout.external_id.in_(deleted_ids)).update({"is_deleted": 1, "updated_at": now}, synchronize_session=False)
            s.commit()

    @staticmethod
    def get_sync_status(user_id: str) -> Dict[str, Any]:
        with get_session() as s:
            cursors = s.query(HealthSyncCursor).filter(HealthSyncCursor.user_id == user_id).all()
            latest_job = s.query(HealthSyncJob).filter(HealthSyncJob.user_id == user_id).order_by(HealthSyncJob.started_at.desc()).first()
        return {
            "user_id": user_id,
            "cursors": [
                {
                    "provider": c.provider,
                    "status": c.last_status,
                    "permission_status": c.permission_status,
                    "cursor_token": c.cursor_token,
                    "last_sync_at": c.last_sync_at.isoformat() if c.last_sync_at else None,
                    "consecutive_failures": c.consecutive_failures,
                    "next_retry_at": c.next_retry_at.isoformat() if c.next_retry_at else None,
                    "last_error_category": c.last_error_category,
                }
                for c in cursors
            ],
            "latest_job": {
                "job_id": latest_job.job_id,
                "provider": latest_job.provider,
                "status": latest_job.status,
                "records_received": latest_job.records_received,
                "records_inserted": latest_job.records_inserted,
                "records_updated": latest_job.records_updated,
                "records_deduplicated": latest_job.records_deduplicated,
                "records_rejected": latest_job.records_rejected,
                "started_at": latest_job.started_at.isoformat() if latest_job.started_at else None,
                "completed_at": latest_job.completed_at.isoformat() if latest_job.completed_at else None,
            } if latest_job else None,
        }

    @staticmethod
    def get_sync_history(user_id: str, limit: int = 30) -> List[Dict[str, Any]]:
        with get_session() as s:
            rows = (
                s.query(HealthSyncJob)
                .filter(HealthSyncJob.user_id == user_id)
                .order_by(HealthSyncJob.started_at.desc())
                .limit(min(max(1, limit), 100))
                .all()
            )
            return [
                {
                    "job_id": j.job_id,
                    "provider": j.provider,
                    "sync_mode": j.sync_mode,
                    "status": j.status,
                    "records_received": j.records_received,
                    "records_inserted": j.records_inserted,
                    "records_updated": j.records_updated,
                    "records_deduplicated": j.records_deduplicated,
                    "records_rejected": j.records_rejected,
                    "records_deleted": j.records_deleted,
                    "error_category": j.error_category,
                    "started_at": j.started_at.isoformat() if j.started_at else None,
                    "completed_at": j.completed_at.isoformat() if j.completed_at else None,
                }
                for j in rows
            ]
