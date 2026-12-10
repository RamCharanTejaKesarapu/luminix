# Razorpay Integration Guide for Luminix

## Payment Gateway Documentation

Luminix's creator support payment implementation directly follows Razorpay's official developer documentation, API v1 contracts, webhook specifications, and published India pricing schedules:

1. **Razorpay Developer Documentation** — https://razorpay.com/docs/
   - **Used for**: Official API v1 authentication (Basic Auth with `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`), minor-unit INR/paise integer representation, Test Mode (`rzp_test_*`) vs Live Mode (`rzp_live_*`) separation, and official SDK/REST payload contracts across [razorpay_provider.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/payments/razorpay_provider.py) and [service.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/payments/service.py).
2. **Razorpay Payment Gateway Integration** — https://razorpay.com/docs/payments/payment-gateway/
   - **Used for**:
     - Backend Order Creation (`POST https://api.razorpay.com/v1/orders`) before launching checkout (`create_order()` in [razorpay_provider.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/payments/razorpay_provider.py) and `/api/creator-support/create-order` in [creator_support_routes.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/creator_support_routes.py)).
     - Official Standard Web Checkout (`https://checkout.razorpay.com/v1/checkout.js`) initialization, payment method support (UPI, Credit/Debit Cards, NetBanking, Wallets), `handler`, `modal.ondismiss`, and `payment.failed` listeners in [support_creator.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/support_creator.js).
     - Server-side cryptographic payment verification (`HMAC_SHA256(key_secret, f"{order_id}|{payment_id}")` with `hmac.compare_digest()` plus gateway `GET /v1/payments/{payment_id}` reconciliation) in `/api/creator-support/verify-payment`.
     - Strict CSP rules permitting `https://checkout.razorpay.com` and `https://api.razorpay.com` in [firewall.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/auth/firewall.py).
3. **Razorpay Webhooks** — https://razorpay.com/docs/webhooks/
   - **Used for**:
     - Raw-body `X-Razorpay-Signature` HMAC-SHA256 verification (`HMAC_SHA256(webhook_secret, raw_request_bytes)`) via `await request.body()` in [creator_support_routes.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/creator_support_routes.py) and `verify_webhook_signature()` in [razorpay_provider.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/payments/razorpay_provider.py).
     - Idempotent event deduplication (`X-Razorpay-Event-Id` stored in `PaymentWebhookEvent` table) and server-side status reconciliation across `payment.authorized`, `payment.captured`, `order.paid`, `payment.failed`, `refund.created`, and `refund.processed` in [service.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/payments/service.py).
4. **Razorpay Pricing** — https://razorpay.com/pricing/
   - **Used for**: Transparent fee/GST modeling, payout net-settlement accounting awareness, and donor disclosure on `/support-creator` (**zero platform surcharge added by Luminix on top of the contribution**). Standard Razorpay India pricing per official published tiers:
     - **Setup Fee & Annual Maintenance Charge**: `₹0`.
     - **Standard Domestic Fee (UPI, Domestic Cards, Net Banking, Wallets)**: `2%` platform fee per successful transaction (RuPay Credit Card on UPI at `2.15%`; corporate/international cards, EMI, or Pay Later methods may incur up to `3%`).
     - **GST on Gateway Fee**: `18% GST` applies **only to Razorpay's platform fee**, not on the supporter's gross contribution (e.g., on a ₹1,000 contribution at 2%: `₹20.00` fee + `₹3.60` GST = `₹23.60` effective ~`2.36%` deduction before settlement).

---

## Official Gateway Setup, Eligibility & Mode Governance
- Gateway: **Razorpay** (`https://api.razorpay.com/v1`, Web Checkout `https://checkout.razorpay.com/v1/checkout.js`).
- Single-creator payout model: funds settle to the configured Luminix merchant account.
- **Compliance, Tax & Eligibility Notice**:
  - Luminix clearly labels contributions as **Voluntary Creator Support Contributions** and discloses that contributions are **not** tax-deductible charitable donations.
  - Before enabling Live Mode (`rzp_live_*`), the merchant must verify Razorpay business/individual creator account eligibility (authorized category for voluntary creator/digital support payments, active Indian bank settlement account, and completed KYC verification on Razorpay Dashboard).
