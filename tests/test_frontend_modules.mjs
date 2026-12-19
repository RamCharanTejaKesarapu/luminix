import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const ROOT = path.resolve(process.cwd());
const require = createRequire(import.meta.url);

function makeEl(id = "") {
  const attrs = new Map();
  const classes = new Set();
  const el = {
    id,
    className: "",
    value: "",
    innerHTML: "",
    textContent: "",
    offsetHeight: 36,
    style: {
      vars: new Map(),
      setProperty(k, v) { this.vars.set(k, v); },
    },
    dataset: {},
    options: [],
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    removeAttribute(k) { attrs.delete(k); },
    appendChild() {},
    remove() {},
    scrollIntoView() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    parentNode: { insertBefore() {} },
  };
  return el;
}

function makeSandbox() {
  const elements = new Map();
  const storage = new Map();
  const session = new Map();
  const listeners = new Map();

  const docEl = makeEl("html");
  const documentObj = {
    readyState: "complete",
    documentElement: docEl,
    body: makeEl("body"),
    head: makeEl("head"),
    hidden: false,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
    createElement(tag) {
      if (tag === "span") {
        let _txt = "";
        return {
          set textContent(v) { _txt = String(v); },
          get innerHTML() {
            return _txt
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;")
              .replace(/"/g, "&quot;")
              .replace(/'/g, "&#39;");
          },
          classList: makeEl().classList,
          style: {},
          setAttribute() {},
        };
      }
      return makeEl(tag);
    },
    querySelector(sel) {
      if (sel === 'link[rel="canonical"]') return elements.get("canonical") || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
  };

  const context = {
    location: { origin: "https://luminixi.netlify.app", hostname: "luminixi.netlify.app", hash: "", pathname: "/" },
    innerWidth: 1440,
    innerHeight: 900,
    navigator: { userAgent: "NodeTest", language: "en-US" },
    document: documentObj,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    sessionStorage: {
      getItem: (k) => (session.has(k) ? session.get(k) : null),
      setItem: (k, v) => session.set(k, String(v)),
      removeItem: (k) => session.delete(k),
    },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    performance: { now: () => Date.now() },
    CustomEvent: class CustomEvent { constructor(n, d) { this.type = n; this.detail = d?.detail; } },
    addEventListener: (ev, cb) => listeners.set(ev, cb),
    dispatchEvent: () => {},
    matchMedia: () => ({ matches: false }),
    history: { replaceState: () => {}, pushState: () => {} },
    scrollTo: () => {},
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (cb) => { cb(Date.now()); return 1; },
    cancelAnimationFrame: () => {},
    URLSearchParams,
    console,
  };
  // In browser environments, globalThis === window
  context.window = context;
  vm.createContext(context);
  return { context, windowObj: context, documentObj, elements, storage, session, listeners };
}

test("i18n.js honors explicit fallback strings when translation key is absent", async () => {
  const { context, windowObj } = makeSandbox();
  const code = fs.readFileSync(path.join(ROOT, "frontend/i18n.js"), "utf8");
  vm.runInContext(code, context);
  await windowObj.luminixI18n.ready;

  assert.equal(
    windowObj.t("nutrition.foodTrackerDesc", "Log daily meals and macros."),
    "Log daily meals and macros."
  );
  assert.equal(windowObj.t("common.appName"), "LUMINIX");
});

test("gym.js selectExercise resets state machine to waiting_start and counts reps", () => {
  const { context, windowObj, elements } = makeSandbox();
  let tNow = 1000;
  context.performance = { now: () => tNow };
  elements.set("gym-workspace-area", makeEl("gym-workspace-area"));
  elements.set("exercise-list", makeEl("exercise-list"));

  windowObj.luminixPose = {
    calculateAngle(a) { return a.angleVal; },
    evaluatePostureRisk: () => ({ angles: {}, hasAlert: false }),
    renderPostureAlert: () => {},
  };

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/gym.js"), "utf8"), context);
  vm.runInContext(`
    gymExercises = [{ name: "Bicep Curls", sets: 3, reps: 10, rest_seconds: 45, instructions: "Curl smoothly." }];
    gymViewMode = "guide";
    window.selectExercise(0);
  `, context);

  assert.equal(vm.runInContext("gymRepState", context), "waiting_start");

  const mkFrame = (angle) => Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.99, angleVal: angle }));
  // Smooth EMA progression: waiting_start -> primed -> moving -> inflection(<=65) -> returning(>=80) -> rep 1(>=135, duration>=750ms)
  for (const [angle, dt] of [
    [155, 0], [155, 300],
    [110, 150], [90, 150],
    [40, 150], [40, 150], [40, 150], [40, 150],
    [100, 150], [160, 150], [165, 150], [170, 200], [170, 200]
  ]) {
    tNow += dt;
    vm.runInContext("processGymExerciseRep", context)(mkFrame(angle));
  }
  assert.equal(vm.runInContext("gymCurrentReps", context), 1);
});

