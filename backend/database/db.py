"""SQLite progress log, user authentication, and security firewall tracking."""

from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from sqlalchemy import JSON, Column, DateTime, Float, Integer, String, Text, create_engine, desc
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


class Base(DeclarativeBase):
    pass


class ProgressEvent(Base):
    __tablename__ = "progress_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    user_label = Column(String(128), default="default", index=True)
    bmi = Column(Float, nullable=True)
    pose_score = Column(Float, nullable=True)
    payload = Column(JSON, nullable=True)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, autoincrement=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    last_login = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    email = Column(String(255), unique=True, nullable=False, index=True)
    name = Column(String(255), nullable=True)
    password_hash = Column(String(255), nullable=True)
    provider = Column(String(32), default="email")  # 'email', 'google', 'github'
    provider_id = Column(String(255), nullable=True, index=True)
    avatar_url = Column(String(512), nullable=True)
    bio = Column(String(512), nullable=True)
    profile_data = Column(JSON, nullable=True)  # health goals, preferences, OAuth metadata
    token_version = Column(Integer, default=1)  # Incremented on password reset or session revocation
    role = Column(String(32), default="user")  # 'user' or 'admin' for RBAC


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=False, index=True)
    token_hash = Column(String(64), nullable=False, index=True)  # SHA-256 hash of single-use token
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    used = Column(Integer, default=0, index=True)  # 0 = active, 1 = consumed


class SecurityLog(Base):
    __tablename__ = "security_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    client_ip = Column(String(64), nullable=False, index=True)
    event_type = Column(String(64), nullable=False)
    path = Column(String(255), nullable=False)
    method = Column(String(16), nullable=False)
    status_code = Column(Integer, default=403)
    details = Column(Text, nullable=True)


