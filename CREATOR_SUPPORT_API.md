# Luminix Creator Support API Reference

Base path: `/api/creator-support` (implemented in [creator_support_routes.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/creator_support_routes.py)).

Web UI routes mounted on FastAPI ([main.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/main.py)) and Netlify ([netlify.toml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/netlify.toml)):
- `GET /support-creator` — Creator Support checkout page
- `GET /support-history` — Authenticated supporter contribution history page

---

## 1. Public Summary
`GET /api/creator-support/public-summary` (Public)

Returns gateway readiness, supported limits, presets, aggregate verified metrics, and legal disclosure.

```json
{
  "provider": "razorpay",
  "razorpay_configured": false,
  "mode": "test",
  "public_key": null,
  "currency": "INR",
  "min_amount": 10,
  "max_amount": 50000,
  "presets": [49, 99, 199, 499, 999],
  "total_verified_contributions": 0,
  "total_verified_amount": 0,
  "charitable_tax_deductible": false,
  "disclosure": "Voluntary creator support contributions are not tax-deductible charitable donations. No extra platform convenience fee added."
}
```

---

## 2. Create Support Order
`POST /api/creator-support/create-order` (Optional User Auth)
- Header: `Idempotency-Key` (optional; also accepted in JSON body `idempotency_key`)
- Body:
  - `amount`: number (`10` – `50000` for INR)
  - `currency`: string (default `"INR"`)
  - `name`: string (max 100, optional)
  - `email`: email string (optional; falls back to signed-in user email if not anonymous)
  - `message`: string (max 500, optional)
  - `anonymous`: boolean (default `false`)
  - `provider`: string (default `"razorpay"`)
- Responses:
  - `200 OK`: `{ "donation_id", "order_id", "amount_paise", "currency", "key_id", "mode", "replayed": bool }`
  - `400 / 422`: Invalid amount bounds or unsupported currency
  - `503 Service Unavailable`: Gateway credentials missing (`RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`)

---

## 3. Verify Payment Callback
`POST /api/creator-support/verify-payment` (Optional User Auth)
- Body:
  - `razorpay_order_id`: string
  - `razorpay_payment_id`: string
  - `razorpay_signature`: string
  - `expected_amount_paise`: optional integer
- Verifies HMAC-SHA256 signature and gateway payment state before marking `captured`.
- Errors: `400` / `403` (signature mismatch, order mismatch, or cross-user tampering), `404` (order not found).

---

## 4. Record Checkout Failure / Dismissal
`POST /api/creator-support/payment-failed` (Optional User Auth)
- Body:
  - `order_id`: string
  - `outcome`: `"failed"` | `"cancelled"`
  - `reason`: optional string (max 300)
  - `payment_id`: optional string
- Uses monotonic state guard so late failure/cancel reports cannot overwrite `captured` or `refunded` orders.

---

## 5. Razorpay Signed Webhook
`POST /api/creator-support/webhook` (Signed via `X-Razorpay-Signature`)
- Headers:
  - `X-Razorpay-Signature` (required; `401` if missing, `403` if invalid HMAC)
  - `X-Razorpay-Event-Id` (optional deduplication header)
- Uses exact raw bytes from `await request.body()`.
- Deduplicates events in `PaymentWebhookEvent` table and preserves monotonic status progression.

---

## 6. Poll Payment Status
`GET /api/creator-support/payment-status/{payment_id}` (Optional User Auth; ownership enforced for user-owned orders)
- Supports recovery polling when client network drops after checkout completion.
- Accepts `donation_uuid`, `provider_order_id`, or `provider_payment_id`.

---

## 7. My Contribution History
`GET /api/creator-support/my-donations?status=all&page=1&page_size=10` (Requires Authentication — `401` if unauthenticated)
- Scoped strictly to `user_id == current_user["id"]`.
- `status`: `"all"`, `"successful"`, `"pending"`, `"failed"`, `"refunded"`.
- Returns `{ "page", "page_size", "total", "total_pages", "donations": [...] }`.

---

## 8. Request Refund
`POST /api/creator-support/refund-request` (Requires Authentication — owner or `admin`)
- Body: `{ "payment_or_donation_id": str, "amount": float | null, "reason": str | null }`
- Enforces user ownership / admin RBAC, rejects uncaptured transactions, and delegates refund execution to `RazorpayProvider.create_refund()`.

---

## 9. Creator Admin Overview
`GET /api/creator-support/admin/overview?start_date=...&end_date=...&limit=25` (Requires `admin` role — `403` for non-admin)
- Returns totals (`total_verified_amount`, `total_verified_count`, `pending_count`, `failed_count`, `reconciled_webhook_events`) and PII-masked recent contributions list.