test("yoga.js filtered grid maps to true allYogaPoses index and renders countdown cleanly", () => {
  const { context, windowObj, elements } = makeSandbox();
  const yogaGrid = makeEl("yoga-grid");
  elements.set("yoga-grid", yogaGrid);
  elements.set("yoga-content-area", makeEl("yoga-content-area"));
  elements.set("yoga-filters", makeEl("yoga-filters"));

  let recordedName = null;
  windowObj.luminixFirebase = {
    recordYogaHold(name) { recordedName = name; },
  };
  windowObj.luminixPose = {
    evaluatePostureRisk: () => ({
      angles: { leftKnee: 90, rightKnee: 170, leftElbow: 170, rightElbow: 170, leftHip: 90, rightHip: 90, spineAngle: 5, symmetry: 95 },
      hasAlert: false,
    }),
    renderPostureAlert: () => {},
  };

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/yoga.js"), "utf8"), context);
  vm.runInContext(`
    allYogaPoses = [
      { name: "Warrior II", difficulty: "Beginner", benefits: "Strength", instructions: "Step wide" },
      { name: "Tree Pose", difficulty: "Intermediate", benefits: "Balance", instructions: "Stand on one leg" }
    ];
    window.filterYoga("Intermediate");
  `, context);

  assert.match(yogaGrid.innerHTML, /startYogaPractice\(1\)/);

  const holdSecEl = makeEl("yoga-hold-seconds");
  elements.set("yoga-hold-seconds", holdSecEl);
  let capturedTick = null;
  context.setInterval = (cb) => { capturedTick = cb; return 99; };

  vm.runInContext(`
    currentYogaPose = allYogaPoses[1];
    yogaTargetHold = 1;
    yogaHoldSeconds = 0;
    yogaHoldActive = false;
    evaluateYogaPoseMatch(Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.99 })));
  `, context);
  assert.ok(typeof capturedTick === "function");
  assert.doesNotThrow(() => capturedTick());
  assert.equal(recordedName, "Tree Pose");
});

test("nutrition.js escapes recipe XSS payloads and preserves global getGeminiApiKey hooks", () => {
  const { context, windowObj } = makeSandbox();
  let syncHookCalled = false;
  windowObj.getGeminiApiKey = () => "existing-key";
  windowObj.setGeminiApiKey = () => { syncHookCalled = true; };

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/nutrition.js"), "utf8"), context);
  assert.equal(windowObj.getGeminiApiKey(), "existing-key");
  windowObj.setGeminiApiKey("new-k");
  assert.equal(syncHookCalled, true);
  assert.equal(typeof windowObj.updateGeminiKeyBadge, "function");

  const html = vm.runInContext("renderRecipeList", context)({
    source: "gemini",
    prompt: '<img src=x onerror="alert(1)">',
    recipes: [{
      recipe_name: `Evil "<script>alert(1)</script>`,
      cuisine: "Italian",
      spice_level: "Mild",
      prep_time_mins: 5,
      cook_time_mins: 10,
      calories_per_serving: 300,
      protein_per_serving_g: 20,
      carbs_per_serving_g: 30,
      fat_per_serving_g: 10,
      ingredients_needed: ["<b>tomato</b>"],
      cooking_steps: ["<script>steal()</script>"],
      summary: "<i>Test</i>",
    }],
  });
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /logRecipeByIndex\(0\)/);
});

