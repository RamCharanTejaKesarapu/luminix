"""Deduplication & Multi-Device Overlap Reconciliation Service (Phase 9)."""

from __future__ import annotations

import hashlib
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

try:
    from automation.sync_engine import SOURCE_PRIORITY, _reconcile_cumulative_day
    from database.db import HealthSample, get_session
except ImportError:
    from backend.automation.sync_engine import SOURCE_PRIORITY, _reconcile_cumulative_day
    from backend.database.db import HealthSample, get_session


class HealthDeduplicationService:
    """Computes deterministic idempotency keys and reconciles multi-device overlapping metrics."""

    @staticmethod
    def compute_dedup_key(norm: Dict[str, Any]) -> str:
        if norm.get("external_id"):
            src = norm.get("source") or "bridge"
            return f"{src}:{norm['external_id']}"[:250]
        ts_val = norm["timestamp"]
        ts_iso = ts_val.isoformat() if isinstance(ts_val, datetime) else str(ts_val)
        raw_key = f"{norm['user_id']}|{norm['metric']}|{norm['source']}|{norm.get('device_id') or ''}|{ts_iso}"
        return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()[:48]

    @staticmethod
    def explain_source_reconciliation(
        user_id: str,
        metric: str = "steps",
        period_date: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Inspects all active providers/devices reporting a metric and explains which source was
        selected by priority without discarding or silently summing overlapping totals.
        """
        m = metric.lower().strip()
        with get_session() as s:
            rows = (
                s.query(HealthSample)
                .filter(
                    HealthSample.user_id == user_id,
                    HealthSample.metric == m,
                    (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
                )
                .order_by(HealthSample.timestamp.desc())
                .limit(500)
                .all()
            )

        if period_date:
            rows = [
                r for r in rows
                if r.timestamp and r.timestamp.strftime("%Y-%m-%d") == period_date
            ]

        if not rows:
            return {
                "user_id": user_id,
                "metric": m,
                "period_date": period_date,
                "has_conflict": False,
                "reconciled_value": None,
                "selected_source": None,
                "sources": [],
                "explanation": "No synchronized records found for this metric.",
            }

        grouped: Dict[Tuple[str, str], List[HealthSample]] = {}
        for r in rows:
            key = (r.source or "unknown", r.device_id or "primary")
            grouped.setdefault(key, []).append(r)

        source_entries: List[Dict[str, Any]] = []
        for (src, dev), dev_rows in grouped.items():
            if m in ("steps", "distance", "active_calories", "total_calories", "workout_duration"):
                val = _reconcile_cumulative_day(dev_rows)
            else:
                vals = [float(r.value) for r in dev_rows if r.value is not None]
                val = round(vals[0], 2) if vals else None
            source_entries.append({
                "source_provider": src,
                "source_device": dev,
                "priority": SOURCE_PRIORITY.get(src, 40),
                "sample_count": len(dev_rows),
                "reported_value": round(val, 2) if val is not None else None,
                "unit": dev_rows[0].unit,
                "latest_timestamp": dev_rows[0].timestamp.isoformat() if dev_rows[0].timestamp else None,
            })

        source_entries.sort(key=lambda x: (x["priority"], x["reported_value"] or 0.0), reverse=True)
        winner = source_entries[0]
        values = [e["reported_value"] for e in source_entries if e["reported_value"] is not None]
        has_conflict = len(source_entries) > 1 and len(set(values)) > 1
        variance = round(max(values) - min(values), 2) if len(values) > 1 else 0.0

        explanation = (
            f"Selected {winner['source_provider']} ({winner['source_device']}, priority {winner['priority']}) "
            f"as authoritative source instead of summing {len(source_entries)} overlapping sources "
            f"(variance: {variance} {winner['unit'] or ''})."
            if has_conflict
            else f"Single or concordant source reading from {winner['source_provider']} ({winner['source_device']})."
        )

        return {
            "user_id": user_id,
            "metric": m,
            "period_date": period_date,
            "has_conflict": has_conflict,
            "variance": variance,
            "reconciled_value": winner["reported_value"],
            "unit": winner["unit"],
            "selected_source": winner["source_provider"],
            "selected_device": winner["source_device"],
            "sources": source_entries,
            "explanation": explanation,
        }
