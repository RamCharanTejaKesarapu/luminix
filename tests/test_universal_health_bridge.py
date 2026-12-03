"""Comprehensive test suite for the Luminix Universal Health Data Bridge."""

from __future__ import annotations

import gzip
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend"))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from api.main import app  # noqa: E402
from auth.firewall import firewall  # noqa: E402
from auth.jwt_utils import create_access_token  # noqa: E402
from auth.passwords import hash_password  # noqa: E402
from database.db import (  # noqa: E402
    HealthOAuthToken,
    User,
    get_session,
    init_db,
)
from health_bridge import (  # noqa: E402
    HealthDataNormalizer,
    provider_registry,
)
from health_bridge.adapters import decrypt_secret, encrypt_secret  # noqa: E402


@pytest.fixture(autouse=True)
def isolated_bridge_db(tmp_path):
    """Provides a clean isolated SQLite database and reset firewall per test."""
    firewall.reset_state()
    db_file = tmp_path / "luminix_bridge_test.sqlite"
    init_db(db_file)
    yield
    init_db("./data/health_intel.sqlite")


def _register_user(email: str, role: str = "user") -> tuple[str, dict[str, str]]:
    with get_session() as s:
        user = User(
            email=email,
            name=email.split("@")[0],
            password_hash=hash_password("TestBridgePass@123"),
            provider="email",
            role=role,
            token_version=1,
        )
        s.add(user)
        s.commit()
        s.refresh(user)
        uid = str(user.id)
        tv = user.token_version
    token = create_access_token({"sub": uid, "email": email, "name": email, "token_version": tv})
    return uid, {"Authorization": f"Bearer {token}"}


def test_providers_catalog_and_external_oauth_readiness(monkeypatch):
    client = TestClient(app)
    uid, headers = _register_user(f"prov_{uuid.uuid4().hex[:6]}@luminix.test")

    res = client.get("/api/health/providers", headers=headers)
    assert res.status_code == 200
    body = res.json()
    provider_ids = {p["id"] for p in body["providers"]}
    assert {"health_connect", "healthkit", "fitbit", "garmin"} <= provider_ids
    assert "non_medical_disclaimer" in body

    # Unconfigured Fitbit should report missing env vars cleanly without faking OAuth
    monkeypatch.delenv("FITBIT_CLIENT_ID", raising=False)
    monkeypatch.delenv("FITBIT_CLIENT_SECRET", raising=False)
    fitbit_unconf = client.get("/api/health/oauth/fitbit/authorize", headers=headers)
    assert fitbit_unconf.status_code == 200
    assert fitbit_unconf.json()["configured"] is False
    assert fitbit_unconf.json()["auth_url"] is None

    # Configured Fitbit generates valid signed state URL
    monkeypatch.setenv("FITBIT_CLIENT_ID", "demo-fitbit-client-id")
    monkeypatch.setenv("FITBIT_CLIENT_SECRET", "demo-fitbit-secret")
    fitbit_conf = client.get("/api/health/oauth/fitbit/authorize", headers=headers)
    assert fitbit_conf.status_code == 200
    data = fitbit_conf.json()
    assert data["configured"] is True
    assert "https://www.fitbit.com/oauth2/authorize" in data["auth_url"]
    assert data["state"]

    # Tampered state on callback is rejected cleanly
    bad_cb = client.get("/api/health/oauth/fitbit/callback?code=abc&state=tampered")
    assert bad_cb.status_code == 400

    # Garmin Partner API unconfigured status
    monkeypatch.delenv("GARMIN_CONSUMER_KEY", raising=False)
    garmin_res = client.get("/api/health/oauth/garmin/status", headers=headers)
    assert garmin_res.status_code == 200
    assert garmin_res.json()["configured"] is False


