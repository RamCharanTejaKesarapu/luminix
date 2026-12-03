# Luminix Universal Health Data Bridge — Security & Privacy Architecture

## 1. Authentication & Multi-Tenant Authorization
- Reuses Luminix's existing **PyJWT + Argon2id/bcrypt** authentication (`backend/auth/` and `backend/api/auth_routes.py`) with `token_version` session revocation.
- Every `/api/health/*` and `/api/v1/health/*` endpoint resolves `user_id` server-side via `_resolve_authorized_user_id`. Authenticated callers cannot read, export, modify, or delete another user's health records by altering query or path parameters (`HTTP 403`). Unauthenticated callers requesting named user IDs receive `HTTP 401`.
- Mobile clients authenticate via `/v1/auth/login` over HTTPS and store session tokens using platform secure storage (`react-native-keychain` when linked, falling back to device-scoped storage in development builds—never plaintext passwords, never backend secrets).

## 2. Server-Side Secret & OAuth Token Protection
- `FITBIT_CLIENT_ID`, `FITBIT_CLIENT_SECRET`, `GARMIN_CONSUMER_KEY`, `GARMIN_CONSUMER_SECRET`, and `HEALTH_TOKEN_ENCRYPTION_KEY` reside exclusively in server environment variables.
- OAuth access/refresh tokens persisted in `health_oauth_tokens` are encrypted at rest using authenticated symmetric encryption derived from `HEALTH_TOKEN_ENCRYPTION_KEY` (or `JWT_SECRET_KEY` HKDF fallback) and are never returned in API responses or logs.

## 3. Payload Validation, Size Limits & Logging Hygiene
- Incoming sync payloads are validated for metric type, unit bounds, finite numbers, physiological plausibility, valid ISO-8601 timestamps, and interval ordering (`end_time >= start_time`).
- Global `SecurityFirewallMiddleware` enforces payload caps, WAF threat filtering, rate limiting, and OWASP security headers.
- Raw health samples and bearer tokens are masked/omitted from security and application logs.

## 4. DPDP Act (India) & User Data Rights
- **Consent & Purpose Limitation**: `health_permissions` and `health_audit_events` record explicit user consent per provider/category, purpose, and timestamp.
- **Transparency**: Provider cards distinguish real connected devices from unavailable/unconfigured ones; single wearable readings are never presented as medical diagnoses.
- **Right to Access & Portability**: `GET /api/health/data/export` returns all user health records, connections, permissions, sleep/activity/workout sessions, and audit history in structured JSON.
- **Right to Erasure**: `DELETE /api/health/data` and `DELETE /v1/auth/delete-account` purge all health samples, sessions, aggregates, cursors, sync jobs, OAuth tokens, and connection records for the user.

### Outstanding Operational / Legal Requirements
- Production deployment must enforce TLS termination (`https://` / `wss://`), configure managed database backups with encryption at rest, publish the appointed Data Protection Officer / Grievance Officer contact on `/privacy`, and complete formal DPDP/App Store/Play Store Health Connect privacy declarations prior to public store release.
