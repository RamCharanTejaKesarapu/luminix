"""Abstract payment provider contract so multiple gateways can plug into Luminix."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, Optional


class PaymentProviderInterface(ABC):
    provider_id: str
    display_name: str

    @abstractmethod
    def is_configured(self) -> bool:
        """Return True when required API credentials are configured in env."""

    @abstractmethod
    def is_test_mode(self) -> bool:
        """Return True when using sandbox/test credentials."""

    @abstractmethod
    def get_public_key(self) -> Optional[str]:
        """Return public checkout key safe for browser exposure (never secret)."""

    @abstractmethod
    def create_order(
        self,
        *,
        amount_minor: int,
        currency: str,
        receipt: str,
        notes: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        """Create an order on the remote payment gateway."""

    @abstractmethod
    def verify_payment_signature(
        self,
        *,
        order_id: str,
        payment_id: str,
        signature: str,
    ) -> bool:
        """Cryptographically verify checkout callback signature."""

    @abstractmethod
    def verify_webhook_signature(
        self,
        *,
        raw_body: bytes,
        signature: str,
    ) -> bool:
        """Cryptographically verify raw webhook body signature."""

    @abstractmethod
    def fetch_payment(self, payment_id: str) -> Optional[Dict[str, Any]]:
        """Query current payment state from gateway for reconciliation."""

    @abstractmethod
    def create_refund(
        self,
        *,
        payment_id: str,
        amount_minor: Optional[int] = None,
        notes: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        """Initiate a full or partial refund through the gateway."""
