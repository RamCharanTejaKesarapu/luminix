/**
 * Luminix Automation Intelligence & Control Center Frontend Module
 * Connects cleanly to /api/v1/automation/* without altering existing views.
 */
(function () {
  "use strict";

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function authHeaders() {
    const headers = { "Content-Type": "application/json" };
    try {
      const token = localStorage.getItem("luminix_access_token") || localStorage.getItem("access_token");
      if (token) headers["Authorization"] = "Bearer " + token;
    } catch (_) {}
    return headers;
  }

  async function apiGet(path) {
    const res = await fetch(path, { headers: authHeaders(), credentials: "include" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  }

  async function apiPost(path, body) {
    const res = await fetch(path, {
      method: "POST",
      headers: authHeaders(),
      credentials: "include",
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  }

  async function apiPut(path, body) {
    const res = await fetch(path, {
      method: "PUT",
      headers: authHeaders(),
      credentials: "include",
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  }

  function ensureContainer() {
    let el = document.getElementById("luminix-automation-panel");
    if (el) return el;

    const host = document.getElementById("view-connect") || document.getElementById("view-dashboard") || document.querySelector("main");
    if (!host) return null;

    el = document.createElement("section");
    el.id = "luminix-automation-panel";
    el.className = "mt-6 p-5 rounded-xl border border-[var(--border-subtle)] bg-[rgba(10,12,18,0.75)] backdrop-blur-md";
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h3 class="text-sm font-mono uppercase tracking-widest text-[var(--vermilion)]">Automation Intelligence &amp; Control</h3>
          <p class="text-xs text-[var(--text-dim)]">Incremental wearable sync, sleep &amp; heart trends, Luna insights, reports &amp; notifications.</p>
        </div>
        <div class="flex flex-wrap gap-2">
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
      <div id="auto-admin-box" class="mt-4 text-xs hidden"></div>
    `;
    host.appendChild(el);

    document.getElementById("auto-refresh-btn").addEventListener("click", refreshAutomationPanel);
    document.getElementById("auto-eval-btn").addEventListener("click", async () => {
      try {
        await apiPost("/api/v1/automation/insights/evaluate?user_id=default&use_ai=true");
        await refreshAutomationPanel();
      } catch (_) {}
    });
    document.getElementById("auto-report-daily-btn").addEventListener("click", async () => {
      try {
        await apiPost("/api/v1/automation/reports/generate", { user_id: "default", report_type: "daily" });
        await refreshAutomationPanel();
      } catch (_) {}
    });
    document.getElementById("auto-report-weekly-btn").addEventListener("click", async () => {
      try {
        await apiPost("/api/v1/automation/reports/generate", { user_id: "default", report_type: "weekly" });
        await refreshAutomationPanel();
      } catch (_) {}
    });

    return el;
  }

  async function refreshAutomationPanel() {
    const panel = ensureContainer();
    if (!panel) return;

    try {
      const [status, insights, notifs, goals] = await Promise.all([
        apiGet("/api/v1/automation/status?user_id=default"),
        apiGet("/api/v1/automation/insights?user_id=default&limit=6"),
        apiGet("/api/v1/automation/notifications?user_id=default&limit=6"),
        apiGet("/api/v1/automation/goals?user_id=default"),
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
      insBox.innerHTML = `<div class="font-mono text-[var(--text-dim)] mb-1">LUNA AUTOMATED INSIGHTS (${insList.length})</div>` +
        (insList.length
          ? insList.map((i) => `<div class="p-2 mb-1 rounded border border-[var(--border-subtle)]"><strong>${escapeHtml(i.title)}</strong>: ${escapeHtml(i.summary)}</div>`).join("")
          : `<div class="text-[var(--text-dim)]">No insights generated yet. Sync health data or click Run Luna Insights.</div>`);

      const notifBox = document.getElementById("auto-notifications-box");
      const nList = notifs.notifications || [];
      notifBox.innerHTML = `<div class="font-mono text-[var(--text-dim)] mb-1">RECENT NOTIFICATIONS (${nList.length})</div>` +
        (nList.length
          ? nList.map((n) => `<div class="p-2 mb-1 rounded border border-[var(--border-subtle)]">[${escapeHtml(n.category)}] <strong>${escapeHtml(n.title)}</strong> — ${escapeHtml(n.message)}</div>`).join("")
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

      // Attempt Admin Control Center view if authenticated as admin
      const adminBox = document.getElementById("auto-admin-box");
      try {
        const adminData = await apiGet("/api/v1/automation/admin/control-center");
        adminBox.classList.remove("hidden");
        const sec = adminData.security_monitor || {};
        adminBox.innerHTML = `
          <div class="font-mono text-[var(--vermilion)] mb-1">ADMIN CONTROL CENTER</div>
          <div class="p-3 rounded border border-[var(--border-subtle)]">
            <div>Jobs — Running: ${escapeHtml(adminData.jobs.running)}, Pending: ${escapeHtml(adminData.jobs.pending)}, Completed: ${escapeHtml(adminData.jobs.completed)}, Failed/Dead-Letter: ${escapeHtml(adminData.jobs.failed)}</div>
            <div>Security (24h) — Failed Auth: ${escapeHtml(sec.failed_auth_events)}, Rate Limits: ${escapeHtml(sec.rate_limit_events)}, DB Integrity: ${escapeHtml(sec.database_integrity)}</div>
          </div>
        `;
      } catch (_) {
        adminBox.classList.add("hidden");
      }
    } catch (_) {
      // Fail quietly if backend automation API is offline
    }
  }

  window.LuminixAutomation = { refresh: refreshAutomationPanel };

  document.addEventListener("DOMContentLoaded", () => {
    setTimeout(refreshAutomationPanel, 800);
  });
})();
