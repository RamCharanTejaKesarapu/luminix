# LUMINIX — Master Test Plan

**Version:** 1.0 (December 18, 2026)  
**Environment Baseline:** Python `3.14.2` (`.venv`), Node.js `v26.7.0`, `pytest 9.1.1`, `httpx 0.28.1`, `pip_audit 2.10.1`  
**Note:** Existing test suites under `docs/security/SECURITY_TEST_PLAN.md`, `HEALTH_BRIDGE_TESTING.md`, `PAYMENT_TESTING.md`, and `LUMINIX_AUTOMATION_TESTS.md` cover module-specific plans; this document unifies end-to-end verification across all 10 phases without altering production DB state.

---

## 1. Test Objectives & Environments

| Layer | Runner / Tool | Isolation & Safety Rules |
| :--- | :--- | :--- |
| **Backend Unit & API Security** | `GEMINI_API_KEY="" ./.venv/bin/pytest tests/ -v --tb=short` | Snapshot production SQLite (`data/health_intel.sqlite`, `backend/data/health_intel.sqlite`) before runs and restore clean baseline afterward; new tests must isolate DB via `tmp_path` + `init_db()`. Never hit live Gemini APIs unmocked. |
| **Frontend JS Transitions & Serverless** | `node --test tests/test_frontend_transitions.mjs` | Runs in Node `vm` sandbox with mocked DOM and cleaned payment env vars. Extend with DOM/XSS/gym/yoga/nutrition unit tests. |
| **Mobile Bridge & Auth Manager** | `cd mobile/LuminixMobile && npm test && npm run syntax-check` | Mocks React Native native modules (`LuminixHealthConnect`, `LuminixHealthKitModule`) via ESM loader hooks; no real biometric hardware needed. |
| **Static Syntax & Asset Integrity** | `node --check frontend/*.js frontend/functions/*.js`, Python i18n JSON validator, asset existence check | Validates syntax of all JS scripts, all 208 locale JSON files, and all referenced `/assets/*` paths. |
| **Dependency & Supply Chain Audit** | `./.venv/bin/pip-audit -r requirements.txt` and `./.venv/bin/pip-audit` | Checks dependency resolution conflicts (`ResolutionImpossible`) and known CVEs. |
| **E2E, Live Site & Responsive/A11y** | Ephemeral local `uvicorn` test server (`TESTING=1`, isolated temp SQLite) + headless Browser Subagent + live read-only inspection of `https://luminixi.netlify.app/` | Inspects routes, console errors, network `4xx`/`5xx`, desktop (`1440x900`) & mobile (`390x844`) layouts, keyboard navigation, reduced motion, and live vs repo parity. Never use real user credentials or destructive tests on production. |

---

## 2. Test Matrix by Module

### 2.1 Authentication, Authorization & Firewall
1. **Password Hashing & Token Lifecycle:** Argon2id/bcrypt hashing & verification, `HttpOnly` + `SameSite=Lax` cookie attributes, JWT expiry rejection (`401`), `token_version` invalidation on password change/reset, single-use reset token replay rejection (`400`), refresh token flow.
2. **Account Security & Enumeration:** Login/signup 5-attempt / 15-min independent rate-limit buckets (`429` + `Retry-After`), account lockout throttle, identical `/v1/auth/forgot-password` responses (`200`), DPDP `DELETE /v1/auth/delete-account` confirmation/password check & cascade erasure.
3. **Firewall & Headers:** `1 MB` payload rejection (`413`), malformed JSON rejection (`400`), SQLi/XSS WAF blocks (`403`), OWASP headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `CSP` with `ws:`/`wss:`), `/v1/auth/oauth-sync` security validation, RBAC gating on `/v1/auth/firewall/logs`.

### 2.2 Core Fitness, Pose, Gym, Yoga & Nutrition Modules
1. **Nutrition & Meal Planner:** `compute_bmi`, `compute_nutrition_metrics`, `build_weekly_plan`, continental cuisines (`/v1/cook/suggest`), per-request Gemini `api_key` isolation (no `os.environ` leak), PDF/Email generation using real `build_weekly_plan` list-format `meals` (unique temp files, zero `AttributeError` on `list.items()`).
2. **Gym Module (`frontend/gym.js` + `/v1/gym/*`):** Category listing, exercise selection resetting `gymRepState` to `'waiting_start'` (not invalid `'start'`), standard & reversed rep counting state machine progression, manual rep/set completion, rest timer cleanup.
3. **Yoga Module (`frontend/yoga.js` + `/v1/yoga/poses`):** All 17 poses loading, difficulty filter keeping accurate pose index for `startYogaPractice()`, hold timer updating `#yoga-hold-seconds` cleanly without `ReferenceError: currentYogaPoseIndex`, alignment checks & exit camera cleanup.
4. **Live Pose / Biomechanics:** Video upload extension & magic bytes rejection (`400`), `NaN`/`None` landmark robustness (`_issues_from_angles`, `_score_frame`), client `window.luminixPose` aspect-ratio angle calculation, path traversal rejection on `/v1/video/generate`.