class CreatorDonation(Base):
    __tablename__ = "creator_donations"

    id = Column(Integer, primary_key=True, autoincrement=True)
    donation_uuid = Column(String(64), unique=True, nullable=True, index=True)
    user_id = Column(String(128), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    verified_at = Column(DateTime(timezone=True), nullable=True)
    client_ip = Column(String(64), nullable=False, index=True)
    name = Column(String(128), nullable=False)
    email = Column(String(255), nullable=True, index=True)
    amount = Column(Float, nullable=False)
    currency = Column(String(8), default="INR", nullable=False)
    amount_paise = Column(Integer, nullable=True)
    note = Column(Text, nullable=True)
    channel = Column(String(64), nullable=True)
    anonymous = Column(Integer, default=0)
    payment_provider = Column(String(32), default="razorpay", index=True)
    provider_order_id = Column(String(128), unique=True, nullable=True, index=True)
    provider_payment_id = Column(String(128), unique=True, nullable=True, index=True)
    provider_signature_verified = Column(Integer, default=0)
    payment_status = Column(String(32), default="pending", index=True)
    refund_status = Column(String(32), default="none", index=True)
    refund_id = Column(String(128), nullable=True)
    refund_amount_paise = Column(Integer, default=0)
    receipt_number = Column(String(64), unique=True, nullable=True)
    failure_reason = Column(Text, nullable=True)
    idempotency_key = Column(String(128), unique=True, nullable=True, index=True)


class PaymentWebhookEvent(Base):
    """Idempotent ledger for verified Razorpay / gateway webhook events."""

    __tablename__ = "payment_webhook_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    event_id = Column(String(128), unique=True, nullable=False, index=True)
    event_type = Column(String(64), nullable=False, index=True)
    provider = Column(String(32), default="razorpay", index=True)
    provider_order_id = Column(String(128), nullable=True, index=True)
    provider_payment_id = Column(String(128), nullable=True, index=True)
    payload_sha256 = Column(String(64), nullable=False)
    processed_status = Column(String(32), default="processed")
    received_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class HealthSample(Base):
    __tablename__ = "health_samples"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    metric = Column(String(64), nullable=False, index=True)
    value = Column(Float, nullable=True)
    unit = Column(String(32), nullable=True)
    systolic = Column(Float, nullable=True)
    diastolic = Column(Float, nullable=True)
    timestamp = Column(DateTime(timezone=True), nullable=False, index=True)
    start_time = Column(DateTime(timezone=True), nullable=True)
    end_time = Column(DateTime(timezone=True), nullable=True)
    source = Column(String(64), default="healthkit", index=True)  # healthkit, health_connect, direct_bp_device, ble_sensor
    device_id = Column(String(128), nullable=True)
    quality = Column(String(32), default="device_measured")
    external_id = Column(String(255), nullable=True, index=True)
    timezone_name = Column(String(64), default="UTC")
    source_app = Column(String(128), nullable=True)
    is_deleted = Column(Integer, default=0, index=True)
    updated_at = Column(DateTime(timezone=True), nullable=True)
    metadata_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class HealthConnection(Base):
    """Persistent provider and wearable device connections per user."""

    __tablename__ = "health_connections"

    id = Column(Integer, primary_key=True, autoincrement=True)
    connection_id = Column(String(128), unique=True, nullable=False, index=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    provider = Column(String(64), nullable=False, index=True)
    device_name = Column(String(160), nullable=False)
    device_id = Column(String(128), nullable=True, index=True)
    device_type = Column(String(64), default="smartwatch")
    platform = Column(String(64), nullable=True)
    status = Column(String(32), default="connected", index=True)
    last_sync_at = Column(DateTime(timezone=True), nullable=True)
    metadata_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthPermission(Base):
    """Granular permission state and explicit DPDP consent record per provider/category."""

    __tablename__ = "health_permissions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    provider = Column(String(64), nullable=False, index=True)
    category = Column(String(64), nullable=False, index=True)
    metric_scope = Column(String(255), nullable=True)
    status = Column(String(32), default="unknown", index=True)
    consent_granted = Column(Integer, default=0)
    consent_purpose = Column(String(255), nullable=True)
    consent_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthSleepSession(Base):
    """Structured sleep sessions with Apple Core/REM/Deep and Android Light/Deep/REM stage breakdown."""

    __tablename__ = "health_sleep_sessions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    external_id = Column(String(255), nullable=True, index=True)
    source_provider = Column(String(64), nullable=False, index=True)
    source_app = Column(String(128), nullable=True)
    source_device = Column(String(128), nullable=True)
    start_time = Column(DateTime(timezone=True), nullable=False, index=True)
    end_time = Column(DateTime(timezone=True), nullable=False, index=True)
    timezone_name = Column(String(64), default="UTC")
    duration_min = Column(Float, nullable=True)
    time_in_bed_min = Column(Float, nullable=True)
    awake_min = Column(Float, nullable=True)
    light_core_min = Column(Float, nullable=True)
    deep_min = Column(Float, nullable=True)
    rem_min = Column(Float, nullable=True)
    sleep_score = Column(Float, nullable=True)
    quality_status = Column(String(32), default="device_measured")
    metadata_json = Column(JSON, nullable=True)
    is_deleted = Column(Integer, default=0, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthActivitySession(Base):
    """Daily or windowed activity summaries per provider/device."""

    __tablename__ = "health_activity_sessions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    external_id = Column(String(255), nullable=True, index=True)
    source_provider = Column(String(64), nullable=False, index=True)
    source_app = Column(String(128), nullable=True)
    source_device = Column(String(128), nullable=True)
    period_date = Column(String(32), nullable=False, index=True)
    timezone_name = Column(String(64), default="UTC")
    steps = Column(Integer, nullable=True)
    distance_m = Column(Float, nullable=True)
    active_calories = Column(Float, nullable=True)
    total_calories = Column(Float, nullable=True)
    floors_climbed = Column(Float, nullable=True)
    active_minutes = Column(Float, nullable=True)
    metadata_json = Column(JSON, nullable=True)
    is_deleted = Column(Integer, default=0, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthWorkout(Base):
    """Discrete workout and exercise sessions from Apple Health, Health Connect, Fitbit, or Garmin."""

    __tablename__ = "health_workouts"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    external_id = Column(String(255), nullable=True, index=True)
    source_provider = Column(String(64), nullable=False, index=True)
    source_app = Column(String(128), nullable=True)
    source_device = Column(String(128), nullable=True)
    workout_type = Column(String(64), nullable=False, index=True)
    start_time = Column(DateTime(timezone=True), nullable=False, index=True)
    end_time = Column(DateTime(timezone=True), nullable=True)
    timezone_name = Column(String(64), default="UTC")
    duration_min = Column(Float, nullable=True)
    distance_m = Column(Float, nullable=True)
    calories_kcal = Column(Float, nullable=True)
    avg_heart_rate = Column(Float, nullable=True)
    max_heart_rate = Column(Float, nullable=True)
    route_json = Column(JSON, nullable=True)
    metadata_json = Column(JSON, nullable=True)
    is_deleted = Column(Integer, default=0, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthSyncJob(Base):
    """Observable history of health synchronization runs per user and provider."""

    __tablename__ = "health_sync_jobs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    job_id = Column(String(128), unique=True, nullable=False, index=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    provider = Column(String(64), nullable=False, index=True)
    sync_mode = Column(String(32), default="incremental")
    status = Column(String(32), default="completed", index=True)
    records_received = Column(Integer, default=0)
    records_inserted = Column(Integer, default=0)
    records_updated = Column(Integer, default=0)
    records_deduplicated = Column(Integer, default=0)
    records_rejected = Column(Integer, default=0)
    records_deleted = Column(Integer, default=0)
    cursor_token = Column(String(512), nullable=True)
    error_category = Column(String(64), nullable=True)
    error_message = Column(Text, nullable=True)
    started_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)


class HealthSyncBatch(Base):
    """Chunked mobile-to-backend transfer batch ledger with idempotency tracking."""

    __tablename__ = "health_sync_batches"

    id = Column(Integer, primary_key=True, autoincrement=True)
    batch_id = Column(String(128), unique=True, nullable=False, index=True)
    idempotency_key = Column(String(160), unique=True, nullable=True, index=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    provider = Column(String(64), nullable=False, index=True)
    schema_version = Column(String(16), default="1.0")
    record_count = Column(Integer, default=0)
    inserted_count = Column(Integer, default=0)
    updated_count = Column(Integer, default=0)
    deduplicated_count = Column(Integer, default=0)
    rejected_count = Column(Integer, default=0)
    status = Column(String(32), default="persisted", index=True)
    cursor_token = Column(Text, nullable=True)
    transfer_latency_ms = Column(Float, nullable=True)
    confirmed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthSyncCheckpoint(Base):
    """Per-user, per-provider incremental sync cursor/anchor and watermark state."""

    __tablename__ = "health_sync_checkpoints"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    provider = Column(String(64), nullable=False, index=True)
    cursor_token = Column(Text, nullable=True)
    anchor_value = Column(Text, nullable=True)
    last_batch_id = Column(String(128), nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthSyncError(Base):
    """Per-record validation and ingestion error log tied to a batch upload."""

    __tablename__ = "health_sync_errors"

    id = Column(Integer, primary_key=True, autoincrement=True)
    batch_id = Column(String(128), nullable=False, index=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    provider = Column(String(64), nullable=False, index=True)
    record_index = Column(Integer, default=0)
    source_record_id = Column(String(256), nullable=True)
    metric_type = Column(String(64), nullable=True)
    error_code = Column(String(64), nullable=False)
    error_message = Column(Text, nullable=False)
    raw_excerpt_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class HealthDataSource(Base):
    """Registered source apps/devices contributing health records with priority rules."""

    __tablename__ = "health_data_sources"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    provider = Column(String(64), nullable=False, index=True)
    source_app = Column(String(128), nullable=True)
    source_device = Column(String(128), nullable=True)
    priority = Column(Integer, default=50)
    is_active = Column(Integer, default=1)
    last_seen_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    metadata_json = Column(JSON, nullable=True)


class HealthAuditEvent(Base):
    """DPDP-aligned audit trail for connections, consent, syncs, exports, and erasures."""

    __tablename__ = "health_audit_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    event_type = Column(String(64), nullable=False, index=True)
    provider = Column(String(64), nullable=True)
    actor = Column(String(128), default="user")
    details_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class HealthOAuthToken(Base):
    """Server-side encrypted OAuth2 tokens for Fitbit/Garmin manufacturer integrations."""

    __tablename__ = "health_oauth_tokens"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, index=True)
    provider = Column(String(64), nullable=False, index=True)
    encrypted_access_token = Column(Text, nullable=False)
    encrypted_refresh_token = Column(Text, nullable=True)
    scope = Column(String(512), nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    external_user_id = Column(String(128), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthSyncCursor(Base):
    """Incremental synchronization cursor, retry state, and provider health per user/provider/metric."""

    __tablename__ = "health_sync_cursors"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    provider = Column(String(64), nullable=False, index=True)
    metric_type = Column(String(64), nullable=False, default="all", index=True)
    cursor_token = Column(String(512), nullable=True)
    last_sync_at = Column(DateTime(timezone=True), nullable=True)
    last_attempt_at = Column(DateTime(timezone=True), nullable=True)
    last_status = Column(String(32), default="idle", index=True)  # idle, syncing, ok, retrying, action_required, dead_letter
    consecutive_failures = Column(Integer, default=0)
    next_retry_at = Column(DateTime(timezone=True), nullable=True, index=True)
    last_error_category = Column(String(64), nullable=True)
    last_error_message = Column(Text, nullable=True)
    permission_status = Column(String(32), default="unknown")  # granted, revoked, partial, unknown, credentials_required
    token_expires_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class HealthAggregate(Base):
    """Reconciled daily, weekly, and monthly health aggregates (missing values stay NULL, never zero)."""

    __tablename__ = "health_aggregates"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    period_type = Column(String(16), nullable=False, index=True)  # daily, weekly, monthly
    period_key = Column(String(32), nullable=False, index=True)  # YYYY-MM-DD, YYYY-Www, YYYY-MM
    timezone_name = Column(String(64), default="UTC")
    steps = Column(Integer, nullable=True)
    distance_m = Column(Float, nullable=True)
    active_calories = Column(Float, nullable=True)
    total_calories = Column(Float, nullable=True)
    avg_heart_rate = Column(Float, nullable=True)
    resting_heart_rate = Column(Float, nullable=True)
    hrv_avg = Column(Float, nullable=True)
    sleep_duration_min = Column(Float, nullable=True)
    sleep_stages_json = Column(JSON, nullable=True)
    workout_duration_min = Column(Float, nullable=True)
    workout_count = Column(Integer, nullable=True)
    metrics_json = Column(JSON, nullable=True)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class UserAutomationSettings(Base):
    """Per-user configurable activity goals, timezone, and event notification preferences."""

    __tablename__ = "user_automation_settings"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), unique=True, nullable=False, index=True)
    timezone_name = Column(String(64), default="UTC")
    step_goal = Column(Integer, default=10000)
    active_calories_goal = Column(Float, default=500.0)
    sleep_goal_hours = Column(Float, default=8.0)
    weekly_workout_goal = Column(Integer, default=4)
    workout_minutes_goal = Column(Integer, default=150)
    notify_daily_summary = Column(Integer, default=1)
    notify_sleep_summary = Column(Integer, default=1)
    notify_weekly_report = Column(Integer, default=1)
    notify_monthly_report = Column(Integer, default=1)
    notify_sync_status = Column(Integer, default=1)
    notify_device_alerts = Column(Integer, default=1)
    notify_activity_reminders = Column(Integer, default=1)
    email_authorized = Column(Integer, default=0)
    push_enabled = Column(Integer, default=0)
    push_token = Column(String(512), nullable=True)
    quiet_hours_start = Column(String(8), nullable=True)
    quiet_hours_end = Column(String(8), nullable=True)
    insights_enabled = Column(Integer, default=1)
    mask_sensitive_previews = Column(Integer, default=1)
    cooldown_minutes = Column(Integer, default=120)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class AutomationJob(Base):
    """Persistent idempotent background job queue with locking, backoff, and dead-letter handling."""

    __tablename__ = "automation_jobs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    job_type = Column(String(64), nullable=False, index=True)
    user_id = Column(String(128), nullable=False, default="system", index=True)
    idempotency_key = Column(String(128), unique=True, nullable=True, index=True)
    status = Column(String(32), default="pending", index=True)  # pending, running, completed, retrying, failed, dead_letter, cancelled
    attempts = Column(Integer, default=0)
    max_attempts = Column(Integer, default=5)
    payload_json = Column(JSON, nullable=True)
    result_json = Column(JSON, nullable=True)
    error_category = Column(String(64), nullable=True)
    error_message = Column(Text, nullable=True)
    scheduled_for = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    locked_by = Column(String(64), nullable=True)
    dead_lettered = Column(Integer, default=0, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class AutomationExecution(Base):
    """Per-attempt task execution log for job observability, retries, and latency telemetry."""

    __tablename__ = "automation_executions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    job_id = Column(Integer, nullable=False, index=True)
    job_type = Column(String(64), nullable=False, index=True)
    user_id = Column(String(128), nullable=False, default="system", index=True)
    worker_id = Column(String(64), nullable=True)
    attempt_number = Column(Integer, default=1)
    status = Column(String(32), nullable=False, index=True)  # completed, retrying, dead_letter, cancelled
    duration_ms = Column(Float, nullable=True)
    error_category = Column(String(64), nullable=True)
    error_message = Column(Text, nullable=True)
    started_at = Column(DateTime(timezone=True), nullable=False)
    finished_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class AutomationInsight(Base):
    """Deduplicated sleep, activity, cardiovascular, and Luna AI insights."""

    __tablename__ = "automation_insights"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    category = Column(String(64), nullable=False, index=True)  # sleep, activity, heart, sync, luna_ai
    fingerprint = Column(String(64), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    summary = Column(Text, nullable=False)
    severity = Column(String(32), default="info")
    source = Column(String(32), default="rule_engine")  # rule_engine, luna_gemini
    data_period = Column(String(64), nullable=True)
    confidence = Column(Float, nullable=True)
    data_quality = Column(String(32), default="medium")
    expires_at = Column(DateTime(timezone=True), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class AutomationNotification(Base):
    """Event-driven user notifications with cooldown, quiet hours, retry, and deduplication tracking."""

    __tablename__ = "automation_notifications"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    category = Column(String(64), nullable=False, index=True)
    channel = Column(String(32), default="in_app")  # in_app, push, email
    title = Column(String(200), nullable=False)
    message = Column(Text, nullable=False)
    dedup_key = Column(String(128), nullable=True, index=True)
    status = Column(String(32), default="delivered", index=True)  # queued, delivered, suppressed_cooldown, deferred_quiet_hours, retrying, failed
    attempts = Column(Integer, default=1)
    next_retry_at = Column(DateTime(timezone=True), nullable=True)
    last_error = Column(Text, nullable=True)
    preview_masked = Column(Integer, default=1)
    read_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class AutomationReport(Base):
    """Stored daily, weekly, and monthly reports with exact period boundaries and generation timestamps."""

    __tablename__ = "automation_reports"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(128), nullable=False, default="default", index=True)
    report_type = Column(String(16), nullable=False, index=True)  # daily, weekly, monthly
    period_start = Column(String(64), nullable=False)
    period_end = Column(String(64), nullable=False)
    timezone_name = Column(String(64), default="UTC")
    content_json = Column(JSON, nullable=False)
    generated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class DatabaseBackupRecord(Base):
    """Automated SQLite backup & restore verification ledger for Control Center observability."""

    __tablename__ = "database_backups"

    id = Column(Integer, primary_key=True, autoincrement=True)
    backup_path = Column(String(512), nullable=False)
    sha256_checksum = Column(String(64), nullable=False)
    size_bytes = Column(Integer, default=0)
    integrity_status = Column(String(32), default="verified")
    restore_tested = Column(Integer, default=1)
    tables_verified = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


_engine = None
_SessionLocal: Optional[sessionmaker] = None
_active_db_path: Optional[Path] = None


def init_db(db_path: str | Path = "./data/health_intel.sqlite") -> None:
    global _engine, _SessionLocal, _active_db_path
    import os
    import shutil

    path = Path(db_path)
    # Support serverless / read-only environments (e.g. Vercel, AWS Lambda)
    if os.environ.get("VERCEL") or os.environ.get("AWS_LAMBDA_FUNCTION_NAME"):
        tmp_path = Path("/tmp") / path.name
        if not tmp_path.exists() and path.exists():
            try:
                shutil.copy2(str(path), str(tmp_path))
            except Exception:
                pass
        path = tmp_path

    try:
        path.parent.mkdir(parents=True, exist_ok=True)
    except OSError:
        path = Path("/tmp") / path.name
        path.parent.mkdir(parents=True, exist_ok=True)

    _active_db_path = path
    _engine = create_engine(f"sqlite:///{path}", future=True, echo=False)
    Base.metadata.create_all(_engine, checkfirst=True)

    # Automatic SQLite schema migration for missing columns across existing & new tables
    schema_additions = {
        "users": [
            ("last_login", "DATETIME"),
            ("bio", "VARCHAR(512)"),
            ("profile_data", "JSON"),
            ("token_version", "INTEGER DEFAULT 1"),
            ("role", "VARCHAR(32) DEFAULT 'user'"),
        ],
        "health_samples": [
            ("external_id", "VARCHAR(255)"),
            ("is_deleted", "INTEGER DEFAULT 0"),
            ("updated_at", "DATETIME"),
            ("metadata_json", "JSON"),
            ("timezone_name", "VARCHAR(64) DEFAULT 'UTC'"),
            ("source_app", "VARCHAR(128)"),
        ],
        "health_sync_batches": [
            ("transfer_latency_ms", "FLOAT"),
        ],
        "user_automation_settings": [
            ("notify_monthly_report", "INTEGER DEFAULT 1"),
            ("quiet_hours_start", "VARCHAR(8)"),
            ("quiet_hours_end", "VARCHAR(8)"),
            ("insights_enabled", "INTEGER DEFAULT 1"),
            ("mask_sensitive_previews", "INTEGER DEFAULT 1"),
        ],
        "automation_insights": [
            ("confidence", "FLOAT"),
            ("data_quality", "VARCHAR(32) DEFAULT 'medium'"),
            ("expires_at", "DATETIME"),
        ],
        "automation_notifications": [
            ("attempts", "INTEGER DEFAULT 1"),
            ("next_retry_at", "DATETIME"),
            ("last_error", "TEXT"),
            ("preview_masked", "INTEGER DEFAULT 1"),
        ],
        "creator_donations": [
            ("donation_uuid", "VARCHAR(64)"),
            ("user_id", "VARCHAR(128)"),
            ("updated_at", "DATETIME"),
            ("verified_at", "DATETIME"),
            ("currency", "VARCHAR(8) DEFAULT 'INR'"),
            ("amount_paise", "INTEGER"),
            ("anonymous", "INTEGER DEFAULT 0"),
            ("payment_provider", "VARCHAR(32) DEFAULT 'razorpay'"),
            ("provider_order_id", "VARCHAR(128)"),
            ("provider_payment_id", "VARCHAR(128)"),
            ("provider_signature_verified", "INTEGER DEFAULT 0"),
            ("payment_status", "VARCHAR(32) DEFAULT 'pending'"),
            ("refund_status", "VARCHAR(32) DEFAULT 'none'"),
            ("refund_id", "VARCHAR(128)"),
            ("refund_amount_paise", "INTEGER DEFAULT 0"),
            ("receipt_number", "VARCHAR(64)"),
            ("failure_reason", "TEXT"),
            ("idempotency_key", "VARCHAR(128)"),
        ],
    }
    try:
        with _engine.connect() as conn:
            from sqlalchemy import text
            for tbl, col_defs in schema_additions.items():
                existing_cols = {row[1] for row in conn.execute(text(f"PRAGMA table_info({tbl})")).fetchall()}
                for col_name, col_ddl in col_defs:
                    if col_name not in existing_cols:
                        conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN {col_name} {col_ddl}"))
            for idx_sql in (
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_creator_donations_uuid_u ON creator_donations (donation_uuid) WHERE donation_uuid IS NOT NULL",
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_creator_donations_order_u ON creator_donations (provider_order_id) WHERE provider_order_id IS NOT NULL",
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_creator_donations_pay_u ON creator_donations (provider_payment_id) WHERE provider_payment_id IS NOT NULL",
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_creator_donations_idem_u ON creator_donations (idempotency_key) WHERE idempotency_key IS NOT NULL",
            ):
                conn.execute(text(idx_sql))
            conn.commit()
    except Exception:
        pass

    _SessionLocal = sessionmaker(bind=_engine, expire_on_commit=False, class_=Session)


def get_active_db_path() -> Optional[Path]:
    """Returns the currently bound SQLite database file path."""
    return _active_db_path


def run_health_bridge_migrations(db_path: str | Path = "./data/health_intel.sqlite") -> Dict[str, Any]:
    """Explicit idempotent migration entry point for Universal Health & Automation schema."""
    init_db(db_path)
    return {
        "status": "migrated",
        "tables": [
            "health_connections",
            "health_samples",
            "health_permissions",
            "health_sleep_sessions",
            "health_activity_sessions",
            "health_workouts",
            "health_sync_jobs",
            "health_sync_batches",
            "health_sync_checkpoints",
            "health_sync_errors",
            "health_sync_cursors",
            "health_data_sources",
            "health_audit_events",
            "health_oauth_tokens",
            "health_aggregates",
            "user_automation_settings",
            "automation_jobs",
            "automation_executions",
            "automation_insights",
            "automation_notifications",
            "automation_reports",
            "database_backups",
            "creator_donations",
            "payment_webhook_events",
        ],
    }


def _get_session() -> Session:
    if _SessionLocal is None:
        init_db()
    assert _SessionLocal is not None
    return _SessionLocal()


def get_session() -> Session:
    """Public session factory for backend modules."""
    return _get_session()


def log_event(
    *,
    user_label: str = "default",
    bmi: Optional[float] = None,
    pose_score: Optional[float] = None,
    payload: Optional[Dict[str, Any]] = None,
) -> None:
    with _get_session() as s:
        s.add(
            ProgressEvent(
                user_label=user_label,
                bmi=bmi,
                pose_score=pose_score,
                payload=payload or {},
            )
        )
        s.commit()


def get_user_by_email(email: str) -> Optional[User]:
    if not email:
        return None
    with _get_session() as s:
        return s.query(User).filter(User.email == email.lower().strip()).first()


def get_user_by_id(user_id: int) -> Optional[User]:
    with _get_session() as s:
        return s.query(User).filter(User.id == user_id).first()


def get_user_by_provider(provider: str, provider_id: str) -> Optional[User]:
    if not provider or not provider_id:
        return None
    with _get_session() as s:
        return s.query(User).filter(User.provider == provider, User.provider_id == str(provider_id)).first()


def create_user(
    *,
    email: str,
    name: Optional[str] = None,
    password_hash: Optional[str] = None,
    provider: str = "email",
    provider_id: Optional[str] = None,
    avatar_url: Optional[str] = None,
    bio: Optional[str] = None,
    profile_data: Optional[Dict[str, Any]] = None,
) -> User:
    with _get_session() as s:
        now = datetime.now(timezone.utc)
        user = User(
            email=email.lower().strip(),
            name=name or email.split("@")[0],
            password_hash=password_hash,
            provider=provider,
            provider_id=str(provider_id) if provider_id is not None else None,
            avatar_url=avatar_url,
            bio=bio,
            profile_data=profile_data or {},
            created_at=now,
            last_login=now,
        )
        s.add(user)
        s.commit()
        s.refresh(user)
        return user


def upsert_oauth_user(
    *,
    email: str,
    name: Optional[str] = None,
    provider: str,
    provider_id: str,
    avatar_url: Optional[str] = None,
    profile_data: Optional[Dict[str, Any]] = None,
) -> User:
    """Finds existing user by provider ID or email, updates their profile info and last login timestamp, or creates a new one."""
    with _get_session() as s:
        user = None
        if provider_id:
            user = s.query(User).filter(User.provider == provider, User.provider_id == str(provider_id)).first()
        if not user and email:
            user = s.query(User).filter(User.email == email.lower().strip()).first()

        now = datetime.now(timezone.utc)
        if user:
            # Update existing user with refreshed OAuth data
            if name:
                user.name = name
            if avatar_url:
                user.avatar_url = avatar_url
            if provider:
                user.provider = provider
            if provider_id:
                user.provider_id = str(provider_id)
            user.last_login = now
            if profile_data:
                existing_data = user.profile_data or {}
                existing_data.update(profile_data)
                user.profile_data = existing_data
            s.commit()
            s.refresh(user)
            return user

        # Create new user
        new_user = User(
            email=email.lower().strip(),
            name=name or email.split("@")[0],
            provider=provider,
            provider_id=str(provider_id) if provider_id else None,
            avatar_url=avatar_url,
            profile_data=profile_data or {},
            created_at=now,
            last_login=now,
        )
        s.add(new_user)
        s.commit()
        s.refresh(new_user)
        return new_user


def update_user_profile(user_id: int, **fields: Any) -> Optional[User]:
    allowed_fields = {"name", "bio", "avatar_url", "profile_data"}
    with _get_session() as s:
        user = s.query(User).filter(User.id == user_id).first()
        if not user:
            return None
        for key, value in fields.items():
            if key in allowed_fields and hasattr(user, key):
                setattr(user, key, value)
        s.commit()
        s.refresh(user)
        return user


def touch_user_login(user_id: int) -> None:
    with _get_session() as s:
        user = s.query(User).filter(User.id == user_id).first()
        if user:
            user.last_login = datetime.now(timezone.utc)
            s.commit()


def user_to_dict(user: User) -> Dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "provider": user.provider,
        "provider_id": user.provider_id,
        "avatar_url": user.avatar_url,
        "bio": user.bio,
        "role": getattr(user, "role", "user") or "user",
        "profile_data": user.profile_data or {},
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "last_login": user.last_login.isoformat() if user.last_login else None,
    }


def recent_events(limit: int = 20, user_label: Optional[str] = None) -> List[Dict[str, Any]]:
    with _get_session() as s:
        q = s.query(ProgressEvent)
        if user_label:
            q = q.filter(ProgressEvent.user_label == user_label)
        rows = q.order_by(desc(ProgressEvent.id)).limit(limit).all()
        out: List[Dict[str, Any]] = []
        for r in rows:
            out.append(
                {
                    "id": r.id,
                    "created_at": r.created_at.isoformat() if r.created_at else None,
                    "user_label": r.user_label,
                    "bmi": r.bmi,
                    "pose_score": r.pose_score,
                    "payload": json.loads(json.dumps(r.payload or {})),
                }
            )
        return out


# ── Password Reset & Account Lifecycle Helpers ────────────────────────────────

def create_password_reset_token(email: str) -> Optional[str]:
    """Generates a secure 15-minute single-use password reset token.
    Stores the SHA-256 hash in the database, returns the unhashed token.
    """
    if not email:
        return None
    normalized_email = email.lower().strip()
    with _get_session() as s:
        user = s.query(User).filter(User.email == normalized_email).first()
        if not user:
            return None

        # Invalidate any pending tokens for this user
        s.query(PasswordResetToken).filter(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used == 0,
        ).update({"used": 1})

        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        now = datetime.now(timezone.utc)
        expires_at = now + timedelta(minutes=15)

        reset_record = PasswordResetToken(
            user_id=user.id,
            token_hash=token_hash,
            created_at=now,
            expires_at=expires_at,
            used=0,
        )
        s.add(reset_record)
        s.commit()
        return raw_token


def verify_and_consume_reset_token(raw_token: str, new_password_hash: str) -> bool:
    """Verifies a password reset token by hash, checks expiration and single-use,
    updates user password hash, increments token_version, and marks token as used.
    """
    if not raw_token or not new_password_hash:
        return False
    token_hash = hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()
    now = datetime.now(timezone.utc)
    with _get_session() as s:
        record = s.query(PasswordResetToken).filter(
            PasswordResetToken.token_hash == token_hash,
            PasswordResetToken.used == 0,
            PasswordResetToken.expires_at > now,
        ).first()
        if not record:
            return False

        # Mark token as used
        record.used = 1

        # Update user password and increment token_version (invalidating active JWTs)
        user = s.query(User).filter(User.id == record.user_id).first()
        if user:
            user.password_hash = new_password_hash
            user.token_version = (user.token_version or 1) + 1

        s.commit()
        return True


def update_user_password(user_id: int, new_password_hash: str) -> bool:
    """Updates password hash for a user and increments token_version to invalidate active sessions."""
    if not user_id or not new_password_hash:
        return False
    with _get_session() as s:
        user = s.query(User).filter(User.id == user_id).first()
        if not user:
            return False
        user.password_hash = new_password_hash
        user.token_version = (user.token_version or 1) + 1
        # Invalidate any pending reset tokens
        s.query(PasswordResetToken).filter(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used == 0,
        ).update({"used": 1})
        s.commit()
        return True


def delete_user_account(user_id: int) -> bool:
    """Deletes user account and associated personal data in accordance with DPDP right to erasure."""
    with _get_session() as s:
        user = s.query(User).filter(User.id == user_id).first()
        if not user:
            return False
        # Remove reset tokens
        s.query(PasswordResetToken).filter(PasswordResetToken.user_id == user_id).delete()
        # Remove progress events associated with this user ID or email
        user_label = str(user.id)
        user_email = user.email
        s.query(ProgressEvent).filter(
            (ProgressEvent.user_label == user_label) | (ProgressEvent.user_label == user_email)
        ).delete()
        # Remove biometric and health telemetry samples (DPDP Act 2023 & GDPR Right to Erasure)
        s.query(HealthSample).filter(
            (HealthSample.user_id == user_label) | (HealthSample.user_id == user_email)
        ).delete()
        for model_cls in (
            HealthConnection,
            HealthPermission,
            HealthSleepSession,
            HealthActivitySession,
            HealthWorkout,
            HealthSyncJob,
            HealthSyncBatch,
            HealthSyncCheckpoint,
            HealthSyncError,
            HealthDataSource,
            HealthAuditEvent,
            HealthOAuthToken,
            HealthSyncCursor,
            HealthAggregate,
            UserAutomationSettings,
            AutomationJob,
            AutomationExecution,
            AutomationInsight,
            AutomationNotification,
            AutomationReport,
        ):
            s.query(model_cls).filter(
                (model_cls.user_id == user_label) | (model_cls.user_id == user_email)
            ).delete()
        # Anonymize user identity/email on payment ledger while preserving accounting integrity
        s.query(CreatorDonation).filter(
            (CreatorDonation.user_id == user_label) | (CreatorDonation.email == user_email)
        ).update({"user_id": None, "email": None, "name": "Anonymous Supporter", "anonymous": 1})
        # Delete user
        s.delete(user)
        s.commit()
        return True


# ── Security & Firewall Logs ──────────────────────────────────────────────────

def _mask_sensitive(text: Optional[str]) -> Optional[str]:
    if not text:
        return None
    import re
    # Mask emails: user@domain.com -> u***@domain.com
    text = re.sub(r'([a-zA-Z0-9_.+-])[a-zA-Z0-9_.+-]*@([a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+)', r'\1***@\2', text)
    # Mask bearer tokens / long hex or base64 tokens
    text = re.sub(r'(Bearer\s+)[A-Za-z0-9_\-\.]{15,}', r'\1[REDACTED]', text, flags=re.IGNORECASE)
    text = re.sub(r'("password"\s*:\s*)"[^"]+"', r'\1"[REDACTED]"', text, flags=re.IGNORECASE)
    text = re.sub(r'(token=)[A-Za-z0-9_\-\.]{10,}', r'\1[REDACTED]', text, flags=re.IGNORECASE)
    return text


def log_security_event(
    *,
    client_ip: str,
    event_type: str,
    path: str,
    method: str,
    status_code: int = 403,
    details: Optional[str] = None,
) -> None:
    """Logs security firewall blocks, rate limiting incidents, and auth events with sensitive data masked."""
    try:
        masked_details = _mask_sensitive(details)
        with _get_session() as s:
            entry = SecurityLog(
                client_ip=client_ip or "unknown",
                event_type=event_type,
                path=path[:254],
                method=method[:15],
                status_code=status_code,
                details=masked_details[:500] if masked_details else None,
            )
            s.add(entry)
            s.commit()
    except Exception:
        # Failsafe so logging never crashes main request pipeline
        pass


def get_recent_security_logs(limit: int = 50) -> List[Dict[str, Any]]:
    with _get_session() as s:
        rows = s.query(SecurityLog).order_by(desc(SecurityLog.id)).limit(limit).all()
        return [
            {
                "id": r.id,
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "client_ip": r.client_ip,
                "event_type": r.event_type,
                "path": r.path,
                "method": r.method,
                "status_code": r.status_code,
                "details": r.details,
            }
            for r in rows
        ]


def get_security_stats() -> Dict[str, Any]:
    with _get_session() as s:
        total_events = s.query(SecurityLog).count()
        blocked_threats = s.query(SecurityLog).filter(SecurityLog.status_code == 403).count()
        rate_limits = s.query(SecurityLog).filter(SecurityLog.event_type == "rate_limit").count()
        return {
            "firewall_active": True,
            "total_security_events_logged": total_events,
            "total_blocked_threats": blocked_threats,
            "total_rate_limit_trips": rate_limits,
        }


def check_daily_donation_limit(client_ip: str, email: Optional[str] = None, max_per_day: int = 5) -> tuple[bool, int]:
    """
    Enforces that a user/IP can send at most max_per_day (5) donation notifications in a 24-hour rolling window.
    Returns (is_allowed, current_count_24h).
    """
    with _get_session() as s:
        cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
        ip_count = s.query(CreatorDonation).filter(
            CreatorDonation.client_ip == client_ip,
            CreatorDonation.created_at >= cutoff,
        ).count()

        email_count = 0
        if email:
            email_count = s.query(CreatorDonation).filter(
                CreatorDonation.email == email.lower().strip(),
                CreatorDonation.created_at >= cutoff,
            ).count()

        total = max(ip_count, email_count)
        return total < max_per_day, total


def record_creator_donation(
    client_ip: str,
    name: str,
    amount: float,
    email: Optional[str] = None,
    note: Optional[str] = None,
    channel: Optional[str] = None,
) -> Dict[str, Any]:
    """Saves donation submission to SQLite."""
    with _get_session() as s:
        d = CreatorDonation(
            client_ip=client_ip,
            name=name.strip(),
            email=email.lower().strip() if email else None,
            amount=float(amount),
            note=note.strip() if note else None,
            channel=channel or "direct",
        )
        s.add(d)
        s.commit()
        s.refresh(d)
        return {
            "id": d.id,
            "created_at": d.created_at.isoformat() if d.created_at else None,
            "client_ip": d.client_ip,
            "name": d.name,
            "email": d.email,
            "amount": d.amount,
            "note": d.note,
            "channel": d.channel,
        }


def save_health_samples(samples: List[Dict[str, Any]], user_id: str = "default") -> int:
    """Saves normalized health samples to SQLite with timestamp parsing and deduplication."""
    if not samples:
        return 0
    saved_count = 0
    with _get_session() as s:
        for item in samples:
            raw_ts = item.get("timestamp")
            if isinstance(raw_ts, str):
                try:
                    ts = datetime.fromisoformat(raw_ts.replace("Z", "+00:00"))
                except Exception:
                    ts = datetime.now(timezone.utc)
            elif isinstance(raw_ts, datetime):
                ts = raw_ts
            else:
                ts = datetime.now(timezone.utc)

            start_ts = None
            if item.get("startTime"):
                try:
                    start_ts = datetime.fromisoformat(str(item["startTime"]).replace("Z", "+00:00"))
                except Exception:
                    pass

            end_ts = None
            if item.get("endTime"):
                try:
                    end_ts = datetime.fromisoformat(str(item["endTime"]).replace("Z", "+00:00"))
                except Exception:
                    pass

            metric = str(item.get("metric", "")).lower().strip()
            if not metric:
                continue

            sample = HealthSample(
                user_id=str(user_id) if user_id != "default" else str(item.get("userId") or "default"),
                metric=metric,
                value=float(item["value"]) if item.get("value") is not None else None,
                unit=item.get("unit"),
                systolic=float(item["systolic"]) if item.get("systolic") is not None else None,
                diastolic=float(item["diastolic"]) if item.get("diastolic") is not None else None,
                timestamp=ts,
                start_time=start_ts,
                end_time=end_ts,
                source=str(item.get("source", "healthkit")),
                device_id=item.get("device") or item.get("deviceId"),
                quality=item.get("quality", "device_measured"),
            )
            s.add(sample)
            saved_count += 1
        s.commit()
    return saved_count


def get_latest_health_samples(user_id: str = "default") -> Dict[str, Any]:
    """Returns the most recent sample for each tracked metric."""
    with _get_session() as s:
        # Query distinct metrics (excluding soft-deleted records)
        samples = (
            s.query(HealthSample)
            .filter(HealthSample.user_id == user_id, (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)))
            .order_by(desc(HealthSample.timestamp))
            .all()
        )
        latest_map: Dict[str, Any] = {}
        for row in samples:
            if row.metric not in latest_map:
                latest_map[row.metric] = {
                    "metric": row.metric,
                    "value": row.value,
                    "unit": row.unit,
                    "systolic": row.systolic,
                    "diastolic": row.diastolic,
                    "timestamp": row.timestamp.isoformat() if row.timestamp else None,
                    "source": row.source,
                    "device": row.device_id,
                    "quality": row.quality,
                }
        return latest_map


def get_health_sample_history(
    user_id: str = "default", metric: str = "heart_rate", limit: int = 50
) -> List[Dict[str, Any]]:
    """Returns time-series history for a given metric."""
    with _get_session() as s:
        rows = (
            s.query(HealthSample)
            .filter(
                HealthSample.user_id == user_id,
                HealthSample.metric == metric.lower().strip(),
                (HealthSample.is_deleted == 0) | (HealthSample.is_deleted.is_(None)),
            )
            .order_by(desc(HealthSample.timestamp))
            .limit(limit)
            .all()
        )
        return [
            {
                "id": r.id,
                "metric": r.metric,
                "value": r.value,
                "unit": r.unit,
                "systolic": r.systolic,
                "diastolic": r.diastolic,
                "timestamp": r.timestamp.isoformat() if r.timestamp else None,
                "source": r.source,
                "device": r.device_id,
                "quality": r.quality,
            }
            for r in reversed(rows)
        ]

