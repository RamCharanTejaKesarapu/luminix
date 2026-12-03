"""
Comprehensive Automated Test Suite for Luminix Automation Ecosystem (Phases 1-13).
Covers incremental sync, unit normalization, duplicate/overlap reconciliation,
deleted-record reconciliation, sleep/activity/heart/Luna intelligence, notifications
with cooldown/dedup, timezone & DST report boundaries, job recovery & dead-lettering,
permission revocation, token expiration, RBAC isolation, and failure resilience.
"""

from __future__ import annotations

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
from automation.intelligence import (  # noqa: E402
    analyze_heart_health,
    analyze_sleep_intelligence,
    evaluate_luna_insights,
)
from automation.notifications_reports import dispatch_notification, generate_health_report  # noqa: E402
from automation.scheduler import (  # noqa: E402
    check_expired_oauth_tokens,
    enqueue_job,
    recover_stale_jobs,
    requeue_dead_letter_job,
    run_pending_jobs,
    run_security_monitoring_sweep,
)
from automation.sync_engine import process_sync_batch, record_sync_failure  # noqa: E402
from database.db import (  # noqa: E402
    AutomationJob,
    HealthAggregate,
    HealthSyncCursor,
    User,
    get_session,
    init_db,
)


@pytest.fixture(autouse=True)
def isolated_db(tmp_path):
    """Provides a clean isolated SQLite database and reset firewall per test."""
    firewall.reset_state()
    db_file = tmp_path / "luminix_auto_test.sqlite"
    init_db(db_file)
    yield
    init_db("./data/health_intel.sqlite")


def _register_and_token(email: str, role: str = "user") -> tuple[int, str]:
    with get_session() as s:
        user = User(
            email=email,
            name=email.split("@")[0],
            password_hash=hash_password("TestPass@1234"),
            provider="email",
            role=role,
            token_version=1,
        )
        s.add(user)
        s.commit()
        s.refresh(user)
        uid = user.id
        tv = user.token_version
    token = create_access_token({"sub": str(uid), "email": email, "name": email, "token_version": tv})
    return uid, token