def test_connections_permissions_and_idor_isolation():
    client = TestClient(app)
    uid_a, headers_a = _register_user(f"usera_{uuid.uuid4().hex[:6]}@luminix.test")
    uid_b, headers_b = _register_user(f"userb_{uuid.uuid4().hex[:6]}@luminix.test")

    # Create connection for User A
    c_res = client.post(
        "/api/health/connections",
        headers=headers_a,
        json={
            "provider": "healthkit",
            "device_name": "Apple Watch Series 9",
            "device_id": "aw-series9-a",
            "device_type": "smartwatch",
            "platform": "ios",
        },
    )
    assert c_res.status_code == 200
    conn_id = c_res.json()["connection"]["connection_id"]

    # IDOR check: User B must not read or delete User A's connection or specify user_id=uid_a
    assert client.get(f"/api/health/connections/{conn_id}", headers=headers_b).status_code == 404
    assert client.delete(f"/api/health/connections/{conn_id}", headers=headers_b).status_code == 404
    assert client.get(f"/api/health/summary?user_id={uid_a}", headers=headers_b).status_code == 403

    # Granular Permissions + Apple HealthKit opacity check
    p_res = client.post(
        "/api/health/permissions",
        headers=headers_a,
        json={
            "provider": "healthkit",
            "categories": {"activity": True, "heart": True, "sleep": True, "body": False, "other": False},
        },
    )
    assert p_res.status_code == 200
    status_res = client.get("/api/health/permissions/status?provider=healthkit", headers=headers_a)
    assert status_res.status_code == 200
    s_body = status_res.json()
    assert "apple_healthkit_note" in s_body
    assert "healthkit" in s_body["permissions"]

    # Delete connection by owner succeeds
    del_res = client.delete(f"/api/health/connections/{conn_id}", headers=headers_a)
    assert del_res.status_code == 200
    assert client.get("/api/health/connections", headers=headers_a).json()["count"] == 0


