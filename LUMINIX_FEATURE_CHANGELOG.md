# LUMINIX — Feature & Fix Changelog

**Period:** December 18–19, 2026 Autonomous Engineering, Security & QA Cycle  
**Branch:** `feature/razorpay-creator-support` (HEAD `fed5ed3` + uncommitted workspace changes)

> **Attribution Note:** Pre-existing uncommitted edits present in the working tree before this session (`docs/audits/MONTHLY_AUDIT_2026_12.md`, `frontend/404.html`, `frontend/accessibility.html`, `frontend/auth.html`, `frontend/companion.html`, `frontend/index.html`, `frontend/privacy.html`, `frontend/terms.html`, `frontend/transitions.js`, and portions of `frontend/i18n.js` / `frontend/styles.css`) were preserved untouched. Entries below list changes made and verified during this cycle.

---

## 1. Security Hardening Changes

- **[backend/auth/firewall.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/auth/firewall.py):**
  - Added dedicated per-endpoint rate-limit rules for `/api/creator-support/create-order` (`20/60s`), `/api/creator-support/verify-payment` (`20/60s`), `/api/creator-support/refund-request` (`10/60s`), `/api/creator-support` (`60/60s`), `/api/health/sync/batches` (`60/60s`), and `/api/health` (`120/60s`).
  - Replaced unbounded `gzip.decompress(body_bytes)` with chunked `gzip.GzipFile.read(max_allowed + 1)` preventing memory exhaustion from zip-bombs.
- **[backend/api/health_bridge_routes.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/health_bridge_routes.py):**
  - Added route-level `_decompress_gzip_bounded()` enforcing `MAX_GZIP_DECOMPRESSED_BYTES = 2 * 1024 * 1024` (returns HTTP `413` on overflow).
- **[backend/api/auth_routes.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/auth_routes.py):**
  - Restricted `GET /v1/auth/firewall/logs` to `role == "admin"` (returns `401` unauthenticated, `403` for non-admin accounts).
- **[backend/api/main.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/main.py) & [backend/analysis_module/gemini_integration.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/analysis_module/gemini_integration.py):**
  - Eliminated process-wide `os.environ["GEMINI_API_KEY"]` mutation in `/v1/cook/suggest` by passing `api_key` explicitly into `generate_global_recipes_gemini()`, `generate_ai_recipe_gemini()`, and `generate_json()`.
- **Frontend XSS & Auth Hardening:**
  - [frontend/nutrition.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/nutrition.js): HTML-escaped Gemini recipe fields, error strings, prompt echo, API key input value, and toast messages; replaced inline recipe title string interpolation with safe `logRecipeByIndex(idx)`.
  - [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js): HTML-escaped `showToast()` messages and donation gratitude banner `name` / `note` fields.
  - [frontend/auth.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/auth.js): Escaped user profile UI & modal fields (`name`, `email`, `provider`, `id`, `avatar_url` scheme allowlist); removed offline `resetPassword()` fallback that overwrote passwords for **all** users in `luminix_vault_users`.

---

## 2. Functional Bug Fixes & Reliability Improvements

- **[backend/analysis_module/pdf_export.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/analysis_module/pdf_export.py) & [backend/analysis_module/email_service.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/analysis_module/email_service.py):** Added shared `iter_meal_slots()` supporting both `dict` and `list` meal plans (fixing `AttributeError: 'list' object has no attribute 'items'`).
- **[backend/api/main.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/main.py):** Replaced shared fixed filenames `email_report.pdf` / `luminix_health_report.pdf` with unique `uuid4` paths cleaned up via `finally` / `BackgroundTask`.
- **[backend/automation/scheduler.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/automation/scheduler.py):** Updated `run_security_monitoring_sweep()` to count `HealthAuditEvent.event_type.in_(["export", "data_exported"])`.
- **[pyproject.toml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/pyproject.toml):** Replaced `python-jose[cryptography]>=3.3` with `PyJWT>=2.15.0` and added `urllib3>=2.8.0`.
- **[frontend/gym.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/gym.js):** Fixed `selectExercise()` rep FSM deadlock by resetting `gymRepState = 'waiting_start'` and clearing angle/timer state.
- **[frontend/yoga.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/yoga.js):** Fixed filtered difficulty grid pose-index mapping (`allYogaPoses.findIndex`), fixed hold countdown element ID (`yoga-hold-seconds`), fixed `ReferenceError: currentYogaPoseIndex` (`currentYogaPose`), and fixed camera flip label text.
- **[frontend/nutrition.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/nutrition.js) & [frontend/wearable.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/wearable.js):** Forwarded explicit fallback string to `window.t(key, fallback)`; changed Food Tracker heading key to `nutrition.trackerLabel` (`'TRACKER'`) to eliminate `"Food Food Tracker"`; guarded `window.getGeminiApiKey`/`window.setGeminiApiKey` so `app.js` hooks are preserved.
- **[frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js):** Added `_resolveInitialHashView()` + `hashchange` listener for direct `/#<module>` navigation; dynamically updated `--announcement-h` in `initBanner()`/`dismissBanner()`; updated FAQ `aria-expanded` in `toggleFaq()`; fixed canonical link origin, and replaced remaining `accessibility@TODO_LEGAL_REVIEW.example` with `luno97802@gmail.com`.
- **[frontend/auth.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/auth.js):** Added legacy goal value mapping in `openBiometricOnboardingModal()` so "Primary Biomechanical Goal" never renders blank; added `role="dialog"`, `aria-modal="true"`, and `aria-label` to `#user-profile-modal-overlay`.
- **[frontend/styles.css](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/styles.css):** Offset `#floating-contact-widget` above `.mobile-bottom-nav` inside `@media (max-width: 900px)` (fixing `769px–900px` overlap).
- **[frontend/functions/automation-api.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/functions/automation-api.js), [creator-support-api.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/functions/creator-support-api.js), [health-bridge-api.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/functions/health-bridge-api.js):** Normalized `/.netlify/functions/<name>` prefixes to `/api/v1/automation`, `/api/creator-support`, and `/api/health` when forwarding to `LUMINIX_BACKEND_URL`.
- **[frontend/robots.txt](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/robots.txt) & [frontend/sitemap.xml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/sitemap.xml):** Updated `http://localhost:8000` URLs to `https://luminixi.netlify.app`.

---

## 3. Performance, CI & Automated Tests Added

- **[frontend/kage_scene.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/kage_scene.js):** Added `document.visibilitychange` RAF pause/resume, `kageRafId` cleanup, and single-frame static render when `prefers-reduced-motion: reduce` is active.
- **[.github/workflows/ci.yml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/.github/workflows/ci.yml):** Added Node `22` CI step running `node --test tests/*.mjs`, `node --check` on all frontend/serverless JS files, `mobile/LuminixMobile` unit tests + syntax checks, and JSON validation across all 208 locale/language files.
- **[tests/test_security_phase2.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/tests/test_security_phase2.py):** Cleared `GEMINI_API_KEY` inside fixture so local runs with `.env` do not stall on external network requests.
- **[tests/test_comprehensive_qa_and_security.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/tests/test_comprehensive_qa_and_security.py):** Added 7 new backend QA & security regression tests.
- **[tests/test_frontend_modules.mjs](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/tests/test_frontend_modules.mjs):** Added 7 new Node.js regression tests covering `i18n.js`, `gym.js`, `yoga.js`, `nutrition.js`, `app.js`, `auth.js`, and Netlify function proxy path normalization.
