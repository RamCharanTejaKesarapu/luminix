"""
Creator Support & Razorpay Payment Orchestration Service.
Enforces server-side amount/currency checks, idempotent order creation,
cryptographic verification, monotonic payment state transitions, masked audit logs,
user-scoped history, and admin analytics.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

try:
    from analysis_module.email_service import send_donation_notification_email
    from database.db import (
        CreatorDonation,
        HealthAuditEvent,
        PaymentWebhookEvent,
        get_session,
        log_security_event,
    )
    from payments.provider_interface import PaymentProviderInterface
    from payments.razorpay_provider import RazorpayProvider, RazorpayProviderError
except ImportError:
    from backend.analysis_module.email_service import send_donation_notification_email
    from backend.database.db import (
        CreatorDonation,
        HealthAuditEvent,
        PaymentWebhookEvent,
        get_session,
        log_security_event,
    )
    from backend.payments.provider_interface import PaymentProviderInterface
    from backend.payments.razorpay_provider import RazorpayProvider, RazorpayProviderError


SUPPORTED_CURRENCIES = {"INR": {"minor_factor": 100, "min_major": 10.0, "max_major": 50000.0}}

# Monotonic state rank prevents stale webhooks or late callbacks from regressing status.
STATUS_RANK = {
    "pending": 1,
    "created": 2,
    "failed": 2,
    "cancelled": 2,
    "authorized": 3,
    "captured": 4,
    "partially_refunded": 5,
    "refunded": 6,
}


def _mask_email(email: Optional[str]) -> Optional[str]:
    if not email or "@" not in email:
        return None
    local, dom = email.split("@", 1)
    prefix = local[:1] if local else "*"
    return f"{prefix}***@{dom}"


def _audit_payment_event(
    *,
    user_id: Optional[str],
    event_type: str,
    provider: str,
    details: Dict[str, Any],
) -> None:
    try:
        with get_session() as s:
            s.add(
                HealthAuditEvent(
                    user_id=str(user_id or "anonymous"),
                    event_type=f"payment_{event_type}",
                    provider=provider,
                    actor=str(user_id or "guest"),
                    details_json=details,
                    created_at=datetime.now(timezone.utc),
                )
            )
            s.commit()
    except Exception:
        pass


class CreatorSupportService:
    """Orchestrates creator contributions across pluggable payment gateways."""

    def __init__(self, provider: Optional[PaymentProviderInterface] = None) -> None:
        self._providers: Dict[str, PaymentProviderInterface] = {}
        default_provider = provider or RazorpayProvider()
        self._providers[default_provider.provider_id] = default_provider

    def get_provider(self, provider_id: str = "razorpay") -> PaymentProviderInterface:
        pid = (provider_id or "razorpay").lower().strip()
        prov = self._providers.get(pid)
        if not prov:
            raise RazorpayProviderError(f"Unsupported payment provider: {pid}", status_code=400, code="unsupported_provider")
        return prov

    @staticmethod
    def validate_amount_and_currency(amount: Any, currency: str = "INR") -> tuple[float, int, str]:
        curr = (currency or "INR").upper().strip()
        cfg = SUPPORTED_CURRENCIES.get(curr)
        if not cfg:
            raise RazorpayProviderError(f"Unsupported currency: {curr}", status_code=400, code="invalid_currency")
        try:
            amt_float = float(amount)
        except (TypeError, ValueError) as exc:
            raise RazorpayProviderError("Amount must be a valid number.", status_code=400, code="invalid_amount") from exc
        if not math.isfinite(amt_float) or amt_float <= 0:
            raise RazorpayProviderError("Contribution amount must be strictly positive.", status_code=400, code="invalid_amount")

        min_amt = float(os.getenv("CREATOR_SUPPORT_MIN_INR", str(cfg["min_major"])))
        max_amt = float(os.getenv("CREATOR_SUPPORT_MAX_INR", str(cfg["max_major"])))
        if amt_float < min_amt or amt_float > max_amt:
            raise RazorpayProviderError(
                f"Amount must be between {curr} {min_amt:.0f} and {curr} {max_amt:.0f}.",
                status_code=400,
                code="amount_out_of_bounds",
            )
        minor = int(round(amt_float * cfg["minor_factor"]))
        normalized_major = round(minor / cfg["minor_factor"], 2)
        return normalized_major, minor, curr

    def _serialize_donation(self, row: CreatorDonation, *, include_sensitive_email: bool = False) -> Dict[str, Any]:
        return {
            "id": row.id,
            "donation_id": row.donation_uuid or f"lum_don_{row.id}",
            "user_id": row.user_id,
            "display_name": "Anonymous Supporter" if row.anonymous else row.name,
            "email": row.email if include_sensitive_email else _mask_email(row.email),
            "amount": row.amount,
            "amount_paise": row.amount_paise,
            "currency": row.currency or "INR",
            "message": row.note,
            "anonymous": bool(row.anonymous),
            "payment_provider": row.payment_provider or "razorpay",
            "razorpay_order_id": row.provider_order_id,
            "razorpay_payment_id": row.provider_payment_id,
            "signature_verified": bool(row.provider_signature_verified),
            "payment_status": row.payment_status or "pending",
            "refund_status": row.refund_status or "none",
            "refund_id": row.refund_id,
            "refund_amount_paise": row.refund_amount_paise or 0,
            "receipt_number": row.receipt_number if row.payment_status in ("captured", "refunded", "partially_refunded") else None,
            "failure_reason": row.failure_reason,
            "created_at": row.created_at.isoformat() if row.created_at else None,
            "updated_at": row.updated_at.isoformat() if row.updated_at else None,
            "verified_at": row.verified_at.isoformat() if row.verified_at else None,
        }

    def create_support_order(
        self,
        *,
        user_id: Optional[str],
        client_ip: str,
        amount: Any,
        currency: str = "INR",
        display_name: Optional[str] = None,
        email: Optional[str] = None,
        message: Optional[str] = None,
        anonymous: bool = False,
        idempotency_key: Optional[str] = None,
        provider_id: str = "razorpay",
    ) -> Dict[str, Any]:
        provider = self.get_provider(provider_id)
        if not provider.is_configured():
            raise RazorpayProviderError(
                "Razorpay credentials are missing on the server (set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET).",
                status_code=503,
                code="razorpay_not_configured",
            )

        major_amt, minor_amt, curr = self.validate_amount_and_currency(amount, currency)
        clean_msg = (message or "").strip()[:500] or None
        clean_name = "Anonymous Supporter" if anonymous else ((display_name or "").strip()[:100] or "Luminix Supporter")
        clean_email = (email or "").strip().lower()[:255] or None
        idem = (idempotency_key or "").strip()[:120] or None

        with get_session() as s:
            if idem:
                existing = s.query(CreatorDonation).filter(CreatorDonation.idempotency_key == idem).first()
                if existing:
                    if existing.user_id and user_id and existing.user_id != str(user_id):
                        raise RazorpayProviderError("Idempotency key belongs to another session.", status_code=403, code="forbidden")
                    if existing.provider_order_id and existing.payment_status in ("created", "pending", "authorized", "captured"):
                        return {
                            "donation_id": existing.donation_uuid,
                            "order_id": existing.provider_order_id,
                            "amount": existing.amount,
                            "amount_paise": existing.amount_paise,
                            "currency": existing.currency,
                            "key_id": provider.get_public_key(),
                            "mode": "test" if provider.is_test_mode() else "live",
                            "payment_provider": provider.provider_id,
                            "payment_status": existing.payment_status,
                            "idempotent_replay": True,
                            "fee_disclosure": "No hidden platform convenience fee added by Luminix. Standard gateway processing fees apply per Razorpay terms.",
                        }

            donation_uuid = f"lum_don_{uuid.uuid4().hex[:16]}"
            receipt_num = f"LUM-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:8].upper()}"
            now = datetime.now(timezone.utc)
            row = CreatorDonation(
                donation_uuid=donation_uuid,
                user_id=str(user_id) if user_id else None,
                created_at=now,
                updated_at=now,
                client_ip=client_ip,
                name=clean_name,
                email=clean_email,
                amount=major_amt,
                currency=curr,
                amount_paise=minor_amt,
                note=clean_msg,
                channel=f"{provider.provider_id}_checkout",
                anonymous=1 if anonymous else 0,
                payment_provider=provider.provider_id,
                payment_status="pending",
                refund_status="none",
                receipt_number=receipt_num,
                idempotency_key=idem,
            )
            s.add(row)
            s.commit()
            s.refresh(row)

        try:
            order = provider.create_order(
                amount_minor=minor_amt,
                currency=curr,
                receipt=receipt_num,
                notes={
                    "donation_uuid": donation_uuid,
                    "purpose": "Luminix voluntary creator support",
                    "anonymous": "yes" if anonymous else "no",
                },
            )
            order_id = str(order.get("id") or "")
            if not order_id:
                raise RazorpayProviderError("Razorpay returned an empty order ID.", status_code=502, code="invalid_order_response")
        except Exception as exc:
            with get_session() as s:
                failed_row = s.query(CreatorDonation).filter(CreatorDonation.donation_uuid == donation_uuid).first()
                if failed_row:
                    failed_row.payment_status = "failed"
                    failed_row.failure_reason = str(exc)[:300]
                    failed_row.updated_at = datetime.now(timezone.utc)
                    s.commit()
            raise

        with get_session() as s:
            saved = s.query(CreatorDonation).filter(CreatorDonation.donation_uuid == donation_uuid).first()
            saved.provider_order_id = order_id
            saved.payment_status = "created"
            saved.updated_at = datetime.now(timezone.utc)
            s.commit()

        _audit_payment_event(
            user_id=user_id,
            event_type="order_created",
            provider=provider.provider_id,
            details={"donation_id": donation_uuid, "order_id": order_id, "amount_paise": minor_amt, "currency": curr},
        )
        return {
            "donation_id": donation_uuid,
            "order_id": order_id,
            "amount": major_amt,
            "amount_paise": minor_amt,
            "currency": curr,
            "key_id": provider.get_public_key(),
            "mode": "test" if provider.is_test_mode() else "live",
            "payment_provider": provider.provider_id,
            "payment_status": "created",
            "receipt_number": receipt_num,
            "idempotent_replay": False,
            "fee_disclosure": "No hidden platform convenience fee added by Luminix. Standard gateway processing fees apply per Razorpay terms.",
        }

    def verify_payment(
        self,
        *,
        user_id: Optional[str],
        client_ip: str,
        razorpay_order_id: str,
        razorpay_payment_id: str,
        razorpay_signature: str,
        expected_amount_paise: Optional[int] = None,
    ) -> Dict[str, Any]:
        with get_session() as s:
            row = s.query(CreatorDonation).filter(CreatorDonation.provider_order_id == razorpay_order_id).first()
            if not row:
                raise RazorpayProviderError("Order not found in Luminix ledger.", status_code=404, code="order_not_found")
            if row.user_id and user_id and row.user_id != str(user_id):
                raise RazorpayProviderError("You are not authorized to verify this contribution.", status_code=403, code="forbidden")

            # Check duplicate payment_id claimed on a different order
            other_pay = (
                s.query(CreatorDonation)
                .filter(
                    CreatorDonation.provider_payment_id == razorpay_payment_id,
                    CreatorDonation.provider_order_id != razorpay_order_id,
                )
                .first()
            )
            if other_pay:
                raise RazorpayProviderError("Payment ID is already associated with another order.", status_code=409, code="duplicate_payment")

            # Idempotent return when already captured with matching payment ID
            if row.payment_status in ("captured", "refunded", "partially_refunded") and row.provider_payment_id == razorpay_payment_id:
                return {"verified": True, "idempotent_replay": True, "donation": self._serialize_donation(row)}

            provider = self.get_provider(row.payment_provider or "razorpay")
            sig_ok = provider.verify_payment_signature(
                order_id=razorpay_order_id,
                payment_id=razorpay_payment_id,
                signature=razorpay_signature,
            )
            if not sig_ok:
                row.updated_at = datetime.now(timezone.utc)
                s.commit()
                log_security_event(
                    client_ip=client_ip,
                    event_type="razorpay_invalid_signature",
                    path="/api/creator-support/verify-payment",
                    method="POST",
                    status_code=400,
                    details=f"Invalid payment signature for order {razorpay_order_id}",
                )
                raise RazorpayProviderError("Invalid cryptographic payment signature.", status_code=400, code="invalid_signature")

            # Server-truth amount/currency verification against local order record & gateway fetch when reachable
            row_amount_paise = int(row.amount_paise or 0)
            row_currency = (row.currency or "INR").upper()
            if expected_amount_paise is not None and int(expected_amount_paise) != row_amount_paise:
                raise RazorpayProviderError("Submitted amount mismatch against server order.", status_code=400, code="amount_mismatch")

            if STATUS_RANK.get(row.payment_status or "created", 0) >= STATUS_RANK["refunded"]:
                raise RazorpayProviderError("Order has already been refunded.", status_code=409, code="invalid_state")

        # Release SQLite transaction lock before performing external gateway network I/O
        remote_pay = provider.fetch_payment(razorpay_payment_id)
        if remote_pay:
            rem_amt = remote_pay.get("amount")
            rem_curr = (remote_pay.get("currency") or "").upper()
            rem_order = remote_pay.get("order_id")
            if rem_order and rem_order != razorpay_order_id:
                raise RazorpayProviderError("Gateway order ID mismatch.", status_code=400, code="order_mismatch")
            if rem_amt is not None and int(rem_amt) != row_amount_paise:
                raise RazorpayProviderError("Gateway payment amount mismatch.", status_code=400, code="amount_mismatch")
            if rem_curr and rem_curr != row_currency:
                raise RazorpayProviderError("Gateway currency mismatch.", status_code=400, code="currency_mismatch")

        with get_session() as s:
            row = s.query(CreatorDonation).filter(CreatorDonation.provider_order_id == razorpay_order_id).first()
            if not row:
                raise RazorpayProviderError("Order not found in Luminix ledger.", status_code=404, code="order_not_found")
            if row.payment_status in ("captured", "refunded", "partially_refunded") and row.provider_payment_id == razorpay_payment_id:
                return {"verified": True, "idempotent_replay": True, "donation": self._serialize_donation(row)}
            if STATUS_RANK.get(row.payment_status or "created", 0) >= STATUS_RANK["refunded"]:
                raise RazorpayProviderError("Order has already been refunded.", status_code=409, code="invalid_state")
            other_pay = (
                s.query(CreatorDonation)
                .filter(
                    CreatorDonation.provider_payment_id == razorpay_payment_id,
                    CreatorDonation.provider_order_id != razorpay_order_id,
                )
                .first()
            )
            if other_pay:
                raise RazorpayProviderError("Payment ID is already associated with another order.", status_code=409, code="duplicate_payment")

            now = datetime.now(timezone.utc)
            row.provider_payment_id = razorpay_payment_id
            row.provider_signature_verified = 1
            row.payment_status = "captured"
            row.failure_reason = None
            row.verified_at = now
            row.updated_at = now
            if not row.receipt_number:
                row.receipt_number = f"LUM-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:8].upper()}"
            s.commit()
            s.refresh(row)
            raw_donor_email = row.email
            serialized = self._serialize_donation(row)

        _audit_payment_event(
            user_id=serialized.get("user_id") or user_id,
            event_type="verified_capture",
            provider="razorpay",
            details={"donation_id": serialized["donation_id"], "order_id": razorpay_order_id, "payment_id": razorpay_payment_id},
        )
        try:
            send_donation_notification_email(
                donor_name=serialized["display_name"],
                donor_email=raw_donor_email,
                amount=serialized["amount"],
                note=serialized["message"],
                channel="Razorpay Verified Checkout",
                client_ip=client_ip,
                currency=serialized.get("currency", "INR"),
            )
        except Exception:
            pass

        return {"verified": True, "idempotent_replay": False, "donation": serialized}

    def mark_checkout_failure_or_cancel(
        self,
        *,
        order_id: str,
        user_id: Optional[str],
        outcome: str,
        reason: Optional[str] = None,
        payment_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        target_status = "cancelled" if outcome == "cancelled" else "failed"
        with get_session() as s:
            row = s.query(CreatorDonation).filter(CreatorDonation.provider_order_id == order_id).first()
            if not row:
                raise RazorpayProviderError("Order not found.", status_code=404, code="order_not_found")
            if row.user_id and user_id and row.user_id != str(user_id):
                raise RazorpayProviderError("Unauthorized order access.", status_code=403, code="forbidden")
            if STATUS_RANK.get(row.payment_status or "created", 0) >= STATUS_RANK["authorized"]:
                return {"donation": self._serialize_donation(row), "ignored_already_paid": True}
            row.payment_status = target_status
            if payment_id and not row.provider_payment_id:
                row.provider_payment_id = payment_id[:128]
            row.failure_reason = (reason or target_status)[:300]
            row.updated_at = datetime.now(timezone.utc)
            s.commit()
            s.refresh(row)
            return {"donation": self._serialize_donation(row), "ignored_already_paid": False}

    def process_webhook(
        self,
        *,
        raw_body: bytes,
        signature: str,
        client_ip: str,
        event_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        provider = self.get_provider("razorpay")
        if not provider.verify_webhook_signature(raw_body=raw_body, signature=signature):
            log_security_event(
                client_ip=client_ip,
                event_type="razorpay_invalid_webhook_signature",
                path="/api/creator-support/webhook",
                method="POST",
                status_code=401,
                details="Rejected Razorpay webhook due to invalid X-Razorpay-Signature",
            )
            raise RazorpayProviderError("Invalid webhook signature.", status_code=401, code="invalid_webhook_signature")

        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception as exc:
            raise RazorpayProviderError("Malformed webhook JSON.", status_code=400, code="malformed_webhook") from exc

        event_type = str(payload.get("event") or "").strip()
        payload_hash = hashlib.sha256(raw_body).hexdigest()
        eff_event_id = (event_id or payload.get("event_id") or f"{event_type}:{payload_hash[:24]}").strip()

        pay_entity = ((payload.get("payload") or {}).get("payment") or {}).get("entity") or {}
        order_entity = ((payload.get("payload") or {}).get("order") or {}).get("entity") or {}
        ref_entity = ((payload.get("payload") or {}).get("refund") or {}).get("entity") or {}
        order_id = pay_entity.get("order_id") or order_entity.get("id")
        payment_id = pay_entity.get("id") or ref_entity.get("payment_id")

        with get_session() as s:
            existing_evt = s.query(PaymentWebhookEvent).filter(PaymentWebhookEvent.event_id == eff_event_id).first()
            if existing_evt:
                return {"status": "duplicate_ignored", "event_id": eff_event_id, "event_type": event_type}

            row = None
            if order_id:
                row = s.query(CreatorDonation).filter(CreatorDonation.provider_order_id == order_id).first()
            if not row and payment_id:
                row = s.query(CreatorDonation).filter(CreatorDonation.provider_payment_id == payment_id).first()

            now = datetime.now(timezone.utc)
            processed_note = "no_matching_order"
            if row:
                cur_rank = STATUS_RANK.get(row.payment_status or "pending", 0)
                if event_type == "payment.authorized" and cur_rank < STATUS_RANK["authorized"]:
                    row.payment_status = "authorized"
                    if payment_id:
                        row.provider_payment_id = payment_id
                    processed_note = "marked_authorized"
                elif event_type in ("payment.captured", "order.paid"):
                    rem_amt = pay_entity.get("amount") if pay_entity.get("amount") is not None else order_entity.get("amount")
                    if rem_amt is not None and int(rem_amt) != int(row.amount_paise or 0):
                        processed_note = "rejected_amount_mismatch"
                    elif cur_rank < STATUS_RANK["captured"]:
                        row.payment_status = "captured"
                        row.provider_signature_verified = 1
                        if payment_id:
                            row.provider_payment_id = payment_id
                        row.verified_at = row.verified_at or now
                        row.failure_reason = None
                        processed_note = "marked_captured"
                    else:
                        processed_note = "stale_or_already_captured"
                elif event_type == "payment.failed":
                    if cur_rank < STATUS_RANK["authorized"]:
                        row.payment_status = "failed"
                        if payment_id:
                            row.provider_payment_id = payment_id
                        row.failure_reason = str(pay_entity.get("error_description") or pay_entity.get("error_reason") or "Payment failed")[:300]
                        processed_note = "marked_failed"
                    else:
                        processed_note = "ignored_already_paid"
                elif event_type in ("refund.processed", "refund.created"):
                    ref_amt = int(ref_entity.get("amount") or row.amount_paise or 0)
                    row.refund_id = ref_entity.get("id") or row.refund_id
                    row.refund_amount_paise = ref_amt
                    row.refund_status = "processed" if event_type == "refund.processed" else "requested"
                    if event_type == "refund.processed":
                        row.payment_status = "refunded" if ref_amt >= int(row.amount_paise or 0) else "partially_refunded"
                    processed_note = f"refund_{row.refund_status}"
                else:
                    processed_note = f"ignored_event_{event_type}"
                row.updated_at = now

            s.add(
                PaymentWebhookEvent(
                    event_id=eff_event_id,
                    event_type=event_type or "unknown",
                    provider="razorpay",
                    provider_order_id=order_id,
                    provider_payment_id=payment_id,
                    payload_sha256=payload_hash,
                    processed_status=processed_note,
                    received_at=now,
                )
            )
            s.commit()

        _audit_payment_event(
            user_id=None,
            event_type="webhook",
            provider="razorpay",
            details={"event_id": eff_event_id, "event_type": event_type, "result": processed_note},
        )
        return {"status": "processed", "event_id": eff_event_id, "event_type": event_type, "result": processed_note}

    def get_payment_status(self, *, identifier: str, requester: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        is_admin = bool(requester and (requester.get("role") or "").lower() == "admin")
        req_uid = str(requester["id"]) if requester and requester.get("id") is not None else None
        with get_session() as s:
            row = (
                s.query(CreatorDonation)
                .filter(
                    (CreatorDonation.donation_uuid == identifier)
                    | (CreatorDonation.provider_order_id == identifier)
                    | (CreatorDonation.provider_payment_id == identifier)
                )
                .first()
            )
            if not row:
                raise RazorpayProviderError("Payment record not found.", status_code=404, code="not_found")
            if not is_admin:
                if row.user_id and row.user_id != req_uid:
                    raise RazorpayProviderError("Unauthorized payment status lookup.", status_code=403, code="forbidden")
                if not row.user_id and not req_uid and identifier == row.provider_payment_id:
                    # Do not allow anonymous guessing by payment IDs; order_id or donation_uuid required
                    raise RazorpayProviderError(
                        "Payment order_id or donation_id required for status lookup.",
                        status_code=403,
                        code="forbidden",
                    )
            return {"donation": self._serialize_donation(row, include_sensitive_email=(is_admin or (row.user_id and row.user_id == req_uid)))}

    def get_user_history(
        self,
        *,
        user_id: str,
        status_filter: Optional[str] = None,
        page: int = 1,
        page_size: int = 10,
    ) -> Dict[str, Any]:
        with get_session() as s:
            q = s.query(CreatorDonation).filter(CreatorDonation.user_id == str(user_id))
            st = (status_filter or "").lower().strip()
            if st and st != "all":
                if st == "successful":
                    q = q.filter(CreatorDonation.payment_status == "captured")
                elif st == "pending":
                    q = q.filter(CreatorDonation.payment_status.in_(("pending", "created", "authorized")))
                elif st == "refunded":
                    q = q.filter(CreatorDonation.payment_status.in_(("refunded", "partially_refunded")))
                else:
                    q = q.filter(CreatorDonation.payment_status == st)

            total = q.count()
            offset = max(0, (page - 1) * page_size)
            rows = (
                q.order_by(CreatorDonation.created_at.desc(), CreatorDonation.id.desc())
                .offset(offset)
                .limit(page_size)
                .all()
            )
            return {
                "page": page,
                "page_size": page_size,
                "total": total,
                "total_pages": max(1, (total + page_size - 1) // page_size),
                "donations": [self._serialize_donation(r, include_sensitive_email=True) for r in rows],
            }

    def get_public_summary(self) -> Dict[str, Any]:
        provider = self.get_provider("razorpay")
        with get_session() as s:
            captured = s.query(CreatorDonation).filter(CreatorDonation.payment_status == "captured").all()
            total_inr = round(sum(float(r.amount or 0.0) for r in captured if (r.currency or "INR") == "INR"), 2)
        min_inr = float(os.getenv("CREATOR_SUPPORT_MIN_INR", "10"))
        max_inr = float(os.getenv("CREATOR_SUPPORT_MAX_INR", "50000"))
        return {
            "provider": provider.provider_id,
            "razorpay_configured": provider.is_configured(),
            "mode": "test" if provider.is_test_mode() else "live",
            "public_key": provider.get_public_key(),
            "currency": "INR",
            "min_amount": min_inr,
            "max_amount": max_inr,
            "presets": [49, 99, 199, 499, 999],
            "total_verified_contributions": len(captured),
            "total_verified_amount": total_inr,
            "charitable_tax_deductible": False,
            "disclosure": "Voluntary creator support contributions are not tax-deductible charitable donations. No extra platform convenience fee added.",
        }

    def request_refund(
        self,
        *,
        identifier: str,
        requester: Dict[str, Any],
        reason: Optional[str] = None,
        amount_inr: Optional[float] = None,
    ) -> Dict[str, Any]:
        is_admin = (requester.get("role") or "").lower() == "admin"
        req_uid = str(requester.get("id") or "")
        with get_session() as s:
            row = (
                s.query(CreatorDonation)
                .filter(
                    (CreatorDonation.donation_uuid == identifier)
                    | (CreatorDonation.provider_order_id == identifier)
                    | (CreatorDonation.provider_payment_id == identifier)
                )
                .first()
            )
            if not row:
                raise RazorpayProviderError("Payment not found.", status_code=404, code="not_found")
            if not is_admin and row.user_id != req_uid:
                raise RazorpayProviderError("Only the contributor or an administrator may request a refund.", status_code=403, code="forbidden")
            if row.payment_status != "captured" or not row.provider_payment_id:
                raise RazorpayProviderError("Only captured payments with a gateway payment ID can be refunded.", status_code=400, code="not_refundable")
            if row.refund_status == "processed":
                return {"refunded": True, "idempotent_replay": True, "donation": self._serialize_donation(row)}

            total_paise = int(row.amount_paise or 0)
            refund_paise = int(round(float(amount_inr) * 100)) if amount_inr is not None else total_paise
            if refund_paise <= 0 or refund_paise > total_paise:
                raise RazorpayProviderError("Invalid refund amount.", status_code=400, code="invalid_refund_amount")

            provider = self.get_provider(row.payment_provider or "razorpay")
            target_row_id = row.id
            gateway_payment_id = row.provider_payment_id
            donation_ref = row.donation_uuid or str(row.id)

        # Perform external gateway refund call outside the DB transaction lock
        refund_resp = provider.create_refund(
            payment_id=gateway_payment_id,
            amount_minor=refund_paise,
            notes={"reason": (reason or "Supporter requested refund")[:200], "donation_id": donation_ref},
        )

        with get_session() as s:
            row = s.query(CreatorDonation).filter(CreatorDonation.id == target_row_id).first()
            if not row:
                raise RazorpayProviderError("Payment not found.", status_code=404, code="not_found")
            if row.refund_status == "processed":
                return {"refunded": True, "idempotent_replay": True, "donation": self._serialize_donation(row)}
            now = datetime.now(timezone.utc)
            row.refund_id = refund_resp.get("id")
            row.refund_amount_paise = refund_paise
            ref_st = str(refund_resp.get("status") or "processed").lower()
            row.refund_status = "processed" if ref_st == "processed" else "requested"
            row.payment_status = "refunded" if refund_paise >= int(row.amount_paise or 0) else "partially_refunded"
            row.updated_at = now
            s.commit()
            s.refresh(row)
            serialized = self._serialize_donation(row)

        _audit_payment_event(
            user_id=req_uid,
            event_type="refund_processed",
            provider="razorpay",
            details={"donation_id": serialized["donation_id"], "refund_id": serialized["refund_id"], "amount_paise": refund_paise},
        )
        return {"refunded": True, "idempotent_replay": False, "donation": serialized}

    def get_admin_overview(
        self,
        *,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        limit: int = 25,
    ) -> Dict[str, Any]:
        with get_session() as s:
            q = s.query(CreatorDonation)
            if start_date:
                try:
                    sd = datetime.fromisoformat(start_date.replace("Z", "+00:00"))
                    q = q.filter(CreatorDonation.created_at >= sd)
                except ValueError:
                    pass
            if end_date:
                try:
                    ed = datetime.fromisoformat(end_date.replace("Z", "+00:00"))
                    q = q.filter(CreatorDonation.created_at <= ed)
                except ValueError:
                    pass

            all_rows = q.order_by(CreatorDonation.created_at.desc(), CreatorDonation.id.desc()).all()
            captured = [r for r in all_rows if r.payment_status == "captured"]
            failed = [r for r in all_rows if r.payment_status in ("failed", "cancelled")]
            refunded = [r for r in all_rows if r.payment_status in ("refunded", "partially_refunded") or r.refund_status != "none"]
            pending = [r for r in all_rows if r.payment_status in ("pending", "created", "authorized")]
            webhook_count = s.query(PaymentWebhookEvent).count()

            def _admin_row(r: CreatorDonation) -> Dict[str, Any]:
                # Never unnecessarily expose raw donor email or private messages to admin view
                d = self._serialize_donation(r, include_sensitive_email=False)
                d["message"] = "[Present — hidden in admin list for privacy]" if r.note else None
                return d

            return {
                "total_verified_amount": round(sum(float(r.amount or 0.0) for r in captured), 2),
                "total_verified_count": len(captured),
                "failed_count": len(failed),
                "pending_count": len(pending),
                "refunded_count": len(refunded),
                "reconciled_webhook_events": webhook_count,
                "recent": [_admin_row(r) for r in all_rows[:limit]],
                "failed": [_admin_row(r) for r in failed[:limit]],
                "refunds": [_admin_row(r) for r in refunded[:limit]],
            }