def test_normalizer_validation_and_sync_deduplication():
    client = TestClient(app)
    uid, headers = _register_user(f"norm_{uuid.uuid4().hex[:6]}@luminix.test")
    now = datetime.now(timezone.utc).replace(microsecond=0)

    # Unit normalizer unit tests
    norm_km, err_km = HealthDataNormalizer.normalize_record(
        {"metric_type": "distance", "value": 2.5, "unit": "km", "timestamp": now.isoformat()},
        default_user_id=uid,
        default_source="health_connect",
    )
    assert err_km is None and norm_km["value"] == pytest.approx(2500.0) and norm_km["unit"] == "m"

    norm_f, err_f = HealthDataNormalizer.normalize_record(
        {"metric_type": "body_temperature", "value": 98.6, "unit": "F", "timestamp": now.isoformat()},
        default_user_id=uid,
        default_source="healthkit",
    )
    assert err_f is None and norm_f["value"] == pytest.approx(37.0, abs=0.1) and norm_f["unit"] == "°C"

    norm_mmol, err_mmol = HealthDataNormalizer.normalize_record(
        {"metric_type": "blood_glucose", "value": 5.5, "unit": "mmol/L", "timestamp": now.isoformat()},
        default_user_id=uid,
        default_source="health_connect",
    )
    assert err_mmol is None and norm_mmol["value"] == pytest.approx(99.1, abs=0.5) and norm_mmol["unit"] == "mg/dL"

    # Batch sync with mixed valid conversions, sleep stage projection, workout projection, and invalid outliers
    samples = [
        {"metric_type": "steps", "value": 8420, "unit": "count", "timestamp": now.isoformat(), "source_app": "com.google.android.apps.fitness", "timezone_name": "Asia/Kolkata"},
        {"metric_type": "distance", "value": 5.2, "unit": "km", "timestamp": now.isoformat()},
        {"metric_type": "active_calories", "value": 410, "unit": "kcal", "timestamp": now.isoformat()},
        {"metric_type": "heart_rate", "value": 74, "unit": "bpm", "timestamp": now.isoformat()},
        {"metric_type": "resting_heart_rate", "value": 58, "unit": "bpm", "timestamp": now.isoformat()},
        {"metric_type": "hrv", "value": 64.5, "unit": "ms", "timestamp": now.isoformat()},
        {"metric_type": "spo2", "value": 98, "unit": "%", "timestamp": now.isoformat()},
        {"metric_type": "blood_pressure_systolic", "value": 118, "unit": "mmHg", "timestamp": now.isoformat()},
        {"metric_type": "blood_pressure_diastolic", "value": 76, "unit": "mmHg", "timestamp": now.isoformat()},
        {"metric_type": "weight", "value": 154.3, "unit": "lbs", "timestamp": now.isoformat()},
        {"metric_type": "respiratory_rate", "value": 15, "unit": "breaths/min", "timestamp": now.isoformat()},
        {
            "metric_type": "sleep_duration",
            "value": 7.5,
            "unit": "hours",
            "start_time": (now - timedelta(hours=7, minutes=30)).isoformat(),
            "end_time": now.isoformat(),
            "metadata": {"deep_minutes": 95, "rem_minutes": 110, "light_minutes": 215, "awake_minutes": 30},
        },
        {
            "metric_type": "workout_duration",
            "value": 45,
            "unit": "min",
            "start_time": (now - timedelta(hours=2)).isoformat(),
            "end_time": (now - timedelta(hours=1, minutes=15)).isoformat(),
            "metadata": {"activity_type": "running", "calories_kcal": 430, "distance_m": 6200, "avg_heart_rate": 148},
        },
        # Invalid records that must be cleanly rejected
        {"metric_type": "heart_rate", "value": 999, "unit": "bpm", "timestamp": now.isoformat()},
        {"metric_type": "steps", "value": -20, "unit": "count", "timestamp": now.isoformat()},
        {
            "metric_type": "sleep_duration",
            "value": 120,
            "unit": "min",
            "start_time": now.isoformat(),
            "end_time": (now - timedelta(hours=1)).isoformat(),
        },
    ]

    first_sync = client.post(
        "/api/health/sync",
        headers=headers,
        json={"provider": "health_connect", "sync_mode": "manual", "samples": samples},
    )
    assert first_sync.status_code == 200
    r1 = first_sync.json()
    assert r1["inserted"] >= 12
    assert r1["records_rejected"] == 3

    # Re-sending exact same payload must deduplicate cleanly without inserting duplicates
    second_sync = client.post(
        "/api/health/sync",
        headers=headers,
        json={"provider": "health_connect", "sync_mode": "incremental", "samples": samples[:13]},
    )
    assert second_sync.status_code == 200
    r2 = second_sync.json()
    assert r2["inserted"] == 0
    assert r2["deduplicated"] >= 12


def test_reconciliation_all_metric_endpoints_and_missing_null_semantics():
    client = TestClient(app)
    uid, headers = _register_user(f"recon_{uuid.uuid4().hex[:6]}@luminix.test")
    now = datetime.now(timezone.utc).replace(microsecond=0)

    # Empty state: missing metrics MUST be None/null — never coerced to 0 or placeholder
    empty_sum = client.get("/api/health/summary", headers=headers).json()
    assert empty_sum["has_data"] is False
    assert empty_sum["metrics"]["steps"] is None
    assert empty_sum["metrics"]["heart_rate"] is None
    assert empty_sum["metrics"]["blood_glucose"] is None

    # Sync overlapping steps from phone & higher-priority wearable
    client.post(
        "/api/health/sync",
        headers=headers,
        json={
            "provider": "health_connect",
            "samples": [{"metric_type": "steps", "value": 9100, "unit": "count", "source": "wearable", "timestamp": now.isoformat()}],
        },
    )
    client.post(
        "/api/health/sync",
        headers=headers,
        json={
            "provider": "healthkit",
            "samples": [{"metric_type": "steps", "value": 4200, "unit": "count", "source": "phone", "timestamp": (now - timedelta(minutes=20)).isoformat()}],
        },
    )

    recon = client.get("/api/health/sources-comparison?metric=steps", headers=headers)
    assert recon.status_code == 200
    rdata = recon.json()
    assert len(rdata["sources"]) >= 2
    assert rdata["selected_source"] == "wearable"

    # Query every documented read endpoint
    for ep in [
        "/api/health/steps",
        "/api/health/distance",
        "/api/health/calories",
        "/api/health/activity",
        "/api/health/workouts",
        "/api/health/heart-rate",
        "/api/health/resting-heart-rate",
        "/api/health/hrv",
        "/api/health/spo2",
        "/api/health/blood-pressure",
        "/api/health/sleep",
        "/api/health/sleep/stages",
        "/api/health/weight",
        "/api/health/temperature",
        "/api/health/glucose",
        "/api/health/respiratory-rate",
        "/api/health/sync/status",
        "/api/health/sync/history",
        "/api/health/trends?period_type=daily",
        "/api/health/trends?period_type=weekly",
        "/api/health/trends?period_type=monthly",
    ]:
        resp = client.get(ep, headers=headers)
        assert resp.status_code == 200, f"Endpoint failed: {ep}"


