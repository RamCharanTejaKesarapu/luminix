"""Persistent Provider & Wearable Device Connection Manager."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

try:
    from database.db import HealthAuditEvent, HealthConnection, HealthDataSource, get_session
    from health_bridge.adapters import provider_registry
    from automation.sync_engine import SOURCE_PRIORITY
except ImportError:
    from backend.database.db import HealthAuditEvent, HealthConnection, HealthDataSource, get_session
    from backend.health_bridge.adapters import provider_registry
    from backend.automation.sync_engine import SOURCE_PRIORITY


class HealthConnectionManager:
    """Manages persistent health ecosystem and wearable device connections."""

    @staticmethod
    def create_or_update_connection(
        *,
        user_id: str,
        provider: str,
        device_name: str,
        device_id: Optional[str] = None,
        device_type: str = "smartwatch",
        platform: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        now = datetime.now(timezone.utc)
        prov = (provider or "healthkit").lower().strip()
        dev_id = (device_id or f"{prov}_{device_name.lower().replace(' ', '_')}").strip()[:120]

        with get_session() as s:
            conn = (
                s.query(HealthConnection)
                .filter(
                    HealthConnection.user_id == user_id,
                    HealthConnection.provider == prov,
                    HealthConnection.device_id == dev_id,
                )
                .first()
            )
            if not conn:
                conn = HealthConnection(
                    connection_id=f"conn_{uuid.uuid4().hex[:16]}",
                    user_id=user_id,
                    provider=prov,
                    device_name=device_name[:155],
                    device_id=dev_id,
                    device_type=device_type,
                    platform=platform,
                    status="connected",
                    metadata_json=metadata,
                    created_at=now,
                    updated_at=now,
                )
                s.add(conn)
            else:
                conn.device_name = device_name[:155]
                conn.device_type = device_type
                conn.platform = platform or conn.platform
                conn.status = "connected"
                conn.metadata_json = metadata or conn.metadata_json
                conn.updated_at = now

            # Register data source priority entry
            src = (
                s.query(HealthDataSource)
                .filter(
                    HealthDataSource.user_id == user_id,
                    HealthDataSource.provider == prov,
                    HealthDataSource.source_device == device_name[:120],
                )
                .first()
            )
            if not src:
                s.add(
                    HealthDataSource(
                        user_id=user_id,
                        provider=prov,
                        source_device=device_name[:120],
                        priority=SOURCE_PRIORITY.get(prov, 50),
                        is_active=1,
                        last_seen_at=now,
                    )
                )
            else:
                src.is_active = 1
                src.last_seen_at = now

            s.add(
                HealthAuditEvent(
                    user_id=user_id,
                    event_type="connect",
                    provider=prov,
                    actor=user_id,
                    details_json={"connection_id": conn.connection_id, "device_name": conn.device_name},
                )
            )
            s.commit()
            s.refresh(conn)
            return HealthConnectionManager._to_dict(conn)

    @staticmethod
    def list_connections(user_id: str) -> List[Dict[str, Any]]:
        with get_session() as s:
            rows = (
                s.query(HealthConnection)
                .filter(HealthConnection.user_id == user_id)
                .order_by(HealthConnection.updated_at.desc())
                .all()
            )
            return [HealthConnectionManager._to_dict(r) for r in rows]

    @staticmethod
    def get_connection(user_id: str, connection_id: str) -> Optional[Dict[str, Any]]:
        with get_session() as s:
            row = (
                s.query(HealthConnection)
                .filter(HealthConnection.user_id == user_id, HealthConnection.connection_id == connection_id)
                .first()
            )
            return HealthConnectionManager._to_dict(row) if row else None

    @staticmethod
    def delete_connection(user_id: str, connection_id: str) -> bool:
        with get_session() as s:
            row = (
                s.query(HealthConnection)
                .filter(HealthConnection.user_id == user_id, HealthConnection.connection_id == connection_id)
                .first()
            )
            if not row:
                return False
            prov = row.provider
            dev_name = row.device_name
            s.delete(row)
            s.add(
                HealthAuditEvent(
                    user_id=user_id,
                    event_type="disconnect",
                    provider=prov,
                    actor=user_id,
                    details_json={"connection_id": connection_id, "device_name": dev_name},
                )
            )
            s.commit()
            return True

    @staticmethod
    def _to_dict(row: HealthConnection) -> Dict[str, Any]:
        adapter = provider_registry.get(row.provider)
        return {
            "connection_id": row.connection_id,
            "user_id": row.user_id,
            "provider": row.provider,
            "provider_name": adapter.display_name if adapter else row.provider,
            "device_name": row.device_name,
            "device_id": row.device_id,
            "device_type": row.device_type,
            "platform": row.platform,
            "status": row.status,
            "last_sync_at": row.last_sync_at.isoformat() if row.last_sync_at else None,
            "created_at": row.created_at.isoformat() if row.created_at else None,
            "updated_at": row.updated_at.isoformat() if row.updated_at else None,
        }
