"""User-Scoped Health Repository for all 10+ Universal Health Bridge tables."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

try:
    from automation.sync_engine import parse_iso_utc
    from database.db import (
        HealthActivitySession,
        HealthAggregate,
        HealthAuditEvent,
        HealthConnection,
        HealthDataSource,
        HealthOAuthToken,
        HealthPermission,
        HealthSample,
        HealthSleepSession,
        HealthSyncBatch,
        HealthSyncCheckpoint,
        HealthSyncCursor,
        HealthSyncError,
        HealthSyncJob,
        HealthWorkout,
        get_session,
    )
except ImportError:
    from backend.automation.sync_engine import parse_iso_utc
    from backend.database.db import (
        HealthActivitySession,
        HealthAggregate,
        HealthAuditEvent,
        HealthConnection,
        HealthDataSource,
        HealthOAuthToken,
        HealthPermission,
        HealthSample,
        HealthSleepSession,
        HealthSyncBatch,
        HealthSyncCheckpoint,
        HealthSyncCursor,
        HealthSyncError,
        HealthSyncJob,
        HealthWorkout,
        get_session,
    )


class HealthRepository:
    """Transactional user-isolated data access, date-range queries, export, and DPDP deletion."""

    @staticmethod
    def query_metric_samples(
        user_id: str,
        metric: str,
        *,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        source: Optional[str] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Dict[str, Any]:
        m = metric.lower().strip()
        start_dt = parse_iso_utc(start_date) if start_date else None
        end_dt = parse_iso_utc(end_date) if end_date else None

        with get_session() as s:
            q = s.query(HealthSample).filter(
                HealthSample.user_id == user_id,
                HealthSample.metric == m,
                (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
            )
            if source:
                q = q.filter(HealthSample.source == source.lower().strip())
            if start_dt:
                q = q.filter(HealthSample.timestamp >= start_dt)
            if end_dt:
                q = q.filter(HealthSample.timestamp <= end_dt)

            total = q.count()
            rows = (
                q.order_by(HealthSample.timestamp.desc())
                .offset(max(0, offset))
                .limit(min(max(1, limit), 500))
                .all()
            )

        items = [
            {
                "id": r.id,
                "user_id": r.user_id,
                "metric_type": r.metric,
                "value": r.value,
                "unit": r.unit,
                "systolic": r.systolic,
                "diastolic": r.diastolic,
                "start_time": (r.start_time or r.timestamp).isoformat() if (r.start_time or r.timestamp) else None,
                "end_time": r.end_time.isoformat() if r.end_time else None,
                "timestamp": r.timestamp.isoformat() if r.timestamp else None,
                "timezone": getattr(r, "timezone_name", None) or "UTC",
                "source_provider": r.source,
                "source_app": getattr(r, "source_app", None),
                "source_device": r.device_id,
                "source_record_id": r.external_id,
                "sync_timestamp": r.updated_at.isoformat() if r.updated_at else (r.created_at.isoformat() if r.created_at else None),
                "metadata": r.metadata_json,
                "data_quality": r.quality,
            }
            for r in rows
        ]
        return {"metric": m, "total": total, "limit": limit, "offset": offset, "items": items}

    @staticmethod
    def query_sleep_sessions(
        user_id: str,
        *,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        limit: int = 30,
        offset: int = 0,
    ) -> Dict[str, Any]:
        start_dt = parse_iso_utc(start_date) if start_date else None
        end_dt = parse_iso_utc(end_date) if end_date else None
        with get_session() as s:
            q = s.query(HealthSleepSession).filter(
                HealthSleepSession.user_id == user_id,
                (HealthSleepSession.is_deleted == 0) | (HealthSleepSession.is_deleted.is_(None)),
            )
            if start_dt:
                q = q.filter(HealthSleepSession.end_time >= start_dt)
            if end_dt:
                q = q.filter(HealthSleepSession.start_time <= end_dt)
            total = q.count()
            rows = q.order_by(HealthSleepSession.start_time.desc()).offset(max(0, offset)).limit(min(limit, 200)).all()
        items = [
            {
                "id": r.id,
                "external_id": r.external_id,
                "source_provider": r.source_provider,
                "source_app": r.source_app,
                "source_device": r.source_device,
                "start_time": r.start_time.isoformat() if r.start_time else None,
                "end_time": r.end_time.isoformat() if r.end_time else None,
                "timezone": r.timezone_name,
                "duration_min": r.duration_min,
                "time_in_bed_min": r.time_in_bed_min,
                "stages": {
                    "awake_min": r.awake_min,
                    "light_core_min": r.light_core_min,
                    "deep_min": r.deep_min,
                    "rem_min": r.rem_min,
                },
                "sleep_score": r.sleep_score,
                "quality_status": r.quality_status,
            }
            for r in rows
        ]
        return {"total": total, "items": items}

    @staticmethod
    def query_workouts(
        user_id: str,
        *,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> Dict[str, Any]:
        start_dt = parse_iso_utc(start_date) if start_date else None
        end_dt = parse_iso_utc(end_date) if end_date else None
        with get_session() as s:
            q = s.query(HealthWorkout).filter(
                HealthWorkout.user_id == user_id,
                (HealthWorkout.is_deleted == 0) | (HealthWorkout.is_deleted.is_(None)),
            )
            if start_dt:
                q = q.filter(HealthWorkout.start_time >= start_dt)
            if end_dt:
                q = q.filter(HealthWorkout.start_time <= end_dt)
            total = q.count()
            rows = q.order_by(HealthWorkout.start_time.desc()).offset(max(0, offset)).limit(min(limit, 200)).all()
        items = [
            {
                "id": r.id,
                "external_id": r.external_id,
                "source_provider": r.source_provider,
                "source_device": r.source_device,
                "workout_type": r.workout_type,
                "start_time": r.start_time.isoformat() if r.start_time else None,
                "end_time": r.end_time.isoformat() if r.end_time else None,
                "timezone": r.timezone_name,
                "duration_min": r.duration_min,
                "distance_m": r.distance_m,
                "calories_kcal": r.calories_kcal,
                "avg_heart_rate": r.avg_heart_rate,
                "max_heart_rate": r.max_heart_rate,
            }
            for r in rows
        ]
        return {"total": total, "items": items}

    @staticmethod
    def record_audit_event(
        user_id: str,
        event_type: str,
        provider: Optional[str] = None,
        details: Optional[Dict[str, Any]] = None,
    ) -> None:
        with get_session() as s:
            s.add(
                HealthAuditEvent(
                    user_id=user_id,
                    event_type=event_type,
                    provider=provider,
                    actor=user_id,
                    details_json=details,
                )
            )
            s.commit()

    @staticmethod
    def export_user_health_data(user_id: str) -> Dict[str, Any]:
        with get_session() as s:
            connections = s.query(HealthConnection).filter(HealthConnection.user_id == user_id).all()
            permissions = s.query(HealthPermission).filter(HealthPermission.user_id == user_id).all()
            samples = s.query(HealthSample).filter(HealthSample.user_id == user_id, (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None))).all()
            sleep_sessions = s.query(HealthSleepSession).filter(HealthSleepSession.user_id == user_id, (HealthSleepSession.is_deleted == 0) | (HealthSleepSession.is_deleted.is_(None))).all()
            workouts = s.query(HealthWorkout).filter(HealthWorkout.user_id == user_id, (HealthWorkout.is_deleted == 0) | (HealthWorkout.is_deleted.is_(None))).all()
            sync_jobs = s.query(HealthSyncJob).filter(HealthSyncJob.user_id == user_id).order_by(HealthSyncJob.started_at.desc()).limit(100).all()
            audit_events = s.query(HealthAuditEvent).filter(HealthAuditEvent.user_id == user_id).order_by(HealthAuditEvent.created_at.desc()).limit(200).all()

            s.add(HealthAuditEvent(user_id=user_id, event_type="export", actor=user_id, details_json={"sample_count": len(samples)}))
            s.commit()

        return {
            "user_id": user_id,
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "connections": [
                {"connection_id": c.connection_id, "provider": c.provider, "device_name": c.device_name, "status": c.status}
                for c in connections
            ],
            "permissions": [
                {"provider": p.provider, "category": p.category, "status": p.status, "consent_granted": bool(p.consent_granted), "consent_at": p.consent_at.isoformat() if p.consent_at else None}
                for p in permissions
            ],
            "samples": [
                {
                    "metric_type": r.metric,
                    "value": r.value,
                    "unit": r.unit,
                    "systolic": r.systolic,
                    "diastolic": r.diastolic,
                    "timestamp": r.timestamp.isoformat() if r.timestamp else None,
                    "source_provider": r.source,
                    "source_device": r.device_id,
                    "source_record_id": r.external_id,
                }
                for r in samples
            ],
            "sleep_sessions": [
                {
                    "source_provider": sl.source_provider,
                    "start_time": sl.start_time.isoformat() if sl.start_time else None,
                    "end_time": sl.end_time.isoformat() if sl.end_time else None,
                    "duration_min": sl.duration_min,
                    "deep_min": sl.deep_min,
                    "rem_min": sl.rem_min,
                    "light_core_min": sl.light_core_min,
                    "awake_min": sl.awake_min,
                }
                for sl in sleep_sessions
            ],
            "workouts": [
                {
                    "workout_type": w.workout_type,
                    "source_provider": w.source_provider,
                    "start_time": w.start_time.isoformat() if w.start_time else None,
                    "duration_min": w.duration_min,
                    "calories_kcal": w.calories_kcal,
                }
                for w in workouts
            ],
            "sync_jobs": [
                {"job_id": j.job_id, "provider": j.provider, "status": j.status, "inserted": j.records_inserted, "started_at": j.started_at.isoformat() if j.started_at else None}
                for j in sync_jobs
            ],
            "audit_events": [
                {"event_type": a.event_type, "provider": a.provider, "created_at": a.created_at.isoformat() if a.created_at else None}
                for a in audit_events
            ],
        }

    @staticmethod
    def delete_user_health_data(user_id: str) -> Dict[str, int]:
        counts: Dict[str, int] = {}
        with get_session() as s:
            for cls_name, model_cls in (
                ("samples", HealthSample),
                ("sleep_sessions", HealthSleepSession),
                ("activity_sessions", HealthActivitySession),
                ("workouts", HealthWorkout),
                ("aggregates", HealthAggregate),
                ("sync_jobs", HealthSyncJob),
                ("sync_batches", HealthSyncBatch),
                ("sync_checkpoints", HealthSyncCheckpoint),
                ("sync_errors", HealthSyncError),
                ("sync_cursors", HealthSyncCursor),
                ("data_sources", HealthDataSource),
                ("permissions", HealthPermission),
                ("connections", HealthConnection),
                ("oauth_tokens", HealthOAuthToken),
            ):
                deleted = s.query(model_cls).filter(model_cls.user_id == user_id).delete()
                counts[cls_name] = int(deleted or 0)
            s.add(HealthAuditEvent(user_id=user_id, event_type="delete", actor=user_id, details_json=counts))
            s.commit()
        return counts
