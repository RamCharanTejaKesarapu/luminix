"""Comprehensive regression & security QA suite for Phase 5 fixes."""

from __future__ import annotations

import gzip
import os
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.main import app
from auth.firewall import firewall
from auth.jwt_utils import create_access_token
from auth.passwords import hash_password
from automation.scheduler import run_security_monitoring_sweep
from analysis_module.pdf_export import export_combined_pdf, iter_meal_slots
from analysis_module.email_service import _build_body_text
from api.health_bridge_routes import _decompress_gzip_bounded
from database.db import User, get_session, init_db
from nutrition_module.bmi_bmr import compute_nutrition_metrics, metrics_to_dict
from nutrition_module.meal_planner import build_weekly_plan
from nutrition_module.schemas import ActivityLevel, DietPreference, FitnessGoal, Gender, UserHealthProfile


@pytest.fixture(autouse=True)
def isolated_qa_db(tmp_path, monkeypatch):
    firewall.reset_state()
    monkeypatch.setenv("GEMINI_API_KEY", "")
    db_file = tmp_path / "luminix_qa_test.sqlite"
    init_db(db_file)
    yield tmp_path
    init_db("./data/health_intel.sqlite")


def _create_user_and_headers(role: str = "user") -> tuple[str, dict[str, str]]:
    email = f"qa_{role}_{uuid.uuid4().hex[:8]}@luminix.test"
    with get_session() as s:
        u = User(
            email=email,
            name=email.split("@")[0],
            password_hash=hash_password("QaPass@2026!"),
            provider="email",
            role=role,
            token_version=1,
        )
        s.add(u)
        s.commit()
        s.refresh(u)
        uid = str(u.id)
        tv = u.token_version
    tok = create_access_token({"sub": uid, "email": email, "name": email, "token_version": tv})
    return uid, {"Authorization": f"Bearer {tok}"}


def test_pdf_and_email_handle_real_list_meal_plan(tmp_path):
    """Regression BUG-004: PDF export and email summary handle list-based weekly meals cleanly."""
    profile = UserHealthProfile(
        age=28,
        gender=Gender.male,
        height_cm=178,
        weight_kg=76,
        activity_level=ActivityLevel.moderate,
        fitness_goal=FitnessGoal.maintenance,
        diet_preference=DietPreference.vegetarian,
        allergies=[],
    )
    metrics = compute_nutrition_metrics(profile)
    plan_dict = build_weekly_plan(profile, metrics).to_dict()
    assert isinstance(plan_dict["days"][0]["meals"], list)

    slots = iter_meal_slots(plan_dict["days"][0]["meals"], limit=4)
    assert len(slots) >= 1

    report = {
        "executive_summary": "Weekly clinical summary",
        "nutrition_analysis": {"anthropometrics": metrics_to_dict(metrics)},
        "meal_plan": plan_dict,
    }
    pdf_out = tmp_path / "weekly_test.pdf"
    export_combined_pdf(report, pdf_out)
    assert pdf_out.exists()
    assert pdf_out.read_bytes().startswith(b"%PDF-")

    email_txt = _build_body_text(report)
    assert "Sample day" in email_txt

    client = TestClient(app)
    exp_resp = client.post("/v1/export/pdf")
    assert exp_resp.status_code == 200
    assert exp_resp.content.startswith(b"%PDF-")


