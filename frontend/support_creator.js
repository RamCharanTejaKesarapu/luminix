/**
 * Luminix Creator Support & Razorpay Payment Module
 * Implements /support-creator, /support-history, and Protected Creator Admin view.
 */
(function () {
  "use strict";

  const state = {
    selectedAmount: 199,
    isCustom: false,
    currency: "INR",
    minAmount: 10,
    maxAmount: 50000,
    presets: [49, 99, 199, 499, 999],
    name: "",
    email: "",
    message: "",
    anonymous: false,
    isSubmitting: false,
    lastOrderId: null,
    idempotencyKey: null,
    summaryData: null,
    historyStatus: "all",
    historyPage: 1,
  };

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    const el = document.createElement("span");
    el.textContent = String(str);
    return el.innerHTML;
  }

  function getApiBase() {
    try {
      const saved = localStorage.getItem("luminix_api_base_url") || "";
      return saved.trim().replace(/\/+$/, "");
    } catch (_) {
      return "";
    }
  }

  function apiUrl(path) {
    if (/^https?:\/\//i.test(path)) return path;
    const b = getApiBase();
    return b ? `${b}${path}` : path;
  }

  function authHeaders() {
    const headers = { "Content-Type": "application/json" };
    if (window.luminixAuth && typeof window.luminixAuth.authHeaders === "function") {
      Object.assign(headers, window.luminixAuth.authHeaders());
    }
    return headers;
  }

  function loadRazorpayScript() {
    if (typeof window.Razorpay === "function") {
      return Promise.resolve(true);
    }
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src*="checkout.razorpay.com/v1/checkout.js"]');
      if (existing) {
        existing.addEventListener("load", () => resolve(true));
        existing.addEventListener("error", () => reject(new Error("Failed to load Razorpay Checkout SDK")));
        return;
      }
      const sc = document.createElement("script");
      sc.src = "https://checkout.razorpay.com/v1/checkout.js";
      sc.async = true;
      sc.onload = () => resolve(true);
      sc.onerror = () => reject(new Error("Failed to load Razorpay Checkout SDK"));
      document.head.appendChild(sc);
    });
  }

  function statusBadge(status) {
    const map = {
      captured: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
      refunded: "bg-amber-500/20 text-amber-300 border-amber-500/40",
      partially_refunded: "bg-amber-500/20 text-amber-300 border-amber-500/40",
      created: "bg-sky-500/20 text-sky-300 border-sky-500/40",
      pending: "bg-sky-500/20 text-sky-300 border-sky-500/40",
      authorized: "bg-sky-500/20 text-sky-300 border-sky-500/40",
      failed: "bg-red-500/20 text-red-300 border-red-500/40",
      cancelled: "bg-zinc-500/20 text-zinc-300 border-zinc-500/40",
    };
    const cls = map[status] || "bg-zinc-500/20 text-zinc-300 border-zinc-500/40";
    return `<span class="inline-block px-2 py-0.5 rounded border text-[10px] font-mono uppercase ${cls}">${escapeHtml(status || "unknown")}</span>`;
  }

  function validateAmount(val) {
    const num = Number(val);
    if (!Number.isFinite(num) || num <= 0) {
      return `Please enter a positive contribution amount in ${state.currency}.`;
    }
    if (num < state.minAmount || num > state.maxAmount) {
      return `Amount must be between ₹${state.minAmount} and ₹${state.maxAmount.toLocaleString("en-IN")}.`;
    }
    return null;
  }

  function newIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return "idem_" + window.crypto.randomUUID();
    }
    return "idem_" + Date.now() + "_" + Math.random().toString(36).slice(2, 10);
  }

  function openPrintableReceipt(donation) {
    if (!donation || !donation.receipt_number) return;
    const win = window.open("", "_blank", "width=640,height=720");
    if (!win) {
      window.print();
      return;
    }
    win.document.write(`
      <!doctype html>
      <html>
      <head>
        <title>Luminix Donation Receipt — ${escapeHtml(donation.receipt_number)}</title>
        <style>
          body { font-family: system-ui, -apple-system, sans-serif; padding: 32px; color: #111827; max-width: 560px; margin: 0 auto; }
          h1 { font-size: 20px; margin-bottom: 4px; }
          .meta { color: #6b7280; font-size: 12px; margin-bottom: 24px; }
          .box { border: 1px solid #d1d5db; border-radius: 8px; padding: 18px; margin-bottom: 18px; }
          .row { display: flex; justify-content: space-between; margin: 8px 0; font-size: 14px; }
          .label { color: #4b5563; }
          .note { font-size: 11px; color: #6b7280; line-height: 1.5; border-top: 1px solid #e5e7eb; padding-top: 12px; }
        </style>
      </head>
      <body>
        <h1>Luminix Donation Receipt</h1>
        <div class="meta">Receipt No: ${escapeHtml(donation.receipt_number)} &bull; Issued: ${escapeHtml(donation.verified_at || donation.created_at || "")}</div>
        <div class="box">
          <div class="row"><span class="label">Donor</span><strong>${escapeHtml(donation.display_name || "Donor")}</strong></div>
          <div class="row"><span class="label">Amount Donated</span><strong>₹${escapeHtml(Number(donation.amount).toFixed(2))} ${escapeHtml(donation.currency || "INR")}</strong></div>
          <div class="row"><span class="label">Payment Provider</span><span>${escapeHtml(donation.payment_provider || "razorpay")}</span></div>
          <div class="row"><span class="label">Payment Reference</span><span>${escapeHtml(donation.razorpay_payment_id || donation.donation_id)}</span></div>
          <div class="row"><span class="label">Order Reference</span><span>${escapeHtml(donation.razorpay_order_id || "--")}</span></div>
          <div class="row"><span class="label">Status</span><strong>${escapeHtml((donation.payment_status || "").toUpperCase())}</strong></div>
        </div>
        <p class="note">
          Voluntary creator contribution supporting independent software development of Luminix by Luno (@LUNO895).
          This receipt acknowledges payment completion only and is not a tax-deductible charitable receipt.
        </p>
        <script>window.print();<\/script>
      </body>
      </html>
    `);
    win.document.close();
  }

  async function pollUncertainStatus(orderId, targetEl) {
    if (targetEl) {
      targetEl.innerHTML = `
        <div class="p-4 rounded-xl border border-sky-500/40 bg-sky-500/10 text-xs font-mono text-sky-200">
          Checking payment status with Luminix backend for order <code>${escapeHtml(orderId)}</code>...
        </div>
      `;
    }
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const res = await fetch(apiUrl(`/api/creator-support/payment-status/${encodeURIComponent(orderId)}`), {
          headers: authHeaders(),
          credentials: "include",
        });
        if (res.ok) {
          const data = await res.json();
          const don = data.donation;
          if (don && don.payment_status === "captured") {
            return { settled: "captured", donation: don };
          }
          if (don && (don.payment_status === "failed" || don.payment_status === "cancelled")) {
            return { settled: don.payment_status, donation: don };
          }
        }
      } catch (_) {}
    }
    return { settled: "uncertain", donation: null };
  }

  async function renderSupportPage(container, options = {}) {
    if (!container) return;
    const embedded = Boolean(options && options.embedded);
    document.querySelectorAll("#view-support-creator").forEach((el) => {
      if (!container.contains(el)) el.remove();
    });
    const authUser = window.luminixAuth?.getUser?.();
    if (!state.name && authUser?.name && !state.anonymous) state.name = authUser.name;
    if (!state.email && authUser?.email && !state.anonymous) state.email = authUser.email;

    let summaryError = false;
    try {
      const res = await fetch(apiUrl("/api/creator-support/public-summary"), { credentials: "include" });
      if (res.ok) {
        const sum = await res.json();
        state.summaryData = sum;
        if (Array.isArray(sum.presets) && sum.presets.length) state.presets = sum.presets;
        if (typeof sum.min_amount === "number") state.minAmount = sum.min_amount;
        if (typeof sum.max_amount === "number") state.maxAmount = sum.max_amount;
        if (sum.currency) state.currency = sum.currency;
      } else {
        summaryError = true;
      }
    } catch (_) {
      summaryError = true;
    }

    const summary = state.summaryData || {
      razorpay_configured: false,
      mode: summaryError ? "offline" : "test",
      total_verified_contributions: 0,
      total_verified_amount: 0,
      disclosure:
        "Voluntary creator support contributions are not tax-deductible charitable donations. No extra platform convenience fee added.",
    };

    const sparksHtml = (window.LuminixTransitionProvider?.prefersReducedMotion?.()
      ? ""
      : `<div class="support-hero-sparks" aria-hidden="true">
           <span style="top:18%;left:14%;background:#c9a24a;animation-delay:0.1s"></span>
           <span style="top:72%;left:22%;background:#00D9FF;animation-delay:1.1s"></span>
           <span style="top:32%;left:82%;background:#c9a24a;animation-delay:0.6s"></span>
           <span style="top:66%;left:74%;background:#00D9FF;animation-delay:1.9s"></span>
           <span style="top:24%;left:54%;background:#ff5a3c;animation-delay:1.4s"></span>
         </div>`);

    container.innerHTML = `
      <div id="view-support-creator" class="${embedded ? "space-y-4 pb-4" : "max-w-5xl mx-auto space-y-6 pb-12"}">
        <!-- SECTION A: HERO -->
        <section class="support-hero-card ${embedded ? "p-4 md:p-5" : "p-6 md:p-8"}">
          ${sparksHtml}
          <div class="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div class="flex items-start gap-4">
              <img src="/assets/dashboard/luno-admin-avatar.jpg" alt="Luno — Luminix Creator" class="${embedded ? "w-12 h-12" : "w-16 h-16"} rounded-xl object-cover border-2 border-[var(--gold)] shadow-[0_0_20px_rgba(201,162,74,0.3)] shrink-0" style="object-position:center 45%;" />
              <div>
                <div class="text-[11px] font-mono uppercase tracking-[0.22em] text-[var(--gold)]">DONATE TO CREATOR // RAZORPAY</div>
                <h1 class="font-display ${embedded ? "text-2xl" : "text-3xl md:text-4xl"} font-extrabold text-[var(--bone)] mt-1">Donate to Creator</h1>
                <p class="text-sm text-[var(--text-secondary)] mt-1.5 max-w-2xl">Luminix is independent and open. Voluntary donations directly support compute, infrastructure, and ongoing development by Luno.</p>
                <div class="flex flex-wrap items-center gap-3 mt-2.5 text-[11px] font-mono text-[var(--bone-dim)]">
                  <span>Mode: <strong class="text-[var(--cyan-primary)]">${escapeHtml((summary.mode || "test").toUpperCase())}</strong></span>
                  <span>&bull;</span>
                  <span>Verified Donors: <strong>${escapeHtml(summary.total_verified_contributions || 0)}</strong></span>
                  <span>&bull;</span>
                  <span>Gateway: <strong>${summary.razorpay_configured ? "Razorpay Connected" : "Awaiting Credentials"}</strong></span>
                </div>
              </div>
            </div>
            <div class="flex flex-wrap gap-2 shrink-0">
              ${embedded ? `<button type="button" onclick="window.closeCreatorModal?.(); nav('support-creator')" class="btn-editorial-secondary text-xs py-2 px-3">Open Full Page &rarr;</button>` : ""}
              <button type="button" onclick="window.closeCreatorModal?.(); nav('support-history')" class="btn-editorial-secondary text-xs py-2 px-3">Donation History &rarr;</button>
              ${!embedded ? `<button type="button" onclick="nav('dashboard')" class="btn-editorial-secondary text-xs py-2 px-3">Back to Sanctuary</button>` : ""}
            </div>
          </div>
        </section>

        ${summaryError ? `
          <div role="alert" class="p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-xs font-mono text-red-300">
            <strong>GATEWAY OFFLINE / UNREACHABLE:</strong> Could not reach creator support summary endpoint. Checkout availability cannot be verified until the backend responds.
          </div>
        ` : (!summary.razorpay_configured ? `
          <div class="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs font-mono text-amber-200">
            <strong>MERCHANT CREDENTIALS PENDING:</strong> Live/Test Razorpay Checkout requires <code>RAZORPAY_KEY_ID</code>, <code>RAZORPAY_KEY_SECRET</code>, and <code>RAZORPAY_WEBHOOK_SECRET</code> in your backend <code>.env</code> / host settings (plus completed Razorpay account KYC for live INR settlement).
          </div>
        ` : "")}

        <div id="support-state-container">
          <div class="grid grid-cols-1 ${embedded ? "gap-4" : "lg:grid-cols-12 gap-6"}">
            <!-- LEFT: AMOUNT + MESSAGE -->
            <div class="${embedded ? "" : "lg:col-span-7"} space-y-5">
              <!-- SECTION B: AMOUNT SELECTION -->
              <section class="glass-card ${embedded ? "p-4" : "p-6"}">
                <div class="flex items-center justify-between mb-3">
                  <h2 class="font-mono text-xs uppercase tracking-widest text-[var(--gold)]">01 // SELECT DONATION AMOUNT (INR)</h2>
                  <span class="font-mono text-[11px] text-[var(--text-dim)]">Min ₹${escapeHtml(state.minAmount)} &bull; Max ₹${escapeHtml(state.maxAmount.toLocaleString("en-IN"))}</span>
                </div>
                <div class="grid grid-cols-3 sm:grid-cols-6 gap-2.5" id="support-presets-grid">
                  ${state.presets
                    .map(
                      (amt) => `
                    <button type="button" data-preset="${amt}" class="support-amount-card ${!state.isCustom && Number(state.selectedAmount) === amt ? "selected" : ""}">
                      <div class="font-mono text-base font-bold text-[var(--bone)]">₹${amt}</div>
                      <div class="text-[10px] font-mono text-[var(--text-dim)] mt-0.5">INR</div>
                    </button>`
                    )
                    .join("")}
                  <button type="button" id="support-custom-toggle" class="support-amount-card ${state.isCustom ? "selected" : ""}">
                    <div class="font-mono text-sm font-bold text-[var(--cyan-primary)]">Custom</div>
                    <div class="text-[10px] font-mono text-[var(--text-dim)] mt-0.5">Any ₹</div>
                  </button>
                </div>

                <div class="mt-4">
                  <label for="support-custom-amount" class="block font-mono text-[11px] text-[var(--text-dim)] mb-1">Custom Donation Amount (₹ INR)</label>
                  <input id="support-custom-amount" type="number" min="${state.minAmount}" max="${state.maxAmount}" step="1" value="${escapeHtml(state.selectedAmount)}" class="form-input-editorial font-mono" />
                  <div id="support-amount-error" class="text-xs font-mono text-red-400 mt-1.5 hidden"></div>
                </div>
              </section>

              <!-- SECTION C: PERSONAL MESSAGE -->
              <section class="glass-card ${embedded ? "p-4" : "p-6"} space-y-4">
                <div class="flex items-center justify-between">
                  <h2 class="font-mono text-xs uppercase tracking-widest text-[var(--cyan-primary)]">02 // OPTIONAL DONOR DETAILS</h2>
                  <label class="inline-flex items-center gap-2 text-xs font-mono cursor-pointer select-none">
                    <input id="support-anonymous-check" type="checkbox" ${state.anonymous ? "checked" : ""} class="accent-[var(--gold)]" />
                    <span>Donate Anonymously</span>
                  </label>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label for="support-name" class="block font-mono text-[10px] text-[var(--text-dim)] mb-1">DISPLAY NAME (OPTIONAL)</label>
                    <input id="support-name" type="text" maxlength="100" value="${escapeHtml(state.anonymous ? "" : state.name)}" ${state.anonymous ? "disabled" : ""} placeholder="${state.anonymous ? "Anonymous Donor" : "Your name or handle"}" class="form-input-editorial" />
                  </div>
                  <div>
                    <label for="support-email" class="block font-mono text-[10px] text-[var(--text-dim)] mb-1">RECEIPT EMAIL (OPTIONAL)</label>
                    <input id="support-email" type="email" maxlength="255" value="${escapeHtml(state.anonymous ? "" : state.email)}" ${state.anonymous ? "disabled" : ""} placeholder="you@example.com" class="form-input-editorial" />
                  </div>
                </div>
                <div>
                  <div class="flex justify-between font-mono text-[10px] text-[var(--text-dim)] mb-1">
                    <label for="support-message">MESSAGE FOR LUNO (OPTIONAL)</label>
                    <span id="support-msg-counter">${(state.message || "").length} / 500</span>
                  </div>
                  <textarea id="support-message" rows="${embedded ? "2" : "3"}" maxlength="500" placeholder="Share a note for creator Luno..." class="form-input-editorial">${escapeHtml(state.message)}</textarea>
                </div>
              </section>
            </div>

            <!-- RIGHT: PAYMENT SUMMARY & CTA -->
            <div class="${embedded ? "" : "lg:col-span-5"}">
              <!-- SECTION D & E: SUMMARY + SUBMIT -->
              <section class="glass-card ${embedded ? "p-4" : "p-6 sticky top-24"} space-y-4 border border-[rgba(201,162,74,0.3)]">
                <h2 class="font-mono text-xs uppercase tracking-widest text-[var(--gold)]">03 // DONATION SUMMARY</h2>
                <div class="space-y-2.5 text-xs font-mono border-b border-[var(--border-subtle)] pb-4">
                  <div class="flex justify-between"><span class="text-[var(--text-dim)]">Selected Donation</span><strong id="summary-amt-display">₹${escapeHtml(Number(state.selectedAmount).toFixed(2))}</strong></div>
                  <div class="flex justify-between"><span class="text-[var(--text-dim)]">Currency</span><span>INR</span></div>
                  <div class="flex justify-between"><span class="text-[var(--text-dim)]">Donor Identity</span><span id="summary-name-display">${escapeHtml(state.anonymous ? "Anonymous Donor" : state.name || "Luminix Donor")}</span></div>
                  <div class="flex justify-between"><span class="text-[var(--text-dim)]">Payment Provider</span><span>Razorpay (UPI / Card / NetBanking)</span></div>
                  <div class="flex justify-between"><span class="text-[var(--text-dim)]">Platform Convenience Fee</span><span class="text-emerald-400">₹0.00 (None)</span></div>
                </div>

                <div class="flex items-center justify-between font-mono">
                  <span class="text-xs uppercase text-[var(--bone-dim)]">Total Payable</span>
                  <strong id="summary-total-display" class="text-2xl text-[var(--gold)]">₹${escapeHtml(Number(state.selectedAmount).toFixed(2))}</strong>
                </div>

                <p class="text-[11px] font-mono text-[var(--text-dim)] leading-relaxed">
                  ${escapeHtml(summary.disclosure || "Voluntary creator donations are not tax-deductible charitable contributions. No extra platform convenience fee added.")}
                </p>

                <div id="support-feedback-banner"></div>

                <button id="support-submit-btn" type="button" class="btn-editorial-primary w-full py-3 text-sm font-mono uppercase tracking-wider">
                  Donate to Creator &rarr;
                </button>
              </section>
            </div>
          </div>
        </div>
      </div>
    `;

    const amountInput = document.getElementById("support-custom-amount");
    const amountError = document.getElementById("support-amount-error");
    const anonCheck = document.getElementById("support-anonymous-check");
    const nameInput = document.getElementById("support-name");
    const emailInput = document.getElementById("support-email");
    const msgInput = document.getElementById("support-message");
    const msgCounter = document.getElementById("support-msg-counter");
    const sumAmt = document.getElementById("summary-amt-display");
    const sumTotal = document.getElementById("summary-total-display");
    const sumName = document.getElementById("summary-name-display");
    const feedbackEl = document.getElementById("support-feedback-banner");
    const submitBtn = document.getElementById("support-submit-btn");

    function syncSummary() {
      const num = Number(state.selectedAmount);
      const disp = Number.isFinite(num) && num > 0 ? `₹${num.toFixed(2)}` : "--";
      if (sumAmt) sumAmt.textContent = disp;
      if (sumTotal) sumTotal.textContent = disp;
      if (sumName) {
        sumName.textContent = state.anonymous
          ? "Anonymous Donor"
          : (state.name || "").trim() || "Luminix Donor";
      }
      const err = validateAmount(state.selectedAmount);
      if (amountError) {
        if (err) {
          amountError.textContent = err;
          amountError.classList.remove("hidden");
        } else {
          amountError.classList.add("hidden");
        }
      }
    }

    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.isCustom = false;
        state.selectedAmount = Number(btn.dataset.preset);
        state.idempotencyKey = newIdempotencyKey();
        if (amountInput) amountInput.value = String(state.selectedAmount);
        document.querySelectorAll(".support-amount-card").forEach((c) => c.classList.remove("selected"));
        btn.classList.add("selected");
        syncSummary();
      });
    });

    document.getElementById("support-custom-toggle")?.addEventListener("click", (e) => {
      state.isCustom = true;
      document.querySelectorAll(".support-amount-card").forEach((c) => c.classList.remove("selected"));
      e.currentTarget.classList.add("selected");
      amountInput?.focus();
    });

    amountInput?.addEventListener("input", () => {
      state.isCustom = true;
      state.selectedAmount = amountInput.value === "" ? "" : amountInput.value;
      state.idempotencyKey = newIdempotencyKey();
      document.querySelectorAll(".support-amount-card").forEach((c) => c.classList.remove("selected"));
      document.getElementById("support-custom-toggle")?.classList.add("selected");
      syncSummary();
    });

    anonCheck?.addEventListener("change", () => {
      state.anonymous = anonCheck.checked;
      if (nameInput) {
        nameInput.disabled = state.anonymous;
        nameInput.placeholder = state.anonymous ? "Anonymous Donor" : "Your name or handle";
        if (state.anonymous) nameInput.value = "";
      }
      if (emailInput) {
        emailInput.disabled = state.anonymous;
        if (state.anonymous) emailInput.value = "";
      }
      syncSummary();
    });

    nameInput?.addEventListener("input", () => {
      state.name = nameInput.value;
      syncSummary();
    });
    emailInput?.addEventListener("input", () => {
      state.email = emailInput.value;
    });
    msgInput?.addEventListener("input", () => {
      state.message = msgInput.value;
      if (msgCounter) msgCounter.textContent = `${msgInput.value.length} / 500`;
    });

    async function handleCheckoutSubmit() {
      if (state.isSubmitting) return;
      const err = validateAmount(state.selectedAmount);
      if (err) {
        syncSummary();
        window.showError?.(err);
        return;
      }

      state.isSubmitting = true;
      submitBtn.disabled = true;
      const origHtml = submitBtn.innerHTML;
      submitBtn.innerHTML = `<span class="btn-spinner"></span> INITIALIZING ORDER...`;
      if (feedbackEl) feedbackEl.innerHTML = "";

      if (!state.idempotencyKey) state.idempotencyKey = newIdempotencyKey();
      window.PaymentTransition?.beginCheckout(`₹${Number(state.selectedAmount).toFixed(2)}`);

      try {
        const orderRes = await fetch(apiUrl("/api/creator-support/create-order"), {
          method: "POST",
          headers: {
            ...authHeaders(),
            "Idempotency-Key": state.idempotencyKey,
          },
          credentials: "include",
          body: JSON.stringify({
            amount: Number(state.selectedAmount),
            currency: state.currency,
            name: state.anonymous ? null : (state.name || "").trim() || null,
            email: state.anonymous ? null : (state.email || "").trim() || null,
            message: (state.message || "").trim() || null,
            anonymous: state.anonymous,
            idempotency_key: state.idempotencyKey,
          }),
        });

        const orderData = await orderRes.json().catch(() => ({}));
        if (!orderRes.ok) {
          throw new Error(orderData.detail || `Unable to create order (HTTP ${orderRes.status})`);
        }

        state.lastOrderId = orderData.order_id;
        window.PaymentTransition?.updateStep(55, "OPENING CHECKOUT", "Order verified. Launching Razorpay Checkout...");
        await loadRazorpayScript();
        window.PaymentTransition?.finish();

        const rzp = new window.Razorpay({
          key: orderData.key_id,
          amount: orderData.amount_paise,
          currency: orderData.currency,
          name: "Luminix — Donate to Creator",
          description: "Voluntary donation for Luminix creator Luno",
          order_id: orderData.order_id,
          prefill: {
            name: state.anonymous ? "Anonymous Donor" : state.name || "",
            email: state.anonymous ? "" : state.email || "",
          },
          theme: { color: "#c9a24a" },
          modal: {
            ondismiss: async () => {
              try {
                await fetch(apiUrl("/api/creator-support/payment-failed"), {
                  method: "POST",
                  headers: authHeaders(),
                  credentials: "include",
                  body: JSON.stringify({
                    order_id: orderData.order_id,
                    outcome: "cancelled",
                    reason: "Checkout closed by supporter",
                  }),
                });
              } catch (_) {}
              state.idempotencyKey = newIdempotencyKey();
              if (feedbackEl) {
                feedbackEl.innerHTML = `<div class="p-3 rounded border border-zinc-500/40 bg-zinc-500/10 text-xs font-mono text-zinc-200">Checkout dismissed — your selected amount (₹${escapeHtml(orderData.amount)}) has been preserved.</div>`;
              }
            },
          },
          handler: async (response) => {
            window.PaymentTransition?.beginCheckout(`₹${Number(orderData.amount).toFixed(2)}`);
            window.PaymentTransition?.updateStep(80, "VERIFYING SIGNATURE", "Verifying Razorpay cryptographic signature on server...");
            try {
              const vRes = await fetch(apiUrl("/api/creator-support/verify-payment"), {
                method: "POST",
                headers: authHeaders(),
                credentials: "include",
                body: JSON.stringify({
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                  expected_amount_paise: orderData.amount_paise,
                }),
              });
              const vData = await vRes.json().catch(() => ({}));
              window.PaymentTransition?.finish();
              if (!vRes.ok || !vData.verified) {
                throw new Error(vData.detail || "Signature verification failed.");
              }
              renderVerifiedSuccess(vData.donation);
            } catch (verifyErr) {
              window.PaymentTransition?.finish();
              const poll = await pollUncertainStatus(orderData.order_id, feedbackEl);
              if (poll.settled === "captured" && poll.donation) {
                renderVerifiedSuccess(poll.donation);
              } else {
                renderFailureState(
                  verifyErr.message || "Payment confirmation pending or failed.",
                  orderData.order_id
                );
              }
            }
          },
        });

        rzp.on("payment.failed", async (resp) => {
          const reason = resp?.error?.description || resp?.error?.reason || "Payment failed in checkout.";
          const pid = resp?.error?.metadata?.payment_id || null;
          try {
            await fetch(apiUrl("/api/creator-support/payment-failed"), {
              method: "POST",
              headers: authHeaders(),
              credentials: "include",
              body: JSON.stringify({
                order_id: orderData.order_id,
                outcome: "failed",
                reason,
                payment_id: pid,
              }),
            });
          } catch (_) {}
          state.idempotencyKey = newIdempotencyKey();
          renderFailureState(reason, orderData.order_id);
        });

        rzp.open();
      } catch (err2) {
        window.PaymentTransition?.finish();
        if (feedbackEl) {
          feedbackEl.innerHTML = `
            <div class="p-3 rounded border border-red-500/40 bg-red-500/10 text-xs font-mono text-red-300">
              <strong>Order Blocked:</strong> ${escapeHtml(err2.message || "Unable to initialize checkout.")}
            </div>
          `;
        }
        window.showError?.(err2.message || "Unable to start checkout.");
      } finally {
        state.isSubmitting = false;
        submitBtn.disabled = false;
        submitBtn.innerHTML = origHtml;
      }
    }

    function renderFailureState(reason, orderId) {
      if (!feedbackEl) return;
      feedbackEl.innerHTML = `
        <div class="p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-xs font-mono space-y-2">
          <div class="text-red-300 font-bold uppercase">Payment Could Not Be Completed</div>
          <div class="text-red-200">${escapeHtml(reason)}</div>
          <div class="text-[var(--text-dim)]">Support Reference: <code>${escapeHtml(orderId || "--")}</code></div>
          <button type="button" id="support-retry-btn" class="btn-editorial-secondary text-xs py-1.5 px-3 mt-1">Retry Payment &rarr;</button>
        </div>
      `;
      document.getElementById("support-retry-btn")?.addEventListener("click", handleCheckoutSubmit);
    }

    function renderVerifiedSuccess(donation) {
      const target = document.getElementById("support-state-container");
      if (!target || !donation) return;
      const sparks = window.SuccessAnimation?.renderSparksMarkup?.(14) || "";
      target.innerHTML = `
        <section class="glass-card p-8 text-center max-w-2xl mx-auto border border-emerald-500/40 luminix-page-enter">
          <div class="lum-success-emblem">
            ${sparks}
            <svg class="lum-success-svg" viewBox="0 0 64 64" aria-hidden="true">
              <circle class="lum-success-circle" cx="32" cy="32" r="28"></circle>
              <polyline class="lum-success-check" points="20 33 29 42 45 24"></polyline>
            </svg>
          </div>
          <div class="font-mono text-xs uppercase tracking-[0.2em] text-emerald-400">VERIFIED DONATION // SERVER SIGNED</div>
          <h2 class="font-display text-3xl font-bold text-[var(--bone)] mt-2">Thank You for Your Donation!</h2>
          <p class="text-sm text-[var(--text-secondary)] mt-2">Your donation has been cryptographically verified and recorded for creator Luno.</p>
          <div class="mt-6 p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs font-mono space-y-2 text-left">
            <div class="flex justify-between"><span class="text-[var(--text-dim)]">Amount Donated</span><strong class="text-[var(--gold)]">₹${escapeHtml(Number(donation.amount).toFixed(2))} ${escapeHtml(donation.currency || "INR")}</strong></div>
            <div class="flex justify-between"><span class="text-[var(--text-dim)]">Transaction Reference</span><span>${escapeHtml(donation.razorpay_payment_id || donation.donation_id)}</span></div>
            <div class="flex justify-between"><span class="text-[var(--text-dim)]">Receipt Number</span><span>${escapeHtml(donation.receipt_number || "--")}</span></div>
            <div class="flex justify-between"><span class="text-[var(--text-dim)]">Verified At</span><span>${escapeHtml(donation.verified_at || donation.created_at || "--")}</span></div>
          </div>
          <div class="flex flex-wrap justify-center gap-3 mt-6">
            ${donation.receipt_number ? `<button type="button" id="support-print-receipt-btn" class="btn-editorial-secondary text-xs py-2 px-4">Download / Print Receipt</button>` : ""}
            <button type="button" onclick="nav('support-history')" class="btn-editorial-secondary text-xs py-2 px-4">View History</button>
            <button type="button" onclick="nav('dashboard')" class="btn-editorial-primary text-xs py-2 px-5">Return to Luminix</button>
          </div>
        </section>
      `;
      document.getElementById("support-print-receipt-btn")?.addEventListener("click", () => {
        openPrintableReceipt(donation);
      });
    }

    submitBtn?.addEventListener("click", handleCheckoutSubmit);
  }

  async function renderHistoryPage(container) {
    if (!container) return;
    const isAuth = Boolean(window.luminixAuth?.isAuthenticated?.());
    container.innerHTML = `
      <div id="view-support-history" class="max-w-5xl mx-auto space-y-6 pb-12">
        <div class="glass-card p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div class="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--gold)]">PERSONAL LEDGER // AUTHENTICATED</div>
            <h1 class="font-display text-2xl font-bold text-[var(--bone)] mt-1">Donation History</h1>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" onclick="nav('support-creator')" class="btn-editorial-primary text-xs py-2 px-3">New Donation</button>
            <button type="button" onclick="nav('dashboard')" class="btn-editorial-secondary text-xs py-2 px-3">Sanctuary</button>
          </div>
        </div>
        <div id="support-history-body" class="glass-card p-6 text-xs font-mono"></div>
      </div>
    `;

    const bodyEl = document.getElementById("support-history-body");
    if (!isAuth) {
      bodyEl.innerHTML = `
        <div class="p-4 rounded border border-amber-500/40 bg-amber-500/10 text-amber-200">
          Please sign in to view your authenticated creator contribution history.
        </div>
      `;
      return;
    }

    async function loadPage() {
      const filters = ["all", "successful", "pending", "failed", "refunded"];
      bodyEl.innerHTML = `
        <div class="space-y-3" aria-busy="true" aria-label="Loading contribution history">
          <div class="lum-skeleton h-8 w-64"></div>
          <div class="lum-skeleton h-28 w-full"></div>
        </div>
      `;
      try {
        const res = await fetch(
          apiUrl(`/api/creator-support/my-donations?status=${encodeURIComponent(state.historyStatus)}&page=${state.historyPage}&page_size=10`),
          { headers: authHeaders(), credentials: "include" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const rows = data.donations || [];
        bodyEl.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div class="flex flex-wrap gap-2">
              ${filters
                .map(
                  (f) => `<button type="button" data-hist-filter="${f}" class="px-3 py-1 rounded border text-[11px] uppercase ${
                    state.historyStatus === f
                      ? "border-[var(--gold)] bg-[rgba(201,162,74,0.18)] text-[var(--gold)]"
                      : "border-[var(--border-subtle)] text-[var(--text-dim)]"
                  }">${f}</button>`
                )
                .join("")}
            </div>
            <span class="text-[var(--text-dim)]">Page ${data.page} of ${data.total_pages} (${data.total} total)</span>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border-subtle)] text-[var(--text-dim)]">
                  <th class="py-2 pr-3">Date</th>
                  <th class="py-2 pr-3">Amount</th>
                  <th class="py-2 pr-3">Status</th>
                  <th class="py-2 pr-3">Reference</th>
                  <th class="py-2">Receipt</th>
                </tr>
              </thead>
              <tbody>
                ${
                  rows.length
                    ? rows
                        .map(
                          (r) => `
                    <tr class="border-b border-[var(--border-subtle)]/50">
                      <td class="py-2 pr-3">${escapeHtml((r.created_at || "").slice(0, 19).replace("T", " "))}</td>
                      <td class="py-2 pr-3 font-bold">₹${escapeHtml(Number(r.amount).toFixed(2))} ${escapeHtml(r.currency)}</td>
                      <td class="py-2 pr-3">${statusBadge(r.payment_status)}</td>
                      <td class="py-2 pr-3">${escapeHtml(r.razorpay_payment_id || r.razorpay_order_id || r.donation_id)}</td>
                      <td class="py-2">${
                        r.receipt_number
                          ? `<button type="button" data-receipt-id="${escapeHtml(r.donation_id)}" class="underline text-[var(--cyan-primary)]">${escapeHtml(r.receipt_number)}</button>`
                          : `<span class="text-[var(--text-dim)]">Unavailable</span>`
                      }</td>
                    </tr>`
                        )
                        .join("")
                    : `<tr><td colspan="5" class="py-4 text-[var(--text-dim)]">No contributions recorded for this filter.</td></tr>`
                }
              </tbody>
            </table>
          </div>
          <div class="flex justify-between items-center mt-4">
            <button type="button" id="hist-prev-btn" ${data.page <= 1 ? "disabled" : ""} class="btn-editorial-secondary text-xs py-1 px-3">Previous</button>
            <button type="button" id="hist-next-btn" ${data.page >= data.total_pages ? "disabled" : ""} class="btn-editorial-secondary text-xs py-1 px-3">Next</button>
          </div>
        `;

        bodyEl.querySelectorAll("[data-hist-filter]").forEach((btn) => {
          btn.addEventListener("click", () => {
            state.historyStatus = btn.dataset.histFilter;
            state.historyPage = 1;
            loadPage();
          });
        });
        bodyEl.querySelectorAll("[data-receipt-id]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const match = rows.find((x) => x.donation_id === btn.dataset.receiptId);
            if (match) openPrintableReceipt(match);
          });
        });
        document.getElementById("hist-prev-btn")?.addEventListener("click", () => {
          if (state.historyPage > 1) {
            state.historyPage--;
            loadPage();
          }
        });
        document.getElementById("hist-next-btn")?.addEventListener("click", () => {
          state.historyPage++;
          loadPage();
        });
      } catch (err) {
        bodyEl.innerHTML = `<div class="p-3 rounded border border-amber-500/40 bg-amber-500/10 text-amber-200">Unable to load contribution history (${escapeHtml(err.message)}).</div>`;
      }
    }

    await loadPage();
  }

  async function renderAdminSupportSection(targetEl) {
    if (!targetEl) return;
    try {
      const res = await fetch(apiUrl("/api/creator-support/admin/overview"), {
        headers: authHeaders(),
        credentials: "include",
      });
      if (!res.ok) return;
      const d = await res.json();
      targetEl.innerHTML = `
        <h3 class="font-mono text-xs uppercase tracking-widest text-[var(--gold)] mb-3">07 // DONATE TO CREATOR &amp; RAZORPAY ADMINISTRATION (RBAC)</h3>
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono mb-4">
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Verified INR</div><strong class="text-base text-[var(--gold)]">₹${escapeHtml(d.total_verified_amount)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Verified Count</div><strong class="text-base text-emerald-300">${escapeHtml(d.total_verified_count)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Pending</div><strong class="text-base">${escapeHtml(d.pending_count)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Failed</div><strong class="text-base text-red-300">${escapeHtml(d.failed_count)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Webhooks</div><strong class="text-base">${escapeHtml(d.reconciled_webhook_events)}</strong></div>
        </div>
        <div class="text-[11px] font-mono text-[var(--text-dim)]">Recent contributions (PII redacted): ${(d.recent || []).slice(0, 5).map((r) => `${escapeHtml(r.donation_id)} ₹${escapeHtml(r.amount)} [${escapeHtml(r.payment_status)}]`).join(" • ") || "None"}</div>
      `;
      targetEl.classList.remove("hidden");
    } catch (_) {}
  }

  window.LuminixCreatorSupport = {
    renderSupportPage,
    renderHistoryPage,
    renderAdminSupportSection,
    validateAmount,
    openPrintableReceipt,
  };
})();
