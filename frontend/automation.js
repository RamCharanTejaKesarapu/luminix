/**
 * Luminix Automation Intelligence & Protected Control Center Frontend Module
 * Connects cleanly to /api/v1/automation/* without altering existing views.
 */
(function () {
  "use strict";

  let liveRefreshTimer = null;

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getApiBase() {
    try {
      const saved = localStorage.getItem("luminix_api_base_url") || "";
      return saved.trim().replace(/\/+$/, "");
    } catch (_) {
      return "";
    }
  }

  function resolveApiUrl(path) {
    if (/^https?:\/\//i.test(path)) return path;
    const base = getApiBase();
    return base ? `${base}${path}` : path;
  }

  function authHeaders() {
    const headers = { "Content-Type": "application/json" };
    try {
      const token =
        localStorage.getItem("luminix_access_token") ||
        localStorage.getItem("access_token");
      if (token) headers["Authorization"] = "Bearer " + token;
    } catch (_) {}
    return headers;
  }

  async function apiGet(path) {
    const res = await fetch(resolveApiUrl(path), { headers: authHeaders(), credentials: "include" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  }

  async function apiPost(path, body) {
    const res = await fetch(resolveApiUrl(path), {
      method: "POST",
      headers: authHeaders(),
      credentials: "include",
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  }

  async function apiPut(path, body) {
    const res = await fetch(resolveApiUrl(path), {
      method: "PUT",
      headers: authHeaders(),
      credentials: "include",
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  }

  function statusBadge(opStatus) {
    const map = {
      operational: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
      degraded: "bg-amber-500/20 text-amber-300 border-amber-500/40",
      action_required: "bg-red-500/20 text-red-300 border-red-500/40",
      unconfigured: "bg-zinc-500/20 text-zinc-300 border-zinc-500/40",
      standby: "bg-sky-500/20 text-sky-300 border-sky-500/40",
    };
    const cls = map[opStatus] || "bg-zinc-500/20 text-zinc-300 border-zinc-500/40";
    return `<span class="inline-block px-2 py-0.5 rounded border text-[10px] font-mono uppercase ${cls}">${escapeHtml(opStatus || "unknown")}</span>`;
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(2)} MB`;
  }

  function getActiveUserId() {
    try {
      const u = window.luminixAuth?.getUser?.();
      if (u && u.id) return String(u.id);
    } catch (_) {}
    return "default";
  }

  function showAutoFeedback(msg, isErr = false) {
    const banner = document.getElementById("auto-feedback-banner");
    if (banner) {
      banner.textContent = msg;
      banner.className = `mt-2 text-xs font-mono ${isErr ? "text-red-400" : "text-emerald-400"}`;
    }
    if (isErr) window.showError?.(msg);
    else window.showSuccess?.(msg);
  }

  function ensureContainer() {
    let el = document.getElementById("luminix-automation-panel");
    if (el) return el;

    const host =
      document.getElementById("view-connect") ||
      document.getElementById("view-control-center");
    if (!host) return null;

    el = document.createElement("section");
    el.id = "luminix-automation-panel";
    el.className =
      "mt-6 p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md";
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h3 class="text-sm font-mono uppercase tracking-widest text-[var(--vermilion)]">Automation Intelligence &amp; Control</h3>
          <p class="text-xs text-[var(--text-dim)]">Incremental wearable sync, sleep &amp; heart trends, Luna insights, reports &amp; notifications.</p>
          <p id="auto-feedback-banner" role="status" aria-live="polite" class="mt-1 text-xs font-mono text-[var(--text-dim)]"></p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button id="auto-open-cc-btn" type="button" class="btn-editorial-secondary text-xs py-1.5 px-3">Open Control Center &rarr;</button>
          <button id="auto-refresh-btn" type="button" class="btn-editorial-secondary text-xs py-1.5 px-3">Refresh</button>
          <button id="auto-eval-btn" type="button" class="btn-editorial-primary text-xs py-1.5 px-3">Run Luna Insights</button>
          <button id="auto-report-daily-btn" type="button" class="btn-editorial-secondary text-xs py-1.5 px-3">Daily Report</button>
          <button id="auto-report-weekly-btn" type="button" class="btn-editorial-secondary text-xs py-1.5 px-3">Weekly Report</button>
        </div>
      </div>
      <div id="auto-status-grid" class="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs"></div>
      <div id="auto-insights-box" class="mt-4 text-xs"></div>
      <div id="auto-notifications-box" class="mt-4 text-xs"></div>
      <div id="auto-goals-box" class="mt-4 text-xs"></div>
    `;
    host.appendChild(el);

    document.getElementById("auto-open-cc-btn").addEventListener("click", () => {
      if (typeof window.nav === "function") window.nav("control-center");
    });
    document.getElementById("auto-refresh-btn").addEventListener("click", refreshAutomationPanel);
    document.getElementById("auto-eval-btn").addEventListener("click", async () => {
      const btn = document.getElementById("auto-eval-btn");
      if (btn) btn.disabled = true;
      try {
        await apiPost(`/api/v1/automation/insights/evaluate?user_id=${encodeURIComponent(getActiveUserId())}&use_ai=true`);
        await refreshAutomationPanel();
        showAutoFeedback("Evaluated Luna automation insights.");
      } catch (err) {
        showAutoFeedback(`Unable to run Luna insights: ${err.message}`, true);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    document.getElementById("auto-report-daily-btn").addEventListener("click", async () => {
      const btn = document.getElementById("auto-report-daily-btn");
      if (btn) btn.disabled = true;
      try {
        await apiPost("/api/v1/automation/reports/generate", { user_id: getActiveUserId(), report_type: "daily" });
        await refreshAutomationPanel();
        showAutoFeedback("Generated daily automation report.");
      } catch (err) {
        showAutoFeedback(`Daily report failed: ${err.message}`, true);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    document.getElementById("auto-report-weekly-btn").addEventListener("click", async () => {
      const btn = document.getElementById("auto-report-weekly-btn");
      if (btn) btn.disabled = true;
      try {
        await apiPost("/api/v1/automation/reports/generate", { user_id: getActiveUserId(), report_type: "weekly" });
        await refreshAutomationPanel();
        showAutoFeedback("Generated weekly automation report.");
      } catch (err) {
        showAutoFeedback(`Weekly report failed: ${err.message}`, true);
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    return el;
  }

  async function refreshAutomationPanel() {
    const panel = ensureContainer();
    if (!panel) return;
    const uid = encodeURIComponent(getActiveUserId());

    try {
      const [status, insights, notifs, goals] = await Promise.all([
        apiGet(`/api/v1/automation/status?user_id=${uid}`),
        apiGet(`/api/v1/automation/insights?user_id=${uid}&limit=6`),
        apiGet(`/api/v1/automation/notifications?user_id=${uid}&limit=6`),
        apiGet(`/api/v1/automation/goals?user_id=${uid}`),
      ]);

      const grid = document.getElementById("auto-status-grid");
      const sleep = insights.sleep || {};
      const act = insights.activity || {};
      const heart = insights.heart || {};

      grid.innerHTML = `
        <div class="p-3 rounded border border-[var(--border-subtle)]">
          <div class="font-mono text-[var(--text-dim)] mb-1">SYNC &amp; JOBS</div>
          <div>Last Sync: <strong>${escapeHtml(status.last_successful_sync || "Never")}</strong></div>
          <div>Scheduler: <strong>${status.scheduler_active ? "Active" : "Standby"}</strong></div>
          <div>Jobs (Done/Pending/Fail): <strong>${status.jobs.completed}/${status.jobs.pending}/${status.jobs.failed}</strong></div>
        </div>
        <div class="p-3 rounded border border-[var(--border-subtle)]">
          <div class="font-mono text-[var(--text-dim)] mb-1">SLEEP &amp; ACTIVITY</div>
          <div>Sleep: <strong>${sleep.latest_duration_hours != null ? escapeHtml(sleep.latest_duration_hours + " hrs") : "No complete data"}</strong></div>
          <div>Consistency: <strong>${sleep.consistency_score != null ? escapeHtml(sleep.consistency_score + "/100") : "Calibrating"}</strong></div>
          <div>Steps Today: <strong>${act.latest_day && act.latest_day.steps != null ? escapeHtml(act.latest_day.steps) : "--"}</strong> / ${escapeHtml(goals.goals.step_goal)}</div>
        </div>
        <div class="p-3 rounded border border-[var(--border-subtle)]">
          <div class="font-mono text-[var(--text-dim)] mb-1">HEART INTELLIGENCE</div>
          <div>Resting HR: <strong>${heart.resting_hr && heart.resting_hr.latest != null ? escapeHtml(heart.resting_hr.latest + " bpm") : "--"}</strong></div>
          <div>HRV: <strong>${heart.hrv && heart.hrv.latest != null ? escapeHtml(heart.hrv.latest + " ms") : "--"}</strong></div>
          <div class="text-[10px] text-[var(--text-dim)] mt-1">Wellness decision-support only, not medical diagnosis.</div>
        </div>
      `;

      const insBox = document.getElementById("auto-insights-box");
      const insList = insights.insights || [];
      insBox.innerHTML =
        `<div class="font-mono text-[var(--text-dim)] mb-1">LUNA AUTOMATED INSIGHTS (${insList.length})</div>` +
        (insList.length
          ? insList
              .map(
                (i) =>
                  `<div class="p-2 mb-1 rounded border border-[var(--border-subtle)]"><strong>${escapeHtml(i.title)}</strong>: ${escapeHtml(i.summary)}</div>`
              )
              .join("")
          : `<div class="text-[var(--text-dim)]">No insights generated yet. Sync health data or click Run Luna Insights.</div>`);

      const notifBox = document.getElementById("auto-notifications-box");
      const nList = notifs.notifications || [];
      notifBox.innerHTML =
        `<div class="font-mono text-[var(--text-dim)] mb-1">RECENT NOTIFICATIONS (${nList.length})</div>` +
        (nList.length
          ? nList
              .map(
                (n) =>
                  `<div class="p-2 mb-1 rounded border border-[var(--border-subtle)]">[${escapeHtml(n.category)}] <strong>${escapeHtml(n.title)}</strong> — ${escapeHtml(n.message)}</div>`
              )
              .join("")
          : `<div class="text-[var(--text-dim)]">No notifications yet.</div>`);

      const goalsBox = document.getElementById("auto-goals-box");
      goalsBox.innerHTML = `
        <div class="font-mono text-[var(--text-dim)] mb-1">GOALS &amp; TIMEZONE (${escapeHtml(goals.timezone_name)})</div>
        <div class="flex flex-wrap items-center gap-2">
          <label>Step Goal <input id="auto-step-goal" type="number" value="${escapeHtml(goals.goals.step_goal)}" class="w-24 px-2 py-1 rounded bg-black/40 border border-[var(--border-subtle)]"></label>
          <label>Sleep (hrs) <input id="auto-sleep-goal" type="number" step="0.5" value="${escapeHtml(goals.goals.sleep_goal_hours)}" class="w-20 px-2 py-1 rounded bg-black/40 border border-[var(--border-subtle)]"></label>
          <button id="auto-save-goals-btn" type="button" class="btn-editorial-secondary text-xs py-1 px-3">Save Goals</button>
        </div>
      `;
      document.getElementById("auto-save-goals-btn").addEventListener("click", async () => {
        const stepGoal = parseInt(document.getElementById("auto-step-goal").value, 10);
        const sleepGoal = parseFloat(document.getElementById("auto-sleep-goal").value);
        try {
          await apiPut("/api/v1/automation/goals", {
            user_id: "default",
            step_goal: Number.isFinite(stepGoal) ? stepGoal : undefined,
            sleep_goal_hours: Number.isFinite(sleepGoal) ? sleepGoal : undefined,
          });
          await refreshAutomationPanel();
        } catch (_) {}
      });
    } catch (_) {}
  }

  async function renderControlCenter(container) {
    if (!container) return;
    if (liveRefreshTimer) {
      clearInterval(liveRefreshTimer);
      liveRefreshTimer = null;
    }

    container.innerHTML = `
      <section id="view-control-center" class="space-y-6 max-w-6xl mx-auto pb-12">
        <div class="p-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div class="text-[11px] font-mono uppercase tracking-[0.22em] text-[var(--vermilion)]">INTERNAL TELEMETRY // ISOLATED SCOPE</div>
              <h2 class="font-display text-2xl font-bold text-[var(--bone)] mt-1">Luminix Automation Control Center</h2>
              <p class="text-xs text-[var(--text-dim)] font-mono mt-1">Real-time provider health, worker queue, secure transfers, Luna AI insights, notifications &amp; SQLite backup integrity.</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button id="cc-refresh-btn" type="button" class="btn-editorial-secondary text-xs py-1.5 px-3">Refresh Live Metrics</button>
              <button id="cc-maint-btn" type="button" class="btn-editorial-primary text-xs py-1.5 px-3 hidden">Run Maintenance</button>
              <button id="cc-backup-btn" type="button" class="btn-editorial-secondary text-xs py-1.5 px-3 hidden">Verify Backup</button>
            </div>
          </div>
          <div id="cc-scope-banner" role="status" aria-live="polite" class="mt-4 text-xs font-mono">
            <div class="lum-skeleton h-9 w-full"></div>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-5" id="cc-sections-grid">
          <div id="cc-sec-providers" class="p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"></div>
          <div id="cc-sec-jobs" class="p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"></div>
          <div id="cc-sec-transfer" class="p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"></div>
          <div id="cc-sec-ai" class="p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"></div>
          <div id="cc-sec-notifications" class="p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"></div>
          <div id="cc-sec-database" class="p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"></div>
        </div>

        <div id="cc-sec-history" class="p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"></div>
        <div id="cc-sec-creator-admin" class="hidden p-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"></div>
      </section>
    `;

    async function loadControlCenterData() {
      const scopeBanner = document.getElementById("cc-scope-banner");
      if (!scopeBanner) return;

      let data = null;
      let isAdmin = false;
      try {
        data = await apiGet("/api/v1/automation/admin/control-center");
        isAdmin = data.scope === "admin";
      } catch (_err) {
        try {
          data = await apiGet(`/api/v1/automation/status?user_id=${encodeURIComponent(getActiveUserId())}`);
          isAdmin = false;
        } catch (err2) {
          scopeBanner.innerHTML = `<div class="p-3 rounded border border-red-500/40 bg-red-500/10 text-red-400">Unable to load Control Center metrics (${escapeHtml(err2.message)}). Sign in first.</div>`;
          return;
        }
      }

      const maintBtn = document.getElementById("cc-maint-btn");
      const bkpBtn = document.getElementById("cc-backup-btn");
      if (isAdmin) {
        maintBtn?.classList.remove("hidden");
        bkpBtn?.classList.remove("hidden");
        scopeBanner.innerHTML = `<div class="p-2.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">ADMINISTRATOR SCOPE ACTIVE — Showing system-wide automation health (raw user health samples remain isolated).</div>`;
      } else if (data.serverless_mode) {
        maintBtn?.classList.add("hidden");
        bkpBtn?.classList.add("hidden");
        scopeBanner.innerHTML = `<div class="p-2.5 rounded border border-sky-500/40 bg-sky-500/10 text-sky-200">NETLIFY SERVERLESS STANDBY — Hosting static web + serverless functions. Native Kotlin/Swift mobile sync &amp; SQLite backups activate automatically when connected to a FastAPI backend (<code>LUMINIX_BACKEND_URL</code>).</div>`;
      } else {
        maintBtn?.classList.add("hidden");
        bkpBtn?.classList.add("hidden");
        scopeBanner.innerHTML = `<div class="p-2.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-200">USER-ISOLATED SCOPE — Displaying only your own provider status, batch transfers, AI insights &amp; notifications. System-wide admin actions require role <code>admin</code>.</div>`;
      }

      // 1. MOBILE PROVIDERS
      const providersList = data.provider_diagnostics || [];
      document.getElementById("cc-sec-providers").innerHTML = `
        <h3 class="font-mono text-xs uppercase tracking-widest text-[var(--vermilion)] mb-3">01 // MOBILE &amp; WEARABLE PROVIDERS</h3>
        <div class="space-y-2.5 text-xs">
          ${providersList
            .map((p) => {
              const metricCount = Object.values(p.available_metrics || {}).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
              const errNote = (p.recent_errors || [])[0];
              return `
                <div class="p-3 rounded border border-[var(--border-subtle)] bg-black/30">
                  <div class="flex items-center justify-between gap-2">
                    <strong>${escapeHtml(p.name)}</strong>
                    ${statusBadge(p.operational_status)}
                  </div>
                  <div class="text-[11px] text-[var(--text-dim)] font-mono mt-1">
                    Auth: ${escapeHtml(p.authorization_status)} &bull; Metrics: ${metricCount} &bull; Last Sync: ${escapeHtml(p.last_successful_sync || "Never")}
                  </div>
                  ${p.last_failed_sync ? `<div class="text-[11px] text-amber-300 font-mono mt-0.5">Last Failure: ${escapeHtml(p.last_failed_sync)}</div>` : ""}
                  ${errNote ? `<div class="text-[11px] text-red-300 font-mono mt-0.5">Error: ${escapeHtml(errNote.error_code)} — ${escapeHtml(errNote.error_message)}</div>` : ""}
                </div>
              `;
            })
            .join("")}
        </div>
      `;

      // 2. BACKGROUND JOBS
      const jobs = data.jobs || {};
      const bg = data.background_health || {};
      document.getElementById("cc-sec-jobs").innerHTML = `
        <h3 class="font-mono text-xs uppercase tracking-widest text-[var(--vermilion)] mb-3">02 // BACKGROUND JOB QUEUE &amp; WORKERS</h3>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Running</div><strong class="text-base">${escapeHtml(jobs.running || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Pending</div><strong class="text-base">${escapeHtml(jobs.pending || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Completed</div><strong class="text-base">${escapeHtml(jobs.completed || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Failed/DLQ</div><strong class="text-base text-red-300">${escapeHtml(jobs.failed || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Retries</div><strong class="text-base">${escapeHtml(jobs.total_retries || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Worker</div><strong class="text-xs">${escapeHtml(jobs.worker_status || "standby")}</strong></div>
        </div>
        <div class="text-[11px] text-[var(--text-dim)] font-mono mt-3">Worker ID: ${escapeHtml(bg.worker_id || "--")} &bull; Last Maintenance: ${escapeHtml(bg.last_maintenance_at || "Standby")}</div>
      `;

      // 3. DATA TRANSFER
      const dt = data.data_transfer || {};
      document.getElementById("cc-sec-transfer").innerHTML = `
        <h3 class="font-mono text-xs uppercase tracking-widest text-[var(--vermilion)] mb-3">03 // SECURE DATA TRANSFER ENGINE</h3>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Batches</div><strong class="text-base">${escapeHtml(dt.upload_batches || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Received</div><strong class="text-base">${escapeHtml(dt.records_received || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Persisted</div><strong class="text-base text-emerald-300">${escapeHtml(dt.records_persisted || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Failed</div><strong class="text-base text-red-300">${escapeHtml(dt.failed_records || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Pending Ack</div><strong class="text-base">${escapeHtml(dt.pending_transfers || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Duplicates</div><strong class="text-base">${escapeHtml(dt.duplicates_detected || 0)}</strong></div>
        </div>
        <div class="text-[11px] text-[var(--text-dim)] font-mono mt-3">Avg Batch Transfer Latency: <strong>${dt.avg_transfer_latency_ms != null ? escapeHtml(dt.avg_transfer_latency_ms + " ms") : "--"}</strong></div>
      `;

      // 4. AI AUTOMATION
      const ai = data.ai_automation || {};
      const rep = data.reports || {};
      document.getElementById("cc-sec-ai").innerHTML = `
        <div class="flex items-center justify-between mb-3">
          <h3 class="font-mono text-xs uppercase tracking-widest text-[var(--vermilion)]">04 // LUNA AI AUTOMATION &amp; REPORTS</h3>
          <button id="cc-run-ai-btn" type="button" class="btn-editorial-secondary text-[11px] py-1 px-2.5">Evaluate Insights</button>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Generated</div><strong class="text-base">${escapeHtml(ai.generated_insights || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Success Runs</div><strong class="text-base">${escapeHtml(ai.successful_analysis || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Pending</div><strong class="text-base">${escapeHtml(ai.pending_analysis || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Failed Runs</div><strong class="text-base">${escapeHtml(ai.failed_analysis || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Dups Prevented</div><strong class="text-base">${escapeHtml(ai.duplicates_prevented || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Reports</div><strong class="text-base">${escapeHtml(rep.total_generated || 0)}</strong></div>
        </div>
        <div class="text-[11px] text-[var(--text-dim)] font-mono mt-3">Last Analysis: ${escapeHtml(ai.last_analysis_at || "Not yet run")} &bull; Latest Report: ${escapeHtml(rep.latest_type || "--")}</div>
      `;

      document.getElementById("cc-run-ai-btn")?.addEventListener("click", async () => {
        try {
          await apiPost(`/api/v1/automation/insights/evaluate?user_id=${encodeURIComponent(getActiveUserId())}&use_ai=true`);
          await loadControlCenterData();
          window.showSuccess?.("Automation AI evaluation complete.");
        } catch (err) {
          window.showError?.(`Insight evaluation failed: ${err.message}`);
        }
      });

      // 5. NOTIFICATIONS
      const ntf = data.notifications || {};
      const prefs = ntf.preferences || null;
      document.getElementById("cc-sec-notifications").innerHTML = `
        <h3 class="font-mono text-xs uppercase tracking-widest text-[var(--vermilion)] mb-3">05 // SMART NOTIFICATIONS &amp; QUIET HOURS</h3>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Delivered</div><strong class="text-base text-emerald-300">${escapeHtml(ntf.delivered || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Queued</div><strong class="text-base">${escapeHtml(ntf.queued || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Quiet Deferred</div><strong class="text-base">${escapeHtml(ntf.deferred_quiet_hours || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Retrying</div><strong class="text-base">${escapeHtml(ntf.retrying || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Failed</div><strong class="text-base text-red-300">${escapeHtml(ntf.failed || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)]"><div class="text-[var(--text-dim)]">Cooldown Skip</div><strong class="text-base">${escapeHtml(ntf.suppressed_cooldown || 0)}</strong></div>
        </div>
        ${prefs ? `<div class="text-[11px] text-[var(--text-dim)] font-mono mt-3">Quiet Hours: ${escapeHtml(prefs.quiet_hours_start || "Off")} – ${escapeHtml(prefs.quiet_hours_end || "Off")} &bull; Cooldown: ${escapeHtml(prefs.cooldown_minutes)}m &bull; Preview Masking: ${prefs.mask_sensitive_previews ? "On" : "Off"}</div>` : ""}
      `;

      // 6. DATABASE & SECURITY
      const db = data.database || {};
      const sec = data.security_monitor || null;
      const backups = db.recent_backups || [];
      document.getElementById("cc-sec-database").innerHTML = `
        <h3 class="font-mono text-xs uppercase tracking-widest text-[var(--vermilion)] mb-3">06 // DATABASE HEALTH &amp; BACKUP INTEGRITY</h3>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
          <div class="p-2.5 rounded border border-[var(--border-subtle)] min-w-0 overflow-hidden"><div class="text-[var(--text-dim)]">Connectivity</div><strong class="text-xs break-words block mt-0.5">${db.connected ? "Connected" : (data.serverless_mode ? "Serverless" : "Degraded")}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)] min-w-0 overflow-hidden"><div class="text-[var(--text-dim)]">Integrity</div><strong class="text-xs break-all block mt-0.5">${escapeHtml(db.integrity_status || "unknown")}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)] min-w-0 overflow-hidden"><div class="text-[var(--text-dim)]">Storage</div><strong class="text-base block mt-0.5">${formatBytes(db.storage_bytes || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)] min-w-0 overflow-hidden"><div class="text-[var(--text-dim)]">Tables</div><strong class="text-base block mt-0.5">${escapeHtml(db.tables_count || 0)}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)] min-w-0 overflow-hidden"><div class="text-[var(--text-dim)]">Backups</div><strong class="text-base block mt-0.5">${backups.length}</strong></div>
          <div class="p-2.5 rounded border border-[var(--border-subtle)] min-w-0 overflow-hidden"><div class="text-[var(--text-dim)]">Verify Status</div><strong class="text-xs break-all block mt-0.5">${escapeHtml(db.backup_verification_status || "none")}</strong></div>
        </div>
        ${sec ? `<div class="text-[11px] text-[var(--text-dim)] font-mono mt-3">Security (24h): Auth Fails ${escapeHtml(sec.failed_auth_events)}, WAF Blocks ${escapeHtml(sec.waf_or_unauthorized_blocks)}, Failed Batches ${escapeHtml(sec.failed_transfer_batches || 0)}</div>` : ""}
      `;

      // HISTORICAL JOBS & EXECUTIONS TABLE
      const recentJobs = jobs.recent || [];
      const execHistory = jobs.execution_history || [];
      document.getElementById("cc-sec-history").innerHTML = `
        <h3 class="font-mono text-xs uppercase tracking-widest text-[var(--vermilion)] mb-3">RECENT JOBS (${recentJobs.length}) &amp; EXECUTION HISTORY (${execHistory.length})</h3>
        <div class="overflow-x-auto text-xs font-mono">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-[var(--border-subtle)] text-[var(--text-dim)]">
                <th class="py-1.5 pr-3">ID</th>
                <th class="py-1.5 pr-3">Type</th>
                <th class="py-1.5 pr-3">Status</th>
                <th class="py-1.5 pr-3">Attempts</th>
                <th class="py-1.5 pr-3">Error</th>
                ${isAdmin ? `<th class="py-1.5">Actions</th>` : ""}
              </tr>
            </thead>
            <tbody>
              ${
                recentJobs.length
                  ? recentJobs
                      .slice(0, 10)
                      .map(
                        (j) => `
                  <tr class="border-b border-[var(--border-subtle)]/50">
                    <td class="py-1.5 pr-3">#${escapeHtml(j.id)}</td>
                    <td class="py-1.5 pr-3">${escapeHtml(j.job_type)}</td>
                    <td class="py-1.5 pr-3">${escapeHtml(j.status)}</td>
                    <td class="py-1.5 pr-3">${escapeHtml(j.attempts)}/${escapeHtml(j.max_attempts)}</td>
                    <td class="py-1.5 pr-3 text-red-300">${escapeHtml(j.error_message || "--")}</td>
                    ${
                      isAdmin
                        ? `<td class="py-1.5 space-x-2">
                            ${j.status === "dead_letter" || j.status === "failed" ? `<button data-retry-job="${j.id}" class="underline text-amber-300">Retry</button>` : ""}
                            ${j.status === "pending" || j.status === "retrying" ? `<button data-cancel-job="${j.id}" class="underline text-red-300">Cancel</button>` : ""}
                           </td>`
                        : ""
                    }
                  </tr>`
                      )
                      .join("")
                  : `<tr><td colspan="6" class="py-3 text-[var(--text-dim)]">No queued jobs recorded yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      `;

      document.querySelectorAll("[data-retry-job]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          await apiPost(`/api/v1/automation/admin/jobs/${btn.dataset.retryJob}/retry`);
          await loadControlCenterData();
        });
      });
      document.querySelectorAll("[data-cancel-job]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          await apiPost(`/api/v1/automation/admin/jobs/${btn.dataset.cancelJob}/cancel`);
          await loadControlCenterData();
        });
      });

      const creatorAdminBox = document.getElementById("cc-sec-creator-admin");
      if (isAdmin && creatorAdminBox && window.LuminixCreatorSupport?.renderAdminSupportSection) {
        window.LuminixCreatorSupport.renderAdminSupportSection(creatorAdminBox);
      } else {
        creatorAdminBox?.classList.add("hidden");
      }
    }

    document.getElementById("cc-refresh-btn")?.addEventListener("click", loadControlCenterData);
    document.getElementById("cc-maint-btn")?.addEventListener("click", async () => {
      try {
        await apiPost("/api/v1/automation/admin/jobs/run-maintenance");
        await loadControlCenterData();
        window.showSuccess?.("Maintenance cycle executed.");
      } catch (err) {
        window.showError?.(`Maintenance run failed: ${err.message}`);
      }
    });
    document.getElementById("cc-backup-btn")?.addEventListener("click", async () => {
      try {
        await apiPost("/api/v1/automation/admin/database/backup");
        await loadControlCenterData();
        window.showSuccess?.("SQLite database backup verified.");
      } catch (err) {
        window.showError?.(`Backup check failed: ${err.message}`);
      }
    });

    await loadControlCenterData();
    liveRefreshTimer = setInterval(() => {
      if (document.getElementById("view-control-center")) {
        loadControlCenterData();
      } else {
        clearInterval(liveRefreshTimer);
        liveRefreshTimer = null;
      }
    }, 15000);
  }

  window.LuminixAutomation = {
    refresh: refreshAutomationPanel,
    renderControlCenter,
  };

  document.addEventListener("DOMContentLoaded", () => {
    // Only auto-mount inside Connect view; nav() triggers refresh when visiting 'connect'.
    if (document.getElementById("view-connect")) {
      setTimeout(refreshAutomationPanel, 300);
    }
  });
})();
