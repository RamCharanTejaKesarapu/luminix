# Payment Security Architecture & Threat Controls

## Core Security Guarantees

1. **Zero Secret Exposure on Client**
   - `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` live strictly on the server process environment.
   - Only `RAZORPAY_KEY_ID` (public checkout identifier) is returned to the browser.
   - No card numbers, CVVs, UPI PINs, or raw bank credentials touch Luminix servers or storage; collection occurs inside Razorpay's PCI-compliant Checkout modal.

2. **Server-Authoritative Order Amounts & Currency Validation**
   - `CreatorSupportService.create_support_order()` validates currency against `SUPPORTED_CURRENCIES` (`INR`: `₹10` to `₹50,000`) and converts amounts to integer minor units (`amount_paise`).
   - Client-supplied totals are never trusted during verification; `verify_payment()` validates signature against the stored `CreatorDonation.provider_order_id` and rejects gateway amount/currency mismatches.

3. **Constant-Time HMAC-SHA256 Cryptographic Verification**
   - **Checkout Callback**: `hmac.new(key_secret, f"{order_id}|{payment_id}", hashlib.sha256).hexdigest()` compared with `hmac.compare_digest()`.
   - **Webhook Events**: `hmac.new(webhook_secret, raw_body_bytes, hashlib.sha256).hexdigest()` compared with `hmac.compare_digest()` against unmodified HTTP request body bytes (`await request.body()`).
   - Missing `X-Razorpay-Signature` fails closed with HTTP `401`; invalid signature fails with HTTP `403`.

4. **Server-Derived Identity & BOLA Prevention**
   - Authenticated `user_id` is derived solely from `get_current_user` / `get_optional_user` session dependencies ([creator_support_routes.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/creator_support_routes.py)).
   - `/my-donations`, `/payment-status/{id}`, and `/refund-request` verify ownership (`record.user_id == requester["id"]` or `admin` role), preventing Broken Object Level Authorization (BOLA/IDOR).
   - `/admin/overview` enforces `require_admin` RBAC and redacts PII emails (`_mask_email`) even in admin summaries.

5. **Idempotency & Replay Immunity**
   - Order creation supports `Idempotency-Key` headers stored on `CreatorDonation.idempotency_key` (unique indexed).
   - Webhooks record unique event keys in `PaymentWebhookEvent` (`payment_webhook_events`) so duplicate deliveries are safely acknowledged without double-counting totals.
   - `STATUS_RANK` monotonic progression prevents stale webhooks or late client failure calls from downgrading `captured` / `refunded` records.

6. **Privacy & Account Deletion Compliance**
   - Anonymous mode omits supporter name/email from public/receipt display.
   - `delete_user_account()` in [db.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/database/db.py) anonymizes PII on `CreatorDonation` rows (`donor_name`, `supporter_email`, `message`, `user_id`) while preserving immutable financial ledger amounts/receipts.

7. **Audit Logging, XSS Escaping & Strict CSP**
   - Every create, verify, webhook, failure, and refund logs a `HealthAuditEvent` (`payment_*`) without logging raw payment secrets or full card/UPI details.
   - [support_creator.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/support_creator.js) escapes dynamic text via `escapeHtml()` before DOM insertion.
   - [firewall.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/auth/firewall.py) restricts Razorpay origins explicitly in `script-src`, `frame-src`, and `connect-src`.