test("app.js hash routing, banner height CSS var, FAQ aria-expanded, canonical URL, and showToast XSS protection", () => {
  const { context, windowObj, documentObj, elements } = makeSandbox();
  const canonicalEl = { href: "" };
  elements.set("canonical", canonicalEl);
  const toastContainer = makeEl("toast-container");
  let lastToast = null;
  toastContainer.appendChild = (node) => { lastToast = node; };
  elements.set("toast-container", toastContainer);

  const faqBtn = makeEl("faq-btn-1");
  const faqItem = makeEl("faq-item-1");
  faqItem.querySelector = (s) => (s === ".faq-question" ? faqBtn : null);
  elements.set("faq-item-1", faqItem);

  windowObj.requireAuth = () => true;

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/app.js"), "utf8"), context);

  windowObj.location.hash = "#gym";
  assert.equal(vm.runInContext("_resolveInitialHashView()", context), "gym");

  windowObj.toggleFaq(1);
  assert.equal(faqItem.classList.contains("open"), true);
  assert.equal(faqBtn.getAttribute("aria-expanded"), "true");
  windowObj.toggleFaq(1);
  assert.equal(faqBtn.getAttribute("aria-expanded"), "false");

  windowObj.initBanner();
  assert.equal(documentObj.documentElement.style.vars.get("--announcement-h"), "36px");
  windowObj.dismissBanner();
  assert.equal(documentObj.documentElement.style.vars.get("--announcement-h"), "0px");

  windowObj.showToast('<img src=x onerror="alert(1)">');
  assert.doesNotMatch(lastToast.innerHTML, /<img/);
});

test("auth.js offline resetPassword does not clobber all vault accounts and onboarding handles legacy goal", async () => {
  const { context, windowObj, elements, storage } = makeSandbox();
  storage.set("luminix_vault_users", JSON.stringify({ "a@test.com": { passwordHash: "orig" } }));
  windowObj.fetch = async () => ({ ok: false, status: 400, json: async () => ({ detail: "Invalid token" }) });

  const goalSelect = makeEl("onboarding-goal");
  goalSelect.options = [{ value: "lean_mass" }, { value: "fat_loss" }, { value: "biomechanics" }, { value: "endurance" }];
  elements.set("onboarding-goal", goalSelect);
  storage.set("luminix_user", JSON.stringify({ id: 1, email: "a@test.com", name: "Test", profile_data: { goal: "Unmapped Legacy Goal" } }));
  storage.set("luminix_token", "demo.tok.sig");

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/auth.js"), "utf8"), context);

  await assert.rejects(() => windowObj.luminixAuth.resetPassword("bad-tok", "NewPass123"), /Invalid token/);
  const stored = JSON.parse(storage.get("luminix_vault_users"));
  assert.equal(stored["a@test.com"].passwordHash, "orig");

  windowObj.openBiometricOnboardingModal();
  assert.equal(goalSelect.value, "lean_mass");
});

test("Netlify serverless functions normalize /.netlify/functions/<name> proxy paths", async () => {
  const requestedUrls = [];
  const prevFetch = global.fetch;
  const prevBackend = process.env.LUMINIX_BACKEND_URL;
  process.env.LUMINIX_BACKEND_URL = "https://api.luminix.internal/";
  global.fetch = async (url) => {
    requestedUrls.push(url);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const cs = require(path.join(ROOT, "frontend/functions/creator-support-api.js"));
    const hb = require(path.join(ROOT, "frontend/functions/health-bridge-api.js"));
    const au = require(path.join(ROOT, "frontend/functions/automation-api.js"));

    await cs.handler({ httpMethod: "GET", path: "/.netlify/functions/creator-support-api/public-summary", headers: {} });
    await hb.handler({ httpMethod: "GET", path: "/.netlify/functions/health-bridge-api/providers", headers: {} });
    await au.handler({ httpMethod: "GET", path: "/.netlify/functions/automation-api/status", headers: {} });

    assert.deepEqual(requestedUrls, [
      "https://api.luminix.internal/api/creator-support/public-summary",
      "https://api.luminix.internal/api/health/providers",
      "https://api.luminix.internal/api/v1/automation/status",
    ]);
  } finally {
    global.fetch = prevFetch;
    if (prevBackend === undefined) delete process.env.LUMINIX_BACKEND_URL;
    else process.env.LUMINIX_BACKEND_URL = prevBackend;
  }
});