def test_cook_suggest_does_not_mutate_global_env_api_key(monkeypatch):
    """Regression BUG-006 / VULN-HIGH-03: custom request api_key must not overwrite os.environ."""
    from analysis_module import gemini_integration

    captured_keys = []

    def _fake_global_recipes(ingredients, cuisine="Global", spice_level="Medium", diet_preference="omnivore", api_key=None):
        captured_keys.append(api_key)
        return {
            "recipes": [
                {
                    "recipe_name": "Herb Grilled Paneer Bowl",
                    "cuisine": cuisine,
                    "spice_level": spice_level,
                    "prep_time_mins": 10,
                    "cook_time_mins": 15,
                    "total_time_mins": 25,
                    "difficulty": "Easy",
                    "servings": 2,
                    "calories_per_serving": 410,
                    "protein_per_serving_g": 24.0,
                    "carbs_per_serving_g": 40.0,
                    "fat_per_serving_g": 15.0,
                    "fiber_per_serving_g": 5.0,
                    "ingredients_needed": ["paneer", "garlic"],
                    "cooking_steps": ["Prep", "Sear", "Serve"],
                    "chef_tips": "Warm plate first.",
                    "summary": "Balanced bowl",
                }
            ]
        }

    monkeypatch.setenv("GEMINI_API_KEY", "server-default-sentinel")
    monkeypatch.setattr(gemini_integration, "generate_global_recipes_gemini", _fake_global_recipes)

    client = TestClient(app)
    res = client.post(
        "/v1/cook/suggest",
        json={
            "ingredients": "paneer, garlic",
            "cuisine": "Indian",
            "spice_level": "Medium",
            "api_key": "request-only-ephemeral-key",
        },
    )
    assert res.status_code == 200
    assert res.json()["source"] == "gemini"
    assert captured_keys == ["request-only-ephemeral-key"]
    assert os.environ.get("GEMINI_API_KEY") == "server-default-sentinel"


def test_firewall_logs_requires_admin_role():
    """Regression VULN-MED-04: /v1/auth/firewall/logs rejects unauth (401) and non-admin (403)."""
    client = TestClient(app)
    assert client.get("/v1/auth/firewall/logs").status_code == 401

    _uid, user_headers = _create_user_and_headers(role="user")
    _aid, admin_headers = _create_user_and_headers(role="admin")

    assert client.get("/v1/auth/firewall/logs", headers=user_headers).status_code == 403
    adm = client.get("/v1/auth/firewall/logs", headers=admin_headers)
    assert adm.status_code == 200
    assert isinstance(adm.json(), list)


def test_creator_support_and_health_batch_have_dedicated_rate_limits():
    """Regression VULN-MED-05: creator-support and health batch routes use dedicated buckets."""
    client = TestClient(app)
    _uid, headers = _create_user_and_headers(role="user")

    cs = client.post("/api/creator-support/create-order", json={"amount": 199, "currency": "INR"})
    assert cs.headers.get("X-RateLimit-Limit") == "20"

    hb = client.post(
        "/api/health/sync/batches",
        headers=headers,
        json={"provider": "healthkit", "batch_id": "qa_b1", "records": []},
    )
    assert hb.status_code == 200
    assert hb.headers.get("X-RateLimit-Limit") == "60"


def test_bounded_gzip_decompression_rejects_oversized_expansion():
    """Regression VULN-MED-07: gzip zip-bombs fail cleanly with 413 at gateway & route."""
    huge_payload = b" " * (1500 * 1024)
    compressed = gzip.compress(huge_payload)
    assert len(compressed) < 10_000

    with pytest.raises(Exception) as exc_info:
        _decompress_gzip_bounded(compressed, max_bytes=1024 * 1024)
    assert getattr(exc_info.value, "status_code", None) == 413

    client = TestClient(app)
    _uid, headers = _create_user_and_headers(role="user")
    resp = client.post(
        "/api/health/sync/batches",
        headers={**headers, "Content-Type": "application/json", "Content-Encoding": "gzip"},
        content=compressed,
    )
    assert resp.status_code == 413
    assert resp.headers.get("X-Firewall-Status") == "BLOCKED_PAYLOAD_TOO_LARGE"


def test_scheduler_monitoring_sweep_counts_export_audit_events():
    """Regression BUG-015: security sweep counts HealthAuditEvent(event_type='export')."""
    client = TestClient(app)
    _uid, headers = _create_user_and_headers(role="user")
    exp = client.get("/api/health/data/export", headers=headers)
    assert exp.status_code == 200

    sweep = run_security_monitoring_sweep()
    assert sweep["data_export_events"] >= 1


def test_pyproject_uses_pyjwt_not_python_jose():
    """Regression BUG-007: pyproject.toml uses PyJWT rather than vulnerable python-jose."""
    text = Path("pyproject.toml").read_text(encoding="utf-8")
    assert "PyJWT>=" in text
    assert "python-jose" not in text


