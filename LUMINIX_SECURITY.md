# Luminix Security & Privacy Controls

## 1. Authentication, Authorization & Identity Derivation
- **Server-Derived User Identity:** Protected routes resolve user identity exclusively from verified JWT/cookie credentials via `get_current_user` / `_resolve_authorized_user_id` ([auth_routes.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/auth_routes.py), [health_routes.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/health_routes.py)); mismatched payload `user_id` values trigger HTTP `403`.
- **RBAC Isolation:** Administrative Control Center routes require `role == "admin"` (`require_admin`), returning HTTP `403` to standard users. Standard users remain strictly isolated to their own health samples, jobs, reports, and notifications.
- **Mobile Secure Token Storage & Transport:** `AuthManager.js` stores JWT tokens using Keychain / Android Keystore (`react-native-keychain`) when linked, rejects unencrypted remote `http://` URLs (`https://` required), checks JWT `exp` locally (`isTokenExpired`), and refreshes via `POST /v1/auth/refresh`.

## 2. Encryption & Firewall Inspection
- **At-Rest OAuth Encryption:** `backend/health_bridge/adapters.py` encrypts provider access/refresh tokens via authenticated XOR-HMAC-SHA256 (`encrypt_secret` / `decrypt_secret`) derived from `HEALTH_TOKEN_ENCRYPTION_KEY` / `JWT_SECRET_KEY`.
- **Compressed Batch Inspection:** [backend/auth/firewall.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/auth/firewall.py) safely decompresses bounded `Content-Encoding: gzip` requests before running UTF-8/JSON/WAF pattern checks.
- **No Raw Health Data in Notifications/Logs:** External push/email previews default to masked summaries (`mask_sensitive_previews=1`); security logs mask emails and bearer tokens (`_mask_sensitive`).

## 3. DPDP / Privacy Governance Notes
- Full data export (`GET /api/health/data/export`) and cascade right-to-erasure (`DELETE /api/health/data?confirm_erase=true` & `DELETE /v1/auth/account`) purge user health samples, sessions, workouts, batches, errors, tokens, insights, notifications, reports, and automation records.
- Legal/organizational DPDP compliance checklists (Consent Manager registration, grievance officer, production KMS rotation) must be completed by the operator prior to commercial launch.
