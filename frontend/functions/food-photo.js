/**
 * Netlify Serverless Function for Luminix AI Meal Photo Nutrition Analysis
 * Supports user-uploaded / captured meal photos via Gemini, OpenAI, or OpenRouter Vision APIs.
 * Enforces 5 free shared-key scans per UTC day (bypassed when user supplies custom api_key).
 */

const DAILY_FREE_LIMIT = 5;
const dailyQuotaMap = new Map();

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function getClientIp(event) {
  const hdrs = event.headers || {};
  const netlifyIp = hdrs["x-nf-client-connection-ip"] || hdrs["client-ip"];
  if (netlifyIp) return String(netlifyIp).split(",")[0].trim();
  const xff = hdrs["x-forwarded-for"];
  return xff ? String(xff).split(",")[0].trim() : "unknown";
}

function jsonReply(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    },
    body: JSON.stringify(payload),
  };
}

function extractJsonObject(text) {
  let clean = String(text || "").trim();
  if (!clean) throw new Error("Empty vision response");
  if (clean.includes("```")) {
    clean = clean.split("\n").filter((l) => !l.trim().startsWith("```")).join("\n").trim();
  }
  const s = clean.indexOf("{");
  const e = clean.lastIndexOf("}");
  if (s !== -1 && e !== -1 && e > s) clean = clean.slice(s, e + 1);
  return JSON.parse(clean);
}

function normalizeAnalysis(raw, hint) {
  const num = (v, def = 0, asInt = false) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return def;
    return asInt ? Math.round(n) : Math.round(n * 10) / 10;
  };
  const items = Array.isArray(raw.detected_items)
    ? raw.detected_items.slice(0, 12).map((it) => ({
        name: String(it?.name || "Food item").slice(0, 120),
        portion: String(it?.portion || "1 serving").slice(0, 80),
        calories: num(it?.calories, 0, true),
        protein_g: num(it?.protein_g, 0),
        carbs_g: num(it?.carbs_g, 0),
        fat_g: num(it?.fat_g, 0),
      }))
    : [];
  return {
    food_name: String(raw.food_name || hint || "Analyzed Meal Photo").slice(0, 160),
    estimated_serving: String(raw.estimated_serving || "1 plated meal").slice(0, 100),
    calories: num(raw.calories, 0, true),
    protein_g: num(raw.protein_g, 0),
    carbs_g: num(raw.carbs_g, 0),
    fat_g: num(raw.fat_g, 0),
    fiber_g: num(raw.fiber_g, 0),
    micronutrients: Array.isArray(raw.micronutrients) ? raw.micronutrients.slice(0, 8).map(String) : ["Balanced Micronutrients"],
    detected_items: items,
    health_score: Math.max(1, Math.min(100, num(raw.health_score, 78, true))),
    confidence: String(raw.confidence || "medium").toLowerCase().slice(0, 32),
    analysis_notes: String(raw.analysis_notes || "AI photo nutrition estimate. Adjust portion multiplier if needed.").slice(0, 500),
    is_estimated: true,
  };
}