def test_luna_ai_health_context_and_truthfulness(monkeypatch):
    client = TestClient(app)
    uid, headers = _register_user(f"luna_{uuid.uuid4().hex[:6]}@luminix.test")

    # Force deterministic built-in Luna reasoning here so tests do not depend on external LLM latency
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)

    # Empty state chat
    chat_empty = client.post(
        "/v1/luna/chat",
        headers=headers,
        json={"message": "Analyze my sleep and resting heart rate recovery", "language": "en"},
    )
    assert chat_empty.status_code == 200
    assert chat_empty.json()["health_context_attached"] is False
    assert "no synced wearable or phone health records" in chat_empty.json()["reply"].lower()

    # After genuine sync
    now = datetime.now(timezone.utc).isoformat()
    client.post(
        "/api/health/sync",
        headers=headers,
        json={
            "provider": "healthkit",
            "samples": [
                {"metric_type": "resting_heart_rate", "value": 54, "unit": "bpm", "timestamp": now},
                {"metric_type": "hrv", "value": 72, "unit": "ms", "timestamp": now},
                {"metric_type": "sleep_duration", "value": 460, "unit": "min", "timestamp": now},
            ],
        },
    )

    insights = client.get("/api/health/insights", headers=headers).json()
    assert insights["has_synchronized_health_data"] is True
    assert insights["heart_snapshot"]["resting_hr_bpm"] == 54
    assert insights["heart_snapshot"]["hrv_ms"] == 72
    assert "not a medical-grade diagnosis" in insights["ai_safety_guardrail"].lower()

    chat_synced = client.post(
        "/v1/luna/chat",
        headers=headers,
        json={"message": "Analyze my sleep and resting heart rate recovery", "language": "en"},
    )
    assert chat_synced.status_code == 200
    c_body = chat_synced.json()
    assert c_body["health_context_attached"] is True
    assert "54" in c_body["reply"]
    assert "72" in c_body["reply"]


def test_dpdp_export_erasure_and_token_encryption():
    client = TestClient(app)
    uid, headers = _register_user(f"dpdp_{uuid.uuid4().hex[:6]}@luminix.test")

    # Encrypted token check
    fitbit = provider_registry.get("fitbit")
    secret_token = "fitbit-super-secret-token-value"
    assert encrypt_secret(secret_token) != secret_token
    assert decrypt_secret(encrypt_secret(secret_token)) == secret_token

    fitbit.store_tokens(uid, access_token=secret_token, refresh_token="refresh-xyz", scope="activity")
    with get_session() as s:
        row = s.query(HealthOAuthToken).filter(HealthOAuthToken.user_id == uid).first()
        assert row is not None
        assert secret_token not in row.encrypted_access_token
    assert fitbit.get_token_status(uid)["connected"] is True

    # Seed connection & sync record
    client.post(
        "/api/health/connections",
        headers=headers,
        json={"provider": "fitbit", "device_name": "Fitbit Charge 6", "platform": "cloud"},
    )
    client.post(
        "/api/health/sync",
        headers=headers,
        json={"provider": "fitbit", "samples": [{"metric_type": "steps", "value": 5120, "unit": "count"}]},
    )

    export_res = client.get("/api/health/data/export", headers=headers)
    assert export_res.status_code == 200
    exp = export_res.json()
    assert len(exp["samples"]) == 1
    assert len(exp["connections"]) == 1

    # Erase requires explicit confirm_erase=true
    assert client.delete("/api/health/data", headers=headers).status_code == 400
    erase_res = client.delete("/api/health/data?confirm_erase=true", headers=headers)
    assert erase_res.status_code == 200
    assert erase_res.json()["status"] == "erased"

    after_export = client.get("/api/health/data/export", headers=headers).json()
    assert after_export["samples"] == []
    assert after_export["connections"] == []
    assert fitbit.get_token_status(uid)["connected"] is False