def test_incremental_sync_normalization_update_and_delete():
    client = TestClient(app)
    uid, token = _register_and_token(f"sync_{uuid.uuid4().hex[:6]}@test.com")
    headers = {"Authorization": f"Bearer {token}"}
    now = datetime.now(timezone.utc)

    # 1. Sync with unit conversion (km -> m, hours -> min, F -> C) and invalid outlier rejected
    res = client.post(
        "/api/v1/automation/sync/healthkit",
        headers=headers,
        json={
            "userId": str(uid),
            "cursor_token": "cursor-1",
            "use_ai": False,
            "samples": [
                {
                    "externalId": "dist-1",
                    "metric": "distance",
                    "value": 5.2,
                    "unit": "km",
                    "timestamp": now.isoformat(),
                },
                {
                    "externalId": "temp-1",
                    "metric": "body_temperature",
                    "value": 98.6,
                    "unit": "°F",
                    "timestamp": now.isoformat(),
                },
                {
                    "externalId": "bad-bp",
                    "metric": "blood_pressure",
                    "systolic": 80,
                    "diastolic": 110,  # invalid: diastolic >= systolic
                    "timestamp": now.isoformat(),
                },
                {
                    "externalId": "future-hr",
                    "metric": "heart_rate",
                    "value": 70,
                    "timestamp": (now + timedelta(days=5)).isoformat(),
                },
            ],
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["inserted"] == 2
    assert len(data["rejected"]) == 2
    assert data["cursor_token"] == "cursor-1"

    # 2. Duplicate vs Updated record detection
    res2 = client.post(
        "/api/v1/automation/sync/healthkit",
        headers=headers,
        json={
            "userId": str(uid),
            "cursor_token": "cursor-2",
            "use_ai": False,
            "samples": [
                {
                    "externalId": "dist-1",
                    "metric": "distance",
                    "value": 5.2,
                    "unit": "km",
                    "timestamp": now.isoformat(),
                },
                {
                    "externalId": "temp-1",
                    "metric": "body_temperature",
                    "value": 37.2,
                    "unit": "°C",
                    "timestamp": now.isoformat(),
                },
            ],
        },
    )
    assert res2.status_code == 200
    d2 = res2.json()
    assert d2["inserted"] == 0
    assert d2["deduplicated"] == 1
    assert d2["updated"] == 1

    # 3. Deleted-record reconciliation
    res3 = client.post(
        "/api/v1/automation/sync/healthkit",
        headers=headers,
        json={
            "userId": str(uid),
            "cursor_token": "cursor-3",
            "deleted_ids": ["temp-1"],
            "use_ai": False,
        },
    )
    assert res3.status_code == 200
    assert res3.json()["deleted"] == 1


def test_multi_device_overlap_reconciliation_and_no_zero_fill():
    uid = "multi_dev_user"
    ts = datetime(2026, 11, 20, 14, 0, tzinfo=timezone.utc).isoformat()

    # Apple Watch (healthkit) and Fitbit both report steps for the same day
    process_sync_batch(
        user_id=uid,
        provider="healthkit",
        samples=[{"metric": "steps", "value": 8200, "device": "Apple Watch", "timestamp": ts}],
    )
    process_sync_batch(
        user_id=uid,
        provider="fitbit",
        samples=[{"metric": "steps", "value": 7900, "device": "Fitbit Charge", "timestamp": ts}],
    )

    with get_session() as s:
        agg = (
            s.query(HealthAggregate)
            .filter(HealthAggregate.user_id == uid, HealthAggregate.period_type == "daily", HealthAggregate.period_key == "2026-11-20")
            .first()
        )
        assert agg is not None
        # Must NOT blindly sum 8200 + 7900 = 16100; priority device (healthkit) wins
        assert agg.steps == 8200
        # Missing metrics must stay None, never coerced to 0
        assert agg.sleep_duration_min is None
        assert agg.hrv_avg is None


def test_sleep_intelligence_incomplete_filtering_and_pattern_shift():
    uid = "sleep_user"
    base_day = datetime(2026, 11, 10, 7, 0, tzinfo=timezone.utc)
    samples = []
    # 5 consistent ~8h nights
    for i in range(5):
        d = base_day + timedelta(days=i)
        samples.append({
            "externalId": f"sleep-{i}",
            "metric": "sleep_duration",
            "value": 480,
            "unit": "min",
            "timestamp": d.isoformat(),
            "sleep_stages": {"rem": 95, "deep": 85, "light_core": 280, "awake": 20},
        })
    # Add 1 fragmentary 30-min record that should be ignored
    samples.append({
        "externalId": "sleep-frag",
        "metric": "sleep_duration",
        "value": 30,
        "unit": "min",
        "timestamp": (base_day + timedelta(days=5)).isoformat(),
    })
    # Add 1 night with big drop (5h = 300m -> 180 min shorter)
    samples.append({
        "externalId": "sleep-drop",
        "metric": "sleep_duration",
        "value": 300,
        "unit": "min",
        "timestamp": (base_day + timedelta(days=6)).isoformat(),
    })

    process_sync_batch(user_id=uid, provider="healthkit", samples=samples)
    intel = analyze_sleep_intelligence(uid)
    assert intel["available"] is True
    assert intel["nights_analyzed"] == 6
    assert intel["incomplete_records_ignored"] == 1
    assert intel["consistency_score"] is not None
    assert intel["pattern_shift"] is not None
    assert intel["pattern_shift"]["direction"] == "shorter"
    assert "not a medical-grade diagnosis" in intel["disclaimer"].lower()


def test_configurable_goals_and_heart_single_reading_guard():
    client = TestClient(app)
    uid, token = _register_and_token(f"goals_{uuid.uuid4().hex[:6]}@test.com")
    headers = {"Authorization": f"Bearer {token}"}

    # Update user goal away from default 10,000
    put_res = client.put(
        "/api/v1/automation/goals",
        headers=headers,
        json={"user_id": str(uid), "step_goal": 12500, "sleep_goal_hours": 7.5, "timezone_name": "America/New_York"},
    )
    assert put_res.status_code == 200
    assert put_res.json()["goals"]["step_goal"] == 12500

    sum_res = client.get(f"/api/v1/health/summary?user_id={uid}", headers=headers)
    assert sum_res.status_code == 200
    assert sum_res.json()["activity"]["step_goal"] == 12500

    # Heart single-reading outlier guard: 5 baseline readings ~62 bpm, then 1 outlier at 95 bpm
    base = datetime(2026, 11, 15, 8, 0, tzinfo=timezone.utc)
    hr_samples = [
        {"externalId": f"rhr-{i}", "metric": "resting_heart_rate", "value": 62.0, "timestamp": (base + timedelta(days=i)).isoformat()}
        for i in range(5)
    ]
    hr_samples.append({
        "externalId": "rhr-spike",
        "metric": "resting_heart_rate",
        "value": 95.0,
        "timestamp": (base + timedelta(days=5)).isoformat(),
    })
    process_sync_batch(user_id=str(uid), provider="healthkit", samples=hr_samples)
    heart = analyze_heart_health(str(uid))
    assert heart["resting_hr"]["baseline"] is not None
    # Must hold single spike for confirmation, NOT trigger sustained alert
    types = [c["type"] for c in heart["unusual_changes"]]
    assert "single_outlier_held_for_confirmation" in types
    assert "sustained_elevation" not in types


def test_luna_insight_deduplication_and_ai_failure_fallback(monkeypatch):
    uid = "luna_user"
    now = datetime.now(timezone.utc)
    process_sync_batch(
        user_id=uid,
        provider="healthkit",
        samples=[{"metric": "steps", "value": 11500, "timestamp": now.isoformat()}],
    )

    # Simulate Gemini raising an exception while GEMINI_API_KEY is set
    monkeypatch.setenv("GEMINI_API_KEY", "dummy-test-key")
    import analysis_module.gemini_integration as gi
    monkeypatch.setattr(gi, "generate_content_with_fallback", lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("AI timeout")))

    r1 = evaluate_luna_insights(uid, use_ai=True)
    assert r1["ai_mode"] == "rule_engine_fallback"
    assert r1["new_insights_count"] >= 1

    # Running again for the same data period must NOT repeat insights
    r2 = evaluate_luna_insights(uid, use_ai=True)
    assert r2["new_insights_count"] == 0


def test_notification_cooldown_deduplication_and_opt_out():
    uid = "notif_user"
    first = dispatch_notification(
        user_id=uid,
        category="daily_summary",
        title="Daily Summary",
        message="You walked 9,000 steps.",
        dedup_key="daily:2026-12-02",
        channels=["in_app", "email"],  # email not authorized -> skipped
    )
    assert first["dispatched"] is True
    assert len(first["records"]) == 1
    assert first["records"][0]["channel"] == "in_app"

    # Second identical notification within cooldown must be suppressed
    second = dispatch_notification(
        user_id=uid,
        category="daily_summary",
        title="Daily Summary",
        message="You walked 9,000 steps.",
        dedup_key="daily:2026-12-02",
    )
    assert second["dispatched"] is False
    assert second["status"] == "suppressed_cooldown"


def test_timezone_and_dst_transition_reports():
    client = TestClient(app)
    uid, token = _register_and_token(f"dst_{uuid.uuid4().hex[:6]}@test.com")
    headers = {"Authorization": f"Bearer {token}"}

    # Set America/New_York timezone
    client.put("/api/v1/automation/goals", headers=headers, json={"user_id": str(uid), "timezone_name": "America/New_York"})

    # 2026-11-01 is US DST fall-back day (EDT -> EST).
    # 04:30 UTC on Nov 1 = 00:30 EDT on Nov 1 (still Nov 1 in NY, whereas 03:30 UTC = Oct 31 23:30 EDT!)
    oct31_local = datetime(2026, 11, 1, 3, 30, tzinfo=timezone.utc).isoformat()
    nov01_local = datetime(2026, 11, 1, 4, 30, tzinfo=timezone.utc).isoformat()

    process_sync_batch(
        user_id=str(uid),
        provider="healthkit",
        samples=[
            {"externalId": "dst-1", "metric": "steps", "value": 4000, "timestamp": oct31_local},
            {"externalId": "dst-2", "metric": "steps", "value": 6500, "timestamp": nov01_local},
        ],
    )

    with get_session() as s:
        oct_agg = s.query(HealthAggregate).filter(HealthAggregate.user_id == str(uid), HealthAggregate.period_key == "2026-10-31").first()
        nov_agg = s.query(HealthAggregate).filter(HealthAggregate.user_id == str(uid), HealthAggregate.period_key == "2026-11-01").first()
        assert oct_agg is not None and oct_agg.steps == 4000
        assert nov_agg is not None and nov_agg.steps == 6500

    rep = generate_health_report(
        user_id=str(uid),
        report_type="daily",
        reference_time=datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc),
    )
    assert rep["timezone"] == "America/New_York"
    assert rep["period_start"] == "2026-11-01"
    assert rep["content"]["summary"]["steps"] == 6500


