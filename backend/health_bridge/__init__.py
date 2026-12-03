"""Luminix Universal Health Data Bridge modular service layer."""

from health_bridge.adapters import (
    FitbitAdapter,
    GarminAdapter,
    HealthConnectAdapter,
    HealthKitAdapter,
    ProviderAdapterRegistry,
    provider_registry,
)
from health_bridge.analytics import HealthAnalyticsService
from health_bridge.connection_manager import HealthConnectionManager
from health_bridge.deduplication import HealthDeduplicationService
from health_bridge.normalizer import HealthDataNormalizer
from health_bridge.notifications import HealthNotificationService
from health_bridge.permission_manager import HealthPermissionManager
from health_bridge.provider_interface import HealthProviderInterface
from health_bridge.repository import HealthRepository
from health_bridge.sync_manager import HealthSyncManager

__all__ = [
    "FitbitAdapter",
    "GarminAdapter",
    "HealthAnalyticsService",
    "HealthConnectAdapter",
    "HealthConnectionManager",
    "HealthDataNormalizer",
    "HealthDeduplicationService",
    "HealthKitAdapter",
    "HealthNotificationService",
    "HealthPermissionManager",
    "HealthProviderInterface",
    "HealthRepository",
    "HealthSyncManager",
    "ProviderAdapterRegistry",
    "provider_registry",
]