### 2.3 Wearables, Universal Health Bridge & Automation
1. **Health Routes (`/api/v1/health/*`):** Source discovery, connect/disconnect cleanup, sample sync & strict blood pressure freshness, cardiovascular (`CRITICAL` vs `HIGH`) & heat risk scoring with non-clinical disclaimer, WebSocket/BOLA cross-user isolation (`401`/`403`).
2. **Universal Health Bridge (`/api/health/*`):** Unit normalization, deduplication & source precedence without zero-filling missing data, gzipped `/sync/batches` size bounds, DPDP export & erasure, encrypted OAuth token storage, Fitbit/Garmin honest unconfigured reporting.
3. **Automation Ecosystem (`/api/v1/automation/*`):** Incremental cursor sync, sleep/heart/Luna intelligence, notification cooldown & quiet-hours redaction, DST report boundaries, job recovery & dead-lettering, RBAC `require_admin` isolation, `HealthAuditEvent` `"export"` metrics accuracy, verified SQLite backup/restore.

### 2.4 Creator Support Payments (`frontend/support_creator.js`, `/api/creator-support/*`, Netlify Functions)
1. Honest `503` / `public-summary` state when Razorpay env vars are absent; INR bounds (`₹10`–`₹50,000`); `Idempotency-Key` replay; constant-time checkout & raw-body webhook HMAC verification; monotonic status progression; supporter history isolation & admin RBAC.
2. Netlify serverless proxy normalization when invoked via `/.netlify/functions/<fn>` rewrite paths (`LUMINIX_BACKEND_URL`).

### 2.5 Frontend Security, Accessibility, Responsive UI & Deployment Readiness
1. **XSS Resistance:** HTML escaping of user/AI/error/server values in `auth.js`, `app.js`, `nutrition.js`, `wearable.js`, `support_creator.js`, `automation.js` `innerHTML` targets.
2. **Links, Metadata & Assets:** Zero hardcoded `http://localhost:8000` canonical URLs on deployed pages, valid support/accessibility contact emails without unresolved `TODO_LEGAL_REVIEW.example` (where resolvable or clearly documented), all 62 asset URLs verified `200`, all 208 locale/language JSON files valid.
3. **Responsive & WCAG 2.2 AA:** Desktop (`1440x900`) & mobile (`390x844`) overflow check, keyboard focus indicators, skip-to-content link, modal `Escape` dismissal, `prefers-reduced-motion` animation suppression & WebGL `kageScene` visibility pause.

---

## 3. Baseline Execution Summary (Pre-Fix Snapshot)

| Suite | Command | Result | Notes |
| :--- | :--- | :--- | :--- |
| Python Backend (`pytest`) | `./.venv/bin/pytest tests/ -v --tb=short` (unmodified env) | **Stalled / Hung** | Timed out waiting inside unmocked external Gemini call in `test_security_phase2.py::test_luna_chat_prompt_injection_via_user_context_is_blocked` due to local `.env` `GEMINI_API_KEY`. |
| Python Backend (`pytest`, CI env) | `GEMINI_API_KEY="" ./.venv/bin/pytest tests/ -v --tb=short` | **84 / 84 Passed** (`22.48s`, 3 warnings) | `StarletteDeprecationWarning`, `google.generativeai FutureWarning`, `httpx content=` warning. |
| Frontend JS Transitions & Creator Support | `node --test tests/test_frontend_transitions.mjs` | **6 / 6 Passed** (`133.56ms`) | Covers `LogoutTransition`, `AuthTransition`, `PageTransition`, `validateAmount`, `creator-support-api`. |
| Mobile Bridge (`LuminixMobile`) | `npm test && npm run syntax-check` | **5 / 5 Passed** (`162.57ms`) | Clean syntax checks; emits ESM `MODULE_TYPELESS_PACKAGE_JSON` warning for `.ts` source. |
| Frontend Syntax (`node --check`) | `for f in frontend/*.js frontend/functions/*.js; do node --check "$f"; done` | **Passed** | Zero syntax errors across all frontend & serverless JS files. |
| Locale JSON & Asset Verification | Custom Python validator | **Passed** | All `208` locale/language JSON files valid; `62/62` referenced assets present on disk. |
| Requirements Resolution Audit | `./.venv/bin/pip-audit -r requirements.txt` | **Failed (Exit 1)** | `ResolutionImpossible`: `moviepy>=2.0` (`2.2.1`) requires `pillow<12.0` while `requirements.txt` line 16 specifies `pillow>=12.3.0`. |
| Installed `.venv` CVE Audit | `./.venv/bin/pip-audit` | **Failed (Exit 1)** | `91` known vulnerabilities across `6` installed packages (`certifi`, `dnspython`, `filelock`, `msgpack`, `pillow`, `pyasn1`). |