def test_job_queue_restart_recovery_backoff_and_dead_letter():
    # 1. Idempotency key deduplicates duplicate job submissions
    j1 = enqueue_job(job_type="process_health_aggregates", user_id="u1", idempotency_key="idem-1")
    j2 = enqueue_job(job_type="process_health_aggregates", user_id="u1", idempotency_key="idem-1")
    assert j1["id"] == j2["id"]

    # 2. Simulate crashed/stale running job -> app restart recovery
    j_stale = enqueue_job(job_type="process_health_aggregates", user_id="u1", idempotency_key="stale-1")
    with get_session() as s:
        row = s.query(AutomationJob).filter(AutomationJob.id == j_stale["id"]).first()
        row.status = "running"
        row.started_at = datetime.now(timezone.utc) - timedelta(minutes=20)
        row.attempts = 1
        s.commit()
    rec = recover_stale_jobs(stale_after_seconds=60)
    assert rec["recovered"] == 1

    # 3. Transient failure -> exponential backoff -> dead-letter after max_attempts
    failing = enqueue_job(job_type="always_fails", user_id="u1", idempotency_key="fail-1", max_attempts=2)
    run_pending_jobs(custom_handlers={"always_fails": lambda _j: (_ for _ in ()).throw(ConnectionError("network offline"))})
    with get_session() as s:
        row = s.query(AutomationJob).filter(AutomationJob.id == failing["id"]).first()
        assert row.status == "retrying"
        assert row.dead_lettered == 0
        # Advance scheduled_for to trigger final retry
        row.scheduled_for = datetime.now(timezone.utc) - timedelta(seconds=1)
        s.commit()

    run_pending_jobs(custom_handlers={"always_fails": lambda _j: (_ for _ in ()).throw(ConnectionError("network offline"))})
    with get_session() as s:
        row = s.query(AutomationJob).filter(AutomationJob.id == failing["id"]).first()
        assert row.status == "dead_letter"
        assert row.dead_lettered == 1

    # 4. Admin requeue resets job
    requeued = requeue_dead_letter_job(failing["id"])
    assert requeued is not None
    assert requeued["status"] == "pending"
    assert requeued["dead_lettered"] is False


