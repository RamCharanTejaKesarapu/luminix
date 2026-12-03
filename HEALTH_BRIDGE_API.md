# Luminix Universal Health Data Bridge — REST & WebSocket API Reference

All endpoints enforce multi-tenant authorization (`user_id` derived from verified JWT / HttpOnly session cookie; unauthenticated callers may only access `"default"` guest demo scope).

## 1. Connection & Provider Discovery
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health/providers` | List supported providers (`health_connect`, `healthkit`, `fitbit`, `garmin`), readiness status, and external credential requirements |
| `POST` | `/api/health/connections` | Register or update a provider/device connection |
| `GET` | `/api/health/connections` | List all persistent connections for the authenticated user |
| `GET` | `/api/health/connections/{connection_id}` | Fetch details of a single connection owned by the user |
| `DELETE` | `/api/health/connections/{connection_id}` | Disconnect/remove a connection and record audit event |

## 2. Permissions & Consent
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health/permissions/catalog` | Return supported permission categories (`activity`, `heart`, `sleep`, `body`, `other`) and platform metadata |
| `POST` | `/api/health/permissions` | Record user permission & DPDP consent state per provider/category |
| `GET` | `/api/health/permissions/status` | Return current permission status per provider (includes Apple HealthKit read-denial opacity disclosure) |

## 3. Synchronization Engine
| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/health/sync` | Run incremental/initial sync batch: validate → normalize → deduplicate → reconcile → persist → evaluate insights → emit WebSocket event |
| `GET` | `/api/health/sync/status` | Current sync cursors, retry/backoff state, and latest job status |
| `GET` | `/api/health/sync/history` | Paginated `health_sync_jobs` audit log (received, inserted, updated, deduplicated, rejected, duration) |

## 4. Metric Queries (Date-Range Filtered & Paginated)
All metric endpoints support `start_date`, `end_date`, `tz`, `source`, `limit`, `offset`:
- **Activity**: `GET /api/health/steps`, `GET /api/health/distance`, `GET /api/health/calories`, `GET /api/health/activity`, `GET /api/health/workouts`
- **Heart Health**: `GET /api/health/heart-rate`, `GET /api/health/resting-heart-rate`, `GET /api/health/hrv`, `GET /api/health/spo2`, `GET /api/health/blood-pressure`
- **Sleep**: `GET /api/health/sleep`, `GET /api/health/sleep/stages`
- **Body & Other**: `GET /api/health/weight`, `GET /api/health/temperature`, `GET /api/health/glucose` (supports `unit=mmol_l` conversion), `GET /api/health/respiratory-rate`

## 5. Dashboard Analytics & Reconciliation
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health/summary` | Reconciled daily summary (missing fields remain `null`) |
| `GET` | `/api/health/trends` | Daily/weekly/monthly historical series + previous-period comparison |
| `GET` | `/api/health/insights` | Sleep, activity, cardiovascular & Luna AI insights with non-medical disclaimer |
| `GET` | `/api/health/sources-comparison` | Inspect multi-device overlapping totals, priority winner, and variance explanation |

## 6. Manufacturer OAuth2 / Partner Integrations
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health/oauth/fitbit/authorize` | Generate Fitbit OAuth2 HMAC-signed state & authorization URL (returns `configured: false` + required env vars when unconfigured) |
| `GET` | `/api/health/oauth/fitbit/callback` | Exchange Fitbit authorization code for server-side encrypted tokens |
| `GET` | `/api/health/oauth/garmin/status` | Report Garmin Health API partner readiness & credential requirements |

## 7. DPDP Data Management
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health/data/export` | Export all user health samples, sessions, connections, permissions, sync jobs & audit events |
| `DELETE` | `/api/health/data` | Erase all synchronized health records, sessions, aggregates, cursors, jobs & OAuth tokens for the user |

## 8. Existing Backward-Compatible Routes
All `/api/v1/health/*` and `/api/v1/automation/*` routes remain intact and operational. WebSocket `/api/v1/health/live/ws` emits `live_update`, `sync_completed`, `new_records`, `device_connected`, and `permission_changed`.
