# LUMINIX — Deployment & Operations Guide

**Updated:** December 18, 2026  
**Supported Targets:** FastAPI (`uvicorn`) Backend, Netlify Static + Serverless Functions, Vercel ASGI Entrypoint, GitHub Actions CI

---

## 1. Architecture & Hosting Topology

- **Netlify Frontend & Edge Proxy (`netlify.toml` / `frontend/netlify.toml`):**
  - Base build dir: `frontend/`, publish dir `.`.
  - Routes `/v1/firebase/client-config`, `/v1/creator/donation`, `/v1/cook/suggest`, `/v1/luna/chat`, `/v1/chat/luna`, `/api/v1/automation/*`, `/api/health/*`, and `/api/creator-support/*` to Netlify Functions under `frontend/functions/`.
  - All `frontend/functions/{automation-api,creator-support-api,health-bridge-api}.js` functions proxy upstream to `LUMINIX_BACKEND_URL` when set (now normalizing `/.netlify/functions/<name>` paths cleanly) and otherwise return honest `serverless_mode: true` / `503` readiness payloads without fabricating database or payment state.
- **FastAPI Backend (`backend/api/main.py`, `backend/Procfile`, `vercel.json`):**
  - Runs as monolithic FastAPI ASGI service (`uvicorn api.main:app` with `PYTHONPATH=backend`, or `uvicorn backend.api.main:app`).
  - Persists structured data via SQLAlchemy in `./data/health_intel.sqlite` (configurable via `init_db`) plus optional Firebase Admin / Firestore synchronization.

---

## 2. Environment Variables Checklist (Names Only — Never Commit Values)

| Variable | Required For | Notes |
| :--- | :--- | :--- |
| `JWT_SECRET_KEY` | Production Auth | **Required in production** (32+ random bytes); omitting falls back to ephemeral runtime secret. |
| `JWT_EXPIRE_HOURS` | Session TTL | Defaults to integer hours (see `.env.example`). |
| `FRONTEND_URL` / `OAUTH_REDIRECT_BASE` / `CORS_ORIGINS` | OAuth & CORS | Set to deployed frontend origin (e.g., `https://luminixi.netlify.app`). |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Luna AI / Recipes / Food Analysis | Optional; backend & UI fall back cleanly to built-in clinical engines when unset. Pass `GEMINI_API_KEY=""` in offline CI tests. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Backend OAuth 2.0 | Required for `/v1/auth/{google,github}/*`. |
| `FIREBASE_*`, `GOOGLE_APPLICATION_CREDENTIALS` | Firebase Client Config / Firestore | Optional cloud telemetry sync. |
| `HEALTH_TOKEN_ENCRYPTION_KEY`, `HEALTH_OAUTH_STATE_SECRET` | Universal Health Bridge | **Set strongly in prod**; avoids falling back to dev defaults in `adapters.py` / `health_bridge_routes.py`. |
| `FITBIT_CLIENT_ID`, `FITBIT_CLIENT_SECRET`, `GARMIN_CONSUMER_KEY`, `GARMIN_CONSUMER_SECRET` | Cloud Wearable OAuth | Optional; endpoints honestly report unconfigured requirements when absent. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_ENV` | Creator Support Checkout & Webhooks | Server-authoritative INR checkout and webhook HMAC verification; returns honest `503` when unset. |
| `SMTP_*` / `SENDGRID_API_KEY` | Email Reports & Notifications | Optional email transport. |
| `LUMINIX_BACKEND_URL` | Netlify Function -> FastAPI Proxy | Set in Netlify dashboard if pairing Netlify CDN with a deployed FastAPI backend. |

---

## 3. Local Verification & Start Commands

### Backend + Full SPA Server (Local Dev / Testing)
```bash
PYTHONPATH=backend ./.venv/bin/uvicorn api.main:app --host 127.0.0.1 --port 8000
```

### Automated Test & Audit Commands
```bash
# Backend + Security Suite (isolated from live Gemini keys)
GEMINI_API_KEY="" ./.venv/bin/pytest tests/ -v --tb=short

# Frontend Unit, Transition, Module & Serverless Tests
node --test tests/*.mjs

# Frontend Syntax Check
for f in frontend/*.js frontend/functions/*.js; do node --check "$f"; done

# Mobile Universal Health Bridge Suite
cd mobile/LuminixMobile && npm test && npm run syntax-check
```

---

## 4. CI/CD Pipeline ([.github/workflows/ci.yml](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/.github/workflows/ci.yml))

Updated workflow executes on pushes to `main` / `compliance/dpdp` and PRs to `main`:
1. Sets up Python `3.11` and Node.js `22`.
2. Installs `requirements.txt`, `pytest`, and `httpx` *(note dependency resolution advisory below)*.
3. Runs `pytest tests/ -v` with `GEMINI_API_KEY=""` and deterministic test `JWT_SECRET_KEY`.
4. Runs `node --test tests/*.mjs`, `node --check` on all JS files, mobile bridge tests (`mobile/LuminixMobile`), and validates all 208 locale/language JSON files.

---

## 5. Production Deployment Readiness & Parity Notices

1. **Production Netlify Parity:** As observed on `https://luminixi.netlify.app/`, the current live site precedes `feature/razorpay-creator-support` (`/support-creator` and `/api/creator-support/public-summary` return `404`) and precedes the December Sanctuary/bugfix edits. **Do not auto-deploy unreviewed changes to production** — merge/review PR changes and verify Netlify environment variables (`LUMINIX_BACKEND_URL`, `RAZORPAY_*`, etc.) first.
2. **Dependency Resolution Blocker (`requirements.txt`):** `moviepy>=2.0` (`2.2.1`) constrains `pillow<12.0,>=9.2.0`, conflicting with the CVE pin `pillow>=12.3.0` on line 16 of `requirements.txt` (`./.venv/bin/pip-audit -r requirements.txt` fails with `ResolutionImpossible`). Additionally, `.venv` has 91 CVEs reported by `pip-audit` across `certifi`, `dnspython`, `filelock`, `msgpack`, `pillow`, and `pyasn1`. Resolve cleanly (e.g., evaluate separating optional `moviepy` video rendering or updating compatible pins) before rebuilding fresh Python container images.
3. **Production Security Checklist Before Launch:**
   - Review `POST /v1/auth/oauth-sync` token verification hardening before exposing backend endpoints publicly (`accessibility@TODO_LEGAL_REVIEW.example` has been replaced with `luno97802@gmail.com` across `accessibility.html` and `app.js`).
   - Complete operator-side DPDP Act 2023 obligations listed in [LUMINIX_SECURITY.md](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/LUMINIX_SECURITY.md).