def test_network_retry_permission_revocation_and_token_expiration():
    uid = "err_user"
    # Transient network error -> exponential backoff retrying
    f1 = record_sync_failure(user_id=uid, provider="healthkit", error_message="Connection timeout offline")
    assert f1["status"] == "retrying"
    assert f1["error_category"] == "timeout"
    assert f1["next_retry_at"] is not None

    # Permission revoked -> halt retries immediately (action_required)
    res_revoked = process_sync_batch(user_id=uid, provider="health_connect", permission_status="revoked")
    assert res_revoked["success"] is False
    assert res_revoked["status"] == "action_required"
    assert res_revoked["error_category"] == "permission_revoked"

    # Expired OAuth token -> flagged by token monitor
    with get_session() as s:
        s.add(
            HealthSyncCursor(
                user_id=uid,
                provider="fitbit",
                last_status="ok",
                token_expires_at=datetime.now(timezone.utc) - timedelta(hours=1),
            )
        )
        s.commit()
    tok_res = check_expired_oauth_tokens()
    assert tok_res["expired_tokens_flagged"] == 1

    # Unconfigured Fitbit/Garmin reports external credential requirement cleanly
    client = TestClient(app)
    uid2, tok2 = _register_and_token(f"fitbit_{uuid.uuid4().hex[:6]}@test.com")
    fit_res = client.post(
        "/api/v1/automation/sync/fitbit",
        headers={"Authorization": f"Bearer {tok2}"},
        json={"userId": str(uid2)},
    )
    assert fit_res.status_code == 200
    assert fit_res.json()["success"] is False
    assert fit_res.json()["status"] == "action_required"


