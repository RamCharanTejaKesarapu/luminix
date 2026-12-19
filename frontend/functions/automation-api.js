/**
 * Netlify Serverless Function: /api/v1/automation/*
 *
 * 1. If LUMINIX_BACKEND_URL is configured in Netlify environment variables,
 *    transparently proxies requests + auth headers to the live FastAPI backend.
 * 2. Otherwise returns honest Netlify serverless standby telemetry (never
 *    fabricating health metrics or fake "operational" indicators) so the
 *    Automation Control Center & Connect views render cleanly without HTTP 404.
 */

const BASE_PROVIDER_DIAGNOSTICS = (env) => {
  const fitbitConfigured = Boolean(env.FITBIT_CLIENT_ID && env.FITBIT_CLIENT_SECRET);
  const garminConfigured = Boolean(env.GARMIN_CONSUMER_KEY && env.GARMIN_CONSUMER_SECRET);
  return [
    {
      provider: "health_connect",
      name: "Android Health Connect & Wear OS",
      operational_status: "standby",
      authorization_status: "native_app_required",
      configured: true,
      last_successful_sync: null,
      last_failed_sync: null,
      available_metrics: {
        activity: ["steps", "distance", "active_calories", "total_calories", "floors_climbed", "workout_duration"],
        heart: ["heart_rate", "resting_heart_rate", "hrv", "spo2", "blood_pressure", "respiratory_rate"],
        sleep: ["sleep_duration", "sleep_stages"],
        body: ["weight", "height", "body_fat", "body_temperature", "basal_metabolic_rate"],
        other: ["blood_glucose", "hydration", "nutrition_calories", "menstrual_cycle"],
      },
      recent_errors: [],
    },
    {
      provider: "healthkit",
      name: "Apple HealthKit & Apple Watch",
      operational_status: "standby",
      authorization_status: "native_app_required",
      configured: true,
      last_successful_sync: null,
      last_failed_sync: null,
      available_metrics: {
        activity: ["steps", "distance", "active_calories", "basal_metabolic_rate", "floors_climbed", "workout_duration"],
        heart: ["heart_rate", "resting_heart_rate", "hrv", "walking_heart_rate_avg", "heart_rate_recovery", "spo2", "blood_pressure"],
        sleep: ["sleep_duration", "sleep_stages"],
        body: ["weight", "height", "body_fat", "body_temperature", "respiratory_rate"],
        other: ["blood_glucose", "hydration", "nutrition_calories", "menstrual_cycle"],
      },
      recent_errors: [],
    },
    {
      provider: "fitbit",
      name: "Fitbit Web API",
      operational_status: fitbitConfigured ? "standby" : "unconfigured",
      authorization_status: fitbitConfigured ? "not_connected" : "credentials_missing",
      configured: fitbitConfigured,
      last_successful_sync: null,
      last_failed_sync: null,
      available_metrics: {
        activity: ["steps", "distance", "active_calories", "floors_climbed", "workout_duration"],
        heart: ["heart_rate", "resting_heart_rate", "hrv", "spo2"],
        sleep: ["sleep_duration", "sleep_stages"],
        body: ["weight", "body_fat"],
        other: [],
      },
      recent_errors: [],
    },
    {
      provider: "garmin",
      name: "Garmin Health API",
      operational_status: garminConfigured ? "standby" : "unconfigured",
      authorization_status: garminConfigured ? "not_connected" : "credentials_missing",
      configured: garminConfigured,
      last_successful_sync: null,
      last_failed_sync: null,
      available_metrics: {
        activity: ["steps", "distance", "active_calories", "floors_climbed", "workout_duration"],
        heart: ["heart_rate", "resting_heart_rate", "hrv", "spo2"],
        sleep: ["sleep_duration", "sleep_stages"],
        body: ["weight", "body_fat", "respiratory_rate"],
        other: [],
      },
      recent_errors: [],
    },
  ];
};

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

async function proxyToFastAPI(backendBase, event) {
  const base = backendBase.replace(/\/+$/, "");
  const query = event.rawQuery ? `?${event.rawQuery}` : "";
  const upstreamPath = (event.path || "").replace(/^\/\.netlify\/functions\/automation-api/, "/api/v1/automation");
  const url = `${base}${upstreamPath}${query}`;
  const fwdHeaders = { "Content-Type": event.headers?.["content-type"] || "application/json" };
  if (event.headers?.authorization) fwdHeaders["Authorization"] = event.headers.authorization;
  if (event.headers?.cookie) fwdHeaders["Cookie"] = event.headers.cookie;

  const init = { method: event.httpMethod, headers: fwdHeaders };
  if (event.body && event.httpMethod !== "GET" && event.httpMethod !== "HEAD") {
    init.body = event.body;
  }
  const resp = await fetch(url, init);
  const text = await resp.text();
  return {
    statusCode: resp.status,
    headers: {
      "Content-Type": resp.headers.get("content-type") || "application/json",
      "Cache-Control": "no-store",
    },
    body: text,
  };
}

