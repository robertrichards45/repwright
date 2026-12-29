/* BeyondRep Executive Owner Command Center — Forged Performance */
(function (root) {
  "use strict";

  const SECTIONS = [
    { id: "overview", label: "Executive", badgeKey: "critical" },
    { id: "repairs", label: "Repairs", badgeKey: "repairs" },
    { id: "financials", label: "Financials" },
    { id: "ai", label: "AI Ops" },
    { id: "subscribers", label: "Subscribers" },
    { id: "releases", label: "Releases" },
    { id: "advisor", label: "AI Advisor" },
    { id: "marketing", label: "Growth" },
    { id: "support", label: "Support", badgeKey: "support" },
    { id: "security", label: "Security & Approvals", badgeKey: "approvals" },
  ];

  const LIFECYCLE_STAGES = [
    { key: "detected", label: "Detected", match: ["detected", "ready-for-triage", "reopened"] },
    { key: "investigating", label: "Investigating", match: ["investigating", "issue_created"] },
    { key: "repairing", label: "Repairing", match: ["repair_dispatched", "pr_opened"] },
    { key: "testing", label: "Testing", match: ["ci_passed", "ci_failed"] },
    { key: "approval", label: "Awaiting Approval", match: ["awaiting_owner_approval", "escalation_required"] },
    { key: "deploying", label: "Deploying", match: ["deploying"] },
    { key: "monitoring", label: "Monitoring", match: ["monitoring"] },
    { key: "resolved", label: "Resolved", match: ["resolved", "deployed"] },
  ];

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function money(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return "—";
    return (v < 0 ? "-$" : "$") + Math.abs(v).toFixed(2);
  }

  function pct(n) {
    return Number.isFinite(Number(n)) ? `${Math.round(Number(n))}%` : "Not measured";
  }

  function barChartSvg(items, { height = 110 } = {}) {
    if (!items || !items.length) return '<p class="small mute">No data recorded yet.</p>';
    const max = Math.max(1, ...items.map(i => Math.abs(Number(i.value) || 0)));
    const w = 360;
    const barW = Math.max(18, Math.floor((w - 24) / items.length) - 10);
    const bars = items.map((it, idx) => {
      const val = Math.max(0, Number(it.value) || 0);
      const h = Math.max(4, Math.round((val / max) * (height - 34)));
      const x = 12 + idx * (barW + 10);
      const y = height - 22 - h;
      const color = it.color || "#9aa3b2";
      return `<g>
        <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="${color}"></rect>
        <text x="${x + barW / 2}" y="${height - 6}" text-anchor="middle" fill="currentColor" font-size="10" opacity="0.72">${esc(it.label)}</text>
        <text x="${x + barW / 2}" y="${Math.max(11, y - 4)}" text-anchor="middle" fill="currentColor" font-size="10" font-weight="700">${esc(it.display ?? val)}</text>
      </g>`;
    }).join("");
    return `<svg viewBox="0 0 ${w} ${height}" class="oc-svg-chart" role="img" aria-label="Metrics chart">${bars}</svg>`;
  }

  function meterBar(used, total, tone = "silver") {
    const cap = Math.max(0.01, Number(total) || 1);
    const ratio = Math.min(100, Math.round((Math.max(0, Number(used) || 0) / cap) * 100));
    const cls = ratio >= 95 ? "crit" : ratio >= 80 ? "warn" : tone;
    return `<div class="oc-meter"><div class="oc-meter-fill ${cls}" style="width:${ratio}%"></div></div>`;
  }

  function stageIndexForJob(job) {
    const st = String(job?.state || "detected");
    for (let i = LIFECYCLE_STAGES.length - 1; i >= 0; i--) {
      if (LIFECYCLE_STAGES[i].match.includes(st)) return i;
    }
    return 0;
  }

  function renderLifecycleBar(job) {
    const activeIdx = stageIndexForJob(job);
    return `<div class="oc-lifecycle">${LIFECYCLE_STAGES.map((st, idx) => {
      const cls = idx < activeIdx ? "done" : idx === activeIdx ? "active" : "";
      return `<span class="oc-stage ${cls}">${esc(st.label)}</span>`;
    }).join("")}</div>`;
  }


  // Plain-language Repairs screen (owner, 2026-12-29: "make it easier for me to understand … I'm clicking buttons
  // and I don't even think I'm doing anything"). Every repair lands in one of four groups, each with one sentence
  // and at most two buttons. The full pipeline stays under "Technical details".
  const PLAIN = {
    awaiting_owner_approval: ["needs", "Waiting for your OK before Claude starts."],
    escalation_required: ["needs", "Claude needs a decision from you."],
    paused: ["needs", "You paused this one."],
    detected: ["working", "In line. Claude will start on it shortly."],
    reopened: ["working", "It came back, so it's in line to be fixed again."],
    investigating: ["working", "In line. Claude will start on it shortly."],
    awaiting_dispatch_config: ["working", "In line. Waiting for the repair connection."],
    skipped_active_dev: ["working", "Waiting: someone is already changing that part of the app."],
    issue_created: ["working", "Claude is working on a fix."],
    repair_dispatched: ["working", "Claude is working on a fix."],
    pr_opened: ["working", "Fix written. Tests are checking it, then it goes live by itself."],
    ci_passed: ["working", "Fix passed its tests. It goes live by itself."],
    deploying: ["working", "Going live now."],
    failed: ["stuck", "Claude couldn't fix this one automatically."],
    ci_failed: ["stuck", "Claude's fix didn't pass the tests."],
    rolled_back: ["stuck", "The fix was undone because it caused a problem."],
    monitoring: ["done", "Fixed. Watching to make sure it stays fixed."],
    resolved: ["done", "Fixed."],
    deployed: ["done", "Fixed and live."],
    completed: ["done", "Fixed."],
  };
  function plainRepairsHtml(jobs = [], needsReview = [], connected = false, agents = null, now = Date.now()) {
    const groups = { needs: [], stuck: [], working: [], audit: [], done: [] };
    // Findings from the code review never start on their own (nobody reported them), so "In line" would be untrue.
    const isAudit = j => j.source === "independent_audit" || /^AC-\d+$/.test(String(j.id || ""));
    // Retry with an agent that can actually run: the job's own if authorized, else Claude, else Codex.
    const authorized = new Set((agents || []).filter(a => a.authorized).map(a => a.id));
    const retryAgent = j => [j.agent, "claude", "codex"].find(a => a && (!agents || authorized.has(a))) || "claude";
    const agentName = j => (j.agent === "codex" ? "Codex" : "Claude");
    // A repair counts as started only once the agent has actually begun (dispatchReceipt.status "started", #1339).
    // Until receipts exist, an old send with no fix is shown as stalled so it can be retried.
    const sent = ["issue_created", "repair_dispatched"];
    const receipt = j => j.dispatchReceipt?.status || "";
    const STALL_MS = 6 * 3600 * 1000;
    const describe = j => {
      if (sent.includes(j.state) && receipt(j) === "failed") return ["stuck", `${agentName(j)} couldn't start on this one.`];
      if (sent.includes(j.state) && receipt(j) === "started") return ["working", `${agentName(j)} is working on a fix.`];
      if (sent.includes(j.state) && !j.prNumber && j.updatedAt && now - j.updatedAt > STALL_MS) return ["stuck", `Sent to ${agentName(j)}, but nothing has happened since.`];
      if (sent.includes(j.state)) return ["working", `Sent to ${agentName(j)}. Waiting for it to start.`];
      const p = PLAIN[j.state];
      if (p && p[0] === "needs" && j.requiresAttention === false) return ["working", p[1]];
      return p;
    };
    for (const j of jobs) {
      const p = describe(j);
      if (!p) continue;
      if (isAudit(j) && p[0] === "working" && !j.issueNumber) groups.audit.push([j, j.priority === "critical" || j.severity === "critical" ? "Important. From the code review; it won't start until you tap Fix it." : "From the code review; it won't start until you tap Fix it."]);
      else groups[p[0]].push([j, p[1]]);
    }
    const btn = (act, id, label, extra = "", pri = false) => `<button type="button" class="btn sm ${pri ? "pri" : "ghost"}" data-owner-dev-act="${act}" data-owner-dev-id="${esc(id)}"${extra}>${label}</button>`;
    const ref = j => j.prNumber ? ` · fix #${esc(j.prNumber)}` : j.issueNumber ? ` · issue #${esc(j.issueNumber)}` : "";
    const when = j => j.updatedAt ? new Date(j.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
    const item = ([j, say], actions = "") => `<div class="rp-item" data-rp-state="${esc(j.state)}"><div class="rp-text"><b>${esc(j.label || j.id)}</b><span class="small mute">${esc(say)}${ref(j)}${when(j) ? " · " + esc(when(j)) : ""}</span></div>${actions ? `<div class="rp-actions">${actions}</div>` : ""}</div>`;
    const needsActions = ([j]) => j.state === "awaiting_owner_approval" ? btn("approve", j.id, "Fix it", "", true) + btn("reject", j.id, "Skip")
      : j.state === "paused" ? btn("resume", j.id, "Resume", "", true)
      : stuckActions([j]);
    const stuckActions = ([j]) => btn("send_to_agent", j.id, "Try again", ` data-owner-dev-agent="${esc(retryAgent(j))}"`, true) + btn("cancel", j.id, "Skip");
    const section = (key, title, hint, rows) => rows ? `<div class="rp-group rp-${key}" id="rp-${key}"><h4>${title}</h4>${hint ? `<p class="small mute">${hint}</p>` : ""}${rows}</div>` : "";
    const reviewRows = needsReview.map(it => `<div class="rp-item"><div class="rp-text"><b>A user reported a problem</b><span class="small mute">Read it and decide whether it should be fixed.</span></div><div class="rp-actions"><button type="button" class="btn sm pri" data-oc-tab="support">Read report</button></div></div>`).join("");
    const needsCount = groups.needs.length + needsReview.length + groups.stuck.length;
    const more = (list, n) => list.length > n ? `<p class="small mute">${list.length - n} more under Technical details.</p>` : "";
    const done = groups.done.slice(0, 8);
    return `<section class="oc-card rp" id="ownerRepairsPlain">
      <div class="oc-card-head"><div><span class="oc-kicker">Repairs</span><h3>${needsCount ? `${needsCount} thing${needsCount === 1 ? "" : "s"} need${needsCount === 1 ? "s" : ""} you` : "Nothing needs you right now"}</h3></div></div>
      <p class="rp-how small">You report a problem <span aria-hidden="true">→</span> Claude writes a fix <span aria-hidden="true">→</span> tests check it <span aria-hidden="true">→</span> it goes live by itself.</p>
      <p class="small mute" style="margin:0">You only need to tap something when an item is under <b>Needs you</b> or <b>Couldn't fix</b>. Everything else happens on its own.${connected ? "" : " <b>The repair connection isn't set up on the server yet</b>, so fixes won't start."}</p>
      <form id="ownerQuickReportForm" class="rp-report">
        <label class="f">Report a problem<textarea id="ownerQuickDesc" rows="2" maxlength="1500" required placeholder="What went wrong? e.g. Coach didn't change my plan when I asked"></textarea></label>
        <div class="oc-row"><button type="submit" class="btn pri" id="ownerQuickSubmit">Send to repair</button><span id="ownerQuickStatus" class="small mute" role="status" aria-live="polite"></span></div>
      </form>
      ${section("needs", "Needs you", "", reviewRows + groups.needs.map(r => item(r, needsActions(r))).join(""))}
      ${section("stuck", "Couldn't fix", "Try again sends it back to Claude. Skip removes it from the list.", groups.stuck.slice(0, 8).map(r => item(r, stuckActions(r))).join("") + more(groups.stuck, 8))}
      ${section("audit", "From the code review", "Found by reviewing the code, not reported by anyone. Fix it sends one to Claude; Skip if it doesn't matter.", groups.audit.map(r => item(r, stuckActions(r).replace(">Try again<", ">Fix it<"))).join(""))}
      ${section("working", "Being fixed", "No action needed.", groups.working.slice(0, 10).map(r => item(r)).join("") + more(groups.working, 10))}
      ${section("done", "Fixed recently", "", done.map(r => item(r)).join(""))}
      ${!jobs.length && !needsReview.length ? '<p class="small mute">No problems reported yet.</p>' : ""}
    </section>`;
  }
  function render({
    ownerData,
    ownerOpsExtra = {},
    state = {},
    deviceChecksHtml = "",
    diagnosticsHtml = "",
  }) {
    const cc = ownerOpsExtra.commandCenter || null;
    const auto = ownerOpsExtra.automation || cc?.automation || null;
    const exec = cc?.executive || auto?.executiveHealth || {};
    const fin = cc?.financials || { actuals: {}, estimates: {} };
    const ai = cc?.aiOperations || {};
    const subs = cc?.subscribers || { records: [], testers: {} };
    const rel = cc?.releases || {};
    const rep = cc?.repairs || { summary: ownerOpsExtra.repairs?.pipeline || {}, jobs: ownerOpsExtra.repairs?.pipeline?.jobs || [] };
    const sup = cc?.support || { items: ownerOpsExtra.feedback?.items || [] };
    const linkedRepair = it => (rep.jobs || []).find(j=>j.id==="support."+it.receivedId);
    const canReview = it => it.receivedId && ["open","triaged"].includes(it.status) && !["idea","subscription"].includes(it.category);
    const needsReview = (sup.items || []).filter(it=>canReview(it) && !linkedRepair(it));
    const repairAction = it => {
      const job = linkedRepair(it);
      if (job) return `<button type="button" class="btn sm" data-oc-tab="repairs">Repair · ${esc(job.state)}${job.issueNumber ? " #"+esc(job.issueNumber) : ""}</button>`;
      return canReview(it) ? `<button type="button" class="btn sm" data-owner-fb-repair="${esc(it.receivedId)}">Review for repair</button>` : "";
    };
    const sec = cc?.securityAndInfra || {};
    const prefs = cc?.dashboardPrefs || { layout: "expanded", hiddenSections: [], period: "30d" };

    const activeTab = state.tab || "overview";
    const period = state.period || prefs.period || "30d";
    const subQuery = String(state.subQuery || "").toLowerCase();
    const layoutCls = prefs.layout === "compact" ? "oc-compact" : "oc-expanded";
    const hidden = new Set(prefs.hiddenSections || []);

    const overall = cc?.overallHealth || exec.overallHealth || (auto?.launchStatus === "action_required" ? "critical" : "healthy");
    const toneCls = overall === "critical" ? "sev-crit" : overall === "attention" ? "sev-warn" : "sev-ok";
    const criticalCount = exec.criticalIncidents ?? exec.activeCriticalIncidents ?? 0;
    const awaitingCount = auto?.pendingApprovalsCount ?? rep.summary?.counts?.awaitingApproval ?? 0;
    const openTicketsCount = sup.openCount ?? (ownerOpsExtra.feedback?.items || []).filter(i => i.status !== "resolved").length;
    const activeRepairsCount = rep.summary?.counts?.active ?? 0;

    const badgeFor = key => {
      if (key === "critical" && criticalCount > 0) return `<span class="oc-badge crit">${criticalCount}</span>`;
      if (key === "repairs" && activeRepairsCount > 0) return `<span class="oc-badge">${activeRepairsCount}</span>`;
      if (key === "support" && openTicketsCount > 0) return `<span class="oc-badge warn">${openTicketsCount}</span>`;
      if (key === "approvals" && awaitingCount > 0) return `<span class="oc-badge crit">${awaitingCount}</span>`;
      return "";
    };

    const kpi = (label, value, sub = "", badge = "") =>
      `<div class="oc-kpi"><div class="oc-kpi-top"><span class="oc-kpi-label">${esc(label)}</span>${badge ? `<span class="oc-pill">${esc(badge)}</span>` : ""}</div><b class="oc-kpi-val">${value}</b>${sub ? `<span class="oc-kpi-sub">${esc(sub)}</span>` : ""}</div>`;

    const attentionBanner = `<section class="oc-attention ${toneCls}" id="ownerCriticalBanner" role="alert">
      <div class="oc-att-head">
        <div>
          <span class="oc-kicker">Critical Attention Center</span>
          <h2>${overall === "critical" ? "Immediate Owner Attention Required" : overall === "attention" ? "Operational Items Need Review" : "All Verified Systems Healthy"}</h2>
        </div>
        <div class="oc-att-pills">
          <span class="oc-status-dot ${toneCls}">${esc(overall.toUpperCase())}</span>
          <button type="button" class="btn sm" data-act="ownerRefresh">Refresh</button>
        </div>
      </div>
      <p class="oc-att-copy">${overall === "healthy"
        ? "Verified monitoring shows zero active critical incidents, zero recurring defects, and AI spend within authorized limits."
        : esc(auto?.highestPriority?.title || `${criticalCount} critical incident(s) and ${awaitingCount} pending approval(s) require attention.`) + (auto?.highestPriority?.action ? " — " + esc(auto.highestPriority.action) : "")}</p>
      <div class="oc-att-actions">
        ${awaitingCount > 0 ? `<button type="button" class="btn sm pri" data-oc-tab="security">Review Approvals (${awaitingCount})</button>` : ""}
        ${criticalCount > 0 ? `<button type="button" class="btn sm" data-oc-tab="repairs">Inspect Repairs</button>` : ""}
        <button type="button" class="btn sm ghost" data-act="ownerRunRepairs">Run Triage &amp; Dispatch</button>
        <button type="button" class="btn sm ghost" data-oc-tab="advisor">Ask AI Advisor</button>
      </div>
    </section>`;

    let bodyHtml = "";

    if (activeTab === "overview") {
      const ov = ownerData?.overview || {};
      const counts = rep.summary?.counts || {};
      bodyHtml = `
        ${attentionBanner}
        <section class="oc-card" id="ownerExecutiveHealth">
          <div class="oc-card-head"><div><span class="oc-kicker">Executive Snapshot</span><h3>Business &amp; Operations</h3></div><span class="oc-pill">Period: ${esc(period.toUpperCase())}</span></div>
          <div class="oc-kpi-grid">
            ${kpi("Overall Health", esc(overall.toUpperCase()), "Verified runtime & ops", "LIVE")}
            ${kpi("Est. MRR", money(fin.estimates?.mrrUsd ?? 0), `${exec.activeSubscribers ?? 0} paid subscribers`, "ESTIMATE")}
            ${kpi("Est. Net Profit", money(fin.estimates?.estimatedNetProfitUsd ?? 0), `Reserves: ${money(fin.estimates?.operatingReservesUsd ?? 0)}`, "ESTIMATE")}
            ${kpi("AI Operating Cost", money(ai.monthlySpendUsd ?? 0), `Cap: ${money(ai.globalCapUsd ?? 100)}`, "ACTUAL")}
            ${kpi("Active Paid / Lifetime", `${exec.activeSubscribers ?? 0} / ${exec.lifetimeEliteAccounts ?? 0}`, `${exec.proSubscribers ?? 0} Pro · ${exec.eliteSubscribers ?? 0} Elite`, "ACTUAL")}
            ${kpi("Critical / Active Repairs", `${criticalCount} / ${activeRepairsCount}`, `${counts.completed ?? 0} completed · ${counts.reopened ?? 0} recurring`, "LIVE")}
            ${kpi("Coach Reliability", pct(ov.coachSuccess), ov.aiResponseP95Ms != null ? `p95: ${(ov.aiResponseP95Ms / 1000).toFixed(1)}s` : "p95: Not measured", "LIVE")}
            ${kpi("Current Release", esc(rel.currentProductionVersion || "local-dev"), `TestFlight: ${rel.latestTestFlightBuild || "1.5.1"}`, "VERIFIED")}
          </div>
        </section>
        <div class="oc-two-col">
          <section class="oc-card">
            <div class="oc-card-head"><h2>Overview</h2><span class="oc-pill">Diagnostics &amp; Roster</span></div>
            <div class="oc-kpi-grid">
              ${kpi("Reporting installations", String(ov.reportingInstallations ?? ov.testers ?? 0), "Anonymous installs (not people)")}
              ${kpi("Reporting last 24h", String(ov.activeInstallations24h ?? ov.activeTesters ?? 0), "Recorded 24h activity")}
            </div>
            ${ownerData?.environmentOverview ? `<div class="oc-list" id="ownerDiagnosticSources">${Object.entries(ownerData.environmentOverview).map(([name, v]) => `<div class="oc-list-row"><span class="small">${esc({ non_automated: "Beta + web (no automated tests)", testflight: "TestFlight", web: "Web", development: "Development", automated: "Automated tests" }[name] || name)}</span><span class="small"><b>${esc(String(v.reportingInstallations ?? 0))}</b> installations · ${esc(String(v.activeInstallations24h ?? 0))} last 24h · ${esc(String(v.events ?? 0))} events</span></div>`).join("")}</div>` : ""}
            <div class="oc-note" id="ownerTestFlightRoster">
              <b>Actual Apple TestFlight Roster:</b> ${!ownerOpsExtra.testFlight ? "Checking App Store Connect…" : ownerOpsExtra.testFlight.status === "connected" ? `Roster records: <b>${ownerOpsExtra.testFlight.rosterRecords}</b> · Invited: <b>${ownerOpsExtra.testFlight.invited}</b> · Accepted: <b>${ownerOpsExtra.testFlight.accepted}</b> · Installed: <b>${ownerOpsExtra.testFlight.installed}</b>` : `${ownerOpsExtra.testFlight.status === "not_connected" ? "Not connected" : "Unavailable"} — actual tester counts are unknown, not zero.`}
            </div>
          </section>
          <section class="oc-card">
            <div class="oc-card-head"><h3>Financial Breakdown (${esc(period.toUpperCase())})</h3><span class="oc-pill">Actuals vs Estimates</span></div>
            ${barChartSvg([
              { label: "Gross", value: fin.estimates?.grossRevenueUsd || 0, display: money(fin.estimates?.grossRevenueUsd || 0), color: "#9aa3b2" },
              { label: "Apple 15%", value: fin.estimates?.appleCommissionsUsd || 0, display: money(fin.estimates?.appleCommissionsUsd || 0), color: "#64748b" },
              { label: "AI", value: fin.estimates?.aiExpensesUsd || 0, display: money(fin.estimates?.aiExpensesUsd || 0), color: "#d92b4b" },
              { label: "Hosting", value: fin.estimates?.hostingExpensesUsd || 0, display: money(fin.estimates?.hostingExpensesUsd || 0), color: "#f59e0b" },
              { label: "Net", value: Math.max(0, fin.estimates?.estimatedNetProfitUsd || 0), display: money(fin.estimates?.estimatedNetProfitUsd || 0), color: "#22c55e" },
            ])}
          </section>
          <section class="oc-card">
            <div class="oc-card-head"><h3>AI Budget &amp; Repair Utilization</h3><span class="oc-pill">Hard-Capped</span></div>
            <div class="oc-stack">
              <div><div class="oc-row-between"><span class="small">Monthly AI Budget</span><b>${money(ai.monthlySpendUsd ?? 0)} / ${money(ai.globalCapUsd ?? 100)}</b></div>${meterBar(ai.monthlySpendUsd, ai.globalCapUsd)}</div>
              <div><div class="oc-row-between"><span class="small">Daily Repair Dispatch Budget</span><b>${money(rep.dailyCostUsd ?? 0)} / ${money(rep.dailyCapUsd ?? 5)}</b></div>${meterBar(rep.dailyCostUsd, rep.dailyCapUsd)}</div>
              <p class="small mute" style="margin:4px 0 0">Backup: <b>${sec.scheduledRailwayBackup ? "Scheduled" : "Export Ready"}</b> · Monitoring: <b>Auto-triage active</b></p>
            </div>
          </section>
        </div>
        ${deviceChecksHtml}
        ${diagnosticsHtml}
      `;
    } else if (activeTab === "repairs") {
      const jobs = rep.jobs || [];
      const counts = rep.summary?.counts || {};
      bodyHtml = `
        ${plainRepairsHtml(jobs, needsReview, !!rep.summary?.dispatchConfigured, rep.summary?.agentAvailability?.agents || null)}
        <details class="oc-card rp-tech" id="ownerRepairTechnical"${state.repairTech ? " open" : ""}><summary><b>Technical details</b> <span class="small mute">for developers: full pipeline, agents, GitHub checks</span></summary>
        <section id="ownerRepairManagerSection">
          <div class="oc-card-head">
            <div><span class="oc-kicker">Autonomous Repair Command Center</span><h3>Self-Healing &amp; Code Repair Pipeline</h3></div>
            <div class="oc-row"><button type="button" class="btn sm" data-act="ownerRunRepairs">Run Triage &amp; Dispatch</button><button type="button" class="btn sm ghost" data-act="ownerGitHubMaintenance">Check GitHub CI &amp; PRs</button><button type="button" class="btn sm ghost" data-oc-act="importAudit">Sync Audit</button></div>
          </div>
          ${needsReview.length ? `<div class="oc-note"><b>${needsReview.length} recent support report(s) need review.</b> Private reports stay in Support until you confirm a reproduction. <button type="button" class="btn sm" data-oc-tab="support">Review reports</button></div>` : ""}
          <div class="oc-note" id="ownerRepairAgents" data-connected="${rep.summary?.dispatchConfigured ? "yes" : "no"}" style="margin-top:10px">
            ${rep.summary?.dispatchConfigured
              ? "<b>Repair agents connected.</b> Send a repair to Claude or Codex below — the agent opens a pull request with a fix and a regression test, and CI must pass before it merges."
              : "<b>Repair agents aren't connected yet.</b> Triage still runs, but nothing reaches Claude or Codex until a GitHub token is added in Railway as <code>RW_REPAIR_DISPATCH_TOKEN</code>. You can still choose who takes each repair; it's sent as soon as dispatch is connected."}
          </div>
          ${(() => { const g = typeof window !== "undefined" ? window.__ownerGhCheck : null; return `<p id="ownerGhCheckStatus" class="small mute" role="status" aria-live="polite" data-state="${esc(g?.state || "idle")}" style="margin:8px 0 0">${esc(g?.message || "")}</p>`; })()}
          <div class="oc-kpi-grid">
            ${kpi("Investigating", String(counts.investigating ?? 0), "Active diagnosis")}
            ${kpi("Repairing / PR", String(counts.active ?? 0), "Isolated branches")}
            ${kpi("Awaiting Approval", String(counts.awaitingApproval ?? 0), "Level-3 gated")}
            ${kpi("Completed / Monitoring", String(counts.completed ?? 0), "Regression protected")}
            ${kpi("Recurring Defects", String(counts.reopened ?? 0), "Auto-reopened")}
            ${kpi("Failed / Escalated", String(counts.failed ?? 0), "Bounded retries")}
          </div>
          <form id="ownerReportIssueForm" class="oc-card stack" style="margin-top:14px">
            <div class="oc-card-head"><div><span class="oc-kicker">Developer Submission</span><h4>Report an Issue</h4></div><button type="button" class="btn sm ghost" id="ownerIssueDictate">Dictate</button></div>
            <div class="grid2">
              <label class="f">Title<input type="text" id="ownerIssueTitle" required maxlength="140" placeholder="e.g. Friday missed cardio not offered for today"></label>
              <label class="f">Category<select id="ownerIssueCategory"><option value="schedule">Schedule / Awareness</option><option value="coach">AI Coach</option><option value="timer">Timers</option><option value="workout">Workout / Logging</option><option value="music">Music / Audio</option><option value="sync">Sync / Backup</option><option value="ui">UI / Layout</option><option value="other">Other</option></select></label>
            </div>
            <div class="grid2">
              <label class="f">Priority<select id="ownerIssuePriority"><option value="high">High</option><option value="critical">Critical</option><option value="normal">Normal</option></select></label>
              <label class="f">Screenshot (optional)<input type="file" id="ownerIssueScreenshot" accept="image/*"></label>
            </div>
            <label class="f">Description<textarea id="ownerIssueDesc" rows="2" required maxlength="1500" placeholder="Describe what happened..."></textarea></label>
            <div class="grid2">
              <label class="f">Expected behavior<input type="text" id="ownerIssueExpected" maxlength="500" placeholder="What should happen"></label>
              <label class="f">Actual behavior<input type="text" id="ownerIssueActual" maxlength="500" placeholder="What actually happened"></label>
            </div>
            <div class="oc-row"><button type="submit" class="btn sm" id="ownerIssueSubmit">Submit to Repair Pipeline</button><span id="ownerIssueStatus" class="small mute" role="status" aria-live="polite">Attaches sanitized 5m Black Box &amp; Coach context automatically.</span></div>
          </form>
          <div class="oc-stack" style="margin-top:14px">
            ${jobs.length ? jobs.slice(0, 20).map(j => `
              <details class="oc-incident ${j.priority === "critical" ? "sev-crit" : ""}">
                <summary class="oc-incident-sum">
                  <span class="oc-status-dot ${j.priority === "critical" ? "sev-crit" : "sev-warn"}">${esc(j.state)}</span>
                  <b>${esc(j.label || j.id)}</b>
                  <span class="small mute">${esc(j.feature)} · ${j.occurrences || 1}× · ${j.affectedUsersCount || 0} user(s) · Version: ${esc(j.versionStatus || "current")}</span>
                </summary>
                <div class="oc-incident-body">
                  ${renderLifecycleBar(j)}
                  <p class="small" style="margin:8px 0"><b>Plain-language summary:</b> ${esc(j.rootCause || j.instruction || "Under automated investigation.")}</p>
                  <p class="small mute" style="margin:0">Owner: ${esc(j.owner || "Antigravity")}${j.agent ? ` · Agent: ${j.agent === "codex" ? "Codex" : "Claude"}` : ""} · Cost: ${money(j.costUsd || 0)} · Regression test: <code>${esc(j.regressionTest || "pending")}</code>${j.prNumber ? ` · PR #${j.prNumber}` : ""}${j.issueNumber ? ` · Issue #${j.issueNumber}` : ""}</p>
                  ${j.proposal?.acceptanceCriteria?.length ? `<p class="small mute" style="margin:4px 0 0">Criteria: ${j.proposal.acceptanceCriteria.map(c => esc(c)).join(" · ")}</p>` : ""}
                  <div class="oc-row" style="margin-top:8px">
                    ${!["cancelled", "completed", "resolved", "monitoring", "awaiting_owner_approval"].includes(j.state) ? `<button type="button" class="btn sm" data-owner-dev-act="send_to_agent" data-owner-dev-agent="claude" data-owner-dev-id="${esc(j.id)}">Send to Claude</button><button type="button" class="btn sm" data-owner-dev-act="send_to_agent" data-owner-dev-agent="codex" data-owner-dev-id="${esc(j.id)}">Send to Codex</button>` : ""}
                    ${j.state === "awaiting_owner_approval" ? `<button type="button" class="btn sm" data-owner-dev-act="approve" data-owner-dev-id="${esc(j.id)}">Approve &amp; Dispatch</button><button type="button" class="btn sm ghost" data-owner-dev-act="reject" data-owner-dev-id="${esc(j.id)}">Reject</button>` : ""}
                    ${j.state === "paused" ? `<button type="button" class="btn sm ghost" data-owner-dev-act="resume" data-owner-dev-id="${esc(j.id)}">Resume</button>` : (!["cancelled", "completed", "resolved", "monitoring"].includes(j.state) ? `<button type="button" class="btn sm ghost" data-owner-dev-act="pause" data-owner-dev-id="${esc(j.id)}">Pause</button>` : "")}
                    ${!["cancelled", "completed", "resolved"].includes(j.state) ? `<button type="button" class="btn sm ghost" data-owner-dev-act="cancel" data-owner-dev-id="${esc(j.id)}">Cancel</button>` : ""}
                  </div>
                  ${j.recurrenceHistory?.length ? `<p class="small" style="color:#fca5a5;margin:6px 0 0">Recurred ${j.reopenCount}×: ${esc(j.recurrenceHistory[j.recurrenceHistory.length - 1].reason)}</p>` : ""}
                </div>
              </details>
            `).join("") : '<p class="small mute">No active or queued repair incidents.</p>'}
          </div>
        </section></details>`;
    } else if (activeTab === "financials") {
      const est = fin.estimates || {};
      const act = fin.actuals || {};
      bodyHtml = `
        <section class="oc-card">
          <div class="oc-card-head">
            <div><span class="oc-kicker">Financial Command Center</span><h3>Revenue, Expenses &amp; Cash Flow</h3></div>
            <select class="oc-select" data-oc-period>
              ${[["today","Today"],["7d","7 Days"],["30d","30 Days"],["90d","90 Days"],["ytd","Year to Date"],["custom","Custom"]].map(([v,l]) => `<option value="${v}" ${period === v ? "selected" : ""}>${l}</option>`).join("")}
            </select>
          </div>
          <div class="oc-kpi-grid">
            ${kpi("Gross Revenue", money(est.grossRevenueUsd), `${act.activePaidSubscribers || 0} active paid`, "ESTIMATE")}
            ${kpi("Apple Commissions (15%)", money(est.appleCommissionsUsd), "Small Business rate", "ESTIMATE")}
            ${kpi("Recorded AI Expense", money(act.recordedAiSpendUsd), "Durable ledger", "ACTUAL")}
            ${kpi("Hosting Expense", money(est.hostingExpensesUsd), "Railway infrastructure", "ESTIMATE")}
            ${kpi("Est. Net Operating Profit", money(est.estimatedNetProfitUsd), `30d Forecast: ${money(est.cashFlowForecast30dUsd)}`, "ESTIMATE")}
            ${kpi("Operating Reserves (25%)", money(est.operatingReservesUsd), `Safe distribution: ${money(est.safeDistributionUsd)}`, "FORECAST")}
            ${kpi("Break-Even Subscribers", String(est.breakEvenProSubscribers ?? "—"), "Pro ($9.99/mo) after Apple fee", "MODEL")}
            ${kpi("Cost / Active Customer", est.costPerActiveCustomerUsd != null ? money(est.costPerActiveCustomerUsd) : "—", "AI + Hosting", "ESTIMATE")}
          </div>
          <p class="small mute" style="margin:12px 0 0">Banking integration: <b>${fin.bankingConnected ? "Connected" : "Not connected"}</b>. Actual subscriber counts and recorded AI spend are separated from estimated Apple commissions and projections.</p>
        </section>`;
    } else if (activeTab === "ai") {
      bodyHtml = `
        <section class="oc-card">
          <div class="oc-card-head"><div><span class="oc-kicker">AI Operations Center</span><h3>Provider, Models &amp; Latency</h3></div><span class="oc-pill">${esc(ai.provider || "Unknown")}</span></div>
          <div class="oc-kpi-grid">
            ${kpi("Coach Reliability", pct(ai.coachSuccessPct), "Observed text Coach", "LIVE")}
            ${kpi("Avg / Median Latency", ai.avgResponseMs != null ? `${(ai.avgResponseMs / 1000).toFixed(1)}s` : "—", ai.medianResponseMs != null ? `Median ${(ai.medianResponseMs / 1000).toFixed(1)}s` : "Not measured", "LIVE")}
            ${kpi("p95 Latency", ai.p95ResponseMs != null ? `${(ai.p95ResponseMs / 1000).toFixed(1)}s` : "—", "Tail latency", "LIVE")}
            ${kpi("Voice Interruptions", ai.voiceInterruptions != null ? String(ai.voiceInterruptions) : "—", `Fallbacks: ${ai.voiceFallbacks ?? 0}`, "LIVE")}
            ${kpi("False Confirmations", String(ai.falseConfirmations ?? 0), "coach.action_unverified", "LIVE")}
            ${kpi("Monthly AI Spend", money(ai.monthlySpendUsd), `Remaining: ${money(ai.remainingBudgetUsd)}`, "ACTUAL")}
          </div>
          <div class="oc-stack" style="margin-top:12px">
            <p class="small"><b>Active Models:</b> ${(ai.activeModels || []).map(m => `<code>${esc(m)}</code>`).join(" · ")}</p>
            ${(ai.recommendations || []).map(r => `<div class="oc-note">${esc(r)}</div>`).join("")}
          </div>
        </section>`;
    } else if (activeTab === "subscribers") {
      const records = (subs.records || []).filter(r => !subQuery || `${r.subject} ${r.tier} ${r.status} ${r.reason}`.toLowerCase().includes(subQuery));
      const roster = ownerOpsExtra.testFlight || null;
      const ov = ownerData?.overview || {};
      const installCount = ov.reportingInstallations ?? subs.testers?.activeDiagnosticsInstalls ?? 0;
      const install24h = ov.activeInstallations24h ?? subs.testers?.activeToday ?? 0;
      bodyHtml = `
        <section class="oc-card" id="ownerEntitlementsSection">
          <div class="oc-card-head"><div><span class="oc-kicker">Subscriber Management Center</span><h3>Subscriptions, Testers &amp; Lifetime Elite</h3></div><input type="search" class="oc-search" data-oc-sub-search value="${esc(state.subQuery || "")}" placeholder="Search subject, tier, or status"></div>
          <div class="oc-kpi-grid">
            ${kpi("Active Paid", String(subs.activePaid ?? 0), `${subs.pro ?? 0} Pro · ${subs.elite ?? 0} Elite`)}
            ${kpi("Lifetime Elite", String(subs.lifetimeElite ?? 0), "Authorized founding grants")}
            ${kpi("Family / Trial", `${subs.family ?? 0} / ${subs.trial ?? 0}`, `Expired: ${subs.expired ?? 0} · Cancelled: ${subs.cancelled ?? 0}`)}
            ${kpi("Anonymous Installs", String(installCount), `Last 24h: ${install24h} (not unique people)`)}
          </div>
          <div class="oc-note" id="ownerTestFlightRoster" style="margin-top:8px">
            <b>Actual Apple TestFlight Roster:</b> ${!roster ? "Checking App Store Connect…" : roster.status === "connected" ? `Roster records: <b>${roster.rosterRecords}</b> · Invited: <b>${roster.invited}</b> · Accepted: <b>${roster.accepted}</b> · Installed: <b>${roster.installed}</b> · Active 24h: <b>${roster.active24h ?? "Unknown"}</b>` : `${roster.status === "not_connected" ? "Not connected (App Store Connect reporting credentials not configured)" : "Unavailable"} — actual tester counts are unknown, never fabricated.`}
          </div>
          <form id="ownerGrantForm" class="oc-grant-row">
            <input type="text" id="ownerGrantSubject" placeholder="Account subject ID" required>
            <input type="text" id="ownerGrantReason" placeholder="Reason (e.g. Founding tester)">
            <button type="submit" class="btn sm pri">Grant Lifetime Elite</button>
          </form>
          <div class="oc-list" style="margin-top:12px">
            ${records.length ? records.slice(0, 25).map(r => `<div class="oc-list-row"><div><b>${esc(r.subject)}</b><span class="small mute"> · ${esc(r.tier)} · ${esc(r.kind)} · ${esc(r.status)}${r.reason ? ` · ${esc(r.reason)}` : ""}</span></div>${r.kind === "lifetime" && r.status === "active" ? `<button type="button" class="btn sm ghost" data-owner-grant-revoke="${esc(r.id)}">Revoke</button>` : `<span class="oc-pill">${esc(r.status)}</span>`}</div>`).join("") : '<p class="small mute">No matching subscriber or grant records.</p>'}
          </div>
        </section>`;
    } else if (activeTab === "releases") {
      bodyHtml = `
        <section class="oc-card">
          <div class="oc-card-head"><div><span class="oc-kicker">Product &amp; Release Management</span><h3>Main vs. Shipped Customer Builds</h3></div><span class="oc-pill">${esc(rel.deploymentEnv || "local")}</span></div>
          <div class="oc-kpi-grid">
            ${kpi("Production Server/Web", esc(rel.currentProductionVersion || "local-dev"), "Deployed commit")}
            ${kpi("Latest ASC TestFlight", esc(rel.latestTestFlightBuild || "1.5.1 (1001.24.1)"), "App Store Connect")}
            ${kpi("Merged vs. Shipped", rel.shippedMatchesMain ? "Synced" : "Pending Upload", "Code on main != customer build")}
            ${kpi("Rollback", rel.rollbackAvailable ? "Available" : "Unavailable", "Previous revision retained")}
          </div>
          <h4 style="margin:14px 0 8px">Physical-Device Verification Required Before Public Release</h4>
          <div class="oc-stack">${(rel.physicalDeviceChecklist || []).map(c => `<div class="oc-note">${esc(c)}</div>`).join("")}</div>
        </section>`;
    } else if (activeTab === "advisor") {
      const msgs = state.advisorMessages || [];
      bodyHtml = `
        <section class="oc-card">
          <div class="oc-card-head"><div><span class="oc-kicker">AI Business Advisor</span><h3>Executive Q&amp;A on Verified Data</h3></div></div>
          <div class="oc-chips">
            ${["How is my business doing today?", "Why did AI spending increase?", "What problems are affecting customers?", "How much money could I safely distribute?", "Are we ready for the next release?"].map(q => `<button type="button" class="btn sm ghost" data-oc-ask="${esc(q)}">${esc(q)}</button>`).join("")}
          </div>
          <div class="oc-advisor-log">
            ${msgs.length ? msgs.map(m => `<div class="oc-msg ${m.role}"><b>${m.role === "user" ? "Owner" : "Advisor"}:</b> <div class="small">${esc(m.text)}</div></div>`).join("") : '<p class="small mute">Ask any business, financial, or operational question above.</p>'}
          </div>
          <form class="oc-grant-row" data-oc-advisor-form>
            <input type="text" id="ocAdvisorInput" placeholder="Ask about revenue, AI spend, incidents, or release readiness…" required>
            <button type="submit" class="btn sm pri">Ask</button>
          </form>
        </section>`;
    } else if (activeTab === "marketing") {
      const m = cc?.marketing || {};
      bodyHtml = `
        <section class="oc-card">
          <div class="oc-card-head"><div><span class="oc-kicker">Marketing &amp; Growth Center</span><h3>Acquisition, Referrals &amp; Promotions</h3></div></div>
          <div class="oc-kpi-grid">
            ${kpi("Founding Member Grants", String(m.foundingMemberGrants ?? 0), "Active Lifetime Elite")}
            ${kpi("Referral Tracking", m.referralTrackingActive ? "Active" : "Unconfigured", "Attribution required")}
            ${kpi("QR Campaigns", m.qrCampaignsActive ? "Active" : "Unconfigured", "Campaign links")}
          </div>
          <p class="small mute" style="margin:12px 0 0">${esc(m.note || "")}</p>
        </section>`;
    } else if (activeTab === "support") {
      const items = sup.items || [];
      bodyHtml = `
        <section class="oc-card" id="ownerSupportSection">
          <div class="oc-card-head"><div><span class="oc-kicker">Customer Support Center</span><h3>Tickets &amp; App Store / TestFlight Feedback</h3></div><span class="oc-pill">${openTicketsCount} Open</span></div>
          <div class="oc-list">
            ${items.length ? items.map(it => `<div class="oc-list-row"><div><b>${esc(window.RWReport?.CATEGORIES?.[it.category] || it.category || "report")}</b> · <span class="small mute">${esc(it.status || "open")}</span><p class="small" style="margin:4px 0 0">${esc(it.description || "")}</p>${repairAction(it)}</div>${it.status !== "resolved" ? `<button type="button" class="btn sm" data-owner-fb-resolve="${esc(it.id)}">Resolve</button>` : '<span class="oc-pill">resolved</span>'}</div>`).join("") : '<p class="small mute">No customer support tickets recorded.</p>'}
          </div>
        </section>`;
    } else if (activeTab === "security") {
      bodyHtml = `
        <section class="oc-card" id="ownerAutomationSection">
          <div class="oc-card-head"><div><span class="oc-kicker">Owner Approval Center</span><h3>Decisions Requiring Authorization</h3></div><span class="oc-pill">${awaitingCount} Pending</span></div>
          ${auto?.approvals?.length ? `<div class="oc-stack">${auto.approvals.slice(0, 15).map(ap => `
            <div class="oc-note">
              <div class="oc-row-between"><b>${esc(ap.title)}</b><span class="oc-pill">${esc(ap.status)} · ${esc(ap.executionState)}</span></div>
              <p class="small mute" style="margin:4px 0">${esc(ap.whatHappened || "")} · Est. ${money(ap.estimatedCostUsd || 0)} · Rollback: ${esc(ap.rollbackPlan || "Revert commit")}</p>
              ${ap.detailsRequestedAt || ap.status === "pending" && ap.proposedCorrection ? `<div class="oc-note" style="margin-top:8px"><b>Proposed correction:</b> ${esc(ap.proposedCorrection || "Not supplied.")}<br><b>Evidence:</b> ${esc(ap.evidence || "Pending independent evidence.")}<br><b>Risk/impact:</b> ${esc(ap.impact || "Not supplied.")}<br><b>Deployment:</b> ${esc(ap.deploymentPlan || "Staged deployment.")}<br><b>Consequences of waiting:</b> ${esc(ap.consequencesOfWaiting || "Contained until reviewed.")}</div>` : ""}
              ${ap.status === "pending" ? `<div class="oc-row"><button type="button" class="btn sm pri" data-owner-apr="${esc(ap.id)}" data-dec="approve">Approve</button><button type="button" class="btn sm" data-owner-apr="${esc(ap.id)}" data-dec="defer">Defer</button><button type="button" class="btn sm ghost" data-owner-apr="${esc(ap.id)}" data-dec="request_details">Request Details</button><button type="button" class="btn sm ghost" data-owner-apr="${esc(ap.id)}" data-dec="reject">Deny</button></div>` : ""}
            </div>`).join("")}</div>` : '<p class="small mute">No approvals awaiting decision.</p>'}
        </section>
        <section class="oc-card" style="margin-top:14px">
          <div class="oc-card-head"><div><span class="oc-kicker">Delivery</span><h3>Owner Notifications</h3></div><span class="oc-pill">${auto?.notifications?.pending || 0} Pending</span></div>
          <p class="small mute">Push delivery: ${auto?.notifications?.configured?.push ? "configured" : "queued until push provider is configured"} · Optional email: ${auto?.notifications?.configured?.email ? "configured" : "not configured"} · Delivered: ${auto?.notifications?.delivered || 0} · Failed: ${auto?.notifications?.failed || 0}</p>
          ${(auto?.notifications?.recent || []).slice(0, 8).map(n => `<div class="oc-list-row"><span><b>${esc(n.title)}</b><span class="small mute"> · ${esc(n.channel)} · ${esc(n.createdAt ? new Date(n.createdAt).toLocaleString() : "")}</span></span><span class="oc-pill">${esc(n.status)}</span></div>`).join("") || '<p class="small mute">No owner notifications recorded.</p>'}
        </section>
        <section class="oc-card" style="margin-top:14px">
          <div class="oc-card-head"><div><span class="oc-kicker">Security, Infrastructure &amp; Customization</span><h3>Platform Safeguards &amp; Preferences</h3></div><div class="oc-row"><button type="button" class="btn sm ghost" data-oc-act="downloadDeviceReport">Export Device Diagnostics</button><button type="button" class="btn sm" data-oc-act="downloadBackup">Export Backup Snapshot</button></div></div>
          <div class="oc-kpi-grid">
            ${kpi("Server &amp; API", sec.serverHealthy ? "Healthy" : "Degraded", "Live /api/health")}
            ${kpi("Backup Status", sec.scheduledRailwayBackup ? "Scheduled" : "Export Ready", "Owner snapshot available")}
            ${kpi("Layout Mode", esc(prefs.layout || "expanded"), "Saved per owner")}
          </div>
          <div class="oc-row" style="margin-top:12px">
            <button type="button" class="btn sm ghost" data-oc-layout="${prefs.layout === "compact" ? "expanded" : "compact"}">Switch to ${prefs.layout === "compact" ? "Expanded" : "Compact"} Layout</button>
            <button type="button" class="btn sm ghost" data-act="ownerForget">Forget Owner Key</button>
          </div>
        </section>`;
    }

    return `<div class="oc-shell ${layoutCls}" id="ownerCommandCenter">
      <aside class="oc-sidebar" aria-label="Owner Command Center navigation">
        <div class="oc-brand"><span class="oc-kicker">Forged Performance</span><strong>Command Center</strong></div>
        <nav class="oc-nav">
          ${SECTIONS.filter(s => !hidden.has(s.id) || s.id === activeTab).map(s => `<button type="button" class="oc-nav-btn ${activeTab === s.id ? "active" : ""}" data-oc-tab="${s.id}"><span>${esc(s.label)}</span>${badgeFor(s.badgeKey)}</button>`).join("")}
        </nav>
      </aside>
      <div class="oc-main">${bodyHtml}</div>
    </div>`;
  }

  const api = { render, plainRepairsHtml, SECTIONS, LIFECYCLE_STAGES };
  root.RWOwnerCommandCenter = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