def test_rbac_control_center_and_security_monitoring():
    client = TestClient(app)
    uid_user, user_token = _register_and_token(f"user_{uuid.uuid4().hex[:6]}@test.com", role="user")
    _uid_admin, admin_token = _register_and_token(f"admin_{uuid.uuid4().hex[:6]}@test.com", role="admin")

    # Regular user blocked from admin control center
    r_forbidden = client.get("/api/v1/automation/admin/control-center", headers={"Authorization": f"Bearer {user_token}"})
    assert r_forbidden.status_code == 403

    # Regular user blocked from accessing another user's automation status
    r_idor = client.get("/api/v1/automation/status?user_id=99999", headers={"Authorization": f"Bearer {user_token}"})
    assert r_idor.status_code == 403

    # Regular user can view own status
    r_own = client.get(f"/api/v1/automation/status?user_id={uid_user}", headers={"Authorization": f"Bearer {user_token}"})
    assert r_own.status_code == 200
    assert r_own.json()["scope"] == "user"

    # Admin can access control center and security monitor
    r_admin = client.get("/api/v1/automation/admin/control-center", headers={"Authorization": f"Bearer {admin_token}"})
    assert r_admin.status_code == 200
    body = r_admin.json()
    assert body["scope"] == "admin"
    assert "security_monitor" in body
    assert body["security_monitor"]["database_integrity"] == "ok"

    sweep = run_security_monitoring_sweep()
    assert "database_integrity" in sweep


def test_scheduler_lifecycle_and_database_failure_resilience(monkeypatch):
    import asyncio
    from automation.scheduler import AutomationScheduler, run_database_maintenance, run_maintenance_cycle

    # 1. Verify scheduler starts and stops cleanly
    async def _exercise():
        sched = AutomationScheduler(interval_seconds=60.0)
        await sched.start()
        assert sched.is_running is True
        await sched.stop()
        assert sched.is_running is False

    asyncio.run(_exercise())

    # 2. Verify maintenance cycle runs end-to-end
    maint = run_maintenance_cycle()
    assert maint["security_sweep"]["database_integrity"] == "ok"

    # 3. Verify database failure is caught gracefully without crashing maintenance or /health
    import database.db as db_mod
    class _BrokenSession:
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def execute(self, *_a): raise RuntimeError("simulated sqlite lock")

    monkeypatch.setattr("automation.scheduler.get_session", lambda: _BrokenSession())
    db_res = run_database_maintenance()
    assert "error:" in db_res["sqlite_integrity"]
    monkeypatch.undo()

    client = TestClient(app)
    health_res = client.get("/health")
    assert health_res.status_code == 200
    assert health_res.json()["status"] == "ok"


