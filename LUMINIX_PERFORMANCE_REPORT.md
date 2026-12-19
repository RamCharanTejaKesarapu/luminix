# LUMINIX — Performance & Stability Report

**Evaluation Date:** December 18, 2026  
**Environment:** Local FastAPI (`uvicorn` / ASGI) + Vanilla JS SPA + Three.js WebGL + MediaPipe WASM

---

## 1. Frontend Asset & Bundle Inventory

Measured across [frontend/](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/frontend/index.html) (`12` JS files, `1` CSS file, `7` HTML files, `77` media/icon assets):

| Asset Group | Count | Total Uncompressed Size | Top Contributors / Notes |
| :--- | :---: | :---: | :--- |
| **JavaScript (`frontend/*.js`)** | 12 | `1,028.3 KB` | `app.js` (`234.8 KB`), `wearable.js` (`227.5 KB`), `nutrition.js` (`167.2 KB`), `auth.js` (`99.8 KB`), `i18n.js` (`62.3 KB`), `gym.js` (`53.7 KB`), `yoga.js` (`43.4 KB`), `support_creator.js` (`40.6 KB`). |
| **Stylesheets (`frontend/*.css`)** | 1 | `201.9 KB` | `styles.css` (`8,116` lines). |
| **HTML (`frontend/*.html`)** | 7 | `155.0 KB` | `index.html`, `auth.html`, `companion.html`, `privacy.html`, `terms.html`, `accessibility.html`, `404.html`. |
| **Media & Icons (`frontend/assets/`)** | 77 | `7.60 MB` | Largest files > `200 KB` documented below. |

### Large Media Assets (> 200 KB) & Duplication Findings
1. `frontend/assets/thunder-hero.jpg`: `940.8 KB`
2. Duplicate PNGs across both `frontend/assets/` and `frontend/assets/images/`:
   - `frontend/assets/images/Reveal_image_mobile.png` (`794.8 KB`) & `frontend/assets/Reveal_image_mobile.png` (`794.8 KB`)
   - `frontend/assets/images/Reveal_image_desktop.png` (`794.8 KB`) & `frontend/assets/Reveal_image_desktop.png` (`794.8 KB`)
   *(Conserves ~1.59 MB in repo storage if deduplicated via single asset path and converted to WebP/AVIF for web delivery.)*
3. `frontend/assets/hero-base.png`: `459.2 KB`
4. `frontend/assets/nutrition/food-tracker-hero.jpg`: `261.3 KB`
5. `frontend/assets/ring_alarm.wav`: `258.4 KB`
6. `frontend/assets/thunder-base.jpg`: `245.3 KB`
7. `frontend/assets/nutrition/weekly-planner-hero.jpg`: `221.3 KB`

---

## 2. Backend ASGI Latency Baseline (Isolated SQLite DB)

Measured via ASGI `TestClient` against [backend/api/main.py](file:///Users/ramcharanteja/Downloads/mine/projects/luminix/backend/api/main.py):

| Endpoint | HTTP Status | Observed Latency | Notes |
| :--- | :---: | :---: | :--- |
| `GET /health` | `200` | `110.37 ms` | Initial call performs DB + Firebase/security status queries; subsequent warm pings are sub-10ms. |
| `GET /v1/yoga/poses` | `200` | `2.81 ms` | In-memory JSON serialization of 17 poses. |
| `GET /v1/gym/categories` | `200` | `1.87 ms` | Static category list. |
| `GET /api/health/providers` | `200` | `7.69 ms` | Provider catalog + env config inspection. |
| `GET /api/creator-support/public-summary` | `200` | `5.23 ms` | Aggregate SQLite donation query + Razorpay readiness check. |
| `POST /v1/export/pdf` | `200` | `11.36 ms` | Full report normalization + FPDF binary generation + unique temp path cleanup. |

---

## 3. Optimizations & Stability Hardening Implemented

1. **WebGL Temple Loop Idle CPU/GPU Reduction (`frontend/kage_scene.js`):**
   - Previously invoked `requestAnimationFrame(renderLoop)` continuously even when `isPaused` was set, tabs were backgrounded, or `prefers-reduced-motion: reduce` was enabled.
   - Updated to check `prefersReducedMotion()` (rendering a single static frame instead of continuous RAF) and added a `document.visibilitychange` handler canceling/rescheduling `kageRafId` cleanly when tabs lose or regain visibility.
2. **Thread-Safe Request Isolation & Temp File Hygiene (`backend/api/main.py`):**
   - Removed global `os.environ["GEMINI_API_KEY"]` mutation in `/v1/cook/suggest`, preventing cross-request leakage under concurrent ASGI workers.
   - Replaced static `OUTPUT / "email_report.pdf"` and `OUTPUT / "luminix_health_report.pdf"` with collision-free `uuid4` paths cleaned up via `try/finally` and Starlette `BackgroundTask`.
3. **Bounded Memory Gzip Ingestion (`backend/auth/firewall.py`, `backend/api/health_bridge_routes.py`):**
   - Replaced unbounded `gzip.decompress(raw_bytes)` with chunked `gzip.GzipFile(...).read(limit + 1)` enforcing HTTP `413` before multi-megabyte compressed payloads expand in process RAM.
4. **Pose Camera & Resource Lifecycle (`frontend/gym.js`, `frontend/yoga.js`, `frontend/app.js`):**
   - Confirmed camera media streams (`getTracks().forEach(t => t.stop())`), `requestAnimationFrame`, and hold/rest `setInterval` timers tear down on chamber switch (`stopGym()`, `stopYoga()`, `stopPoseEngine()`).

---

## 4. Recommended Future Performance Enhancements (Out of Scope / Approved Later)

- **Self-Host / Compile Tailwind & Split Large Monolithic JS (`app.js`, `wearable.js`, `nutrition.js`):** Live site currently loads Tailwind Play CDN + unminified JS totaling `~1 MB`; introducing Vite/esbuild chunking and precompiled CSS would cut initial transfer & parse time significantly without altering UI logic.
- **Image Format Optimization & Asset Deduplication:** Convert PNGs (`Reveal_image_*`, `hero-base.png`) to compressed WebP (~70–85% byte reduction) and remove unused duplicate files once verified across HTML/JS references.
- **HTTP Compression & Caching Headers:** Ensure reverse proxy (Netlify/uvicorn behind nginx/caddy) applies Brotli/gzip compression and immutable caching on versioned `/static/*` and `/assets/*` assets (note `no_cache_static_middleware` in `main.py:187` sets `no-cache` during local FastAPI dev serving).