def test_batch_sync_idempotency_errors_confirm_checkpoint_and_reconcile():
    client = TestClient(app)
    uid_a, headers_a = _register_user(f"batch_a_{uuid.uuid4().hex[:6]}@luminix.test")
    uid_b, headers_b = _register_user(f"batch_b_{uuid.uuid4().hex[:6]}@luminix.test")
    now = datetime.now(timezone.utc).replace(microsecond=0)

    # 1. Authentication & ownership enforcement
    unauth = client.post(
        "/api/health/sync/batches",
        json={"provider": "health_connect", "batch_id": "b_unauth", "records": []},
    )
    assert unauth.status_code == 401

    spoof_res = client.post(
        "/api/health/sync/batches",
        headers=headers_a,
        json={"user_id": uid_b, "provider": "health_connect", "batch_id": "b_spoof", "records": []},
    )
    assert spoof_res.status_code == 403

    mismatch_cnt = client.post(
        "/api/health/sync/batches",
        headers=headers_a,
        json={"provider": "health_connect", "batch_id": "b_cnt", "record_count": 5, "records": []},
    )
    assert mismatch_cnt.status_code == 400

    # 2. Gzip-compressed Android Health Connect batch with partial valid/invalid records
    batch_id = f"batch_{uuid.uuid4().hex[:10]}"
    payload = {
        "provider": "android_health_connect",
        "schema_version": "1.0",
        "batch_id": batch_id,
        "idempotency_key": f"idem-{batch_id}",
        "record_count": 5,
        "cursor": "hc_changes_tok_001",
        "anchor": "anchor_v1",
        "sync_mode": "manual",
        "records": [
            {
                "metric_type": "steps",
                "value": 7450,
                "unit": "count",
                "source": "health_connect",
                "source_app": "com.samsung.shealth",
                "source_device": "Samsung Galaxy Watch 6",
                "source_record_id": "hc_rec_steps_1",
                "start_time": now.isoformat(),
                "timestamp": now.isoformat(),
                "timezone_name": "Asia/Kolkata",
            },
            {
                "metric_type": "floors_climbed",
                "value": 12,
                "unit": "count",
                "source_app": "com.samsung.shealth",
                "source_record_id": "hc_rec_floors_1",
                "timestamp": now.isoformat(),
            },
            {
                "metric_type": "blood_glucose",
                "value": 5.4,
                "unit": "mmol/L",
                "source_record_id": "hc_rec_glucose_1",
                "timestamp": now.isoformat(),
            },
            {
                "metric_type": "sleep_duration",
                "value": 420,
                "unit": "min",
                "source_record_id": "hc_rec_sleep_1",
                "start_time": (now - timedelta(hours=7)).isoformat(),
                "end_time": now.isoformat(),
                "metadata": {"deep_minutes": 85, "rem_minutes": 95, "light_minutes": 220, "awake_minutes": 20},
            },
            {
                # Invalid physiological heart rate -> must fail cleanly into HealthSyncError
                "metric_type": "heart_rate",
                "value": 999,
                "unit": "bpm",
                "source_record_id": "hc_rec_bad_hr",
                "timestamp": now.isoformat(),
            },
        ],
    }
    gz_body = gzip.compress(json.dumps(payload).encode("utf-8"))
    b_res = client.post(
        "/api/health/sync/batches",
        headers={**headers_a, "Content-Encoding": "gzip", "Content-Type": "application/json"},
        content=gz_body,
    )
    assert b_res.status_code == 200
    b_data = b_res.json()
    assert b_data["batch_id"] == batch_id
    assert b_data["provider"] == "health_connect"
    assert b_data["status"] == "partial"
    assert b_data["inserted"] == 4
    assert b_data["rejected"] == 1
    assert b_data["idempotent_replay"] is False

    # 3. Inspect batch detail + errors & cross-user isolation
    detail = client.get(f"/api/health/sync/batches/{batch_id}", headers=headers_a)
    assert detail.status_code == 200
    d_body = detail.json()
    assert len(d_body["errors"]) == 1
    assert d_body["errors"][0]["source_record_id"] == "hc_rec_bad_hr"
    assert client.get(f"/api/health/sync/batches/{batch_id}", headers=headers_b).status_code == 404

    # 4. Idempotent replay does NOT duplicate records or rows
    replay = client.post("/api/health/sync/batches", headers=headers_a, json=payload)
    assert replay.status_code == 200
    assert replay.json()["idempotent_replay"] is True
    assert replay.json()["inserted"] == 4

    # Reusing same batch_id from user B is blocked
    cross_idem = client.post("/api/health/sync/batches", headers=headers_b, json=payload)
    assert cross_idem.status_code == 403

    # 5. Checkpoint persistence & client confirm
    cp = client.get("/api/health/sync/checkpoint?provider=android_health_connect", headers=headers_a)
    assert cp.status_code == 200
    assert cp.json()["latest"]["cursor_token"] == "hc_changes_tok_001"
    assert cp.json()["latest"]["anchor_value"] == "anchor_v1"

    conf = client.post("/api/health/sync/confirm", headers=headers_a, json={"batch_id": batch_id})
    assert conf.status_code == 200
    assert conf.json()["batch"]["status"] == "confirmed"
    assert conf.json()["batch"]["confirmed_at"] is not None

    # 6. List batches + Reconcile deletions & DPDP erasure
    listed = client.get("/api/health/sync/batches", headers=headers_a).json()
    assert listed["count"] == 1

    rec = client.post(
        "/api/health/sync/reconcile",
        headers=headers_a,
        json={"provider": "health_connect", "deleted_ids": ["hc_rec_floors_1"], "metric": "steps"},
    )
    assert rec.status_code == 200
    assert rec.json()["status"] == "reconciled"

    erase = client.delete("/api/health/data?confirm_erase=true", headers=headers_a)
    assert erase.status_code == 200
    assert erase.json()["deleted_counts"]["sync_batches"] == 1
    assert erase.json()["deleted_counts"]["sync_checkpoints"] == 1
    assert erase.json()["deleted_counts"]["sync_errors"] == 1