def test_change_password_and_oauth_sync_security_guards():
    """Phase 7 regression: ChangePassword requires current_password; oauth-sync rejects unverified payloads."""
    client = TestClient(app)
    _uid, headers = _create_user_and_headers(role="user")

    cp_resp = client.post(
        "/v1/auth/change-password",
        headers=headers,
        json={"new_password": "NewStrongPassword@2026!"},
    )
    assert cp_resp.status_code == 422

    spoof_resp = client.post(
        "/v1/auth/oauth-sync",
        json={
            "provider": "google",
            "provider_id": "g-spoof-1",
            "email": "victim@luminix.com",
            "name": "Spoofer",
        },
    )
    assert spoof_resp.status_code == 401


def test_health_sync_isolation_ws_auth_and_custom_pdf_export():
    """Phase 7 regression: health sync forces auth userId, invalid WS tokens close, /v1/export/pdf accepts body."""
    from starlette.websockets import WebSocketDisconnect

    client = TestClient(app)
    uid, headers = _create_user_and_headers(role="user")

    sync_res = client.post(
        "/api/v1/health/sync",
        headers=headers,
        json={
            "source": "healthkit",
            "sync_mode": "incremental",
            "samples": [
                {"metric": "heart_rate", "value": 71.0, "unit": "bpm", "userId": "other_victim_user"}
            ],
        },
    )
    assert sync_res.status_code == 200
    assert sync_res.json()["user_id"] == uid

    with pytest.raises((WebSocketDisconnect, Exception)):
        with client.websocket_connect("/api/v1/health/live/ws?token=invalid.jwt.token"):
            pass

    pdf_res = client.post(
        "/v1/export/pdf",
        json={
            "executive_summary": "Custom clinical test export summary",
            "nutrition_analysis": {"anthropometrics": {"bmi": 22.4, "bmi_category": "Normal"}},
        },
    )
    assert pdf_res.status_code == 200
    assert pdf_res.content.startswith(b"%PDF-")


def test_donation_email_currency_inr_and_payment_status_enumeration_block(capsys):
    """Phase 7 regression: donation notification prints INR symbol and unauth payment_id status lookup returns 403."""
    from analysis_module.email_service import send_donation_notification_email
    from database.db import CreatorDonation

    ok, _msg = send_donation_notification_email(
        donor_name="Aarav",
        donor_email="aarav@example.com",
        amount=99.0,
        note="Keep building",
    )
    assert ok is True
    captured = capsys.readouterr()
    assert "₹99.00 INR" in captured.out
    assert "$99.00" not in captured.out

    anon_pay_id = f"pay_enum_{uuid.uuid4().hex[:8]}"
    anon_order_id = f"order_enum_{uuid.uuid4().hex[:8]}"
    with get_session() as s:
        s.add(
            CreatorDonation(
                donation_uuid=f"don_{uuid.uuid4().hex[:10]}",
                user_id=None,
                client_ip="127.0.0.1",
                name="Anon Supporter",
                email="anon@example.com",
                amount=99.0,
                amount_paise=9900,
                currency="INR",
                payment_provider="razorpay",
                provider_order_id=anon_order_id,
                provider_payment_id=anon_pay_id,
                payment_status="captured",
            )
        )
        s.commit()

    client = TestClient(app)
    resp = client.get(f"/api/creator-support/payment-status/{anon_pay_id}")
    assert resp.status_code == 403


