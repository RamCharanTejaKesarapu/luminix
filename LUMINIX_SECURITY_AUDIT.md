# LUMINIX — Defensive Security Audit

**Audit Date:** December 18, 2026  
**Scope:** Full-Stack Defensive Security Review (Frontend, FastAPI API, Auth/WAF, SQLite/Firestore Storage, AI Pipelines, Razorpay Creator Support, DPDP Privacy, Dependencies).  
**Relationship to Existing Documentation:** Extends [LUMINIX_SECURITY.md](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/LUMINIX_SECURITY.md), [PAYMENT_SECURITY.md](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/PAYMENT_SECURITY.md), [HEALTH_BRIDGE_SECURITY.md](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/HEALTH_BRIDGE_SECURITY.md), and [docs/security/SECURITY_AUDIT_REPORT.md](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/docs/security/SECURITY_AUDIT_REPORT.md) with newly audited attack surfaces, current dependency CVE scan data, and code-verified remediation status.

---

## 1. Security Controls Verified Working

1. **Authentication & Token Revocation:**
   - Passwords verified cleanly; `token_version` increments on password change/reset immediately invalidating prior JWTs (`test_session_invalidation_on_password_change`).
   - Forgot-password responses are constant across registered and unregistered addresses (`test_forgot_password_does_not_confirm_email_existence`).
   - Login cookies use `HttpOnly` and `SameSite=Lax` (`test_auth_cookie_has_httponly_and_samesite_attributes`).
   - Mass assignment of `id`, `password_hash`, `token_version`, and `provider` on `PUT /v1/auth/profile` is blocked (`test_profile_update_cannot_change_sensitive_fields`).
2. **Firewall & Injection Defense (`backend/auth/firewall.py`):**
   - `1 MB` payload ceiling (`413`), malformed JSON rejection (`400`), SQLi/XSS body/query filtering (`403`), and OWASP headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy: camera=(self)`, `CSP` with `ws:`/`wss:`) pass all firewall regression tests.
   - Upload validation verifies both extension and magic bytes (`test_combined_with_upload_validates_magic_bytes`), and `/v1/video/generate` blocks path traversal (`test_video_generate_blocks_path_traversal`).
3. **Authorization & Multi-Tenant Isolation:**
   - Protected `/api/health/*`, `/api/v1/health/*`, `/api/v1/automation/*`, and `/api/creator-support/*` endpoints derive caller identity from JWT/cookie and enforce `401`/`403` against cross-user `user_id` access or non-admin calls to `/admin/*` routes.
4. **Payment Cryptography (`backend/payments/`):**
   - Razorpay webhook verification computes HMAC-SHA256 on raw request bytes (`401` on missing signature, `403` on invalid signature), enforces constant-time `hmac.compare_digest()`, deduplicates webhook event IDs, enforces monotonic `STATUS_RANK`, and bounds amounts (`INR`, `₹10`–`₹50,000`).
5. **Privacy & DPDP Controls ([LUMINIX_SECURITY.md](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/LUMINIX_SECURITY.md)):**
   - Client-side MediaPipe pose inference executes locally in WASM without streaming camera frames to backend servers.
   - `DELETE /v1/auth/delete-account`, `GET /api/health/data/export`, and `DELETE /api/health/data?confirm_erase=true` purge user biometric tables while anonymizing payment ledger PII (`CreatorDonation`).
   - *Limitation:* Automated code checks verify technical mechanisms only and **do not constitute legal DPDP Act 2023 or GDPR compliance sign-off**; organizational obligations (Consent Manager registration, Grievance Officer contact configuration, KMS key rotation) remain operator prerequisites.

---

## 2. Attack Surface Audit & Findings Summary

| Area | Primary Findings | Risk |
| :--- | :--- | :--- |
| **OAuth Sync Authentication** | `POST /v1/auth/oauth-sync` (`auth_routes.py:655`) accepts arbitrary `email`/`provider`/`provider_id` and issues a session JWT without verifying `id_token` when provided or requiring a signed assertion. *(Altering auth enforcement requires explicit approval under Section 17.)* | **High** |
| **Frontend DOM XSS** | Multiple `innerHTML` templates interpolate unescaped values: `auth.js` (profile name/email/avatar/errors), `app.js` (`showToast`, donation gratitude banner, printable PDF HTML), and `nutrition.js` (AI recipe titles/steps/tips/prompt, Gemini error messages, attribute injection via `'${title}'` inside `onclick="..."`). | **Medium** |
| **Client-Side Auth Storage & Offline Reset** | `auth.js:319-326` offline `resetPassword` overwrites passwords for **all** users in `luminix_vault_users` without token validation; `auth.js:415` accepts `?token=` from URL query string (session fixation vector); `auth.js` & `app.js` store custom Gemini API keys and vault data in `localStorage`. | **Medium** |
| **Unauthenticated Legacy / Device Routes** | `/v1/email-report`, `/v1/export/pdf`, `/v1/report/export-pdf`, `/v1/cook/suggest` (also mutates `os.environ["GEMINI_API_KEY"]`), `/v1/bluetooth/*`, `/v1/telemetry/{sync,live,reset}`, `/v1/device/*` have no authentication requirement (note `/companion` LAN bridge and guest mode intentionally use `/v1/telemetry/sync` & `/v1/device/ring/status`). | **Medium–High** |
| **Rate Limit Coverage & Firewall Logs RBAC** | `/v1/auth/firewall/logs` uses `get_current_user` rather than `require_admin`, letting any signed-in user read security logs; `/api/creator-support/*` and `/api/health/*` lack granular entries in `ENDPOINT_RATE_LIMIT_RULES` and share the `180/60s` `/` bucket. | **Medium** |
| **OAuth Secret Fallback & Decompression Bounds** | `backend/health_bridge/adapters.py:24-28` falls back to static `"luminix-dev-health-vault-key-change-in-prod"` when env secrets are unset; `health_bridge_routes.py:353` decompresses gzip batch bodies without enforcing a post-decompression cap independent of WAF middleware. | **Medium** |
| **Supply Chain & Dependencies** | Installed `.venv` failed `./.venv/bin/pip-audit` with **91 CVEs across 6 packages** (`certifi`, `dnspython`, `filelock`, `msgpack`, `pillow`, `pyasn1`); `pyproject.toml` still declares `python-jose`; `requirements.txt` has a resolution conflict blocking clean installs (`moviepy` vs `pillow>=12.3.0`). | **High** |

*(Detailed per-finding breakdown and remediation paths are tracked in [LUMINIX_VULNERABILITY_REPORT.md](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/LUMINIX_VULNERABILITY_REPORT.md).)*
