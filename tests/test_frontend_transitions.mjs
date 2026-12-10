import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const ROOT = path.resolve(process.cwd());
const require = createRequire(import.meta.url);

function createMockElement(tag = "div", id = "") {
  const classes = new Set();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    id,
    dataset: {},
    style: {},
    children,
    innerHTML: "",
    textContent: "",
    offsetWidth: 100,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    querySelector(sel) {
      if (sel === "#lum-task-terminal-label") return mockNodes.terminalLabel;
      if (sel === "#lum-task-status-badge") return mockNodes.badge;
      if (sel === "#lum-task-title-text") return mockNodes.title;
      if (sel === "#lum-task-progress-fill") return mockNodes.fill;
      if (sel === "#lum-task-progress-bytes") return mockNodes.bytes;
      if (sel === "#lum-task-progress-pct") return mockNodes.pct;
      if (sel === "#lum-task-telemetry-text") return mockNodes.telemetry;
      return createMockElement("span");
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  return el;
}

const mockNodes = {
  terminalLabel: createMockElement("span", "chaos-terminal-label"),
  badge: createMockElement("span", "chaos-status-badge"),
  title: createMockElement("h2", "chaos-title-text"),
  fill: createMockElement("div", "chaos-progress-fill"),
  bytes: createMockElement("span", "chaos-progress-bytes"),
  pct: createMockElement("span", "chaos-progress-pct"),
  telemetry: createMockElement("div", "chaos-telemetry-text"),
};

function loadBrowserScripts({ reducedMotion = false } = {}) {
  const loaderEl = createMockElement("div", "luminix-task-loader-container");
  const errorsShown = [];
  const sandboxWindow = {
    matchMedia: () => ({ matches: reducedMotion }),
    showError: (msg) => errorsShown.push(msg),
    luminixAuth: { authHeaders: () => ({ Authorization: "Bearer demo" }) },
  };
  const context = {
    window: sandboxWindow,
    document: {
      getElementById: (id) => (id === "luminix-task-loader-container" ? loaderEl : null),
      createElement: (tag) => createMockElement(tag),
      body: createMockElement("body"),
      head: createMockElement("head"),
      querySelector: () => null,
    },
    requestAnimationFrame: (cb) => cb(),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    localStorage: { getItem: () => "" },
    console,
  };
  sandboxWindow.window = sandboxWindow;
  vm.createContext(context);

  const transitionsCode = fs.readFileSync(path.join(ROOT, "frontend/transitions.js"), "utf8");
  const supportCode = fs.readFileSync(path.join(ROOT, "frontend/support_creator.js"), "utf8");
  vm.runInContext(transitionsCode, context);
  vm.runInContext(supportCode, context);

  return { window: sandboxWindow, errorsShown, loaderEl };
}

test("LogoutTransition preserves session on server error and clears lock afterwards", async () => {
  const { window, errorsShown } = loadBrowserScripts({ reducedMotion: true });
  let sessionCleared = false;

  const ok = await window.LogoutTransition.run(async () => {
    throw new Error("Server returned HTTP 500 during logout");
  });

  assert.equal(ok, false);
  assert.equal(sessionCleared, false);
  assert.equal(errorsShown.length, 1);
  assert.match(errorsShown[0], /500/);
  assert.equal(window.LogoutTransition._inFlight, false);

  const okAfterRetry = await window.LogoutTransition.run(async () => {
    sessionCleared = true;
  });
  assert.equal(okAfterRetry, true);
  assert.equal(sessionCleared, true);
});

test("LogoutTransition blocks duplicate concurrent clicks", async () => {
  const { window } = loadBrowserScripts({ reducedMotion: true });
  let callCount = 0;
  let release;
  const gate = new Promise((res) => {
    release = res;
  });

  const first = window.LogoutTransition.run(async () => {
    callCount += 1;
    await gate;
  });
  const second = window.LogoutTransition.run(async () => {
    callCount += 1;
  });

  assert.equal(callCount, 1);
  release();
  await first;
  await second;
  assert.equal(callCount, 1);
});

test("AuthTransition preserves existing window.showChaosLoading after authentication", () => {
  const { window } = loadBrowserScripts({ reducedMotion: true });
  assert.equal(window.showChaosLoading, undefined);

  let calledWithCb = false;
  window.showChaosLoading = (cb) => {
    calledWithCb = typeof cb === "function";
  };
  window.AuthTransition.runLoginOrRegisterSuccess(() => {});
  assert.equal(calledWithCb, true);
});

test("PageTransition and SuccessAnimation respect prefers-reduced-motion", () => {
  const reducedEnv = loadBrowserScripts({ reducedMotion: true });
  const container = createMockElement("section");
  reducedEnv.window.PageTransition.applyToContainer(container);
  assert.equal(container.style.opacity, "1");
  assert.equal(container.classList.contains("luminix-page-enter"), false);
  assert.equal(reducedEnv.window.SuccessAnimation.renderSparksMarkup(), "");

  const motionEnv = loadBrowserScripts({ reducedMotion: false });
  const container2 = createMockElement("section");
  motionEnv.window.PageTransition.applyToContainer(container2);
  assert.equal(container2.classList.contains("luminix-page-enter"), true);
  assert.match(motionEnv.window.SuccessAnimation.renderSparksMarkup(4), /lum-spark-burst/);
});

test("LuminixCreatorSupport.validateAmount enforces INR bounds cleanly", () => {
  const { window } = loadBrowserScripts();
  const { validateAmount } = window.LuminixCreatorSupport;
  assert.match(validateAmount(0), /positive/);
  assert.match(validateAmount(-25), /positive/);
  assert.match(validateAmount("abc"), /positive/);
  assert.match(validateAmount(9), /between ₹10 and ₹50,000/);
  assert.match(validateAmount(50001), /between ₹10 and ₹50,000/);
  assert.equal(validateAmount(199), null);
  assert.equal(validateAmount(50000), null);
});

test("Netlify creator-support-api function returns honest standby status without fabricating payments", async () => {
  const prevBackend = process.env.LUMINIX_BACKEND_URL;
  const prevKey = process.env.RAZORPAY_KEY_ID;
  const prevSecret = process.env.RAZORPAY_KEY_SECRET;
  delete process.env.LUMINIX_BACKEND_URL;
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;

  try {
    const fn = require(path.join(ROOT, "frontend/functions/creator-support-api.js"));
    const summaryRes = await fn.handler({
      httpMethod: "GET",
      path: "/.netlify/functions/creator-support-api/public-summary",
    });
    assert.equal(summaryRes.statusCode, 200);
    const summary = JSON.parse(summaryRes.body);
    assert.equal(summary.serverless_mode, true);
    assert.equal(summary.razorpay_configured, false);
    assert.equal(summary.charitable_tax_deductible, false);
    assert.deepEqual(summary.presets, [49, 99, 199, 499, 999]);

    const orderRes = await fn.handler({
      httpMethod: "POST",
      path: "/.netlify/functions/creator-support-api/create-order",
      body: JSON.stringify({ amount: 199 }),
    });
    assert.equal(orderRes.statusCode, 503);
    const orderBody = JSON.parse(orderRes.body);
    assert.equal(orderBody.serverless_mode, true);
    assert.match(orderBody.detail, /RAZORPAY_KEY_ID/);
  } finally {
    if (prevBackend !== undefined) process.env.LUMINIX_BACKEND_URL = prevBackend;
    if (prevKey !== undefined) process.env.RAZORPAY_KEY_ID = prevKey;
    if (prevSecret !== undefined) process.env.RAZORPAY_KEY_SECRET = prevSecret;
  }
});