def test_meal_photo_vision_5_per_day_quota_and_custom_api_key_bypass(monkeypatch):
    """Meal photo AI enforces 5 scans/day on shared server key and allows unlimited custom user keys across providers."""
    import base64
    import json as _json
    import httpx
    from api import main as api_main

    api_main._food_photo_daily_usage.clear()
    tiny_img_b64 = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0MOCK_JPEG_MEAL_PIXELS_1234567890").decode()

    client = TestClient(app)
    _uid, headers = _create_user_and_headers(role="user")

    # 1. Missing all keys -> honest 503 without burning daily quota
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("OPENAI_API_KEY", "")
    monkeypatch.setenv("OPENROUTER_API_KEY", "")
    no_key_res = client.post(
        "/v1/nutrition/ai-food-photo",
        headers=headers,
        json={"image_base64": tiny_img_b64, "mime_type": "image/jpeg", "meal_hint": "Paneer bowl"},
    )
    assert no_key_res.status_code == 503

    q0 = client.get("/v1/nutrition/ai-food-photo/quota", headers=headers)
    assert q0.status_code == 200
    assert q0.json()["remaining_today"] == 5

    # 2. Mock Vision HTTP calls for Gemini & OpenAI/OpenRouter
    captured_calls = []

    class _FakeResp:
        def __init__(self, status_code, payload):
            self.status_code = status_code
            self._payload = payload

        def json(self):
            return self._payload

    def _fake_httpx_post(url, headers=None, json=None, timeout=None):
        captured_calls.append({"url": url, "headers": headers or {}, "json": json})
        vision_json = _json.dumps({
            "food_name": "Paneer Bhurji & Multigrain Roti",
            "estimated_serving": "1 plate (340g)",
            "calories": 540,
            "protein_g": 27.5,
            "carbs_g": 48.0,
            "fat_g": 22.0,
            "fiber_g": 6.0,
            "micronutrients": ["Calcium", "Vitamin B12"],
            "detected_items": [{"name": "Paneer Bhurji", "portion": "180g", "calories": 340, "protein_g": 21.0, "carbs_g": 6.0, "fat_g": 18.0}],
            "health_score": 84,
            "confidence": "high",
            "analysis_notes": "Balanced vegetarian protein and complex carbs.",
        })
        if "generativelanguage.googleapis.com" in url:
            return _FakeResp(200, {"candidates": [{"content": {"parts": [{"text": vision_json}]}}]})
        return _FakeResp(200, {"choices": [{"message": {"content": vision_json}}]})

    monkeypatch.setattr(httpx, "post", _fake_httpx_post)
    monkeypatch.setenv("GEMINI_API_KEY", "AIzaServerDefaultKey12345")

    # 5 free scans succeed and decrement remaining_today cleanly
    for idx in range(5):
        ok_res = client.post(
            "/v1/nutrition/ai-food-photo",
            headers=headers,
            json={"image_base64": tiny_img_b64, "mime_type": "image/jpeg", "meal_hint": f"Meal {idx + 1}"},
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["analysis"]["calories"] == 540
        assert body["analysis"]["protein_g"] == 27.5
        assert body["quota"]["remaining_today"] == 4 - idx
        assert body["used_custom_key"] is False

    # 6th shared-key scan on same day is blocked with HTTP 429
    limit_res = client.post(
        "/v1/nutrition/ai-food-photo",
        headers=headers,
        json={"image_base64": tiny_img_b64, "mime_type": "image/jpeg"},
    )
    assert limit_res.status_code == 429

    # 3. Custom user API key bypasses the 5/day limit cleanly (Gemini & OpenAI keys)
    custom_gemini_res = client.post(
        "/v1/nutrition/ai-food-photo",
        headers=headers,
        json={"image_base64": tiny_img_b64, "mime_type": "image/jpeg", "api_key": "AIzaUserCustomKey9999"},
    )
    assert custom_gemini_res.status_code == 200
    assert custom_gemini_res.json()["used_custom_key"] is True
    assert custom_gemini_res.json()["quota"]["unlimited_custom_key"] is True
    assert captured_calls[-1]["headers"].get("x-goog-api-key") == "AIzaUserCustomKey9999"

    custom_openai_res = client.post(
        "/v1/nutrition/ai-food-photo",
        headers=headers,
        json={"image_base64": tiny_img_b64, "mime_type": "image/jpeg", "api_key": "sk-userCustomOpenAIKey1234"},
    )
    assert custom_openai_res.status_code == 200
    assert custom_openai_res.json()["provider"] == "openai"
    assert "api.openai.com" in captured_calls[-1]["url"]
    assert os.environ.get("GEMINI_API_KEY") == "AIzaServerDefaultKey12345"