def test_quiet_hours_preview_redaction_recurring_reports_and_executions():
    from automation.notifications_reports import retry_pending_notifications
    from automation.scheduler import schedule_recurring_user_automations
    from automation.intelligence import update_user_settings
    from database.db import AutomationExecution, AutomationReport

    client = TestClient(app)
    uid, user_tok = _register_and_token(f"qh_{uuid.uuid4().hex[:6]}@test.com", role="user")
    _aid, admin_tok = _register_and_token(f"qhadm_{uuid.uuid4().hex[:6]}@test.com", role="admin")

    # Configure wraparound quiet hours covering all UTC hours right around now
    now_utc = datetime.now(timezone.utc)
    q_start = (now_utc - timedelta(hours=1)).strftime("%H:%M")
    q_end = (now_utc + timedelta(hours=2)).strftime("%H:%M")
    update_user_settings(
        str(uid),
        {
            "timezone_name": "UTC",
            "quiet_hours_start": q_start,
            "quiet_hours_end": q_end,
            "push_enabled": True,
            "mask_sensitive_previews": True,
        },
    )

    res_qh = dispatch_notification(
        user_id=str(uid),
        category="daily_summary",
        title="Heart & Activity Update",
        message="Steps 10200, HR 64 bpm",
        channels=["push", "in_app"],
        reference_time=now_utc,
    )
    assert res_qh["status"] == "deferred_quiet_hours"
    push_rec = next(r for r in res_qh["records"] if r["channel"] == "push")
    assert push_rec["preview_masked"] is True

    # Clear quiet hours and flush deferred notifications
    update_user_settings(str(uid), {"quiet_hours_start": "", "quiet_hours_end": ""})
    # Force due retry time via reference window bypass: update row next_retry_at
    from database.db import AutomationNotification
    with get_session() as s:
        s.query(AutomationNotification).filter(AutomationNotification.user_id == str(uid)).update(
            {"next_retry_at": now_utc - timedelta(minutes=1)}
        )
        s.commit()
    rel = retry_pending_notifications(limit=20)
    assert rel["delivered"] >= 2

    # Recurring report scheduler idempotency (never duplicates same daily period)
    sched_1 = schedule_recurring_user_automations(reference_time=now_utc)
    assert sched_1["scheduled"]["daily"] >= 1
    run_res = run_pending_jobs(limit=20)
    assert run_res["succeeded"] >= 1

    # Verify AutomationExecution logged & report not duplicated on re-trigger
    with get_session() as s:
        exec_count = s.query(AutomationExecution).count()
        assert exec_count >= 1
        rep_count_before = s.query(AutomationReport).filter(
            AutomationReport.user_id == str(uid), AutomationReport.report_type == "daily"
        ).count()
    # Re-generate with skip_if_exists via direct call
    rep_again = generate_health_report(user_id=str(uid), report_type="daily", reference_time=now_utc, skip_if_exists=True)
    assert rep_again["already_generated"] is True
    with get_session() as s:
        rep_count_after = s.query(AutomationReport).filter(
            AutomationReport.user_id == str(uid), AutomationReport.report_type == "daily"
        ).count()
        assert rep_count_after == rep_count_before

    # Enqueue a pending job & test admin safe cancel + DB backup + restore test + 6-section snapshot
    queued = enqueue_job(job_type="enforce_data_retention", user_id=str(uid))
    c_res = client.post(
        f"/api/v1/automation/admin/jobs/{queued['id']}/cancel",
        headers={"Authorization": f"Bearer {admin_tok}"},
    )
    assert c_res.status_code == 200
    assert c_res.json()["cancelled"] is True

    bkp_res = client.post(
        "/api/v1/automation/admin/database/backup",
        headers={"Authorization": f"Bearer {admin_tok}"},
    )
    assert bkp_res.status_code == 200
    bkp = bkp_res.json()
    assert bkp["integrity_status"] == "verified"
    assert bkp["restore_tested"] is True
    assert bkp["tables_verified"] > 5

    cc_res = client.get(
        "/api/v1/automation/admin/control-center",
        headers={"Authorization": f"Bearer {admin_tok}"},
    )
    assert cc_res.status_code == 200
    cc = cc_res.json()
    for required_key in (
        "provider_diagnostics",
        "jobs",
        "data_transfer",
        "ai_automation",
        "notifications",
        "database",
    ):
        assert required_key in cc
    assert len(cc["jobs"]["execution_history"]) >= 1
    assert cc["database"]["connected"] is True
    assert cc["database"]["backup_verification_status"] == "verified"
    fb_diag = next(p for p in cc["provider_diagnostics"] if p["provider"] == "fitbit")
    assert fb_diag["operational_status"] == "unconfigured"  # never hardcoded green

    # Analytics period endpoints
    for period in ("daily", "weekly", "monthly"):
        an_res = client.get(f"/api/health/analytics/{period}?user_id={uid}", headers={"Authorization": f"Bearer {user_tok}"})
        assert an_res.status_code == 200
        assert an_res.json()["period_type"] == period


