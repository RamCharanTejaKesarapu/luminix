"""Abstract provider interface for the Luminix Universal Health Data Bridge."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional


class HealthProviderInterface(ABC):
    """Unified contract implemented by native bridge and cloud wearable adapters."""

    provider_id: str = ""
    display_name: str = ""
    connection_mode: str = "on_device_bridge"

    @abstractmethod
    def get_capabilities(self) -> Dict[str, Any]:
        """Return supported metrics, sync mode, background limitations, and readiness."""

    @abstractmethod
    def is_configured(self) -> bool:
        """Return True only when required server/platform credentials are configured."""

    @abstractmethod
    def get_supported_permissions(self) -> Dict[str, List[str]]:
        """Return grouped permission categories supported by this provider."""

    def normalize_incoming_record(
        self, raw_record: Dict[str, Any], user_id: str
    ) -> Dict[str, Any]:
        """Allow provider-specific pre-normalization before canonical HealthDataNormalizer."""
        record = dict(raw_record or {})
        record.setdefault("source", self.provider_id)
        record.setdefault("userId", user_id)
        return record

    def build_authorization_url(self, user_id: str, state: str) -> Optional[str]:
        """Optional cloud OAuth2 authorization URL for server-side providers."""
        return None