def test_apple_healthkit_watch_attribution_anchors_and_sleep_stages():
    client = TestClient(app)
    uid, headers = _register_user(f"hk_ios_{uuid.uuid4().hex[:6]}@luminix.test")
    now = datetime.now(timezone.utc).replace(microsecond=0)

    # Apple iOS read-denial opacity disclosure check
    perm_status = client.get("/api/health/permissions/status?provider=healthkit", headers=headers).json()
    assert "apple_healthkit_note" in perm_status
    assert "obscures whether read permissions were denied" in perm_status["apple_healthkit_note"].lower()

    anchor_blob = json.dumps({"steps": "b64_anchor_steps_01", "sleep_duration": "b64_anchor_sleep_02"})
    batch_id = f"hk_batch_{uuid.uuid4().hex[:8]}"
    hk_payload = {
        "provider": "apple_health",
        "schema_version": "1.0",
        "batch_id": batch_id,
        "idempotency_key": f"idem-{batch_id}",
        "anchor": anchor_blob,
        "sync_mode": "background",
        "records": [
            {
                "metric_type": "steps",
                "value": 3100,
                "unit": "count",
                "source": "healthkit",
                "source_app": "com.apple.health",
                "source_device": "iPhone16,1",
                "source_record_id": "hk-uuid-iphone-steps",
                "start_time": (now - timedelta(hours=3)).isoformat(),
                "end_time": (now - timedelta(hours=2)).isoformat(),
                "timestamp": (now - timedelta(hours=3)).isoformat(),
                "timezone_name": "America/Los_Angeles",
                "metadata": {"is_watch_originated": False, "product_type": "iPhone16,1"},
            },
            {
                "metric_type": "hrv",
                "value": 68.4,
                "unit": "ms",
                "source": "healthkit",
                "source_app": "com.apple.health",
                "source_device": "Watch7,5",
                "source_record_id": "hk-uuid-watch-hrv",
                "start_time": now.isoformat(),
                "timestamp": now.isoformat(),
                "timezone_name": "America/Los_Angeles",
                "metadata": {"is_watch_originated": True, "product_type": "Watch7,5"},
            },
            {
                "metric_type": "respiratory_rate",
                "value": 14.5,
                "unit": "breaths/min",
                "source": "healthkit",
                "source_device": "Watch7,5",
                "source_record_id": "hk-uuid-watch-resp",
                "timestamp": now.isoformat(),
            },
            {
                "metric_type": "sleep_duration",
                "value": 450,
                "unit": "min",
                "source": "healthkit",
                "source_device": "Watch7,5",
                "source_record_id": "hk-uuid-watch-sleep",
                "start_time": (now - timedelta(hours=8)).isoformat(),
                "end_time": (now - timedelta(minutes=30)).isoformat(),
                "metadata": {"deep_minutes": 92, "rem_minutes": 108, "light_minutes": 230, "awake_minutes": 20, "is_watch_originated": True},
            },
            {
                "metric_type": "workout_duration",
                "value": 38,
                "unit": "min",
                "source": "healthkit",
                "source_device": "Watch7,5",
                "source_record_id": "hk-uuid-watch-workout",
                "start_time": (now - timedelta(hours=2)).isoformat(),
                "end_time": (now - timedelta(hours=1, minutes=22)).isoformat(),
                "metadata": {"activity_type": "37", "calories_kcal": 345, "distance_m": 5100, "is_watch_originated": True},
            },
        ],
    }

    up = client.post("/api/health/sync/batches", headers=headers, json=hk_payload)
    assert up.status_code == 200
    assert up.json()["provider"] == "healthkit"
    assert up.json()["inserted"] == 5

    cp = client.get("/api/health/sync/checkpoint?provider=apple_health", headers=headers).json()
    assert cp["latest"]["anchor_value"] == anchor_blob

    # Verify Watch vs iPhone device attribution preserved in HealthRepository query
    hrv_items = client.get("/api/health/hrv", headers=headers).json()["items"]
    assert hrv_items[0]["source_device"] == "Watch7,5"
    step_items = client.get("/api/health/steps", headers=headers).json()["items"]
    assert step_items[0]["source_device"] == "iPhone16,1"

    # Reconcile deleted iPhone HealthKit UUID and confirm it drops from steps query
    rec = client.post(
        "/api/health/sync/reconcile",
        headers=headers,
        json={"provider": "apple_health", "deleted_ids": ["hk-uuid-iphone-steps"], "metric": "steps"},
    )
    assert rec.status_code == 200
    assert rec.json()["deleted"] == 1
    assert client.get("/api/health/steps", headers=headers).json()["total"] == 0


