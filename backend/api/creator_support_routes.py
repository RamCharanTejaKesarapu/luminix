"""
Luminix Creator Support & Razorpay Payment FastAPI Router.
Supports order creation, cryptographic signature verification, raw-body webhooks,
payment status polling, authenticated supporter history, refunds, and RBAC admin oversight.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from pydantic import BaseModel, EmailStr, Field

try:
    from api.auth_routes import get_current_user, get_optional_user
    from api.automation_routes import require_admin
    from auth.firewall import resolve_client_ip
    from payments.razorpay_provider import RazorpayProviderError
    from payments.service import CreatorSupportService
except ImportError:
    from backend.api.auth_routes import get_current_user, get_optional_user
    from backend.api.automation_routes import require_admin
    from backend.auth.firewall import resolve_client_ip
    from backend.payments.razorpay_provider import RazorpayProviderError
    from backend.payments.service import CreatorSupportService


router = APIRouter(prefix="/api/creator-support", tags=["creator-support"])

_service: Optional[CreatorSupportService] = None


def get_creator_support_service() -> CreatorSupportService:
    global _service
    if _service is None:
        _service = CreatorSupportService()
    return _service


class CreateOrderRequest(BaseModel):
    amount: Any = Field(..., description="Contribution amount in major currency units (e.g. 199 INR)")
    currency: str = Field(default="INR", max_length=8)
    name: Optional[str] = Field(default=None, max_length=100)
    email: Optional[EmailStr] = None
    message: Optional[str] = Field(default=None, max_length=500)
    anonymous: bool = False
    provider: str = Field(default="razorpay", max_length=32)
    idempotency_key: Optional[str] = Field(default=None, max_length=120)


class VerifyPaymentRequest(BaseModel):
    razorpay_order_id: str = Field(..., min_length=4, max_length=128)
    razorpay_payment_id: str = Field(..., min_length=4, max_length=128)
    razorpay_signature: str = Field(..., min_length=16, max_length=256)
    expected_amount_paise: Optional[int] = Field(default=None, ge=1)


class PaymentOutcomeRequest(BaseModel):
    order_id: str = Field(..., min_length=4, max_length=128)
    outcome: str = Field(default="cancelled", pattern="^(failed|cancelled)$")
    reason: Optional[str] = Field(default=None, max_length=300)
    payment_id: Optional[str] = Field(default=None, max_length=128)


class RefundRequestBody(BaseModel):
    payment_or_donation_id: str = Field(..., min_length=4, max_length=128)
    amount: Optional[float] = Field(default=None, gt=0)
    reason: Optional[str] = Field(default=None, max_length=200)


@router.get("/public-summary")
def public_support_summary() -> Dict[str, Any]:
    """Return aggregate contribution metrics, gateway mode, limits, and non-charitable disclosure."""
    return get_creator_support_service().get_public_summary()


@router.post("/create-order")
def create_support_order(
    req: CreateOrderRequest,
    request: Request,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    svc = get_creator_support_service()
    uid = str(current_user["id"]) if current_user and current_user.get("id") is not None else None
    client_ip = resolve_client_ip(request)
    eff_idem = idempotency_key or req.idempotency_key
    try:
        return svc.create_support_order(
            user_id=uid,
            client_ip=client_ip,
            amount=req.amount,
            currency=req.currency,
            display_name=req.name,
            email=str(req.email) if req.email else (current_user.get("email") if current_user and not req.anonymous else None),
            message=req.message,
            anonymous=req.anonymous,
            idempotency_key=eff_idem,
            provider_id=req.provider,
        )
    except RazorpayProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/verify-payment")
def verify_support_payment(
    req: VerifyPaymentRequest,
    request: Request,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    svc = get_creator_support_service()
    uid = str(current_user["id"]) if current_user and current_user.get("id") is not None else None
    client_ip = resolve_client_ip(request)
    try:
        return svc.verify_payment(
            user_id=uid,
            client_ip=client_ip,
            razorpay_order_id=req.razorpay_order_id,
            razorpay_payment_id=req.razorpay_payment_id,
            razorpay_signature=req.razorpay_signature,
            expected_amount_paise=req.expected_amount_paise,
        )
    except RazorpayProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/payment-failed")
def record_payment_failed_or_cancelled(
    req: PaymentOutcomeRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    svc = get_creator_support_service()
    uid = str(current_user["id"]) if current_user and current_user.get("id") is not None else None
    try:
        return svc.mark_checkout_failure_or_cancel(
            order_id=req.order_id,
            user_id=uid,
            outcome=req.outcome,
            reason=req.reason,
            payment_id=req.payment_id,
        )
    except RazorpayProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/webhook")
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: Optional[str] = Header(default=None, alias="X-Razorpay-Signature"),
    x_razorpay_event_id: Optional[str] = Header(default=None, alias="X-Razorpay-Event-Id"),
) -> Dict[str, Any]:
    """Handles signed Razorpay webhooks using exact raw request body bytes."""
    raw_body = await request.body()
    client_ip = resolve_client_ip(request)
    if not x_razorpay_signature:
        raise HTTPException(status_code=401, detail="Missing X-Razorpay-Signature header.")
    try:
        return get_creator_support_service().process_webhook(
            raw_body=raw_body,
            signature=x_razorpay_signature,
            client_ip=client_ip,
            event_id=x_razorpay_event_id,
        )
    except RazorpayProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/payment-status/{payment_id}")
def get_support_payment_status(
    payment_id: str,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_user),
) -> Dict[str, Any]:
    try:
        return get_creator_support_service().get_payment_status(
            identifier=payment_id,
            requester=current_user,
        )
    except RazorpayProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/my-donations")
def get_my_donations(
    status: str = Query("all", max_length=32),
    page: int = Query(1, ge=1, le=500),
    page_size: int = Query(10, ge=1, le=50),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Authenticated user's personal contribution ledger only."""
    return get_creator_support_service().get_user_history(
        user_id=str(current_user["id"]),
        status_filter=status,
        page=page,
        page_size=page_size,
    )


@router.post("/refund-request")
def request_support_refund(
    req: RefundRequestBody,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    try:
        return get_creator_support_service().request_refund(
            identifier=req.payment_or_donation_id,
            requester=current_user,
            reason=req.reason,
            amount_inr=req.amount,
        )
    except RazorpayProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/admin/overview")
def creator_admin_overview(
    start_date: Optional[str] = Query(None, max_length=40),
    end_date: Optional[str] = Query(None, max_length=40),
    limit: int = Query(25, ge=1, le=100),
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Protected creator administration dashboard metrics (admin role required)."""
    return get_creator_support_service().get_admin_overview(
        start_date=start_date,
        end_date=end_date,
        limit=limit,
    )
