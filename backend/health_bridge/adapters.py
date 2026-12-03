"""Provider Adapters (Health Connect, Apple HealthKit, Fitbit Web API, Garmin Health API)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import urlencode

try:
    from database.db import HealthOAuthToken, get_session
    from health_bridge.provider_interface import HealthProviderInterface
except ImportError:
    from backend.database.db import HealthOAuthToken, get_session
    from backend.health_bridge.provider_interface import HealthProviderInterface


def _encryption_key() -> bytes:
    secret = (
        os.getenv("HEALTH_TOKEN_ENCRYPTION_KEY")
        or os.getenv("JWT_SECRET_KEY")
        or "luminix-dev-health-vault-key-change-in-prod"
    )
    return hashlib.sha256(secret.encode("utf-8")).digest()


def encrypt_secret(plaintext: str) -> str:
    """Authenticated symmetric encryption (XOR stream + HMAC-SHA256 tag) without extra deps."""
    if not plaintext:
        return ""
    key = _encryption_key()
    nonce = secrets.token_bytes(16)
    pt_bytes = plaintext.encode("utf-8")
    stream = bytearray()
    counter = 0
    while len(stream) < len(pt_bytes):
        block = hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        stream.extend(block)
        counter += 1
    ct = bytes(a ^ b for a, b in zip(pt_bytes, stream[: len(pt_bytes)]))
    tag = hmac.new(key, nonce + ct, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(nonce + tag + ct).decode("ascii")


def decrypt_secret(ciphertext: str) -> Optional[str]:
    if not ciphertext:
        return None
    try:
        raw = base64.urlsafe_b64decode(ciphertext.encode("ascii"))
        if len(raw) < 48:
            return None
        nonce, tag, ct = raw[:16], raw[16:48], raw[48:]
        key = _encryption_key()
        expected = hmac.new(key, nonce + ct, hashlib.sha256).digest()
        if not hmac.compare_digest(tag, expected):
            return None
        stream = bytearray()
        counter = 0
        while len(stream) < len(ct):
            block = hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
            stream.extend(block)
            counter += 1
        pt = bytes(a ^ b for a, b in zip(ct, stream[: len(ct)]))
        return pt.decode("utf-8")
    except Exception:
        return None


class HealthConnectAdapter(HealthProviderInterface):
    provider_id = "health_connect"
    display_name = "Android Health Connect"
    connection_mode = "on_device_bridge"

    def is_configured(self) -> bool:
        return True

    def get_supported_permissions(self) -> Dict[str, List[str]]:
        return {
            "activity": ["steps", "distance", "active_calories", "total_calories", "floors_climbed", "workout_duration"],
            "heart": ["heart_rate", "resting_heart_rate", "hrv", "spo2", "blood_pressure", "respiratory_rate"],
            "sleep": ["sleep_duration", "sleep_stages"],
            "body": ["weight", "height", "body_fat", "body_temperature", "basal_metabolic_rate"],
            "other": ["blood_glucose", "hydration", "nutrition_calories", "menstrual_cycle"],
        }

    def get_capabilities(self) -> Dict[str, Any]:
        return {
            "id": self.provider_id,
            "name": self.display_name,
            "platform": "Android 9+ / Wear OS",
            "mode": self.connection_mode,
            "configured": True,
            "supports_incremental": True,
            "supports_deleted_reconciliation": True,
            "background_capability": "WorkManager periodic sync (min 15m) + getChangesToken",
            "permissions": self.get_supported_permissions(),
        }


class HealthKitAdapter(HealthProviderInterface):
    provider_id = "healthkit"
    display_name = "Apple HealthKit"
    connection_mode = "on_device_bridge"

    def is_configured(self) -> bool:
        return True

    def get_supported_permissions(self) -> Dict[str, List[str]]:
        return {
            "activity": ["steps", "distance", "active_calories", "basal_metabolic_rate", "floors_climbed", "workout_duration"],
            "heart": ["heart_rate", "resting_heart_rate", "hrv", "walking_heart_rate_avg", "heart_rate_recovery", "spo2", "blood_pressure"],
            "sleep": ["sleep_duration", "sleep_stages"],
            "body": ["weight", "height", "body_fat", "body_temperature", "respiratory_rate"],
            "other": ["blood_glucose", "hydration", "nutrition_calories", "menstrual_cycle"],
        }

    def get_capabilities(self) -> Dict[str, Any]:
        return {
            "id": self.provider_id,
            "name": self.display_name,
            "platform": "iOS / Apple Watch",
            "mode": self.connection_mode,
            "configured": True,
            "supports_incremental": True,
            "supports_deleted_reconciliation": True,
            "read_permission_opacity": True,
            "background_capability": "HKObserverQuery + enableBackgroundDelivery (OS-scheduled)",
            "permissions": self.get_supported_permissions(),
        }


class FitbitAdapter(HealthProviderInterface):
    provider_id = "fitbit"
    display_name = "Fitbit Web API"
    connection_mode = "cloud_oauth2"

    def is_configured(self) -> bool:
        return bool(os.getenv("FITBIT_CLIENT_ID") and os.getenv("FITBIT_CLIENT_SECRET"))

    def get_supported_permissions(self) -> Dict[str, List[str]]:
        return {
            "activity": ["steps", "distance", "active_calories", "floors_climbed", "workout_duration"],
            "heart": ["heart_rate", "resting_heart_rate", "hrv", "spo2"],
            "sleep": ["sleep_duration", "sleep_stages"],
            "body": ["weight", "body_fat"],
            "other": [],
        }

    def get_capabilities(self) -> Dict[str, Any]:
        return {
            "id": self.provider_id,
            "name": self.display_name,
            "platform": "Cloud OAuth 2.0",
            "mode": self.connection_mode,
            "configured": self.is_configured(),
            "supports_incremental": True,
            "rate_limit": "150 requests/hour/user",
            "external_requirements": ["FITBIT_CLIENT_ID", "FITBIT_CLIENT_SECRET", "FITBIT_REDIRECT_URI"],
            "permissions": self.get_supported_permissions(),
        }

    def build_authorization_url(self, user_id: str, state: str) -> Optional[str]:
        client_id = os.getenv("FITBIT_CLIENT_ID", "").strip()
        redirect_uri = os.getenv(
            "FITBIT_REDIRECT_URI",
            os.getenv("OAUTH_REDIRECT_BASE", "http://127.0.0.1:8000").rstrip("/") + "/api/health/oauth/fitbit/callback",
        )
        if not client_id:
            return None
        params = {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": "activity heartrate sleep profile weight",
            "state": state,
        }
        return f"https://www.fitbit.com/oauth2/authorize?{urlencode(params)}"

    def store_tokens(
        self,
        user_id: str,
        access_token: str,
        refresh_token: Optional[str] = None,
        expires_in: int = 28800,
        scope: Optional[str] = None,
        external_user_id: Optional[str] = None,
    ) -> None:
        now = datetime.now(timezone.utc)
        exp = now + timedelta(seconds=max(60, int(expires_in or 28800)))
        with get_session() as s:
            row = (
                s.query(HealthOAuthToken)
                .filter(HealthOAuthToken.user_id == user_id, HealthOAuthToken.provider == self.provider_id)
                .first()
            )
            if not row:
                row = HealthOAuthToken(
                    user_id=user_id,
                    provider=self.provider_id,
                    encrypted_access_token=encrypt_secret(access_token),
                )
                s.add(row)
            else:
                row.encrypted_access_token = encrypt_secret(access_token)
            if refresh_token:
                row.encrypted_refresh_token = encrypt_secret(refresh_token)
            row.scope = scope
            row.expires_at = exp
            row.external_user_id = external_user_id
            row.updated_at = now
            s.commit()

    def get_token_status(self, user_id: str) -> Dict[str, Any]:
        with get_session() as s:
            row = (
                s.query(HealthOAuthToken)
                .filter(HealthOAuthToken.user_id == user_id, HealthOAuthToken.provider == self.provider_id)
                .first()
            )
            if not row:
                return {"connected": False, "configured": self.is_configured(), "expires_at": None}
            exp = row.expires_at
            if exp and exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            return {
                "connected": True,
                "configured": self.is_configured(),
                "scope": row.scope,
                "expires_at": exp.isoformat() if exp else None,
                "expired": bool(exp and exp <= datetime.now(timezone.utc)),
                "external_user_id": row.external_user_id,
            }


class GarminAdapter(HealthProviderInterface):
    provider_id = "garmin"
    display_name = "Garmin Health API"
    connection_mode = "cloud_partner_oauth"

    def is_configured(self) -> bool:
        return bool(os.getenv("GARMIN_CONSUMER_KEY") and os.getenv("GARMIN_CONSUMER_SECRET"))

    def get_supported_permissions(self) -> Dict[str, List[str]]:
        return {
            "activity": ["steps", "distance", "active_calories", "floors_climbed", "workout_duration"],
            "heart": ["heart_rate", "resting_heart_rate", "hrv", "spo2"],
            "sleep": ["sleep_duration", "sleep_stages"],
            "body": ["weight", "body_fat", "respiratory_rate"],
            "other": [],
        }

    def get_capabilities(self) -> Dict[str, Any]:
        return {
            "id": self.provider_id,
            "name": self.display_name,
            "platform": "Garmin Connect Partner API",
            "mode": self.connection_mode,
            "configured": self.is_configured(),
            "supports_incremental": True,
            "external_requirements": [
                "Garmin Health API Partner Developer approval",
                "GARMIN_CONSUMER_KEY",
                "GARMIN_CONSUMER_SECRET",
            ],
            "permissions": self.get_supported_permissions(),
        }


class ProviderAdapterRegistry:
    """Extensible registry so additional wearable platforms can register cleanly."""

    def __init__(self) -> None:
        self._adapters: Dict[str, HealthProviderInterface] = {}
        for adapter in (
            HealthKitAdapter(),
            HealthConnectAdapter(),
            FitbitAdapter(),
            GarminAdapter(),
        ):
            self.register(adapter)

    def register(self, adapter: HealthProviderInterface) -> None:
        self._adapters[adapter.provider_id] = adapter

    def get(self, provider_id: str) -> Optional[HealthProviderInterface]:
        return self._adapters.get((provider_id or "").lower().strip())

    def list_capabilities(self) -> Dict[str, Dict[str, Any]]:
        return {pid: a.get_capabilities() for pid, a in self._adapters.items()}


provider_registry = ProviderAdapterRegistry()
