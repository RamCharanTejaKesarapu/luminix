"""Universal Health Data Bridge FastAPI routes (/api/health/*).

Integrates Android Health Connect, Apple HealthKit, Fitbit, and Garmin adapters
with existing Luminix authentication, IDOR protection, WebSocket broadcasts,
DPDP Act compliance, and database storage.
"""

from __future__ import annotations

import base64
import gzip
import hashlib
import hmac
import io
import json
import os
import secrets
from typing import Any, Dict, List, Optional

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field, ValidationError

from api.auth_routes import get_current_user, get_optional_user
from api.health_routes import _resolve_authorized_user_id
from health_bridge import (
    HealthAnalyticsService,
    HealthConnectionManager,
    HealthDeduplicationService,
    HealthNotificationService,
    HealthPermissionManager,
    HealthRepository,
    HealthSyncManager,
    provider_registry,
)

router = APIRouter(prefix="/api/health", tags=["Universal Health Bridge"])


# ── Request Schemas ───────────────────────────────────────────────────────────

class ConnectionCreateRequest(BaseModel):
    user_id: Optional[str] = None
    provider: str = Field(..., min_length=2, max_length=64)
    device_name: str = Field(..., min_length=1, max_length=128)
    device_id: Optional[str] = Field(None, max_length=128)
    device_type: str = Field("smartwatch", max_length=64)
    platform: Optional[str] = Field(None, max_length=32)
    metadata: Optional[Dict[str, Any]] = None


class PermissionUpdateRequest(BaseModel):
    user_id: Optional[str] = None
    provider: str = Field(..., min_length=2, max_length=64)
    categories: Dict[str, Any] = Field(..., description="Category -> granted boolean or status string")
    consent_purpose: str = Field(
        "Personal wellness analytics, cross-device reconciliation, and AI coaching in Luminix.",
        max_length=512,
    )


class HealthSyncRequest(BaseModel):
    user_id: Optional[str] = None
    provider: str = Field(..., min_length=2, max_length=64)
    samples: List[Dict[str, Any]] = Field(default_factory=list)
    deleted_ids: List[str] = Field(default_factory=list)
    cursor_token: Optional[str] = Field(None, max_length=512)
    sync_mode: str = Field("incremental", pattern="^(incremental|backfill|manual|background|webhook)$")
    permission_status: Optional[str] = Field(None, max_length=64)
    token_expires_at: Optional[str] = Field(None, max_length=64)


class SyncBatchRequest(BaseModel):
    user_id: Optional[str] = None
    provider: str = Field(..., min_length=2, max_length=64)
    schema_version: str = Field("1.0", max_length=16)
    batch_id: str = Field(..., min_length=3, max_length=128)
    idempotency_key: Optional[str] = Field(None, max_length=160)
    record_count: Optional[int] = Field(None, ge=0)
    records: List[Dict[str, Any]] = Field(default_factory=list)
    deleted_ids: List[str] = Field(default_factory=list)
    cursor: Optional[str] = Field(None, max_length=512)
    anchor: Optional[str] = Field(None, max_length=512)
    sync_mode: str = Field("incremental", pattern="^(incremental|backfill|manual|background|webhook)$")


class BatchConfirmRequest(BaseModel):
    batch_id: str = Field(..., min_length=3, max_length=128)


class SyncReconcileRequest(BaseModel):
    provider: str = Field(..., min_length=2, max_length=64)
    deleted_ids: List[str] = Field(default_factory=list)
    updated_records: List[Dict[str, Any]] = Field(default_factory=list)
    metric: str = Field("steps", max_length=64)
    cursor: Optional[str] = Field(None, max_length=512)
    anchor: Optional[str] = Field(None, max_length=512)


# ── Helpers ───────────────────────────────────────────────────────────────────

def _oauth_state_secret() -> bytes:
    return (
        os.getenv("HEALTH_OAUTH_STATE_SECRET")
        or os.getenv("JWT_SECRET_KEY")
        or "luminix-dev-oauth-state-secret"
    ).encode("utf-8")