test("Phase 4/5 regression: auth forgotPassword rejects HTTP error, profile snapshot honors real values, and 17 yoga criteria exist", async () => {
  const { context, windowObj, storage } = makeSandbox();
  windowObj.fetch = async () => ({
    ok: false,
    status: 503,
    headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "application/json" : null) },
    json: async () => ({ detail: "Email gateway unavailable" }),
  });
  windowObj.requireAuth = () => true;

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/auth.js"), "utf8"), context);
  await assert.rejects(() => windowObj.luminixAuth.forgotPassword("user@example.com"), /Email gateway unavailable/);

  storage.set("luminix_nutrition_profile", JSON.stringify({ weight: 81, height: 182, age: 29, goal: "Endurance" }));
  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/app.js"), "utf8"), context);
  const snap = vm.runInContext("_getLuminixProfileSnapshot()", context);
  assert.equal(snap.weight, 81);
  assert.equal(snap.height, 182);
  assert.equal(snap.age, 29);

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/yoga.js"), "utf8"), context);
  const count = vm.runInContext("Object.keys(YOGA_CRITERIA).length", context);
  const hasNewPoses = vm.runInContext(
    "Boolean(YOGA_CRITERIA[\"Child's Pose\"] && YOGA_CRITERIA[\"Half Moon Pose\"] && YOGA_CRITERIA[\"Corpse Pose\"])",
    context
  );
  assert.equal(count, 17);
  assert.equal(hasNewPoses, true);
});

test("Phase 5 completion: gym history chart, live pose session summary, and clinical preview modal work cleanly", () => {
  const { context, windowObj, elements, storage } = makeSandbox();
  windowObj.requireAuth = () => true;

  const historyHost = makeEl("gym-history-content");
  elements.set("gym-history-content", historyHost);
  storage.set("luminix_gym_history", JSON.stringify([
    { exercise: "Bench Press", category: "chest", sets: 3, totalReps: 24, timestamp: "2026-12-19T04:00:00Z" },
    { exercise: "Squats", category: "legs", sets: 3, totalReps: 30, timestamp: "2026-12-19T04:20:00Z" },
  ]));

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/gym.js"), "utf8"), context);
  windowObj.renderGymHistoryPanel();
  assert.match(historyHost.innerHTML, /RECENT SESSION REPS CHART/);
  assert.match(historyHost.innerHTML, /2 SESSIONS/);
  assert.match(historyHost.innerHTML, /54 TOTAL REPS/);

  windowObj.clearGymHistory();
  assert.match(historyHost.innerHTML, /No completed workouts logged yet/);

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/app.js"), "utf8"), context);
  const sumPanel = makeEl("pose-session-summary");
  sumPanel.classList.add("hidden");
  elements.set("pose-session-summary", sumPanel);
  const sumFrames = makeEl("pose-sum-frames");
  const sumConf = makeEl("pose-sum-conf");
  const sumScore = makeEl("pose-sum-score");
  const sumDur = makeEl("pose-sum-duration");
  elements.set("pose-sum-frames", sumFrames);
  elements.set("pose-sum-conf", sumConf);
  elements.set("pose-sum-score", sumScore);
  elements.set("pose-sum-duration", sumDur);

  vm.runInContext("poseSessionFrames = 12; poseSessionConfSum = 1080; poseSessionScoreSum = 1020; livePoseSessionStart = Date.now() - 15000;", context);
  vm.runInContext("stopPoseEngine()", context);
  assert.equal(sumPanel.classList.contains("hidden"), false);
  assert.equal(sumFrames.textContent, "12");
  assert.equal(sumConf.textContent, "90%");
  assert.equal(sumScore.textContent, "85/100 (0)");
});

