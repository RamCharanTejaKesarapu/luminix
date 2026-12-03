"""Health Permission & DPDP Consent Manager (Phase 14.3 / 10.3)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

try:
    from database.db import HealthAuditEvent, HealthPermission, get_session
    from health_bridge.adapters import provider_registry
except ImportError:
    from backend.database.db import HealthAuditEvent, HealthPermission, get_session
    from backend.health_bridge.adapters import provider_registry


PERMISSION_CATEGORIES: Dict[str, Dict[str, Any]] = {
    "activity": {
        "label": "Activity & Workouts",
        "purpose": "Track steps, distance, active/total calories, floors climbed, and workout volume.",
        "metrics": ["steps", "distance", "active_calories", "total_calories", "floors_climbed", "workout_duration"],
    },
    "heart": {
        "label": "Heart & Cardiovascular",
        "purpose": "Monitor heart rate, resting HR, HRV, SpO2, respiratory rate, and blood pressure trends.",
        "metrics": ["heart_rate", "resting_heart_rate", "hrv", "spo2", "blood_pressure", "respiratory_rate"],
    },
    "sleep": {
        "label": "Sleep & Recovery",
        "purpose": "Analyze sleep duration, bedtime/wake consistency, and REM/Deep/Core/Light stages.",
        "metrics": ["sleep_duration", "sleep_stages"],
    },
    "body": {
        "label": "Body Measurements",
        "purpose": "Sync weight, height, body fat, body temperature, and BMR for metabolic accuracy.",
        "metrics": ["weight", "height", "body_fat", "body_temperature", "basal_metabolic_rate"],
    },
    "other": {
        "label": "Metabolic & Wellness",
        "purpose": "Optional blood glucose, hydration, nutrition, and menstrual cycle tracking where authorized.",
        "metrics": ["blood_glucose", "hydration", "nutrition_calories", "menstrual_cycle"],
    },
}


class HealthPermissionManager:
    """Manages per-user, per-provider permission status and explicit DPDP consent logs."""

    @staticmethod
    def get_permission_catalog() -> Dict[str, Any]:
        return {
            "categories": PERMISSION_CATEGORIES,
            "providers": provider_registry.list_capabilities(),
        }

    @staticmethod
    def update_permissions(
        user_id: str,
        provider: str,
        categories: Dict[str, str],
        consent_purpose: str = "User-authorized health telemetry synchronization and personal analytics",
    ) -> List[Dict[str, Any]]:
        now = datetime.now(timezone.utc)
        prov = (provider or "healthkit").lower().strip()
        results: List[Dict[str, Any]] = []

        with get_session() as s:
            for cat, status in (categories or {}).items():
                norm_cat = str(cat).lower().strip()
                if norm_cat not in PERMISSION_CATEGORIES:
                    continue
                norm_status = str(status).lower().strip()
                if norm_status not in ("granted", "denied", "partial", "revoked", "unknown", "requested"):
                    norm_status = "unknown"

                row = (
                    s.query(HealthPermission)
                    .filter(
                        HealthPermission.user_id == user_id,
                        HealthPermission.provider == prov,
                        HealthPermission.category == norm_cat,
                    )
                    .first()
                )
                if not row:
                    row = HealthPermission(
                        user_id=user_id,
                        provider=prov,
                        category=norm_cat,
                        metric_scope=",".join(PERMISSION_CATEGORIES[norm_cat]["metrics"]),
                    )
                    s.add(row)

                row.status = norm_status
                row.consent_granted = 1 if norm_status in ("granted", "partial") else 0
                row.consent_purpose = consent_purpose
                row.consent_at = now if row.consent_granted else row.consent_at
                row.updated_at = now

                results.append({
                    "provider": prov,
                    "category": norm_cat,
                    "status": row.status,
                    "consent_granted": bool(row.consent_granted),
                    "consent_purpose": row.consent_purpose,
                    "updated_at": now.isoformat(),
                })

            s.add(
                HealthAuditEvent(
                    user_id=user_id,
                    event_type="permission_update",
                    provider=prov,
                    actor=user_id,
                    details_json={"categories": categories, "purpose": consent_purpose},
                )
            )
            s.commit()
        return results

    @staticmethod
    def get_user_permission_status(user_id: str, provider: Optional[str] = None) -> Dict[str, Any]:
        with get_session() as s:
            q = s.query(HealthPermission).filter(HealthPermission.user_id == user_id)
            if provider:
                q = q.filter(HealthPermission.provider == provider.lower().strip())
            rows = q.all()

        by_provider: Dict[str, Dict[str, Any]] = {}
        for r in rows:
            by_provider.setdefault(r.provider, {})[r.category] = {
                "status": r.status,
                "consent_granted": bool(r.consent_granted),
                "consent_purpose": r.consent_purpose,
                "consent_at": r.consent_at.isoformat() if r.consent_at else None,
                "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            }
        return {"user_id": user_id, "permissions": by_provider}