- **Test Mode Enforcement During Development**:
  - `RazorpayProvider.is_test_mode()` keeps test mode active by default whenever `rzp_test_*` keys are used or `RAZORPAY_ENV != "live"`.
  - Promotion to Live Mode (`rzp_live_*` + `RAZORPAY_ENV=live`) is gated on: (1) merchant onboarding & KYC approval, (2) configuring `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in host environment, and (3) passing end-to-end verification in test mode.

---

## Required Environment Variables

| Variable | Where Set | Purpose |
|---|---|---|
| `RAZORPAY_KEY_ID` | Backend `.env` / Host Env | Razorpay API Key ID (`rzp_test_*` or `rzp_live_*`). Publicly exposed only as Checkout `key` via `create-order` / `public-summary`. |
| `RAZORPAY_KEY_SECRET` | Backend `.env` / Host Env (Server-only) | Used server-side for Basic Auth to Razorpay REST API and HMAC-SHA256 verification of Checkout callbacks (`order_id|payment_id`). **Never sent to frontend.** |
| `RAZORPAY_WEBHOOK_SECRET` | Backend `.env` / Host Env (Server-only) | Shared secret configured in Razorpay Dashboard -> Webhooks, used to verify `X-Razorpay-Signature` against raw HTTP request body bytes. |
| `RAZORPAY_ENV` | Optional Backend Env (`test` \| `live`) | Explicitly toggles live vs test mode alongside `rzp_live_` prefix detection. |
| `LUMINIX_BACKEND_URL` | Netlify Environment | Base URL of the hosted FastAPI backend when deploying frontend on Netlify. |

> **Current Host Status**: `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are **not configured** on the local development host, so order creation returns HTTP `503` with an explicit notice (`MERCHANT CREDENTIALS PENDING`) instead of simulating fake payments.

---

## Checkout & Verification Lifecycle

1. **Order Initialization (`POST /api/creator-support/create-order`)**
   - Frontend selects preset (`₹49`, `₹99`, `₹199`, `₹499`, `₹999`) or custom amount (`₹10` to `₹50,000` INR), optional name/email/message (max 500 chars), or anonymous mode.
   - Sends `Idempotency-Key` header to prevent duplicate orders on retries/double-clicks.
   - `RazorpayProvider.create_order()` calls `POST https://api.razorpay.com/v1/orders` with `amount` in paise (`amount_major * 100`), `currency="INR"`, `receipt`, and `payment_capture=1`.
   - Local database inserts/reuses `CreatorDonation` row with `payment_status="created"`.

2. **Razorpay Web Checkout (`https://checkout.razorpay.com/v1/checkout.js`)**
   - Loaded lazily on the browser when user initiates support (`loadRazorpayScript()` in [support_creator.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/support_creator.js)).
   - Supports UPI, credit/debit cards, net banking, and merchant-enabled wallets inside Razorpay Checkout modal.
   - `handler(response)` forwards `razorpay_order_id`, `razorpay_payment_id`, and `razorpay_signature` to `/api/creator-support/verify-payment`.
   - `modal.ondismiss` and `payment.failed` listeners record cancellation/failure cleanly via `/api/creator-support/payment-failed`.

3. **Server-Side Cryptographic Verification (`POST /api/creator-support/verify-payment`)**
   - `RazorpayProvider.verify_payment_signature()` computes:
     `HMAC_SHA256(RAZORPAY_KEY_SECRET, f"{order_id}|{payment_id}")`
     and compares using constant-time `hmac.compare_digest`.
   - Queries `GET https://api.razorpay.com/v1/payments/{payment_id}` (if returned by gateway) to verify amount/currency/order match and capture status.
   - Marks transaction `captured`, generates unique `receipt_number`, stamps `verified_at`, and records audit telemetry.

4. **Webhook Reconciliation (`POST /api/creator-support/webhook`)**
   - Reads raw request bytes via `await request.body()` (preserved cleanly alongside `backend/auth/firewall.py`).
   - Validates `X-Razorpay-Signature` against `RAZORPAY_WEBHOOK_SECRET`.
   - Stores event deduplication record in `PaymentWebhookEvent` (`payment_webhook_events`) to guarantee idempotent replay safety for `payment.captured`, `payment.failed`, `payment.authorized`, `refund.processed`, etc.

5. **Content Security Policy (CSP)**
   - [firewall.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/auth/firewall.py) allows `https://checkout.razorpay.com` in `script-src`, `https://api.razorpay.com` & `https://checkout.razorpay.com` in `frame-src`, and `https://api.razorpay.com` / `https://lumberjack.razorpay.com` / `https://checkout.razorpay.com` in `connect-src`.
