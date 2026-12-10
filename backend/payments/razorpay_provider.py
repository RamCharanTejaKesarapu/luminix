"""
Official Razorpay REST API & Cryptographic Verification Provider.
Uses Basic Auth against https://api.razorpay.com/v1/* via httpx and standard
HMAC-SHA256 verification per Razorpay documentation.
"""

from __future__ import annotations

import hashlib
import hmac
import os
from typing import Any, Dict, Optional

import httpx

try:
    from payments.provider_interface import PaymentProviderInterface
except ImportError:
    from backend.payments.provider_interface import PaymentProviderInterface


class RazorpayProviderError(RuntimeError):
    """Structured error raised on Razorpay configuration or gateway failures."""

    def __init__(self, message: str, *, status_code: int = 502, code: str = "razorpay_error"):
        super().__init__(message)
        self.status_code = status_code
        self.code = code


class RazorpayProvider(PaymentProviderInterface):
    provider_id = "razorpay"
    display_name = "Razorpay (UPI, Cards, NetBanking, Wallets)"
    API_BASE = "https://api.razorpay.com/v1"

    def _credentials(self) -> tuple[str, str]:
        key_id = os.getenv("RAZORPAY_KEY_ID", "").strip()
        key_secret = os.getenv("RAZORPAY_KEY_SECRET", "").strip()
        return key_id, key_secret

    def _webhook_secret(self) -> str:
        return os.getenv("RAZORPAY_WEBHOOK_SECRET", "").strip()

    def is_configured(self) -> bool:
        key_id, key_secret = self._credentials()
        return bool(key_id and key_secret)

    def is_test_mode(self) -> bool:
        key_id, _ = self._credentials()
        env_mode = os.getenv("RAZORPAY_ENV", "").strip().lower()
        if env_mode == "live" and key_id.startswith("rzp_live_"):
            return False
        return key_id.startswith("rzp_test_") or env_mode != "live"

    def get_public_key(self) -> Optional[str]:
        key_id, _ = self._credentials()
        return key_id or None

    def create_order(
        self,
        *,
        amount_minor: int,
        currency: str,
        receipt: str,
        notes: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        key_id, key_secret = self._credentials()
        if not key_id or not key_secret:
            raise RazorpayProviderError(
                "Razorpay credentials are not configured (set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET).",
                status_code=503,
                code="razorpay_not_configured",
            )
        payload: Dict[str, Any] = {
            "amount": int(amount_minor),
            "currency": currency.upper().strip(),
            "receipt": receipt[:40],
            "payment_capture": 1,
        }
        if notes:
            payload["notes"] = {str(k)[:64]: str(v)[:200] for k, v in list(notes.items())[:10]}

        try:
            with httpx.Client(timeout=15.0) as client:
                resp = client.post(
                    f"{self.API_BASE}/orders",
                    auth=(key_id, key_secret),
                    json=payload,
                )
        except httpx.HTTPError as exc:
            raise RazorpayProviderError(
                f"Unable to reach Razorpay Orders API: {type(exc).__name__}",
                status_code=502,
                code="razorpay_network_error",
            ) from exc

        if resp.status_code >= 400:
            detail = "Razorpay order creation rejected"
            try:
                err_json = resp.json()
                detail = err_json.get("error", {}).get("description") or detail
            except Exception:
                pass
            raise RazorpayProviderError(detail, status_code=502, code="razorpay_order_failed")

        return resp.json()

    def verify_payment_signature(
        self,
        *,
        order_id: str,
        payment_id: str,
        signature: str,
    ) -> bool:
        _, key_secret = self._credentials()
        if not key_secret or not order_id or not payment_id or not signature:
            return False
        message = f"{order_id}|{payment_id}".encode("utf-8")
        expected = hmac.new(key_secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature.strip())

    def verify_webhook_signature(
        self,
        *,
        raw_body: bytes,
        signature: str,
    ) -> bool:
        secret = self._webhook_secret()
        if not secret or not raw_body or not signature:
            return False
        expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature.strip())

    def fetch_payment(self, payment_id: str) -> Optional[Dict[str, Any]]:
        key_id, key_secret = self._credentials()
        if not key_id or not key_secret or not payment_id:
            return None
        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.get(f"{self.API_BASE}/payments/{payment_id}", auth=(key_id, key_secret))
            if resp.status_code == 200:
                return resp.json()
        except httpx.HTTPError:
            return None
        return None

    def create_refund(
        self,
        *,
        payment_id: str,
        amount_minor: Optional[int] = None,
        notes: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        key_id, key_secret = self._credentials()
        if not key_id or not key_secret:
            raise RazorpayProviderError(
                "Razorpay credentials are not configured.",
                status_code=503,
                code="razorpay_not_configured",
            )
        payload: Dict[str, Any] = {}
        if amount_minor is not None:
            payload["amount"] = int(amount_minor)
        if notes:
            payload["notes"] = {str(k)[:64]: str(v)[:200] for k, v in list(notes.items())[:10]}

        try:
            with httpx.Client(timeout=15.0) as client:
                resp = client.post(
                    f"{self.API_BASE}/payments/{payment_id}/refund",
                    auth=(key_id, key_secret),
                    json=payload,
                )
        except httpx.HTTPError as exc:
            raise RazorpayProviderError(
                f"Razorpay refund network error: {type(exc).__name__}",
                status_code=502,
                code="razorpay_network_error",
            ) from exc

        if resp.status_code >= 400:
            detail = "Razorpay refund rejected"
            try:
                err_json = resp.json()
                detail = err_json.get("error", {}).get("description") or detail
            except Exception:
                pass
            raise RazorpayProviderError(detail, status_code=502, code="razorpay_refund_failed")

        return resp.json()
