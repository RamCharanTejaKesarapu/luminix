# Luminix Creator Support Architecture

## Overview
Luminix implements a voluntary **Creator Support Payment System** designed for the Indian payment ecosystem via Razorpay (UPI, cards, net banking, wallets) while preserving Luminix's existing Vanilla JS + Tailwind CDN frontend, FastAPI + SQLAlchemy backend, HUD animation language, and Netlify deployment topology.

All contributions are explicitly presented as **voluntary creator support contributions** (not charitable tax-deductible donations) with **zero added platform convenience fee**.

---

## System Topology

```
+-------------------------------------------------------------------+
| Luminix Web SPA (frontend/index.html, app.js, auth.js)            |
|  - /support-creator   -> LuminixCreatorSupport.renderSupportPage  |
|  - /support-history   -> LuminixCreatorSupport.renderHistoryPage|
|  - CONTROL Center     -> renderAdminSupportSection (RBAC admin)   |
|  - transitions.js     -> LuminixTransitionProvider, AuthTransition|
|                          LogoutTransition, PaymentTransition,     |
|                          PageTransition, SuccessAnimation         |
+---------------------------------+---------------------------------+
                                  | HTTPS JSON + Auth Cookies/Bearer
                                  v
+-------------------------------------------------------------------+
| FastAPI Application (backend/api/main.py)                         |
|  - Security Firewall (backend/auth/firewall.py)                   |
|    Allows Razorpay script/frame/connect CSP origins               |
|  - Router: backend/api/creator_support_routes.py                  |
|    Prefix: /api/creator-support                                   |
|  - SPA routes: /support-creator, /support-history -> index.html   |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
| Payment Domain Layer (backend/payments/)                          |
|  - provider_interface.py : PaymentProviderInterface (ABC)         |
|  - razorpay_provider.py  : RazorpayProvider (httpx REST + HMAC)   |
|  - service.py            : CreatorSupportService                  |
|    * INR bounds (10 - 50000), idempotency keys, monotonic status  |
|    * Masking, receipts, user history, refunds, admin analytics    |
+----------------+--------------------------------+-----------------+
                 |                                |
                 v                                v
+------------------------------+   +--------------------------------+
| SQLite / SQLAlchemy ORM      |   | Razorpay Official REST API v1   |
| backend/database/db.py       |   | https://api.razorpay.com/v1    |
| - CreatorDonation            |   | - POST /orders                 |
| - PaymentWebhookEvent        |   | - GET  /payments/{id}          |
| - HealthAuditEvent           |   | - POST /payments/{id}/refund   |
+------------------------------+   +--------------------------------+
```

---

## Key Design Decisions

### 1. Multi-Gateway Abstraction (`PaymentProviderInterface`)
- Defined in [provider_interface.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/payments/provider_interface.py).
- Encapsulates `is_configured()`, `is_test_mode()`, `get_public_key()`, `create_order()`, `verify_payment_signature()`, `verify_webhook_signature()`, `fetch_payment()`, and `create_refund()`.
- `CreatorSupportService` registers providers by `provider_id`, enabling additional gateways in future without rewriting UI, DB models, or orchestration logic.

### 2. Unified Luminix Motion & Transition System (`frontend/transitions.js`)
- Reuses `#chaos-loader-container` and existing CSS custom properties (`--vermilion`, `--gold`, `--cyan-primary`, `--ease-out`) from [styles.css](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/styles.css).
- Exposes global primitives:
  - `LuminixTransitionProvider`: Timing constants (`fastMs: 180`, `pageMs: 280`, `logoutMs: 750`, `authMinMs: 5500`, `authMaxMs: 10000`, `reducedMs: 40`), easing curves, and `prefersReducedMotion()`.
  - `AuthTransition` / `window.showChaosLoading`: Drives login/registration transition HUD into dashboard.
  - `LogoutTransition`: Prevents duplicate clicks via `_inFlight`, runs HUD termination sequence, and **preserves the authenticated session if the server logout call throws an error**.
  - `PaymentTransition`: Displays a gold/cyan `"payment"` accent overlay during order creation & payment verification.
  - `PageTransition`: Applies `.luminix-page-enter` animation with `prefers-reduced-motion` fallback.
  - `SuccessAnimation`: Generates SVG burst sparks and confirmation checkmarks for verified contributions.

### 3. Monotonic Payment State Machine
`STATUS_RANK` in [service.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/payments/service.py) enforces forward-only progression:
- `pending` (1) -> `created` / `failed` / `cancelled` (2) -> `authorized` (3) -> `captured` (4) -> `partially_refunded` (5) -> `refunded` (6)
- Stale webhooks (`payment.authorized` arriving after `captured`), duplicate failure callbacks, or network retries cannot downgrade a verified `captured` contribution.

### 4. Serverless Standby / Proxy Behavior on Netlify
- [creator-support-api.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/functions/creator-support-api.js) proxies `/api/creator-support/*` when `LUMINIX_BACKEND_URL` is configured.
- When `LUMINIX_BACKEND_URL` is unset, `public-summary` reports honest gateway configuration status (`razorpay_configured: false`) and write endpoints (`create-order`, `verify-payment`, `refund-request`) return HTTP `503` without fabricating orders or payments.