exports.handler = async function (event) {
  if (event.httpMethod === "OPTIONS") return jsonReply(200, {});

  const clientIp = getClientIp(event);
  const dateKey = todayUtc();
  const quotaKey = `${clientIp}:${dateKey}`;
  const usedBefore = dailyQuotaMap.get(quotaKey) || 0;
  const serverKey = (process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY || "").trim();

  if (event.httpMethod === "GET") {
    return jsonReply(200, {
      daily_limit: DAILY_FREE_LIMIT,
      used_today: usedBefore,
      remaining_today: Math.max(0, DAILY_FREE_LIMIT - usedBefore),
      date: dateKey,
      server_ai_configured: Boolean(serverKey),
    });
  }

  if (event.httpMethod !== "POST") return jsonReply(405, { detail: "Method Not Allowed" });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return jsonReply(400, { detail: "Invalid JSON payload" });
  }

  const suppliedKey = String(body.api_key || body.apiKey || "").trim();
  const usingCustomKey = suppliedKey.length >= 8;
  if (!usingCustomKey && usedBefore >= DAILY_FREE_LIMIT) {
    return jsonReply(429, {
      status: "daily_limit_reached",
      detail: `Daily free meal photo limit reached (${DAILY_FREE_LIMIT}/${DAILY_FREE_LIMIT} today). Add your own custom API key to continue scanning.`,
    });
  }

  let cleanB64 = String(body.image_base64 || "").trim();
  let mime = String(body.mime_type || "image/jpeg").trim().toLowerCase();
  const dataUriMatch = cleanB64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (dataUriMatch) {
    mime = dataUriMatch[1].toLowerCase();
    cleanB64 = dataUriMatch[2].trim();
  }
  if (mime === "image/jpg") mime = "image/jpeg";
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime) || cleanB64.length < 32) {
    return jsonReply(400, { detail: "Please upload a valid JPEG, PNG, or WebP meal image." });
  }

  let provider = String(body.provider || "auto").trim().toLowerCase();
  let activeKey = suppliedKey;
  if (!activeKey) {
    if (process.env.GEMINI_API_KEY) { provider = "gemini"; activeKey = process.env.GEMINI_API_KEY.trim(); }
    else if (process.env.OPENAI_API_KEY) { provider = "openai"; activeKey = process.env.OPENAI_API_KEY.trim(); }
    else if (process.env.OPENROUTER_API_KEY) { provider = "openrouter"; activeKey = process.env.OPENROUTER_API_KEY.trim(); }
  } else if (provider === "auto") {
    if (activeKey.startsWith("sk-or-")) provider = "openrouter";
    else if (activeKey.startsWith("sk-")) provider = "openai";
    else provider = "gemini";
  }

  if (!activeKey) {
    return jsonReply(503, {
      detail: "No vision AI API key is configured on the server yet. Add your own Gemini, OpenAI, or OpenRouter API key to analyze this photo.",
    });
  }

  const mealHint = String(body.meal_hint || "").trim().slice(0, 300);
  const prompt = `You are a clinical nutritionist and food vision expert for Luminix. Identify visible food items and portion sizes in this meal image and estimate total calories, protein_g, carbs_g, fat_g, and fiber_g.${mealHint ? `\nUser hint: ${mealHint}` : ""}\nReturn ONLY JSON with keys: food_name, estimated_serving, calories, protein_g, carbs_g, fat_g, fiber_g, micronutrients (array), detected_items (array of {name, portion, calories, protein_g, carbs_g, fat_g}), health_score, confidence, analysis_notes.`;

  try {
    let parsed = null;
    let modelUsed = "";
    if (provider === "gemini") {
      for (const m of ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"]) {
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": activeKey },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: cleanB64 } }] }],
            generationConfig: { temperature: 0.2 },
          }),
        });
        if (resp.ok) {
          const data = await resp.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
          parsed = extractJsonObject(text);
          modelUsed = m;
          break;
        }
      }
    } else {
      const endpoint = provider === "openrouter" ? "https://openrouter.ai/api/v1/chat/completions" : "https://api.openai.com/v1/chat/completions";
      modelUsed = provider === "openrouter" ? "google/gemini-2.5-flash" : "gpt-4o-mini";
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${activeKey}` },
        body: JSON.stringify({
          model: modelUsed,
          temperature: 0.2,
          messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: `data:${mime};base64,${cleanB64}` } }] }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        parsed = extractJsonObject(data?.choices?.[0]?.message?.content || "");
      }
    }

    if (!parsed || parsed.calories === undefined) {
      return jsonReply(502, { detail: "Vision AI provider could not inspect this image. Check your API key or try another photo." });
    }

    const usedAfter = usingCustomKey ? usedBefore : usedBefore + 1;
    if (!usingCustomKey) dailyQuotaMap.set(quotaKey, usedAfter);

    return jsonReply(200, {
      success: true,
      analysis: normalizeAnalysis(parsed, mealHint),
      source: `${provider}_vision`,
      provider,
      model: modelUsed,
      used_custom_key: usingCustomKey,
      quota: {
        daily_limit: DAILY_FREE_LIMIT,
        used_today: usedAfter,
        remaining_today: Math.max(0, DAILY_FREE_LIMIT - usedAfter),
        unlimited_custom_key: usingCustomKey,
        date: dateKey,
      },
    });
  } catch {
    return jsonReply(502, { detail: "Unable to analyze meal photo right now. Check your network or API key." });
  }
};
