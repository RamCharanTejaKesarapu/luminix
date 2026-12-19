# LUMINIX — Comprehensive Project Audit

**Audit Date:** December 18, 2026  
**Workspace Path:** `/Users/ramcharanteja/Downloads/mine/projects/luminix`  
**Git Branch:** `feature/razorpay-creator-support` (`fed5ed3`, 1 commit ahead of `main` `18b9b14`, plus local Sanctuary/audit workspace changes)  
**Live URL Evaluated (Read-Only):** `https://luminixi.netlify.app/`

---

## 1. Executive Assessment

Luminix is a full-stack AI health, biomechanics, fitness, nutrition, wearable telemetry, and creator-support platform spanning:
- **Backend:** FastAPI application ([backend/api/main.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/main.py)) exposing 185 OpenAPI operations across 162 unique paths plus `/api/v1/health/live/ws`, backed by 28 SQLAlchemy tables in [backend/database/db.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/database/db.py) and optional Firestore sync ([backend/database/firebase_admin_service.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/database/firebase_admin_service.py)).
- **Frontend:** Vanilla JS + Tailwind/editorial CSS SPA ([frontend/index.html](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/index.html), [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js), [frontend/kage_scene.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/kage_scene.js), and modular domain scripts for gym, yoga, nutrition, wearables, automation, auth, creator support, and 16-language i18n).
- **Serverless Layer:** 7 Netlify Functions under [frontend/functions/](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/functions/creator-support-api.js).
- **Mobile Companion:** React Native `0.73.4` project under [mobile/LuminixMobile/](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/mobile/LuminixMobile/package.json) with Android Health Connect (Kotlin) and iOS HealthKit (Swift) bridge specs.

---

## 2. Phase 1 & 2 Baseline Verification Results

| Check / Suite | Command | Outcome | Observed Result |
| :--- | :--- | :--- | :--- |
| Backend Test Suite (unmodified local env) | `./.venv/bin/pytest tests/ -v --tb=short` | **Failed / Hung** | Stalled >2 min at `tests/test_security_phase2.py::test_luna_chat_prompt_injection_via_user_context_is_blocked` because local `.env` `GEMINI_API_KEY` triggered unmocked external network calls. |
| Backend Test Suite (CI env) | `GEMINI_API_KEY="" ./.venv/bin/pytest tests/ -v --tb=short` | **Passed (84/84)** | 84 passed in `22.48s` across 10 Python test files (`3` warnings: `StarletteDeprecationWarning`, `google.generativeai FutureWarning`, `httpx content=` deprecation). |
| Frontend JS Tests | `node --test tests/test_frontend_transitions.mjs` | **Passed (6/6)** | `133.56ms`; covers transitions, `validateAmount`, and `creator-support-api` serverless standby responses. |
| Mobile Bridge Tests | `cd mobile/LuminixMobile && npm test && npm run syntax-check` | **Passed (5/5)** | `162.57ms`; Kotlin/Swift Health Bridge & `AuthManager` tests pass (`MODULE_TYPELESS_PACKAGE_JSON` warning on `.ts`). |
| Frontend JS Syntax Check | `node --check frontend/*.js frontend/functions/*.js` | **Passed** | Zero syntax errors across all scripts. |
| Locale & Asset Integrity | Python validation script | **Passed** | All `208` locale/language JSON files parse cleanly; all `62` asset paths exist on disk. |
| Dependency Resolution Audit | `./.venv/bin/pip-audit -r requirements.txt` | **Failed (Exit 1)** | `ResolutionImpossible`: `moviepy>=2.0` (`2.2.1`) pins `pillow<12.0,>=9.2.0` while [requirements.txt](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/requirements.txt) line 16 specifies `pillow>=12.3.0`. |
| Installed Package CVE Audit | `./.venv/bin/pip-audit` | **Failed (Exit 1)** | 91 known vulnerabilities across 6 packages in `.venv` (`certifi 2026.7.22`, `dnspython 2.8.0`, `filelock 4.0.9`, `msgpack 1.2.2`, `pillow 12.3.0`, `pyasn1 0.6.4`). |

---

## 3. Live Deployment Parity & Architecture Gaps (`https://luminixi.netlify.app/`)

Read-only browser verification of `https://luminixi.netlify.app/` established the following deployment vs local repository divergences:
1. **Unshipped Feature Branch & Sanctuary Assets:** Live `luminixi.netlify.app` returns `404` for `/support-creator` and `/api/creator-support/public-summary` and loads `/assets/dashboard/architect-avatar.jpg` + `/assets/biomechanics/sanmon-vision-preview.jpg` (older `main` deployment), whereas the current local branch has `creator-support-api`, `/assets/dashboard/luno-admin-avatar.jpg`, and `/assets/biomechanics/sanmon-eyes-preview.jpg`.
2. **Backend Routes Returning 404 in Static/Serverless Deploy:** Because Netlify hosts static files plus 7 functions under `/api/*` and selected `/v1/*` routes (`netlify.toml`), SPA requests on live `luminixi.netlify.app` to `/v1/config/ai-key`, `/v1/yoga/poses`, `/v1/gym/categories`, `/v1/gym/plan/chest`, `/v1/auth/me`, `/v1/auth/firewall/status`, and `/v1/bluetooth/state` returned HTTP `404` HTML pages.
3. **Direct Route & Hash URL Gaps:** Live navigation directly to `/live-pose`, `/yoga`, `/gym`, `/nutrition`, `/food-tracker`, `/support-creator`, `/docs`, and `/health` rendered the custom 404 page; hash URLs (`/#live-pose`, `/#gym`, etc.) left the main Sanctuary landing active instead of opening the requested chamber.
4. **Desktop & Responsive UI Defects Observed:** Top announcement banner overlapped the sticky header until dismissed; floating `CONTACT` button overlapped the bottom dock around tablet/medium widths; FAQ accordion toggles did not update `aria-expanded`; Onboarding "Primary Biomechanical Goal" `<select>` rendered blank; Food Tracker showed literal key-fallback text (`"Food Food Tracker"`, `"Food Tracker Desc"`).

---

## 4. Technical Debt & Risk Summary

1. **Packaging Parity & Deprecations:** [pyproject.toml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/pyproject.toml) still lists `"python-jose[cryptography]>=3.3"` instead of `"PyJWT>=2.15.0"`; `backend/analysis_module/gemini_integration.py` relies on deprecated `google.generativeai`; `argon2-cffi` is absent from `requirements.txt` and `.venv`, causing `backend/auth/passwords.py` to silently fall back to `bcrypt`.
2. **CI Coverage Gaps:** [.github/workflows/ci.yml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/.github/workflows/ci.yml) executes only `pytest tests/ -v`, omitting `node --test tests/test_frontend_transitions.mjs`, mobile unit tests (`mobile/LuminixMobile`), JS syntax verification (`node --check`), and i18n JSON validation.
3. **Runtime / Concurrency Bugs:** `pdf_export.py` & `email_service.py` call `.items()` on `list`-type `meals`; `main.py` mutates global `os.environ["GEMINI_API_KEY"]` and uses shared fixed PDF output filenames; `gym.js` initializes `gymRepState = 'start'` (breaking automatic rep counting); `yoga.js` has wrong countdown element ID, undefined `currentYogaPoseIndex`, and broken filtered-grid pose indexing; `scheduler.py` queries wrong `HealthAuditEvent.event_type`.
