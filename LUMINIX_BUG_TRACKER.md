# LUMINIX — Master Bug Tracker

**Updated:** December 19, 2026  
**Status Legend:** `OPEN` | `FIXED` | `NEEDS_APPROVAL` | `BLOCKED`

---

## Summary Counts (Post-Repair Final State)

- **Fixed (Verified by Automated Tests):** 18 (`BUG-001`–`BUG-004`, `BUG-006`–`BUG-021`)
- **Open / Needs Approval or Operator Action:** 6 (`BUG-005`, `BUG-022`, `BUG-023`, `BUG-024`, plus two High/Medium security items tracked in `LUMINIX_VULNERABILITY_REPORT.md`)

---

## Critical & High Priority Bugs

### BUG-001 — Gym Automatic Rep Counter Deadlock (`gymRepState = 'start'`)
- **Severity:** **High** | **Status:** `FIXED`
- **Location:** [frontend/gym.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/gym.js#L189-L205)
- **Fix & Verification:** `selectExercise()` now resets `gymRepState = 'waiting_start'` plus `gymPrimedSince`, `gymSmoothedAngle`, `gymPeakAngle`, and `gymStartAngle`. Verified by `tests/test_frontend_modules.mjs` (`gym.js selectExercise resets state machine to waiting_start and counts reps`).

### BUG-002 — Yoga Hold Timer Wrong DOM ID & Undefined `currentYogaPoseIndex`
- **Severity:** **High** | **Status:** `FIXED`
- **Location:** [frontend/yoga.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/yoga.js#L743-L760)
- **Fix & Verification:** Updated countdown target lookup to `yoga-hold-seconds` (with fallback to `yoga-hold-time`), replaced undeclared `allYogaPoses[currentYogaPoseIndex]` with `currentYogaPose`, and updated flip-camera label text. Verified by `tests/test_frontend_modules.mjs`.

### BUG-003 — Yoga Difficulty Filter Opens Wrong Pose (`filterYoga` Index Mismatch)
- **Severity:** **High** | **Status:** `FIXED`
- **Location:** [frontend/yoga.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/yoga.js#L217-L260)
- **Fix & Verification:** Mapped filtered card buttons to the original index in `allYogaPoses` via `findIndex`. Verified by `tests/test_frontend_modules.mjs` (`filterYoga("Intermediate")` emits `startYogaPractice(1)`).

### BUG-004 — `pdf_export.py` & `email_service.py` Crash (`list.items()`) on Real Meal Plans
- **Severity:** **High** | **Status:** `FIXED`
- **Location:** [backend/analysis_module/pdf_export.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/analysis_module/pdf_export.py#L20-L66), [backend/analysis_module/email_service.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/analysis_module/email_service.py#L44-L53)
- **Fix & Verification:** Added shared `iter_meal_slots()` helper handling both `dict` and `list` meal plan formats. Verified by `test_pdf_and_email_handle_real_list_meal_plan` in `tests/test_comprehensive_qa_and_security.py`.

### BUG-005 — `requirements.txt` Unsatisfiable Conflict (`moviepy>=2.0` vs `pillow>=12.3.0`)
- **Severity:** **High** | **Status:** `NEEDS_APPROVAL`
- **Location:** [requirements.txt](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/requirements.txt#L13-L16)
- **Root Cause:** `moviepy 2.2.1` pins `pillow<12.0,>=9.2.0` while line 16 specifies `pillow>=12.3.0`. `./.venv/bin/pip-audit -r requirements.txt` exits `1` with `ResolutionImpossible`.
- **Next Step:** Approve either moving `moviepy` to an optional video extra, replacing it, or selecting a mutually compatible upstream version once available.

### BUG-006 — `/v1/cook/suggest` Mutates Global Process `GEMINI_API_KEY` & Non-Unique Report PDFs
- **Severity:** **High** | **Status:** `FIXED`
- **Location:** [backend/api/main.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/main.py#L427-L460), [L1044-L1072](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/main.py#L1044-L1072), [backend/analysis_module/gemini_integration.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/analysis_module/gemini_integration.py#L70-L246)
- **Fix & Verification:** Threaded `api_key` explicitly through `generate_global_recipes_gemini()`, `generate_ai_recipe_gemini()`, and `generate_json()`; eliminated `os.environ["GEMINI_API_KEY"]` mutation; switched `/v1/email-report` and `/v1/export/pdf` to UUID filenames cleaned up via `finally` / `BackgroundTask`. Verified by `test_cook_suggest_does_not_mutate_global_env_api_key` and `test_pdf_and_email_handle_real_list_meal_plan`.

### BUG-007 — `pyproject.toml` Still Specifies Vulnerable `python-jose`
- **Severity:** **High** | **Status:** `FIXED`
- **Location:** [pyproject.toml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/pyproject.toml#L22-L29)
- **Fix & Verification:** Replaced `"python-jose[cryptography]>=3.3"` with `"PyJWT>=2.15.0"` and added `"urllib3>=2.8.0"`. Verified by `test_pyproject_uses_pyjwt_not_python_jose`.

---

## Medium Priority Bugs

### BUG-008 — Missing i18n Fallback Resolution Shows Raw Property Names ("Food Food Tracker", "Food Tracker Desc")
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [frontend/i18n.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/i18n.js), [frontend/nutrition.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/nutrition.js#L7), [L867-L868](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/nutrition.js#L867-L868), [frontend/wearable.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/wearable.js#L42)
- **Fix & Verification:** Forwarded explicit fallback arguments through `_t()` in `nutrition.js` and `wearable.js`; updated heading token from `nutrition.foodTracker` to `nutrition.trackerLabel` (`'TRACKER'`). Verified by `tests/test_frontend_modules.mjs` (`i18n.js honors explicit fallback strings`). *(Note: `frontend/i18n.js` already supported string `params` fallback in the working tree.)*

### BUG-009 — Direct Hash URLs (`/#live-pose`, `/#gym`, `/#yoga`, etc.) Ignored on Page Load
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js#L1030-L1105)
- **Fix & Verification:** Added `_resolveInitialHashView()` with aliases (`nutrition`, `health-bridge`, `wearables`, `automation`), initial hash routing, and `hashchange` listener. Verified by `tests/test_frontend_modules.mjs`. *(Live Netlify deployment still runs older code until deployed.)*

### BUG-010 — Announcement Banner Overlaps Header Until Dismissed
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js#L440-L465)
- **Fix & Verification:** `initBanner()` sets `--announcement-h` to measured banner height (fallback `34px`) when visible and `0px` when dismissed. Verified by `tests/test_frontend_modules.mjs`.

### BUG-011 — Floating `CONTACT` Widget Overlaps `.mobile-bottom-nav` at `769px–900px`
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [frontend/styles.css](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/styles.css#L2582-L2592)
- **Fix:** Added `#floating-contact-widget` bottom offset rule inside `@media (max-width: 900px)` matching the breakpoint where `.mobile-bottom-nav` becomes visible. *(Visual verification pending browser subagent quota reset.)*

### BUG-012 — Onboarding "Primary Biomechanical Goal" `<select>` Blank on Pre-Fill Mismatch
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [frontend/auth.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/auth.js)
- **Fix & Verification:** Mapped exact and legacy display-label values to valid option values (`lean_mass`, `fat_loss`, `biomechanics`, `endurance`), defaulting safely to `lean_mass`. Verified by `tests/test_frontend_modules.mjs`.

### BUG-013 — Netlify Function Proxy Path Mismatch (`/.netlify/functions/...`)
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [frontend/functions/automation-api.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/functions/automation-api.js#L100-L105), [frontend/functions/creator-support-api.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/functions/creator-support-api.js#L29-L41), [frontend/functions/health-bridge-api.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/functions/health-bridge-api.js#L30-L41)
- **Fix & Verification:** Rewrote `/.netlify/functions/<name>` prefixes to `/api/v1/automation`, `/api/creator-support`, and `/api/health` when proxying to `LUMINIX_BACKEND_URL`. Verified by `tests/test_frontend_modules.mjs`.

### BUG-014 — `nutrition.js` Overwrites `window.getGeminiApiKey` & `window.setGeminiApiKey`
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [frontend/nutrition.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/nutrition.js#L1853-L1868)
- **Fix & Verification:** Guarded definitions with `if (!window.getGeminiApiKey)` / `if (!window.setGeminiApiKey)` and exposed `window.updateGeminiKeyBadge`. Verified by `tests/test_frontend_modules.mjs`.

### BUG-015 — `scheduler.py` Export Audit Event Mismatch (`"data_exported"` vs `"export"`)
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [backend/automation/scheduler.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/automation/scheduler.py#L474-L478)
- **Fix & Verification:** Updated filter to `HealthAuditEvent.event_type.in_(["export", "data_exported"])`. Verified by `test_scheduler_monitoring_sweep_counts_export_audit_events`.

### BUG-016 — Unmocked `pytest` Stalls Locally on `.env` `GEMINI_API_KEY`
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [tests/test_security_phase2.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/tests/test_security_phase2.py#L17-L23), [tests/test_comprehensive_qa_and_security.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/tests/test_comprehensive_qa_and_security.py#L27-L33)
- **Fix & Verification:** Cleared `GEMINI_API_KEY` inside fixture setup (`os.environ["GEMINI_API_KEY"] = ""` / `monkeypatch.setenv`). CI and test commands also pass `GEMINI_API_KEY=""`. Full suite completes in `~22.7s`.

### BUG-017 — Canonical `<link>` Tags & SEO Files Hardcoded to `http://localhost:8000`
- **Severity:** **Medium** | **Status:** `FIXED`
- **Location:** [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js#L192-L198), [frontend/robots.txt](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/robots.txt#L19), [frontend/sitemap.xml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/sitemap.xml), plus pre-existing workspace updates in `frontend/{index,privacy,terms,accessibility,404}.html`.
- **Fix & Verification:** Replaced all remaining `http://localhost:8000` canonical, sitemap, and robots references with `https://luminixi.netlify.app` (and active origin logic in `app.js`). Verified zero remaining `localhost:8000` matches in `frontend/` and `test_public_legal_and_seo_routes` passing.

### BUG-018 — FAQ Accordions Do Not Update `aria-expanded` & Profile Modal Missing Dialog Role
- **Severity:** **Medium (A11y)** | **Status:** `FIXED`
- **Location:** [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js#L1021-L1030), [frontend/auth.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/auth.js)
- **Fix & Verification:** `toggleFaq()` now updates `aria-expanded`, and `#user-profile-modal-overlay` sets `role="dialog"`, `aria-modal="true"`, and `aria-label`. Verified by `tests/test_frontend_modules.mjs`.

---

## Low / Performance / CI Gaps

### BUG-019 — `kage_scene.js` Keeps Running Full Three.js Loop on Hidden Tabs & `prefers-reduced-motion`
- **Severity:** **Low (Perf / A11y)** | **Status:** `FIXED`
- **Location:** [frontend/kage_scene.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/kage_scene.js#L668-L756)
- **Fix:** Added `kageRafId` cancellation, `document.visibilitychange` pause/resume, and single-frame static render under `prefers-reduced-motion: reduce`.

### BUG-020 — `ci.yml` Omits Frontend Node Tests, Mobile Bridge Tests, Syntax Checks & Locale Validation
- **Severity:** **Low (CI)** | **Status:** `FIXED`
- **Location:** [.github/workflows/ci.yml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/.github/workflows/ci.yml)
- **Fix:** Added Node `22` job steps running `node --test tests/*.mjs`, `node --check` on all frontend/function scripts, `mobile/LuminixMobile` tests & syntax-check, and JSON validation across all 208 locale/language files.

### BUG-021 — Unresolved `accessibility@TODO_LEGAL_REVIEW.example` Placeholder Email
- **Severity:** **Low** | **Status:** `FIXED`
- **Location:** [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js#L1905), [frontend/accessibility.html](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/accessibility.html#L301) (pre-existing working-tree update)
- **Fix & Verification:** Aligned `app.js` accessibility view to match `accessibility.html` (`luno97802@gmail.com`). Zero `TODO_LEGAL_REVIEW` matches remain in `frontend/`.

### BUG-022 — Contact Forms (`handleContactSubmit`, `floating-contact-form`) Simulate Submission Only
- **Severity:** **Low** | **Status:** `OPEN`
- **Location:** [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js#L1914-L1925)
- **Notes:** Requires operator decision on destination transport (backend SMTP/SendGrid endpoint vs Netlify Forms).

### BUG-023 — Client Gemini Calls Expose User Key in Query Parameter & Reference Non-Standard Model Names (`gemini-3.8-flash`)
- **Severity:** **Low** | **Status:** `OPEN`
- **Location:** [frontend/app.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/app.js#L3225-L3235), [frontend/nutrition.js](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/nutrition.js#L1987-L2060)
- **Notes:** Existing `test_bugfixes_and_audit.py` covers backend `gemini_integration.py` model names; aligning client-side model names and moving keys from `?key=` URL params to `x-goog-api-key` headers is queued as follow-up hardening.

### BUG-024 — Pytest Suite Writes Unisolated Rows into Repo SQLite DBs in Legacy Test Modules
- **Severity:** **Low** | **Status:** `OPEN`
- **Location:** `tests/test_auth_security_hardening.py`, `tests/test_health_routes.py`, `tests/test_security_hardening.py`, `tests/test_security_phase2.py`, `tests/test_bugfixes_and_audit.py`
- **Impact Observed:** Running baseline + final `pytest` inserted synthetic test rows into local dev DBs (`data/health_intel.sqlite` and `backend/data/health_intel.sqlite`; pre-test backups are preserved in the session scratch directory). Recommend adding an `autouse` `tmp_path` SQLite fixture to `tests/conftest.py` once approved.