def _sign_oauth_state(user_id: str, provider: str) -> str:
    nonce = secrets.token_urlsafe(12)
    payload = f"{provider}:{user_id}:{nonce}"
    sig = hmac.new(_oauth_state_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    raw = f"{payload}:{sig}".encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii")


def _verify_oauth_state(state: str, expected_provider: str) -> Optional[str]:
    try:
        raw = base64.urlsafe_b64decode(state.encode("ascii")).decode("utf-8")
        provider, user_id, nonce, sig = raw.split(":", 3)
        if provider != expected_provider:
            return None
        payload = f"{provider}:{user_id}:{nonce}"
        expected_sig = hmac.new(_oauth_state_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
        if not hmac.compare_digest(sig, expected_sig):
            return None
        return user_id
    except Exception:
        return None


def _normalize_category_statuses(raw_categories: Dict[str, Any]) -> Dict[str, str]:
    normalized: Dict[str, str] = {}
    for k, v in (raw_categories or {}).items():
        if isinstance(v, bool):
            normalized[str(k)] = "granted" if v else "revoked"
        else:
            normalized[str(k)] = str(v)
    return normalized


# ── Provider Capabilities & Status ────────────────────────────────────────────

@router.get("/providers")
def list_health_providers(
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """List supported Universal Health Bridge providers, configuration status, and requirements."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    caps_map = provider_registry.list_capabilities()
    providers = list(caps_map.values())
    fitbit = provider_registry.get("fitbit")
    fitbit_status = fitbit.get_token_status(resolved_user) if fitbit else {"configured": False, "connected": False}
    for item in providers:
        if item.get("id") == "fitbit":
            item["oauth_status"] = fitbit_status
    return {
        "user_id": resolved_user,
        "providers": providers,
        "non_medical_disclaimer": (
            "Luminix Universal Health Bridge provides informational fitness & wellness insights only. "
            "It is not a medical device and does not replace clinical diagnosis."
        ),
    }


# ── Connections CRUD ──────────────────────────────────────────────────────────

@router.post("/connections")
def create_health_connection(
    req: ConnectionCreateRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Register or update a health provider/device connection for the user."""
    resolved_user = _resolve_authorized_user_id(req.user_id, current_user)
    adapter = provider_registry.get(req.provider)
    if adapter is None:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported health provider '{req.provider}'. Supported: health_connect, healthkit, fitbit, garmin.",
        )

    connection = HealthConnectionManager.create_or_update_connection(
        user_id=resolved_user,
        provider=adapter.provider_id,
        device_name=req.device_name,
        device_id=req.device_id,
        device_type=req.device_type,
        platform=req.platform,
        metadata=req.metadata,
    )
    HealthNotificationService.emit_ws_event(
        resolved_user,
        "device_connected",
        {
            "connection_id": connection["connection_id"],
            "provider": connection["provider"],
            "device_name": connection["device_name"],
            "device_type": connection["device_type"],
        },
    )
    return {"status": "connected", "connection": connection}


@router.get("/connections")
def get_health_connections(
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """List all registered health connections and data sources for the user."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    items = HealthConnectionManager.list_connections(resolved_user)
    return {"user_id": resolved_user, "count": len(items), "connections": items}


@router.get("/connections/{connection_id}")
def get_health_connection_detail(
    connection_id: str,
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Get a specific health connection scoped to the authorized user."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    conn = HealthConnectionManager.get_connection(resolved_user, connection_id)
    if not conn:
        raise HTTPException(status_code=404, detail="Health connection not found.")
    return {"connection": conn}


@router.delete("/connections/{connection_id}")
def remove_health_connection(
    connection_id: str,
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Disconnect/revoke a health connection."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    deleted = HealthConnectionManager.delete_connection(resolved_user, connection_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Health connection not found.")
    HealthNotificationService.emit_ws_event(
        resolved_user,
        "connection_revoked",
        {"connection_id": connection_id},
    )
    return {"status": "disconnected", "connection_id": connection_id}


# ── Permissions ───────────────────────────────────────────────────────────────

@router.get("/permissions/catalog")
def get_permission_catalog() -> Dict[str, Any]:
    """Return canonical health permission categories and metric mappings."""
    return HealthPermissionManager.get_permission_catalog()


@router.post("/permissions")
def update_health_permissions(
    req: PermissionUpdateRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Persist granular user consent & permission categories per provider."""
    resolved_user = _resolve_authorized_user_id(req.user_id, current_user)
    updated = HealthPermissionManager.update_permissions(
        user_id=resolved_user,
        provider=req.provider,
        categories=_normalize_category_statuses(req.categories),
        consent_purpose=req.consent_purpose,
    )
    HealthNotificationService.emit_ws_event(
        resolved_user,
        "permission_changed",
        {"provider": req.provider, "permissions": updated},
    )
    return {"status": "updated", "permissions": updated}


@router.get("/permissions/status")
def get_health_permission_status(
    user_id: Optional[str] = Query(None),
    provider: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Retrieve current permission status across providers (with Apple iOS opacity note)."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    res = HealthPermissionManager.get_user_permission_status(resolved_user, provider=provider)
    res["apple_healthkit_note"] = (
        "Apple HealthKit obscures whether read permissions were denied to protect user privacy; "
        "empty query results do not always distinguish between denied read scope and zero recorded samples."
    )
    return res


# ── Synchronization Engine ────────────────────────────────────────────────────

@router.post("/sync")
def sync_health_data(
    req: HealthSyncRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Normalize, validate, deduplicate, and persist a batch of health samples."""
    resolved_user = _resolve_authorized_user_id(req.user_id, current_user)
    return HealthSyncManager.run_sync(
        user_id=resolved_user,
        provider=req.provider,
        samples=req.samples,
        deleted_ids=req.deleted_ids,
        cursor_token=req.cursor_token,
        sync_mode=req.sync_mode,
        permission_status=req.permission_status,
        token_expires_at=req.token_expires_at,
    )


@router.get("/sync/status")
def get_sync_status(
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Return last sync timestamp, connected providers, and latest sync jobs."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthSyncManager.get_sync_status(resolved_user)


@router.get("/sync/history")
def get_sync_history(
    user_id: Optional[str] = Query(None),
    limit: int = Query(30, ge=1, le=200),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Return recent health synchronization jobs."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    items = HealthSyncManager.get_sync_history(resolved_user, limit=limit)
    return {"user_id": resolved_user, "count": len(items), "history": items}


# ── Chunked Batch Transfer, Checkpoints & Reconciliation (Parts E & F) ────────

MAX_BATCH_RECORDS = 500


MAX_GZIP_DECOMPRESSED_BYTES = 2 * 1024 * 1024


def _decompress_gzip_bounded(raw_bytes: bytes, max_bytes: int = MAX_GZIP_DECOMPRESSED_BYTES) -> bytes:
    """Decompress gzip body up to max_bytes, raising 413 on expansion overflow."""
    buf = io.BytesIO(raw_bytes)
    with gzip.GzipFile(fileobj=buf, mode="rb") as gz:
        decompressed = gz.read(max_bytes + 1)
    if len(decompressed) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Decompressed batch payload exceeds maximum limit of {max_bytes} bytes.",
        )
    return decompressed


@router.post("/sync/batches")
async def upload_sync_batch(
    request: Request,
    idempotency_key_header: Optional[str] = Header(None, alias="Idempotency-Key"),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Receive an authenticated, bounded mobile health sync batch (supports JSON or gzip)."""
    raw_bytes = await request.body()
    if request.headers.get("content-encoding", "").lower().strip() == "gzip":
        try:
            raw_bytes = _decompress_gzip_bounded(raw_bytes)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid gzip payload.") from exc

    try:
        payload_dict = json.loads(raw_bytes.decode("utf-8"))
        req = SyncBatchRequest.model_validate(payload_dict)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Malformed JSON batch payload.") from exc
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc

    auth_user_id = str(current_user["id"])
    if req.user_id and str(req.user_id) != auth_user_id:
        raise HTTPException(
            status_code=403,
            detail="Forbidden: batch payload user_id does not match authenticated user.",
        )

    if len(req.records) > MAX_BATCH_RECORDS:
        raise HTTPException(
            status_code=400,
            detail=f"Batch exceeds maximum allowed size of {MAX_BATCH_RECORDS} records.",
        )
    if req.record_count is not None and req.record_count != len(req.records):
        raise HTTPException(
            status_code=400,
            detail=f"record_count ({req.record_count}) does not match records length ({len(req.records)}).",
        )

    effective_idem = (req.idempotency_key or idempotency_key_header or req.batch_id).strip()
    result = HealthSyncManager.ingest_batch(
        user_id=auth_user_id,
        provider=req.provider,
        batch_id=req.batch_id,
        records=req.records,
        idempotency_key=effective_idem,
        schema_version=req.schema_version,
        cursor_token=req.cursor,
        anchor_value=req.anchor,
        deleted_ids=req.deleted_ids,
        sync_mode=req.sync_mode,
    )
    if result.get("forbidden"):
        raise HTTPException(status_code=403, detail=result.get("detail", "Forbidden batch identity."))
    return result


@router.get("/sync/batches")
def list_sync_batches(
    user_id: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=100),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """List recent chunked transfer batches for the authorized user."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    items = HealthSyncManager.list_batches(resolved_user, limit=limit)
    return {"user_id": resolved_user, "count": len(items), "batches": items}


@router.get("/sync/batches/{batch_id}")
def get_sync_batch_detail(
    batch_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Inspect persisted batch status and record-level errors."""
    auth_user_id = str(current_user["id"])
    batch = HealthSyncManager.get_batch_status(auth_user_id, batch_id)
    if not batch:
        raise HTTPException(status_code=404, detail="Sync batch not found.")
    return batch


@router.post("/sync/confirm")
def confirm_sync_batch(
    req: BatchConfirmRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Acknowledge receipt/persistence of a batch before client purges local queue."""
    auth_user_id = str(current_user["id"])
    confirmed = HealthSyncManager.confirm_batch(auth_user_id, req.batch_id)
    if not confirmed:
        raise HTTPException(status_code=404, detail="Sync batch not found.")
    return {"status": "confirmed", "batch": confirmed}


@router.get("/sync/checkpoint")
def get_sync_checkpoint(
    provider: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Retrieve stored incremental sync cursor/anchor checkpoints per provider."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthSyncManager.get_checkpoint(resolved_user, provider=provider)


@router.post("/sync/reconcile")
def reconcile_sync_records(
    req: SyncReconcileRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Apply deleted/updated records and return source-reconciled totals without blind summation."""
    auth_user_id = str(current_user["id"])
    sync_out = HealthSyncManager.run_sync(
        user_id=auth_user_id,
        provider=HealthSyncManager._canonical_provider(req.provider),
        samples=req.updated_records,
        deleted_ids=req.deleted_ids,
        cursor_token=req.cursor,
        sync_mode="incremental",
    )
    reconciliation = HealthDeduplicationService.explain_source_reconciliation(
        auth_user_id,
        metric=req.metric,
    )
    return {
        "status": "reconciled",
        "deleted": sync_out.get("deleted", 0),
        "updated": sync_out.get("updated", 0),
        "inserted": sync_out.get("inserted", 0),
        "reconciliation": reconciliation,
    }


@router.get("/sync/errors")
def get_sync_errors(
    limit: int = Query(50, ge=1, le=200),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return user-scoped per-record sync & validation failure logs."""
    auth_user_id = str(current_user["id"])
    errors = HealthSyncManager.get_sync_errors(auth_user_id, limit=limit)
    return {"user_id": auth_user_id, "count": len(errors), "errors": errors}


@router.get("/audit")
def get_health_audit_events(
    limit: int = Query(50, ge=1, le=200),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return DPDP-compliant user-scoped health bridge audit events."""
    auth_user_id = str(current_user["id"])
    events = HealthSyncManager.get_audit_log(auth_user_id, limit=limit)
    return {"user_id": auth_user_id, "count": len(events), "events": events}


# ── Metric & Session Query Endpoints ──────────────────────────────────────────

def _query_metric_endpoint(
    metric: str,
    user_id: Optional[str],
    start_date: Optional[str],
    end_date: Optional[str],
    source: Optional[str],
    limit: int,
    offset: int,
    current_user: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthRepository.query_metric_samples(
        resolved_user,
        metric,
        start_date=start_date,
        end_date=end_date,
        source=source,
        limit=limit,
        offset=offset,
    )


@router.get("/steps")
def get_steps_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("steps", user_id, start_date, end_date, source, limit, offset, current_user)


@router.get("/distance")
def get_distance_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("distance", user_id, start_date, end_date, source, limit, offset, current_user)


@router.get("/calories")
def get_calories_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    active = HealthRepository.query_metric_samples(
        resolved_user, "active_calories", start_date=start_date, end_date=end_date, source=source, limit=limit, offset=offset
    )
    total = HealthRepository.query_metric_samples(
        resolved_user, "total_calories", start_date=start_date, end_date=end_date, source=source, limit=limit, offset=offset
    )
    basal = HealthRepository.query_metric_samples(
        resolved_user, "basal_calories", start_date=start_date, end_date=end_date, source=source, limit=limit, offset=offset
    )
    return {
        "user_id": resolved_user,
        "active_calories": active,
        "total_calories": total,
        "basal_calories": basal,
    }


@router.get("/activity")
def get_activity_summary(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    steps = HealthRepository.query_metric_samples(
        resolved_user, "steps", start_date=start_date, end_date=end_date, limit=limit, offset=offset
    )
    distance = HealthRepository.query_metric_samples(
        resolved_user, "distance", start_date=start_date, end_date=end_date, limit=limit, offset=offset
    )
    active_calories = HealthRepository.query_metric_samples(
        resolved_user, "active_calories", start_date=start_date, end_date=end_date, limit=limit, offset=offset
    )
    workouts = HealthRepository.query_workouts(
        resolved_user, start_date=start_date, end_date=end_date, limit=limit, offset=offset
    )
    return {
        "user_id": resolved_user,
        "steps": steps,
        "distance": distance,
        "active_calories": active_calories,
        "workouts": workouts,
    }


@router.get("/workouts")
def get_workouts(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthRepository.query_workouts(
        resolved_user, start_date=start_date, end_date=end_date, limit=limit, offset=offset
    )


@router.get("/heart-rate")
def get_heart_rate_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    res = _query_metric_endpoint("heart_rate", user_id, start_date, end_date, source, limit, offset, current_user)
    res["measurement_context"] = "Latest recorded sample with timestamp — not labeled as continuous ECG/medical telemetry."
    return res


@router.get("/resting-heart-rate")
def get_resting_heart_rate_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("resting_heart_rate", user_id, start_date, end_date, source, limit, offset, current_user)


@router.get("/hrv")
def get_hrv_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("hrv", user_id, start_date, end_date, source, limit, offset, current_user)


@router.get("/spo2")
def get_spo2_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("spo2", user_id, start_date, end_date, source, limit, offset, current_user)


@router.get("/blood-pressure")
def get_blood_pressure_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    sys_data = HealthRepository.query_metric_samples(
        resolved_user, "blood_pressure_systolic", start_date=start_date, end_date=end_date, source=source, limit=limit, offset=offset
    )
    dia_data = HealthRepository.query_metric_samples(
        resolved_user, "blood_pressure_diastolic", start_date=start_date, end_date=end_date, source=source, limit=limit, offset=offset
    )
    return {
        "user_id": resolved_user,
        "systolic": sys_data,
        "diastolic": dia_data,
    }


@router.get("/sleep")
def get_sleep_summary(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    limit: int = Query(30, ge=1, le=180),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    sessions = HealthRepository.query_sleep_sessions(
        resolved_user, start_date=start_date, end_date=end_date, limit=limit, offset=offset
    )
    durations = HealthRepository.query_metric_samples(
        resolved_user, "sleep_duration", start_date=start_date, end_date=end_date, limit=limit, offset=offset
    )
    return {"user_id": resolved_user, "sessions": sessions, "duration_samples": durations}


@router.get("/sleep/stages")
def get_sleep_stages(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    limit: int = Query(30, ge=1, le=180),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthRepository.query_sleep_sessions(
        resolved_user, start_date=start_date, end_date=end_date, limit=limit, offset=offset
    )


@router.get("/weight")
def get_weight_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("weight", user_id, start_date, end_date, source, limit, offset, current_user)


@router.get("/temperature")
def get_temperature_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("body_temperature", user_id, start_date, end_date, source, limit, offset, current_user)


@router.get("/glucose")
def get_glucose_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("blood_glucose", user_id, start_date, end_date, source, limit, offset, current_user)


@router.get("/respiratory-rate")
def get_respiratory_rate_samples(
    user_id: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    return _query_metric_endpoint("respiratory_rate", user_id, start_date, end_date, source, limit, offset, current_user)


# ── Summary, Trends, Insights & Multi-Device Reconciliation ───────────────────

@router.get("/summary")
def get_health_summary(
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Return latest genuine metrics, sleep/workouts, connections, and null for missing data."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    summary = HealthAnalyticsService.get_summary(resolved_user)
    connections = HealthConnectionManager.list_connections(resolved_user)
    sync_status = HealthSyncManager.get_sync_status(resolved_user)
    latest_job = sync_status.get("latest_job") or {}
    act = summary.get("activity") or {}
    heart = summary.get("heart") or {}
    sleep = summary.get("sleep") or {}

    def _entry(val: Any, unit: str, recorded_at: Optional[str] = None) -> Optional[Dict[str, Any]]:
        if val is None:
            return None
        return {"value": val, "unit": unit, "recorded_at": recorded_at}

    return {
        **summary,
        "has_data": bool(summary.get("has_real_data")),
        "connections": connections,
        "last_sync_at": latest_job.get("completed_at") or latest_job.get("started_at"),
        "metrics": {
            "steps": _entry(act.get("steps"), "count"),
            "distance": _entry(act.get("distance_m"), "m"),
            "active_calories": _entry(act.get("active_calories"), "kcal"),
            "heart_rate": _entry(heart.get("latest_heart_rate"), "bpm", heart.get("latest_heart_rate_at")),
            "resting_heart_rate": _entry(heart.get("resting_heart_rate"), "bpm"),
            "hrv": _entry(heart.get("hrv_ms"), "ms"),
            "spo2": _entry(heart.get("spo2_pct"), "%"),
            "sleep_duration": _entry(sleep.get("latest_duration_min"), "min"),
            "blood_glucose": None,
        },
    }


@router.get("/trends")
def get_health_trends(
    user_id: Optional[str] = Query(None),
    period_type: str = Query("daily", pattern="^(daily|weekly|monthly)$"),
    limit: int = Query(30, ge=1, le=90),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Return daily, weekly, or monthly health metric trends."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthAnalyticsService.get_trends(resolved_user, period_type=period_type, limit=limit)


@router.get("/analytics/daily")
def get_daily_analytics(
    user_id: Optional[str] = Query(None),
    limit: int = Query(14, ge=1, le=90),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthAnalyticsService.get_trends(resolved_user, period_type="daily", limit=limit)


@router.get("/analytics/weekly")
def get_weekly_analytics(
    user_id: Optional[str] = Query(None),
    limit: int = Query(12, ge=1, le=52),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthAnalyticsService.get_trends(resolved_user, period_type="weekly", limit=limit)


@router.get("/analytics/monthly")
def get_monthly_analytics(
    user_id: Optional[str] = Query(None),
    limit: int = Query(12, ge=1, le=36),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthAnalyticsService.get_trends(resolved_user, period_type="monthly", limit=limit)


@router.get("/insights")
def get_health_insights(
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Return Luna AI wellness context derived strictly from genuine user health records."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthAnalyticsService.build_luna_health_context(resolved_user)


@router.get("/sources-comparison")
def get_sources_comparison(
    user_id: Optional[str] = Query(None),
    metric: str = Query("steps", max_length=64),
    period_date: Optional[str] = Query(None, max_length=16),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Explain how multi-device readings were prioritized and reconciled without double-counting."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthDeduplicationService.explain_source_reconciliation(
        resolved_user, metric=metric, period_date=period_date
    )


# ── DPDP Privacy Export & Full Erasure ────────────────────────────────────────

@router.get("/data/export")
def export_health_data(
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Export all health bridge samples, connections, permissions, sync jobs, and audit trail."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    return HealthRepository.export_user_health_data(resolved_user)


@router.delete("/data")
def erase_health_data(
    confirm_erase: bool = Query(False, description="Set confirm_erase=true to permanently delete all synced health records"),
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Permanently delete all Universal Health Bridge data for the authorized user."""
    if not confirm_erase:
        raise HTTPException(
            status_code=400,
            detail="Explicit confirmation required: pass confirm_erase=true to delete your health bridge records.",
        )
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    deleted_counts = HealthRepository.delete_user_health_data(resolved_user)
    HealthNotificationService.emit_ws_event(
        resolved_user,
        "health_data_erased",
        {"deleted_counts": deleted_counts},
    )
    return {"status": "erased", "user_id": resolved_user, "deleted_counts": deleted_counts}


# ── Official Manufacturer OAuth Readiness & Flows ─────────────────────────────

@router.get("/oauth/fitbit/authorize")
def fitbit_oauth_authorize(
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Build Fitbit OAuth2 authorization URL when credentials exist, or report external requirements."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    fitbit = provider_registry.get("fitbit")
    if not fitbit or not fitbit.is_configured():
        return {
            "provider": "fitbit",
            "configured": False,
            "auth_url": None,
            "user_id": resolved_user,
            "detail": "Fitbit OAuth2 credentials are not configured on this server.",
            "external_requirements": ["FITBIT_CLIENT_ID", "FITBIT_CLIENT_SECRET", "FITBIT_REDIRECT_URI"],
        }
    state = _sign_oauth_state(resolved_user, "fitbit")
    auth_url = fitbit.build_authorization_url(resolved_user, state)
    return {
        "provider": "fitbit",
        "configured": True,
        "auth_url": auth_url,
        "state": state,
        "user_id": resolved_user,
    }


@router.get("/oauth/fitbit/callback")
async def fitbit_oauth_callback(
    code: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    error: Optional[str] = Query(None),
    error_description: Optional[str] = Query(None),
) -> Dict[str, Any]:
    """Handle Fitbit OAuth2 authorization callback and securely persist encrypted tokens."""
    if error:
        raise HTTPException(
            status_code=400,
            detail=f"Fitbit OAuth rejected: {error_description or error}",
        )
    if not code or not state:
        raise HTTPException(status_code=400, detail="Missing Fitbit OAuth 'code' or 'state' query parameter.")
    user_id = _verify_oauth_state(state, "fitbit")
    if not user_id:
        raise HTTPException(status_code=400, detail="Invalid or tampered Fitbit OAuth state parameter.")

    fitbit = provider_registry.get("fitbit")
    if not fitbit or not fitbit.is_configured():
        raise HTTPException(
            status_code=503,
            detail="Fitbit OAuth2 credentials (FITBIT_CLIENT_ID / FITBIT_CLIENT_SECRET) are not configured.",
        )

    client_id = os.getenv("FITBIT_CLIENT_ID", "").strip()
    client_secret = os.getenv("FITBIT_CLIENT_SECRET", "").strip()
    redirect_uri = os.getenv(
        "FITBIT_REDIRECT_URI",
        os.getenv("OAUTH_REDIRECT_BASE", "http://127.0.0.1:8000").rstrip("/") + "/api/health/oauth/fitbit/callback",
    )
    basic_auth = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")

    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            "https://api.fitbit.com/oauth2/token",
            data={
                "client_id": client_id,
                "grant_type": "authorization_code",
                "redirect_uri": redirect_uri,
                "code": code,
            },
            headers={
                "Authorization": f"Basic {basic_auth}",
                "Content-Type": "application/x-www-form-urlencoded",
            },
        )
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=f"Fitbit token exchange failed ({resp.status_code}).")
    payload = resp.json()
    access_token = payload.get("access_token")
    if not access_token:
        raise HTTPException(status_code=502, detail="Fitbit response omitted access_token.")

    fitbit.store_tokens(
        user_id=user_id,
        access_token=access_token,
        refresh_token=payload.get("refresh_token"),
        expires_in=int(payload.get("expires_in") or 28800),
        scope=payload.get("scope"),
        external_user_id=payload.get("user_id"),
    )
    conn = HealthConnectionManager.create_or_update_connection(
        user_id=user_id,
        provider="fitbit",
        device_name="Fitbit Account",
        device_id=payload.get("user_id") or f"fitbit:{user_id}",
        device_type="cloud_wearable",
        platform="cloud",
        metadata={"oauth_scope": payload.get("scope")},
    )
    HealthNotificationService.emit_ws_event(
        user_id,
        "device_connected",
        {"provider": "fitbit", "connection_id": conn["connection_id"]},
    )
    return {
        "status": "connected",
        "provider": "fitbit",
        "user_id": user_id,
        "connection": conn,
    }


@router.get("/oauth/garmin/status")
def garmin_oauth_status(
    user_id: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    """Report Garmin Health API Partner readiness and external credential requirements."""
    resolved_user = _resolve_authorized_user_id(user_id, current_user)
    garmin = provider_registry.get("garmin")
    caps = garmin.get_capabilities() if garmin else {"configured": False}
    return {
        "user_id": resolved_user,
        "provider": "garmin",
        "configured": bool(caps.get("configured")),
        "capabilities": caps,
        "external_requirements": [
            "Approved Garmin Health API developer partner program account",
            "GARMIN_CONSUMER_KEY",
            "GARMIN_CONSUMER_SECRET",
            "GARMIN_WEBHOOK_SECRET",
        ],
    }
