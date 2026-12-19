/**
 * Netlify Serverless Function: /api/health/*
 *
 * Proxies to LUMINIX_BACKEND_URL when set; otherwise returns honest
 * empty/standby payloads so Connect Hub & Dashboard load without HTTP 404.
 */

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    },
    body: JSON.stringify(payload),
  };
}

exports.handler = async function (event) {
  if (event.httpMethod === "OPTIONS") {
    return jsonResponse(200, { status: "ok" });
  }

  const backendUrl = process.env.LUMINIX_BACKEND_URL;
  if (backendUrl) {
    try {
      const base = backendUrl.replace(/\/+$/, "");
      const query = event.rawQuery ? `?${event.rawQuery}` : "";
      const upstreamPath = (event.path || "").replace(/^\/\.netlify\/functions\/health-bridge-api/, "/api/health");
      const fwdHeaders = { "Content-Type": event.headers?.["content-type"] || "application/json" };
      if (event.headers?.authorization) fwdHeaders["Authorization"] = event.headers.authorization;
      if (event.headers?.cookie) fwdHeaders["Cookie"] = event.headers.cookie;
      const init = { method: event.httpMethod, headers: fwdHeaders };
      if (event.body && event.httpMethod !== "GET" && event.httpMethod !== "HEAD") {
        init.body = event.body;
      }
      const resp = await fetch(`${base}${upstreamPath}${query}`, init);
      return {
        statusCode: resp.status,
        headers: {
          "Content-Type": resp.headers.get("content-type") || "application/json",
          "Cache-Control": "no-store",
        },
        body: await resp.text(),
      };
    } catch (err) {
      return jsonResponse(502, {
        detail: "Configured LUMINIX_BACKEND_URL is unreachable",
        error: String(err?.message || err),
      });
    }
  }

  const path = (event.path || "").replace(/^\/\.netlify\/functions\/health-bridge-api/, "");

  if (path.endsWith("/providers")) {
    const fitbitReady = Boolean(process.env.FITBIT_CLIENT_ID && process.env.FITBIT_CLIENT_SECRET);
    const garminReady = Boolean(process.env.GARMIN_CONSUMER_KEY && process.env.GARMIN_CONSUMER_SECRET);
    return jsonResponse(200, {
      serverless_mode: true,
      providers: {
        healthkit: { id: "healthkit", name: "Apple HealthKit", configured: true, mode: "on_device_bridge" },
        health_connect: { id: "health_connect", name: "Android Health Connect", configured: true, mode: "on_device_bridge" },
        fitbit: { id: "fitbit", name: "Fitbit Web API", configured: fitbitReady, mode: "cloud_oauth2" },
        garmin: { id: "garmin", name: "Garmin Health API", configured: garminReady, mode: "cloud_partner_oauth" },
      },
    });
  }

  if (path.endsWith("/summary")) {
    return jsonResponse(200, {
      serverless_mode: true,
      has_data: false,
      has_real_data: false,
      connections: [],
      last_sync_at: null,
      activity: { steps: null, distance_m: null, active_calories: null },
      heart: { latest_heart_rate: null, resting_heart_rate: null, hrv_ms: null, spo2_pct: null },
      sleep: { latest_duration_min: null },
      metrics: {
        steps: null,
        distance: null,
        active_calories: null,
        heart_rate: null,
        resting_heart_rate: null,
        hrv: null,
        spo2: null,
        sleep_duration: null,
        blood_glucose: null,
      },
    });
  }

  if (path.endsWith("/trends") || path.includes("/analytics/")) {
    return jsonResponse(200, { serverless_mode: true, period_type: "daily", points: [] });
  }

  if (path.endsWith("/connections")) {
    return jsonResponse(200, { serverless_mode: true, connections: [] });
  }

  if (path.endsWith("/sync/batches")) {
    return jsonResponse(200, { serverless_mode: true, batches: [] });
  }

  if (path.endsWith("/sync/checkpoint")) {
    return jsonResponse(200, { serverless_mode: true, checkpoints: [], latest: null });
  }

  if (path.endsWith("/sync/status")) {
    return jsonResponse(200, { serverless_mode: true, connections: [], cursors: [], latest_job: null });
  }

  if (path.endsWith("/sync/history")) {
    return jsonResponse(200, { serverless_mode: true, history: [] });
  }

  if (path.endsWith("/sync/errors")) {
    return jsonResponse(200, { serverless_mode: true, errors: [] });
  }

  if (path.endsWith("/audit")) {
    return jsonResponse(200, { serverless_mode: true, events: [] });
  }

  return jsonResponse(200, { status: "ok", serverless_mode: true, records: [] });
};
