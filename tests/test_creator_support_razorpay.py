"""
Comprehensive Automated Test Suite for Luminix Creator Support & Razorpay Payment System.
Covers order creation, amount/currency bounds, anonymous & authenticated donations,
idempotency keys, Razorpay HMAC-SHA256 payment & raw-body webhook signatures,
duplicate & out-of-order webhooks, failure/cancellation, status polling, refunds,
user-scoped paginated history, and RBAC-protected admin telemetry.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import sys
import uuid

import pytest
from fastapi.testclient import TestClient

backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend"))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from api.main import app  # noqa: E402
from auth.firewall import firewall  # noqa: E402
from auth.jwt_utils import create_access_token  # noqa: E402
from auth.passwords import hash_password  # noqa: E402
from database.db import CreatorDonation, PaymentWebhookEvent, SecurityLog, User, get_session, init_db  # noqa: E402


TEST_KEY_ID = "rzp_test_luminix123456"
TEST_KEY_SECRET = "rzp_secret_unit_test_key_987654"
TEST_WEBHOOK_SECRET = "whsec_unit_test_secret_654321"


@pytest.fixture(autouse=True)
def isolated_env_and_db(tmp_path, monkeypatch):
    firewall.reset_state()
    db_file = tmp_path / "luminix_payments_test.sqlite"
    init_db(db_file)
    monkeypatch.setenv("RAZORPAY_KEY_ID", TEST_KEY_ID)
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", TEST_KEY_SECRET)
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", TEST_WEBHOOK_SECRET)
    monkeypatch.setenv("RAZORPAY_ENV", "test")

    # Mock httpx.Client requests to api.razorpay.com cleanly without network dependency
    order_seq = {"n": 100}

    class _MockResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload

        def json(self):
            return self._payload

    class _MockClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def post(self, url, auth=None, json=None):
            assert auth == (TEST_KEY_ID, TEST_KEY_SECRET)
            if url.endswith("/orders"):
                order_seq["n"] += 1
                oid = f"order_test_{order_seq['n']}"
                return _MockResp(200, {"id": oid, "amount": json["amount"], "currency": json["currency"], "status": "created"})
            if url.endswith("/refund"):
                return _MockResp(200, {"id": f"rfnd_test_{uuid.uuid4().hex[:8]}", "status": "processed", "amount": (json or {}).get("amount", 0)})
            return _MockResp(404, {})

        def get(self, url, auth=None):
            assert auth == (TEST_KEY_ID, TEST_KEY_SECRET)
            if "/payments/" in url:
                pid = url.rsplit("/", 1)[-1]
                # Fetch matching order & paise from SQLite unless intentionally overridden
                with get_session() as s:
                    row = s.query(CreatorDonation).filter(CreatorDonation.provider_payment_id == pid).first()
                    if row:
                        return _MockResp(200, {"id": pid, "order_id": row.provider_order_id, "amount": row.amount_paise, "currency": row.currency, "status": "captured"})
                return _MockResp(404, {})
            return _MockResp(404, {})

    monkeypatch.setattr("payments.razorpay_provider.httpx.Client", _MockClient)
    yield
    init_db("./data/health_intel.sqlite")


def _create_user(email: str, role: str = "user") -> tuple[int, str]:
    with get_session() as s:
        u = User(email=email, name=email.split("@")[0], password_hash=hash_password("Pass@12345"), provider="email", role=role, token_version=1)
        s.add(u)
        s.commit()
        s.refresh(u)
        uid = u.id
        tv = u.token_version
    tok = create_access_token({"sub": str(uid), "email": email, "name": email, "token_version": tv})
    return uid, tok


def _sign_payment(order_id: str, payment_id: str) -> str:
    return hmac.new(TEST_KEY_SECRET.encode("utf-8"), f"{order_id}|{payment_id}".encode("utf-8"), hashlib.sha256).hexdigest()


def _sign_webhook(raw_bytes: bytes) -> str:
    return hmac.new(TEST_WEBHOOK_SECRET.encode("utf-8"), raw_bytes, hashlib.sha256).hexdigest()


def test_unconfigured_razorpay_reports_honest_503_and_public_summary(monkeypatch):
    client = TestClient(app)
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)

    pub = client.get("/api/creator-support/public-summary")
    assert pub.status_code == 200
    assert pub.json()["razorpay_configured"] is False
    assert pub.json()["charitable_tax_deductible"] is False
    assert pub.json()["presets"] == [49, 99, 199, 499, 999]

    res = client.post("/api/creator-support/create-order", json={"amount": 199, "currency": "INR"})
    assert res.status_code == 503


def test_amount_validation_bounds_anonymous_and_idempotency():
    client = TestClient(app)

    # Zero, negative, below-min, above-max, invalid currency, NaN string rejected
    for bad_payload in (
        {"amount": 0, "currency": "INR"},
        {"amount": -50, "currency": "INR"},
        {"amount": 5, "currency": "INR"},
        {"amount": 90000, "currency": "INR"},
        {"amount": "not_a_number", "currency": "INR"},
        {"amount": 199, "currency": "USD"},
    ):
        r = client.post("/api/creator-support/create-order", json=bad_payload)
        assert r.status_code == 400

    # Valid anonymous contribution with Idempotency-Key
    idem = f"idem_{uuid.uuid4().hex[:8]}"
    r1 = client.post(
        "/api/creator-support/create-order",
        headers={"Idempotency-Key": idem},
        json={"amount": 251, "currency": "INR", "anonymous": True, "name": "IgnoredName", "message": "Keep building!"},
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["amount"] == 251.0
    assert d1["amount_paise"] == 25100
    assert d1["key_id"] == TEST_KEY_ID
    assert "key_secret" not in json.dumps(d1)
    assert d1["idempotent_replay"] is False

    # Replay with same idempotency key returns identical order without creating second row
    r2 = client.post(
        "/api/creator-support/create-order",
        headers={"Idempotency-Key": idem},
        json={"amount": 251, "currency": "INR", "anonymous": True},
    )
    assert r2.status_code == 200
    assert r2.json()["order_id"] == d1["order_id"]
    assert r2.json()["idempotent_replay"] is True


def test_full_payment_verification_signature_mismatch_failure_and_refund():
    client = TestClient(app)
    uid, tok = _create_user(f"donor_{uuid.uuid4().hex[:6]}@test.com", role="user")
    _uid2, tok2 = _create_user(f"other_{uuid.uuid4().hex[:6]}@test.com", role="user")
    headers = {"Authorization": f"Bearer {tok}"}

    # Create authenticated ₹499 order
    cr = client.post(
        "/api/creator-support/create-order",
        headers=headers,
        json={"amount": 499, "currency": "INR", "message": "Great work!"},
    )
    assert cr.status_code == 200
    order_id = cr.json()["order_id"]

    # Invalid signature must reject cleanly & log security event
    bad_v = client.post(
        "/api/creator-support/verify-payment",
        headers=headers,
        json={
            "razorpay_order_id": order_id,
            "razorpay_payment_id": "pay_test_111",
            "razorpay_signature": "deadbeef" * 8,
        },
    )
    assert bad_v.status_code == 400
    with get_session() as s:
        assert s.query(SecurityLog).filter(SecurityLog.event_type == "razorpay_invalid_signature").count() == 1

    # Amount mismatch rejected even with valid signature
    valid_sig = _sign_payment(order_id, "pay_test_111")
    amt_bad = client.post(
        "/api/creator-support/verify-payment",
        headers=headers,
        json={
            "razorpay_order_id": order_id,
            "razorpay_payment_id": "pay_test_111",
            "razorpay_signature": valid_sig,
            "expected_amount_paise": 100,
        },
    )
    assert amt_bad.status_code == 400

    # Cross-user verification rejected (BOLA)
    other_v = client.post(
        "/api/creator-support/verify-payment",
        headers={"Authorization": f"Bearer {tok2}"},
        json={
            "razorpay_order_id": order_id,
            "razorpay_payment_id": "pay_test_111",
            "razorpay_signature": valid_sig,
            "expected_amount_paise": 49900,
        },
    )
    assert other_v.status_code == 403

    # Legitimate verification captures payment & generates receipt
    ok_v = client.post(
        "/api/creator-support/verify-payment",
        headers=headers,
        json={
            "razorpay_order_id": order_id,
            "razorpay_payment_id": "pay_test_111",
            "razorpay_signature": valid_sig,
            "expected_amount_paise": 49900,
        },
    )
    assert ok_v.status_code == 200
    body = ok_v.json()
    assert body["verified"] is True
    assert body["donation"]["payment_status"] == "captured"
    assert body["donation"]["receipt_number"].startswith("LUM-")

    # Replaying identical verify-payment is idempotent
    dup_v = client.post(
        "/api/creator-support/verify-payment",
        headers=headers,
        json={
            "razorpay_order_id": order_id,
            "razorpay_payment_id": "pay_test_111",
            "razorpay_signature": valid_sig,
        },
    )
    assert dup_v.status_code == 200
    assert dup_v.json()["idempotent_replay"] is True

    # Checkout failure cannot overwrite already captured order
    fail_late = client.post(
        "/api/creator-support/payment-failed",
        headers=headers,
        json={"order_id": order_id, "outcome": "failed", "reason": "late callback"},
    )
    assert fail_late.status_code == 200
    assert fail_late.json()["ignored_already_paid"] is True

    # Cross-user refund blocked (403); owner refund succeeds
    bad_ref = client.post(
        "/api/creator-support/refund-request",
        headers={"Authorization": f"Bearer {tok2}"},
        json={"payment_or_donation_id": order_id, "reason": "steal refund"},
    )
    assert bad_ref.status_code == 403

    ok_ref = client.post(
        "/api/creator-support/refund-request",
        headers=headers,
        json={"payment_or_donation_id": order_id, "reason": "testing refund flow"},
    )
    assert ok_ref.status_code == 200
    assert ok_ref.json()["refunded"] is True
    assert ok_ref.json()["donation"]["payment_status"] == "refunded"


def test_webhook_signatures_idempotency_and_out_of_order_events():
    client = TestClient(app)
    _uid, tok = _create_user(f"wh_{uuid.uuid4().hex[:6]}@test.com")
    cr = client.post("/api/creator-support/create-order", headers={"Authorization": f"Bearer {tok}"}, json={"amount": 199})
    order_id = cr.json()["order_id"]

    # Invalid webhook signature -> 401
    raw_bad = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_wh_1", "order_id": order_id, "amount": 19900}}}}).encode("utf-8")
    r_bad = client.post(
        "/api/creator-support/webhook",
        content=raw_bad,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": "invalid_sig", "X-Razorpay-Event-Id": "evt_1"},
    )
    assert r_bad.status_code == 401

    # Valid captured webhook updates order cleanly
    raw_cap = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_wh_1", "order_id": order_id, "amount": 19900}}}}).encode("utf-8")
    r_cap = client.post(
        "/api/creator-support/webhook",
        content=raw_cap,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": _sign_webhook(raw_cap), "X-Razorpay-Event-Id": "evt_cap_1"},
    )
    assert r_cap.status_code == 200
    assert r_cap.json()["result"] == "marked_captured"

    # Duplicate event ID -> duplicate_ignored
    r_dup = client.post(
        "/api/creator-support/webhook",
        content=raw_cap,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": _sign_webhook(raw_cap), "X-Razorpay-Event-Id": "evt_cap_1"},
    )
    assert r_dup.status_code == 200
    assert r_dup.json()["status"] == "duplicate_ignored"

    # Out-of-order payment.authorized arriving after capture must NOT downgrade state
    raw_auth = json.dumps({"event": "payment.authorized", "payload": {"payment": {"entity": {"id": "pay_wh_1", "order_id": order_id, "amount": 19900}}}}).encode("utf-8")
    r_auth = client.post(
        "/api/creator-support/webhook",
        content=raw_auth,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": _sign_webhook(raw_auth), "X-Razorpay-Event-Id": "evt_auth_late"},
    )
    assert r_auth.status_code == 200
    st = client.get(f"/api/creator-support/payment-status/{order_id}", headers={"Authorization": f"Bearer {tok}"})
    assert st.status_code == 200
    assert st.json()["donation"]["payment_status"] == "captured"

    # Webhook order.paid (dual order + payment entity payload) also marks capture cleanly
    cr2 = client.post("/api/creator-support/create-order", headers={"Authorization": f"Bearer {tok}"}, json={"amount": 299})
    order_id2 = cr2.json()["order_id"]
    raw_op = json.dumps({
        "event": "order.paid",
        "payload": {
            "order": {"entity": {"id": order_id2, "amount": 29900, "status": "paid"}},
            "payment": {"entity": {"id": "pay_op_1", "order_id": order_id2, "amount": 29900, "status": "captured"}},
        },
    }).encode("utf-8")
    r_op = client.post(
        "/api/creator-support/webhook",
        content=raw_op,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": _sign_webhook(raw_op), "X-Razorpay-Event-Id": "evt_order_paid_1"},
    )
    assert r_op.status_code == 200
    assert r_op.json()["result"] == "marked_captured"

    # Webhook refund.processed updates status to refunded
    raw_ref = json.dumps({"event": "refund.processed", "payload": {"refund": {"entity": {"id": "rfnd_wh_1", "payment_id": "pay_wh_1", "amount": 19900}}}}).encode("utf-8")
    r_ref = client.post(
        "/api/creator-support/webhook",
        content=raw_ref,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": _sign_webhook(raw_ref), "X-Razorpay-Event-Id": "evt_ref_1"},
    )
    assert r_ref.status_code == 200
    assert r_ref.json()["result"] == "refund_processed"


def test_history_isolation_pagination_and_admin_rbac():
    client = TestClient(app)
    uid1, tok1 = _create_user(f"hist1_{uuid.uuid4().hex[:6]}@test.com", role="user")
    _uid2, tok2 = _create_user(f"hist2_{uuid.uuid4().hex[:6]}@test.com", role="user")
    _aid, adm_tok = _create_user(f"adm_{uuid.uuid4().hex[:6]}@test.com", role="admin")

    # Unauthenticated history rejected (401)
    assert client.get("/api/creator-support/my-donations").status_code == 401

    # User 1 creates & verifies 1 payment + cancels 1 order; User 2 creates 1 order
    c1 = client.post("/api/creator-support/create-order", headers={"Authorization": f"Bearer {tok1}"}, json={"amount": 99, "message": "Secret donor note"})
    oid1 = c1.json()["order_id"]
    client.post(
        "/api/creator-support/verify-payment",
        headers={"Authorization": f"Bearer {tok1}"},
        json={"razorpay_order_id": oid1, "razorpay_payment_id": "pay_u1_1", "razorpay_signature": _sign_payment(oid1, "pay_u1_1")},
    )
    c_cancel = client.post("/api/creator-support/create-order", headers={"Authorization": f"Bearer {tok1}"}, json={"amount": 49})
    client.post("/api/creator-support/payment-failed", headers={"Authorization": f"Bearer {tok1}"}, json={"order_id": c_cancel.json()["order_id"], "outcome": "cancelled"})

    client.post("/api/creator-support/create-order", headers={"Authorization": f"Bearer {tok2}"}, json={"amount": 999})

    # User 1 history sees only User 1 records & filtering works
    h_all = client.get("/api/creator-support/my-donations?status=all&page=1&page_size=1", headers={"Authorization": f"Bearer {tok1}"})
    assert h_all.status_code == 200
    assert h_all.json()["total"] == 2
    assert h_all.json()["total_pages"] == 2

    h_ok = client.get("/api/creator-support/my-donations?status=successful", headers={"Authorization": f"Bearer {tok1}"})
    assert h_ok.json()["total"] == 1
    assert h_ok.json()["donations"][0]["amount"] == 99.0

    # Admin RBAC: non-admin blocked (403); admin receives aggregated metrics without exposing raw donor messages or unmasked emails
    assert client.get("/api/creator-support/admin/overview", headers={"Authorization": f"Bearer {tok1}"}).status_code == 403
    adm = client.get("/api/creator-support/admin/overview", headers={"Authorization": f"Bearer {adm_tok}"})
    assert adm.status_code == 200
    adm_data = adm.json()
    assert adm_data["total_verified_amount"] == 99.0
    assert adm_data["total_verified_count"] == 1
    assert "Secret donor note" not in json.dumps(adm_data)
    assert "hist1_" not in json.dumps(adm_data)  # masked as h***@...

    # SPA HTML routes serve HTTP 200 cleanly
    assert client.get("/support-creator").status_code == 200
    assert client.get("/support-history").status_code == 200