exports.handler = async function (event) {
  if (event.httpMethod === "OPTIONS") {
    return jsonResponse(200, { status: "ok" });
  }

  const backendUrl = process.env.LUMINIX_BACKEND_URL;
  if (backendUrl) {
    try {
      return await proxyToFastAPI(backendUrl, event);
    } catch (err) {
      return jsonResponse(502, {
        detail: "Configured LUMINIX_BACKEND_URL is unreachable",
        error: String(err?.message || err),
      });
    }
  }

  const path = (event.path || "").replace(/^\/\.netlify\/functions\/automation-api/, "");
  const nowIso = new Date().toISOString();

  if (path.endsWith("/admin/control-center")) {
    return jsonResponse(403, {
      detail: "Administrator backend required (Netlify serverless stateless mode active).",
      serverless_mode: true,
    });
  }

  if (path.endsWith("/status") || path === "" || path === "/") {
    return jsonResponse(200, {
      scope: "user",
      serverless_mode: true,
      backend_configured: false,
      scheduler_active: false,
      last_successful_sync: null,
      provider_diagnostics: BASE_PROVIDER_DIAGNOSTICS(process.env),
      sync_connections: [],
      jobs: {
        running: 0,
        pending: 0,
        completed: 0,
        failed: 0,
        total_retries: 0,
        worker_status: "serverless_standby",
        recent: [],
        execution_history: [],
      },
      data_transfer: {
        upload_batches: 0,
        persisted_batches: 0,
        failed_batches: 0,
        partial_batches: 0,
        pending_transfers: 0,
        records_received: 0,
        records_persisted: 0,
        failed_records: 0,
        duplicates_detected: 0,
        avg_transfer_latency_ms: null,
      },
      ai_automation: {
        last_analysis_at: null,
        pending_analysis: 0,
        successful_analysis: 0,
        failed_analysis: 0,
        generated_insights: 0,
        duplicates_prevented: 0,
        gemini_configured: Boolean(process.env.GEMINI_API_KEY),
      },
      reports: {
        total_generated: 0,
        latest_generated_at: null,
        latest_type: null,
      },
      notifications: {
        total: 0,
        delivered: 0,
        queued: 0,
        deferred_quiet_hours: 0,
        retrying: 0,
        failed: 0,
        suppressed_cooldown: 0,
        preferences: {
          daily_summary: true,
          sleep_summary: true,
          weekly_report: true,
          monthly_report: true,
          sync_status: true,
          device_alerts: true,
          activity_reminders: true,
          email_authorized: false,
          push_enabled: false,
          quiet_hours_start: null,
          quiet_hours_end: null,
          mask_sensitive_previews: true,
          cooldown_minutes: 120,
        },
      },
      database: {
        connected: false,
        integrity_status: "serverless_stateless",
        storage_bytes: 0,
        tables_count: 0,
        failed_jobs: 0,
        recent_backups: [],
        backup_verification_status: "fastapi_backend_required",
        checked_at: nowIso,
      },
      background_health: {
        worker_id: "netlify-serverless",
        scheduler_running: false,
        last_maintenance_at: null,
      },
    });
  }

  if (path.endsWith("/insights/evaluate") && event.httpMethod === "POST") {
    return jsonResponse(200, {
      user_id: "default",
      insights_enabled: true,
      new_insights_count: 0,
      duplicates_prevented: 0,
      new_insights: [],
      ai_mode: "serverless_standby_no_records",
      serverless_mode: true,
    });
  }

  if (path.endsWith("/insights")) {
    return jsonResponse(200, {
      user_id: "default",
      serverless_mode: true,
      sleep: { available: false, latest_duration_hours: null, consistency_score: null, nights_analyzed: 0 },
      activity: { available: false, latest_day: null, goals: { step_goal: 10000 } },
      heart: { available: false, resting_hr: { latest: null }, hrv: { latest: null } },
      insights: [],
    });
  }

  if (path.endsWith("/notifications")) {
    return jsonResponse(200, { user_id: "default", serverless_mode: true, notifications: [] });
  }

  if (path.endsWith("/goals")) {
    let body = {};
    try {
      body = event.body ? JSON.parse(event.body) : {};
    } catch (_) {}
    return jsonResponse(200, {
      user_id: "default",
      timezone_name: body.timezone_name || "UTC",
      insights_enabled: true,
      goals: {
        step_goal: body.step_goal || 10000,
        active_calories_goal: body.active_calories_goal || 500,
        sleep_goal_hours: body.sleep_goal_hours || 8.0,
        weekly_workout_goal: body.weekly_workout_goal || 4,
        workout_minutes_goal: body.workout_minutes_goal || 150,
      },
      notifications: {
        daily_summary: true,
        sleep_summary: true,
        weekly_report: true,
        monthly_report: true,
        sync_status: true,
        device_alerts: true,
        activity_reminders: true,
        email_authorized: false,
        push_enabled: false,
        quiet_hours_start: body.quiet_hours_start || null,
        quiet_hours_end: body.quiet_hours_end || null,
        mask_sensitive_previews: true,
        cooldown_minutes: 120,
      },
      serverless_mode: true,
    });
  }

  if (path.endsWith("/reports/generate") && event.httpMethod === "POST") {
    let body = {};
    try {
      body = event.body ? JSON.parse(event.body) : {};
    } catch (_) {}
    const today = nowIso.slice(0, 10);
    return jsonResponse(200, {
      id: 0,
      report_type: body.report_type || "daily",
      period_start: today,
      period_end: today,
      timezone: "UTC",
      generated_at: nowIso,
      serverless_mode: true,
      content: {
        data_available: false,
        summary: null,
        disclaimer: "No synced health records stored in Netlify serverless mode. Connect FastAPI backend + Luminix Mobile.",
      },
    });
  }

  if (path.endsWith("/reports")) {
    return jsonResponse(200, { user_id: "default", serverless_mode: true, reports: [] });
  }

  return jsonResponse(200, { status: "ok", serverless_mode: true });
};