def test_expired_tokens_refresh_interrupted_recovery_updates_and_audit():
    client = TestClient(app)
    uid, headers = _register_user(f"sec_xfer_{uuid.uuid4().hex[:6]}@luminix.test")
    uid2, headers2 = _register_user(f"sec_xfer2_{uuid.uuid4().hex[:6]}@luminix.test")
    now = datetime.now(timezone.utc).replace(microsecond=0)

    # 1. Expired JWT rejected cleanly across refresh and sync routes; valid JWT refreshes
    expired_tok = create_access_token({"sub": uid, "email": "e@x.com", "token_version": 1}, expires_hours=-1)
    exp_headers = {"Authorization": f"Bearer {expired_tok}"}
    assert client.post("/api/health/sync/batches", headers=exp_headers, json={"provider": "healthkit", "batch_id": "exp_b", "records": []}).status_code == 401
    assert client.post("/v1/auth/refresh", headers=exp_headers).status_code == 401

    ref_res = client.post("/v1/auth/refresh", headers=headers)
    assert ref_res.status_code == 200
    fresh_headers = {"Authorization": f"Bearer {ref_res.json()['access_token']}"}

    # 2. Provenance preservation (source_app, timezone_name, source_device) + update reconciliation
    bid = f"prov_{uuid.uuid4().hex[:8]}"
    res1 = client.post(
        "/api/health/sync/batches",
        headers=fresh_headers,
        json={
            "provider": "health_connect",
            "batch_id": bid,
            "idempotency_key": bid,
            "records": [{
                "metric_type": "steps",
                "value": 3100,
                "unit": "count",
                "source_app": "com.garmin.android.apps.connectmobile",
                "source_device": "Forerunner 265",
                "source_record_id": "rec-upd-1",
                "timezone_name": "Asia/Tokyo",
                "timestamp": now.isoformat(),
            }, {
                "metric_type": "spo2",
                "value": 999,
                "unit": "%",
                "source_record_id": "rec-bad-spo2",
                "timestamp": now.isoformat(),
            }],
        },
    )
    assert res1.status_code == 200
    assert res1.json()["inserted"] == 1
    assert res1.json()["rejected"] == 1

    # Inspect user-scoped error log & audit log (cross-user returns 0)
    errs = client.get("/api/health/sync/errors", headers=fresh_headers).json()
    assert errs["count"] == 1
    assert errs["errors"][0]["source_record_id"] == "rec-bad-spo2"
    assert client.get("/api/health/sync/errors", headers=headers2).json()["count"] == 0

    audit = client.get("/api/health/audit", headers=fresh_headers).json()
    assert audit["count"] >= 1

    # Updated record value on same source_record_id must update rather than duplicate
    bid_upd = f"upd_{uuid.uuid4().hex[:8]}"
    res2 = client.post(
        "/api/health/sync/batches",
        headers=fresh_headers,
        json={
            "provider": "health_connect",
            "batch_id": bid_upd,
            "idempotency_key": bid_upd,
            "records": [{
                "metric_type": "steps",
                "value": 3450,
                "unit": "count",
                "source_app": "com.garmin.android.apps.connectmobile",
                "source_device": "Forerunner 265",
                "source_record_id": "rec-upd-1",
                "timezone_name": "Asia/Tokyo",
                "timestamp": now.isoformat(),
            }],
        },
    )
    assert res2.status_code == 200
    assert res2.json()["updated"] == 1
    assert res2.json()["inserted"] == 0

    queried = client.get("/api/health/steps", headers=fresh_headers).json()["items"]
    assert len(queried) == 1
    assert queried[0]["value"] == 3450
    assert queried[0]["source_app"] == "com.garmin.android.apps.connectmobile"
    assert queried[0]["timezone"] == "Asia/Tokyo"

    # Malformed JSON & oversized batch rejected cleanly
    bad_json = client.post("/api/health/sync/batches", headers={**fresh_headers, "Content-Type": "application/json"}, content=b"{bad-json")
    assert bad_json.status_code == 400
    too_many = client.post(
        "/api/health/sync/batches",
        headers=fresh_headers,
        json={"provider": "healthkit", "batch_id": "b_big", "records": [{"metric_type": "steps", "value": 1, "unit": "count"}] * 501},
    )
    assert too_many.status_code == 400
