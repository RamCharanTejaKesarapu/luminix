"""Event-Driven Health Bridge Notification & WebSocket Event Service (Phase 13)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, Optional


class HealthNotificationService:
    """Emits authenticated WebSocket events when real health sync or device events complete."""

    @staticmethod
    def emit_ws_event(user_id: str, event_type: str, payload: Optional[Dict[str, Any]] = None) -> None:
        try:
            from api.health_routes import live_manager
        except ImportError:
            from backend.api.health_routes import live_manager

        if user_id not in live_manager.user_connections:
            return

        packet = {
            "type": event_type,
            "user_id": user_id,
            "data": payload or {},
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(live_manager.broadcast_to_user(user_id, packet))
        except RuntimeError:
            # No running event loop (e.g., synchronous pytest TestClient thread); safe no-op
            pass
