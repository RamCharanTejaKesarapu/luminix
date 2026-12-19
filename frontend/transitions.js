/**
 * Luminix Unified Transition & Motion System
 * Centralizes timing, easing curves, Chaos Loading Overlay orchestration,
 * Auth/Logout transitions, Payment checkout transitions, Page transitions,
 * Success animations, and prefers-reduced-motion accessibility.
 */
(function () {
  "use strict";

  const TIMING = {
    fastMs: 180,
    pageMs: 280,
    logoutMs: 750,
    authMinMs: 5500,
    authMaxMs: 10000,
    reducedMs: 40,
  };

  const EASING = {
    editorial: "cubic-bezier(0.16, 1, 0.3, 1)",
    standard: "cubic-bezier(0.22, 0.61, 0.36, 1)",
  };

  function prefersReducedMotion() {
    try {
      return Boolean(
        window.matchMedia &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    } catch (_) {
      return false;
    }
  }

  function _escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function _ensureToastContainer() {
    let container = document.getElementById("toast-container");
    if (!container && document.body && typeof document.createElement === "function") {
      container = document.createElement("div");
      container.id = "toast-container";
      container.className = "toast-container";
      if (typeof container.setAttribute === "function") {
        container.setAttribute("aria-live", "polite");
        container.setAttribute("aria-atomic", "true");
      }
      document.body.appendChild(container);
    }
    return container;
  }

  function _sharedShowToast(message, type = "info", title = "") {
    const container = _ensureToastContainer();
    if (!container || typeof document.createElement !== "function") return;
    const icons = { error: "⚠️", success: "✓", warning: "⚡", info: "ℹ️" };
    const defaultTitles = { error: "System Notice", success: "Verified", warning: "Attention", info: "Telemetry" };
    const safeType = icons[type] ? type : "info";
    const toast = document.createElement("div");
    toast.className = `toast-item toast-${safeType}`;
    if (typeof toast.setAttribute === "function") {
      toast.setAttribute("role", safeType === "error" ? "alert" : "status");
    }
    toast.innerHTML = `
      <span class="toast-icon" aria-hidden="true">${icons[safeType]}</span>
      <div class="toast-content">
        <div class="toast-title">${_escapeHtml(title || defaultTitles[safeType])}</div>
        <div class="toast-message">${_escapeHtml(message)}</div>
      </div>
      <button type="button" class="toast-close" aria-label="Dismiss notification">&times;</button>
    `;
    const closeBtn = typeof toast.querySelector === "function" ? toast.querySelector(".toast-close") : null;
    const dismiss = () => {
      toast.classList.add("toast-hiding");
      setTimeout(() => toast.remove?.(), 260);
    };
    if (closeBtn && typeof closeBtn.addEventListener === "function") {
      closeBtn.addEventListener("click", dismiss);
    }
    container.appendChild(toast);
    while (container.children && container.children.length > 4) {
      container.children[0]?.remove?.();
    }
    setTimeout(dismiss, safeType === "error" ? 6500 : 4200);
  }

  if (typeof window.showToast !== "function") window.showToast = _sharedShowToast;
  if (typeof window.showError !== "function") window.showError = (msg, title = "Error") => window.showToast(msg, "error", title);
  if (typeof window.showSuccess !== "function") window.showSuccess = (msg, title = "Success") => window.showToast(msg, "success", title);
  if (typeof window.showWarning !== "function") window.showWarning = (msg, title = "Warning") => window.showToast(msg, "warning", title);
  if (typeof window.showInfo !== "function") window.showInfo = (msg, title = "Info") => window.showToast(msg, "info", title);

  const LuminixModal = {
    _stack: [],
    open(el, onClose) {
      if (!el) return;
      const opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      el.classList?.remove("hidden");
      el.classList?.add("active");
      if (typeof el.setAttribute === "function") {
        el.setAttribute("aria-hidden", "false");
        if (!el.getAttribute("role")) el.setAttribute("role", "dialog");
        el.setAttribute("aria-modal", "true");
      }
      this._stack = this._stack.filter((entry) => entry.el !== el);
      this._stack.push({ el, opener, onClose });
      setTimeout(() => {
        try {
          const focusTarget = el.querySelector?.("button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])");
          focusTarget?.focus?.();
        } catch (_) {}
      }, 20);
    },
    close(el) {
      if (!el) return;
      el.classList?.remove("active");
      el.classList?.add("hidden");
      if (typeof el.setAttribute === "function") {
        el.setAttribute("aria-hidden", "true");
      }
      const idx = this._stack.findIndex((entry) => entry.el === el);
      const entry = idx >= 0 ? this._stack.splice(idx, 1)[0] : null;
      try {
        entry?.opener?.focus?.();
      } catch (_) {}
    },
    escapeTop() {
      const top = this._stack[this._stack.length - 1];
      if (!top) return false;
      if (typeof top.onClose === "function") {
        top.onClose();
      } else {
        this.close(top.el);
      }
      return true;
    },
  };

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && LuminixModal._stack.length > 0) {
        LuminixModal.escapeTop();
      }
    });
  }

  function _ensureOverlay() {
    let loader = document.getElementById("luminix-task-loader-container");
    if (!loader) {
      loader = document.createElement("div");
      loader.id = "luminix-task-loader-container";
      loader.className = "chaos-loader-overlay";
      if (typeof loader.setAttribute === "function") {
        loader.setAttribute("role", "status");
        loader.setAttribute("aria-live", "polite");
      }
      loader.innerHTML = `
        <div class="chaos-bg-wrapper">
          <div class="chaos-bg-image"></div>
          <div class="chaos-bg-scanlines"></div>
          <div class="chaos-bg-vignette"></div>
        </div>
        <div class="chaos-hud-overlay">
          <div class="chaos-hud-card">
            <div class="chaos-terminal-header">
              <div class="chaos-header-left">
                <span class="chaos-pulse-indicator"></span>
                <span id="lum-task-terminal-label">LUMINIX // CREATOR SUPPORT GATEWAY</span>
              </div>
              <span id="lum-task-status-badge" class="chaos-status-badge">RAZORPAY SECURE</span>
            </div>
            <div class="chaos-art-banner">
              <img src="/assets/chaos_shh_banner.jpg" alt="Chaos Loading" onerror="this.parentElement.style.display='none'">
            </div>
            <h2 id="lum-task-title-text" class="chaos-title-glitch">INITIALIZING ORDER</h2>
            <div class="chaos-progress-wrapper">
              <div class="chaos-progress-border">
                <div id="lum-task-progress-fill" class="chaos-progress-bar"></div>
              </div>
              <div class="flex items-center justify-between mt-1.5 font-mono text-[11px] text-[var(--bone-dim)]">
                <span id="lum-task-progress-bytes">0 KB / 1840 KB</span>
                <span id="lum-task-progress-pct" class="text-[var(--vermilion)] font-bold">0%</span>
              </div>
            </div>
            <div id="lum-task-wait-text" class="chaos-wait-text">
              PLEASE WAIT<span class="chaos-dots">...</span>
            </div>
            <div class="chaos-telemetry-box">
              <div id="lum-task-telemetry-text" class="chaos-telemetry-line">
                <span class="code">&gt; [01/06]</span> INITIALIZING ENCRYPTED CLOUD HANDSHAKE...
              </div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(loader);
    }
    return loader;
  }

  let activeInterval = null;
  let hideTimer = null;
  const state = {
    isTransitioning: false,
    mode: "idle",
  };

  function _setHudMeta({ terminalLabel, badgeText, titleText, accentMode = "vermilion" }) {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    const loader = _ensureOverlay();
    const tLabel = loader.querySelector("#lum-task-terminal-label");
    const badge = loader.querySelector("#lum-task-status-badge");
    const title = loader.querySelector("#lum-task-title-text");
    if (tLabel && terminalLabel) tLabel.textContent = terminalLabel;
    if (badge && badgeText) badge.textContent = badgeText;
    if (title && titleText) title.textContent = titleText;
    loader.dataset.accentMode = accentMode;
    return loader;
  }

  function _setProgress(pct, subText, telemetryHtml) {
    const loader = _ensureOverlay();
    const fill = loader.querySelector("#lum-task-progress-fill");
    const pctEl = loader.querySelector("#lum-task-progress-pct");
    const bytesEl = loader.querySelector("#lum-task-progress-bytes");
    const tele = loader.querySelector("#lum-task-telemetry-text");
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    if (fill) fill.style.width = `${clamped}%`;
    if (pctEl) pctEl.textContent = `${clamped}%`;
    if (bytesEl && subText !== undefined) bytesEl.textContent = subText;
    if (tele && telemetryHtml !== undefined) tele.innerHTML = telemetryHtml;
  }

  function _hideOverlay(callback) {
    if (activeInterval) {
      clearInterval(activeInterval);
      activeInterval = null;
    }
    const loader = document.getElementById("luminix-task-loader-container");
    if (loader) {
      loader.classList.remove("active");
    }
    state.isTransitioning = false;
    state.mode = "idle";
    if (hideTimer) clearTimeout(hideTimer);
    const settleDelay = prefersReducedMotion() ? 20 : 280;
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (typeof callback === "function") callback();
    }, settleDelay);
  }

  const LuminixLoadingOverlay = {
    showChaosAuth(onComplete) {
      if (activeInterval) {
        clearInterval(activeInterval);
        activeInterval = null;
      }
      state.isTransitioning = true;
      state.mode = "auth";

      const loader = _setHudMeta({
        terminalLabel: "LUMINIX // CLOUD DATA TRANSFER",
        badgeText: "QUANTUM SYNC",
        titleText: "CHAOS LOADING",
        accentMode: "vermilion",
      });
      _setProgress(
        0,
        "0 KB / 1840 KB",
        '<span class="code">&gt; [01/06]</span> INITIALIZING ENCRYPTED CLOUD HANDSHAKE...'
      );

      requestAnimationFrame(() => loader.classList.add("active"));

      if (prefersReducedMotion()) {
        Promise.allSettled([
          window.luminixAuth?.fetchMe?.(),
          fetch("/v1/yoga/poses").catch(() => null),
          fetch("/v1/gym/categories").catch(() => null),
        ]).finally(() => {
          _setProgress(
            100,
            "1840 KB / 1840 KB",
            '<span class="code" style="color:#00ff88">&gt; [STATUS: 200 OK]</span> ACCESS GRANTED.'
          );
          _hideOverlay(onComplete);
        });
        return;
      }

      const startTime = Date.now();
      const minDuration = TIMING.authMinMs;
      const maxDuration = TIMING.authMaxMs;
      const targetBaseDuration = 6800 + Math.floor(Math.random() * 1800);
      const totalBytes = 1840;
      let cloudSyncDone = false;
      let cloudUserInfo = null;

      (async () => {
        try {
          cloudUserInfo = await window.luminixAuth?.fetchMe();
        } catch (_) {}
        try {
          await Promise.all([
            fetch("/v1/yoga/poses").catch(() => null),
            fetch("/v1/gym/categories").catch(() => null),
            fetch("/v1/auth/firewall/status").catch(() => null),
          ]);
        } catch (_) {}
        cloudSyncDone = true;
      })();

      const telemetrySteps = [
        { pct: 12, text: '<span class="code">&gt; [01/06]</span> ESTABLISHING QUANTUM CLOUD HANDSHAKE...' },
        { pct: 28, text: '<span class="code">&gt; [02/06]</span> AUTHENTICATING ACCESS TOKEN &amp; FIREWALL PASS...' },
        { pct: 48, text: () => `<span class="code">&gt; [03/06]</span> FETCHING CLOUD USER VAULT: ${cloudUserInfo?.name || "AUTHENTICATED"}...` },
        { pct: 68, text: '<span class="code">&gt; [04/06]</span> STREAMING POSE ENGINE &amp; GYM WORKOUT CATALOG...' },
        { pct: 86, text: '<span class="code">&gt; [05/06]</span> VERIFYING HEAVENLY RESTRICTION CRYPTO INTEGRITY...' },
        { pct: 95, text: '<span class="code">&gt; [06/06]</span> DECRYPTING LUMINIX RUNTIME INTERFACE &amp; CACHE...' },
        { pct: 100, text: '<span class="code" style="color:#00ff88">&gt; [STATUS: 200 OK]</span> CLOUD DATA TRANSFER COMPLETE. ACCESS GRANTED.' },
      ];

      let currentStepIdx = 0;
      let finished = false;

      activeInterval = setInterval(() => {
        if (finished) return;
        const elapsed = Date.now() - startTime;
        let currentProgress = 0;
        if (elapsed < targetBaseDuration) {
          currentProgress = Math.min(92, Math.floor((elapsed / targetBaseDuration) * 92));
        } else if (!cloudSyncDone && elapsed < maxDuration) {
          const overflowRatio = (elapsed - targetBaseDuration) / (maxDuration - targetBaseDuration);
          currentProgress = Math.min(97, 92 + Math.floor(overflowRatio * 5));
        } else {
          currentProgress = 100;
        }
        if (elapsed < minDuration && currentProgress >= 100) {
          currentProgress = 94;
        }
        const currentBytes = Math.floor((currentProgress / 100) * totalBytes);
        while (currentStepIdx < telemetrySteps.length && currentProgress >= telemetrySteps[currentStepIdx].pct) {
          const stepText =
            typeof telemetrySteps[currentStepIdx].text === "function"
              ? telemetrySteps[currentStepIdx].text()
              : telemetrySteps[currentStepIdx].text;
          _setProgress(currentProgress, `${currentBytes} KB / ${totalBytes} KB`, stepText);
          currentStepIdx++;
        }
        _setProgress(currentProgress, `${currentBytes} KB / ${totalBytes} KB`);

        if (currentProgress >= 100 && elapsed >= minDuration) {
          finished = true;
          clearInterval(activeInterval);
          activeInterval = null;
          setTimeout(() => _hideOverlay(onComplete), 550);
        }
      }, 60);
    },

    showTaskOverlay({ terminalLabel, badgeText, titleText, initialTelemetry, accentMode = "payment" }) {
      if (activeInterval) {
        clearInterval(activeInterval);
        activeInterval = null;
      }
      state.isTransitioning = true;
      state.mode = accentMode;
      const loader = _setHudMeta({ terminalLabel, badgeText, titleText, accentMode });
      _setProgress(18, "ENCRYPTED CHANNEL READY", initialTelemetry);
      requestAnimationFrame(() => loader.classList.add("active"));
    },

    updateTaskOverlay(pct, statusLabel, telemetryHtml) {
      _setProgress(pct, statusLabel, telemetryHtml);
    },

    hide(onDone) {
      _hideOverlay(onDone);
    },
  };

  const PageTransition = {
    applyToContainer(el) {
      if (!el) return;
      if (prefersReducedMotion()) {
        el.style.opacity = "1";
        return;
      }
      el.classList.remove("luminix-page-enter");
      void el.offsetWidth;
      el.classList.add("luminix-page-enter");
    },
  };

  const AuthTransition = {
    runLoginOrRegisterSuccess(onReady) {
      if (typeof window.showChaosLoading === "function") {
        return window.showChaosLoading(onReady);
      }
      return LuminixLoadingOverlay.showChaosAuth(onReady);
    },
  };

  const LogoutTransition = {
    _inFlight: false,
    async run(logoutFn) {
      if (this._inFlight) return false;
      this._inFlight = true;
      try {
        await logoutFn();
        return true;
      } catch (err) {
        window.showError?.(err?.message || "Logout could not be completed. Session preserved.");
        return false;
      } finally {
        this._inFlight = false;
      }
    },
  };

  const PaymentTransition = {
    beginCheckout(amountLabel) {
      LuminixLoadingOverlay.showTaskOverlay({
        terminalLabel: "LUMINIX // CREATOR SUPPORT GATEWAY",
        badgeText: "RAZORPAY SECURE",
        titleText: "INITIALIZING ORDER",
        initialTelemetry: `<span class="code">&gt; [01/03]</span> CREATING SERVER-SIGNED ORDER (${amountLabel})...`,
        accentMode: "payment",
      });
    },
    updateStep(pct, statusLabel, telemetryText) {
      LuminixLoadingOverlay.updateTaskOverlay(pct, statusLabel, `<span class="code">&gt;</span> ${telemetryText}`);
    },
    finish(callback) {
      LuminixLoadingOverlay.hide(callback);
    },
  };

  const SuccessAnimation = {
    renderSparksMarkup(count = 14) {
      if (prefersReducedMotion()) return "";
      const items = [];
      for (let i = 0; i < count; i++) {
        const angle = Math.round((360 / count) * i);
        const dist = 36 + (i % 3) * 14;
        const delay = (i * 0.03).toFixed(2);
        const color = i % 2 === 0 ? "#c9a24a" : "#00D9FF";
        items.push(
          `<span class="lum-spark" style="--spark-angle:${angle}deg; --spark-dist:${dist}px; --spark-delay:${delay}s; background:${color};"></span>`
        );
      }
      return `<div class="lum-spark-burst" aria-hidden="true">${items.join("")}</div>`;
    },
  };

  window.LuminixUI = {
    escapeHtml: _escapeHtml,
    showToast: _sharedShowToast,
    Modal: LuminixModal,
  };
  window.LuminixModal = LuminixModal;
  window.LuminixTransitionProvider = {
    TIMING,
    EASING,
    prefersReducedMotion,
    getState: () => ({ ...state }),
  };
  window.LuminixLoadingOverlay = LuminixLoadingOverlay;
  window.PageTransition = PageTransition;
  window.AuthTransition = AuthTransition;
  window.LogoutTransition = LogoutTransition;
  window.PaymentTransition = PaymentTransition;
  window.SuccessAnimation = SuccessAnimation;
})();
