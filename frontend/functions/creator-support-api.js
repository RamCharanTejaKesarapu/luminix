/**
 * Netlify Serverless Function: /api/creator-support/*
 * Proxies to LUMINIX_BACKEND_URL when configured; otherwise reports honest
 * merchant/serverless status without fabricating payments or fake completions.
 */

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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
      const upstreamPath = (event.path || "").replace(/^\/\.netlify\/functions\/creator-support-api/, "/api/creator-support");
      const fwdHeaders = { "Content-Type": event.headers?.["content-type"] || "application/json" };
      for (const k of ["authorization", "cookie", "idempotency-key", "x-razorpay-signature", "x-razorpay-event-id"]) {
        if (event.headers?.[k]) fwdHeaders[k] = event.headers[k];
      }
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
      return jsonResponse(502, { detail: "Configured LUMINIX_BACKEND_URL unreachable", error: String(err?.message || err) });
    }
  }

  const path = (event.path || "").replace(/^\/\.netlify\/functions\/creator-support-api/, "");
  const rzpConfigured = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

  if (path.endsWith("/public-summary")) {
    return jsonResponse(200, {
      serverless_mode: true,
      provider: "razorpay",
      razorpay_configured: rzpConfigured,
      mode: (process.env.RAZORPAY_KEY_ID || "").startsWith("rzp_live_") ? "live" : "test",
      public_key: process.env.RAZORPAY_KEY_ID || null,
      currency: "INR",
      min_amount: 10,
      max_amount: 50000,
      presets: [49, 99, 199, 499, 999],
      total_verified_contributions: 0,
      total_verified_amount: 0,
      charitable_tax_deductible: false,
      disclosure: "Voluntary creator support contributions are not tax-deductible charitable donations. No extra platform convenience fee added.",
    });
  }

  if (path.endsWith("/create-order") || path.endsWith("/verify-payment") || path.endsWith("/refund-request")) {
    return jsonResponse(503, {
      detail: "Razorpay checkout verification & ledger persistence require a connected FastAPI backend (LUMINIX_BACKEND_URL) with RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
      serverless_mode: true,
    });
  }

  if (path.endsWith("/admin/overview")) {
    return jsonResponse(403, { detail: "Administrator backend required in serverless mode.", serverless_mode: true });
  }

  if (path.endsWith("/my-donations")) {
    return jsonResponse(200, { page: 1, page_size: 10, total: 0, total_pages: 1, donations: [], serverless_mode: true });
  }

  return jsonResponse(200, { status: "ok", serverless_mode: true });
};