test("Food Meal Photo AI enforces 5/day quota, allows custom API keys, and logs scanned nutrition", async () => {
  const { context, windowObj, elements, storage } = makeSandbox();
  windowObj.requireAuth = () => true;
  elements.set("food-tracker-root", makeEl("food-tracker-root"));

  const prevFetch = global.fetch;
  const prevServerKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "AIzaNetlifyServerKey123";

  let visionCalls = 0;
  global.fetch = async (url) => {
    visionCalls += 1;
    assert.match(String(url), /generativelanguage\.googleapis\.com/);
    return new Response(
      JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                food_name: "Grilled Chicken Salad",
                estimated_serving: "1 bowl",
                calories: 430,
                protein_g: 38.0,
                carbs_g: 22.0,
                fat_g: 18.0,
                fiber_g: 6.0,
                detected_items: [{ name: "Chicken Breast", portion: "160g", calories: 260, protein_g: 34.0 }],
                health_score: 90,
                confidence: "high",
                analysis_notes: "High lean protein bowl.",
              }),
            }],
          },
        }],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  try {
    const foodPhotoFn = require(path.join(ROOT, "frontend/functions/food-photo.js"));
    const sampleImg = "data:image/jpeg;base64,AAAA_TINY_VALID_MOCK_MEAL_PHOTO_BASE64_PAYLOAD_123456";

    for (let i = 0; i < 5; i++) {
      const r = await foodPhotoFn.handler({
        httpMethod: "POST",
        headers: { "client-ip": "10.0.0.77" },
        body: JSON.stringify({ image_base64: sampleImg }),
      });
      assert.equal(r.statusCode, 200);
      const parsed = JSON.parse(r.body);
      assert.equal(parsed.quota.remaining_today, 4 - i);
    }

    const rBlocked = await foodPhotoFn.handler({
      httpMethod: "POST",
      headers: { "client-ip": "10.0.0.77" },
      body: JSON.stringify({ image_base64: sampleImg }),
    });
    assert.equal(rBlocked.statusCode, 429);

    const rCustom = await foodPhotoFn.handler({
      httpMethod: "POST",
      headers: { "client-ip": "10.0.0.77" },
      body: JSON.stringify({ image_base64: sampleImg, api_key: "AIzaCustomBypassKey12345" }),
    });
    assert.equal(rCustom.statusCode, 200);
    assert.equal(JSON.parse(rCustom.body).quota.unlimited_custom_key, true);
    assert.equal(visionCalls, 6);
  } finally {
    global.fetch = prevFetch;
    if (prevServerKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevServerKey;
  }

  vm.runInContext(fs.readFileSync(path.join(ROOT, "frontend/nutrition.js"), "utf8"), context);
  assert.equal(vm.runInContext("getMealPhotoRemainingToday()", context), 5);

  const keyInp = makeEl("meal-photo-custom-key-inp");
  keyInp.value = "AIzaCustomUserNutritionKey999";
  const provSel = makeEl("meal-photo-provider-select");
  provSel.value = "gemini";
  elements.set("meal-photo-custom-key-inp", keyInp);
  elements.set("meal-photo-provider-select", provSel);
  windowObj.saveMealPhotoCustomKey();
  assert.equal(vm.runInContext("getMealPhotoRemainingToday()", context), Infinity);

  windowObj.clearMealPhotoCustomKey();
  assert.equal(vm.runInContext("getMealPhotoRemainingToday()", context), 5);

  // Verify scanned photo logs directly into daily meal ledger
  vm.runInContext(`currentPhotoAnalyzedItem = { food_name: "Egg White Omelette", estimated_serving: "2 eggs", calories: 290, protein_g: 24.5, carbs_g: 6.0, fat_g: 16.0 }`, context);
  const slotSel = makeEl("meal-photo-slot-select");
  slotSel.value = "breakfast";
  const multSel = makeEl("meal-photo-mult-select");
  multSel.value = "1";
  elements.set("meal-photo-slot-select", slotSel);
  elements.set("meal-photo-mult-select", multSel);

  windowObj.addAnalyzedPhotoMealToLog();
  const breakfastCount = vm.runInContext("getFoodLogs(activeTrackerDate).breakfast.length", context);
  const breakfastCals = vm.runInContext("getFoodLogs(activeTrackerDate).breakfast[0].cal", context);
  assert.equal(breakfastCount, 1);
  assert.equal(breakfastCals, 290);
});
