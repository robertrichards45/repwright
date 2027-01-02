"use strict";

// Deterministic Autonomous Repair Manager (Level 1/2/3).
// Diagnostic submissions and customer feedback are untrusted: never turn raw
// free text, asserted severity, or user identifiers into executable agent prompts.
const fs = require("node:fs");
const path = require("node:path");
const D = require("./public/diagnostics");
const { createAutonomousProjectScope } = require("./autonomous-project-scope");

const MAX_JOBS = 40;
const ELIGIBLE_CODES = new Set([
  "app.error", "app.rejection", "app.freeze", "native.crash", "startup.failed", "startup.crash_loop",
  "save.failed", "save.unverified", "data.invariant",
  "coach.no_response", "coach.unprocessed", "coach.change_failed", "coach.action_unverified", "coach.false_refusal", "coach.quality_low", "coach.capability_gap",
  "voice.cutoff", "voice.playback", "voice.fallback", "voice.no_transcript", "wake.failed", "mic.failed",
  "ai.no_reply", "ai.provider", "ai.stalled", "ai.budget_exceeded",
  "workout.save_failed", "timer.silent", "timer.stalled", "music.interrupted",
  "builder.invalid", "builder.intent_violation", "builder.timeout", "builder.ai_failed", "builder.save_failed",
  "progression.failed", "exercise_art.mismatch", "nutrition.failed", "sync.failed",
  "health.import_failed", "health.save_failed", "watch.update_failed", "notifications.schedule_failed",
  "widget.update_failed", "subscription.verify_failed", "server.unavailable", "backup.failed",
  "deploy.failed", "perf.slow", "security.violation", "ci.test_failed", "ui.sync_failed", "recovery.failed",
]);

const ACTIVE_STATUSES = new Set(["assigned", "investigating", "fix-in-progress", "wont-fix"]);

// Repair authorization levels per Master Directive:
// - level1: bounded internal runtime recovery (safe, reversible, automatic)
// - level2: eligible low-risk software repair assignment (issue -> PR -> CI -> low-risk deploy -> monitor)
// - level3: consequential security, privacy, billing, destructive data, or infra changes (requires owner approval)
const LEVEL3_FEATURES = new Set(["auth", "subscriptions", "subscription", "privacy", "security", "account_deletion", "billing", "infra", "backup", "deploy"]);

function classifyVersionStatus(builds = [], currentVersion = "") {
  const list = Array.isArray(builds) ? builds.filter(Boolean) : [];
  if (!list.length) return "unknown";
  if (!currentVersion) return "current";
  const cur = String(currentVersion).trim();
  if (list.some(b => b === cur || b.endsWith(`+${cur}`) || b.startsWith(`${cur}+`))) return "current";
  return "historical";
}

function authorizationLevelFor(feature, severity) {
  if (LEVEL3_FEATURES.has(feature)) return "level3_owner_approval";
  if (severity === "critical") return "level2_or_3_review";
  return "level2_eligible";
}

function planRepairs(events, { statuses = {}, now = Date.now(), regressionRegistry = {}, dispatchConfigured = false, currentVersion = "" } = {}) {
  const cutoff = now - 7 * 864e5;
  const safe = [];
  const seen = new Set();
  for (const e of events || []) {
    const allowedEnv = e && (["testflight", "web"].includes(e.env) || (e.env === "ci" && e.code === "ci.test_failed"));
    if (!allowedEnv || !ELIGIBLE_CODES.has(e.code) ||
        !Number.isFinite(e.at) || e.at < cutoff || e.at > now || !e.id || seen.has(e.id) ||
        !["confirmed", "suspected", "recovered"].includes(e.class)) continue;
    seen.add(e.id);
    const [feature, severity] = D.CODES[e.code];
    // Preserve sanitized diagnostic metadata (no free-form user content).
    safe.push({
      id: e.id,
      code: e.code,
      feature,
      severity,
      at: e.at,
      class: e.class,
      recovered: e.recovered === true,
      tester: e.tester || null,
      build: e.build || null,
      stage: e.stage || e.lastStage || null,
      op: e.op || null,
      outcome: e.outcome || null,
      detail: e.detail ? D.redact(e.detail, 120) : null,
      env: e.env,
    });
  }

  const jobs = [];
  for (const issue of D.aggregate(safe, { statuses, now })) {
    if (ACTIVE_STATUSES.has(issue.status) || issue.status === "resolved") continue;
    const unresolved = issue.count - issue.recovered;
    // Repeated recovered issues deserve a permanent fix too, but one successful
    // recovery alone does not consume a development slot.
    if (issue.count < 2 && (issue.severity !== "critical" || unresolved === 0)) continue;
    const authLevel = authorizationLevelFor(issue.feature, issue.severity);
    const regEntry = regressionRegistry[issue.id] || regressionRegistry[issue.code] || null;
    const versionStatus = classifyVersionStatus(issue.builds, currentVersion);
    const lastSample = issue.samples?.[issue.samples.length - 1] || {};
    jobs.push({
      id: issue.id,
      code: issue.code,
      feature: issue.feature,
      label: issue.label,
      priority: issue.severity === "critical" ? "critical" : "normal",
      owner: D.OWNERS[issue.feature] || "Codex",
      occurrences: issue.count,
      unresolved,
      recovered: issue.recovered,
      affectedUsersCount: issue.testers || 0,
      affectedVersions: issue.builds || [],
      versionStatus,
      diagnosticEvidence: {
        stage: issue.stage || lastSample.stage || null,
        op: issue.op || lastSample.op || null,
        outcome: lastSample.outcome || null,
        detail: lastSample.detail || null,
        builds: issue.builds || [],
      },
      first: issue.first,
      last: issue.last,
      returned: !!issue.returned,
      stillFailing: !!issue.stillFailing,
      authorizationLevel: authLevel,
      requiresOwnerApproval: authLevel === "level3_owner_approval",
      regressionTest: regEntry ? regEntry.testFile : null,
      state: issue.returned ? "reopened" : "ready-for-triage",
      automaticDeployment: !!(dispatchConfigured && authLevel === "level2_eligible" && versionStatus !== "historical"),
      instruction: "Reproduce the named failure with synthetic data, implement an isolated fix, add permanent regression tests, and submit for verified integration.",
    });
  }

  jobs.sort((a, b) => Number(b.priority === "critical") - Number(a.priority === "critical")
    || Number(b.returned) - Number(a.returned)
    || b.unresolved - a.unresolved
    || b.occurrences - a.occurrences
    || b.last - a.last);

  return {
    mode: dispatchConfigured ? "active" : "triage-only",
    generated: now,
    total: jobs.length,
    jobs: jobs.slice(0, MAX_JOBS),
  };
}

// Which coding agent picks a repair up. Codex owns backend and bugs; Claude owns everything else it is assigned.
const REPAIR_AGENTS = { codex: "Codex", claude: "Claude" };
function repairAgentFor(job = {}) {
  if (REPAIR_AGENTS[job.agent]) return job.agent;
  return job.owner === "Codex" ? "codex" : "claude";
}
// Explicit Claude handoff only. Codex issue mentions are currently unsupported. Automatic repairs use the workflow.
function repairAgentHandoff(agent) {
  const who = agent === "claude" ? "@claude" : "Repair agent";
  return `${who} please fix this defect.\n\n` +
    "- Read AGENTS.md / CLAUDE.md and docs/DEVELOPMENT_COORDINATION.md first; don't overwrite another agent's work.\n" +
    "- Find the root cause from the details above, fix it, and add a regression test that fails without the fix.\n" +
    "- Run `npm test` and the relevant browser tests, then open a pull request that references this issue. Do not merge it yourself.\n" +
    "- Never put keys, passcodes or personal data in code, logs or the PR.";
}
const DISPATCH_SETUP_HINT = "Repair dispatch isn't connected, so nothing was sent to Claude or Codex. Add a GitHub token as RW_REPAIR_DISPATCH_TOKEN in Railway to turn it on.";

function createGitHubRepairAdapter({
  token,
  repo,
  projectScope = createAutonomousProjectScope(),
  fetchFn = typeof fetch === "function" ? fetch : null,
} = {}) {
  token = token ?? projectScope.repairToken;
  repo = repo ?? projectScope.repository;
  const configured = !!(token && repo && fetchFn);
  async function gh(method, apiPath, body) {
    if (!configured) return { ok: false, unconfigured: true, error: "GitHub dispatch token not configured." };
    const r = await fetchFn(`https://api.github.com/repos/${repo}${apiPath}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "user-agent": "BeyondRep-RepairManager/1.0",
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, status: r.status, data } : { ok: false, status: r.status, error: data.message || `GitHub HTTP ${r.status}` };
  }
  return {
    configured,
    repo,
    async createIssue({ title, body, labels = ["autonomous-repair", "black-box"] }) {
      const res = await gh("POST", "/issues", { title, body, labels });
      if (!res.ok) return res;
      return { ok: true, issueNumber: res.data.number, issueUrl: res.data.html_url };
    },
    async commentIssue({ issueNumber, body }) {
      const n = Number(issueNumber);
      if (!Number.isSafeInteger(n) || n <= 0) return { ok: false, error: "Invalid issue number." };
      const res = await gh("POST", `/issues/${n}/comments`, { body });
      if (!res.ok) return res;
      return { ok: true, commentUrl: res.data?.html_url || null };
    },
    async issueState(issueNumber) {
      const n = Number(issueNumber);
      if (!Number.isSafeInteger(n) || n <= 0) return null;
      const res = await gh("GET", `/issues/${n}`);
      if (!res.ok || res.data?.number !== n || res.data.pull_request) return null;
      return res.data.state;
    },
    async removeIssueLabel({ issueNumber, label }) {
      const n = Number(issueNumber);
      if (!Number.isSafeInteger(n) || n <= 0 || !/^[A-Za-z0-9_.-]{1,64}$/.test(String(label || ""))) return { ok: false, error: "Invalid issue label." };
      const res = await gh("DELETE", `/issues/${n}/labels/${encodeURIComponent(label)}`);
      return res.ok ? { ok: true } : res;
    },
    async dispatchWorkflow({ workflow = "autonomous-repair-live.yml", ref = "main", inputs = {} }) {
      const res = await gh("POST", `/actions/workflows/${workflow}/dispatches`, { ref, inputs });
      if (!res.ok && workflow === "autonomous-repair-live.yml" && [403, 404, 422].includes(res.status)) {
        const fallback = await gh("POST", "/dispatches", { event_type: "autonomous-repair", client_payload: inputs });
        if (fallback.ok) return { ok: true, workflow, ref, runId: null, transport: "repository_dispatch" };
      }
      if (!res.ok) return res;
      return { ok: true, workflow, ref, runId: res.data?.workflow_run_id || null };
    },
    async listOpenPullRequests() {
      const res = await gh("GET", "/pulls?state=open&per_page=50");
      if (!res.ok) return [];
      return (Array.isArray(res.data) ? res.data : []).map(pr => ({
        number: pr.number,
        title: pr.title || "",
        branch: pr.head?.ref || "",
        url: pr.html_url || "",
        author: pr.user?.login || "",
      }));
    },
    async listMergedPullRequests({ base = "main", limit = 50 } = {}) {
      const perPage = Math.min(Math.max(1, Number(limit) || 50), 100);
      const res = await gh("GET", `/pulls?state=closed&base=${encodeURIComponent(base)}&sort=updated&direction=desc&per_page=${perPage}`);
      if (!res.ok) return null;
      return (Array.isArray(res.data) ? res.data : []).filter(pr => pr?.merged_at).map(pr => ({
        number: pr.number,
        title: pr.title || "",
        body: pr.body || "",
        branch: pr.head?.ref || "",
        url: pr.html_url || "",
        author: pr.user?.login || "",
        mergedAt: pr.merged_at || "",
        mergeCommitSha: pr.merge_commit_sha || "",
      }));
    },
    async isCommitReachable({ base, head }) {
      if (!/^[a-fA-F0-9]{7,40}$/.test(String(base || "")) || !/^[a-fA-F0-9]{7,40}$/.test(String(head || ""))) return false;
      const res = await gh("GET", `/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
      return Boolean(res.ok && ["ahead", "identical"].includes(String(res.data?.status || "").toLowerCase()));
    },
    async listBranches() {
      const res = await gh("GET", "/branches?per_page=50");
      if (!res.ok) return [];
      return (Array.isArray(res.data) ? res.data : []).map(b => b.name).filter(Boolean);
    },
    async createBranch({ branch, fromRef = "main" }) {
      const refRes = await gh("GET", `/git/ref/heads/${encodeURIComponent(fromRef)}`);
      if (!refRes.ok || !refRes.data?.object?.sha) return { ok: false, error: refRes.error || "Base ref not found" };
      const res = await gh("POST", "/git/refs", { ref: `refs/heads/${branch}`, sha: refRes.data.object.sha });
      if (!res.ok) return res;
      return { ok: true, branch, sha: refRes.data.object.sha };
    },
    async upsertFile({ branch, filePath, content, message }) {
      const existing = await gh("GET", `/contents/${filePath}?ref=${encodeURIComponent(branch)}`);
      const body = {
        message: message || `Autonomous repair update: ${filePath}`,
        content: Buffer.from(String(content), "utf8").toString("base64"),
        branch,
        ...(existing.ok && existing.data?.sha ? { sha: existing.data.sha } : {}),
      };
      const res = await gh("PUT", `/contents/${filePath}`, body);
      if (!res.ok) return res;
      return { ok: true, commitSha: res.data?.commit?.sha || null };
    },
    async createPullRequest({ branch, title, body, base = "main" }) {
      const res = await gh("POST", "/pulls", { title, body, head: branch, base });
      if (!res.ok) return res;
      return { ok: true, prNumber: res.data.number, prUrl: res.data.html_url };
    },
    async findRepairExecution(job) {
      const receipt = job.dispatchReceipt;
      if (!receipt || !job.issueNumber) return null;
      const claude = receipt.transport === "claude_issue_comment";
      const workflow = claude ? "claude-repair.yml" : "autonomous-repair-live.yml";
      const name = claude ? `Claude repair #${job.issueNumber}` : `Automatic repair #${job.issueNumber} (${receipt.workflowJobId || job.id})`;
      const runs = await gh("GET", `/actions/workflows/${workflow}/runs?per_page=50`);
      if (!runs.ok) return null;
      const run = (runs.data?.workflow_runs || []).find(r => 
        (job.workflowRunId && String(r.id) === String(job.workflowRunId)) ||
        (r.display_title === name && Date.parse(r.created_at || "") >= receipt.requestedAt - 1000));
      if (!run) return null;
      const steps = await gh("GET", `/actions/runs/${run.id}/jobs?per_page=50`);
      if (!steps.ok) return null;
      const agentStep = (steps.data?.jobs || []).flatMap(j => j.steps || []).find(step => step.name === (claude ? "Run Claude" : "Run repair agent"));
      const started = Boolean(agentStep && (agentStep.status === "in_progress" || (agentStep.status === "completed" && !["skipped", "cancelled"].includes(agentStep.conclusion))));
      const failed = run.status === "completed" && (run.conclusion !== "success" || !started);
      return { runId: run.id, started, failed, completed: run.status === "completed", url: run.html_url || null };
    },
    async listFailedWorkflowRuns({ branch = "main", limit = 10 } = {}) {
      const perPage = Math.min(Math.max(1, Number(limit) || 10), 30);
      const res = await gh("GET", `/actions/runs?branch=${encodeURIComponent(branch)}&status=failure&per_page=${perPage}`);
      if (!res.ok) return null;
      const runs = Array.isArray(res.data?.workflow_runs) ? res.data.workflow_runs : [];
      return runs.map(r => ({
        id: r.id,
        name: r.name || "workflow",
        workflowId: r.workflow_id || null,
        headSha: r.head_sha || "",
        branch: r.head_branch || branch,
        url: r.html_url || "",
        createdAt: r.created_at || "",
      }));
    },
    async listFailedRepairIssues({ limit = 50 } = {}) {
      const perPage = Math.min(Math.max(1, Number(limit) || 50), 100);
      const res = await gh("GET", `/issues?state=open&labels=autonomous-repair-failed&per_page=${perPage}`);
      if (!res.ok) return null;
      return (Array.isArray(res.data) ? res.data : []).filter(issue => issue.state === "open" && !issue.pull_request).map(issue => ({ number: issue.number, url: issue.html_url || "", title: issue.title || "" }));
    },
  };
}

function createRepairPipeline(dir, {
  now = () => Date.now(),
  github = null,
  ownerAutomation = null,
  currentVersion = "",
  maxConcurrentJobs = 3,
  maxDailyDispatches = 10,
  maxAttemptsPerIssue = 3,
  perIncidentBudgetUsd = 1.5,
  dailyCostCeilingUsd = 5.0,
  monthlyCostCeilingUsd = 25.0,
  projectScope = createAutonomousProjectScope(),
  warn = () => {},
} = {}) {
  const file = dir && path.isAbsolute(dir) ? path.join(dir, projectScope.ledgerRelativePath) : null;
  const gh = github || createGitHubRepairAdapter({ projectScope });
  let state = null;
  // All asynchronous queue entrypoints share this lock; internal calls use the
  // unwrapped implementations so reconciliation cannot deadlock itself.
  let queue = Promise.resolve();
  function serial(fn) {
    return (...args) => {
      const result = queue.then(() => fn(...args));
      queue = result.catch(() => {});
      return result;
    };
  }

  const noRedispatchStates = new Set(["repair_dispatched", "pr_opened", "monitoring", "resolved", "deployed", "paused", "cancelled", "escalation_required", "ci_failed", "rolled_back"]);
  function alreadyDispatched(job) {
    return noRedispatchStates.has(job.state) || job.issueRequestPending === true || job.dispatchRequestPending === true ||
      (job.dispatchReceipt && !["failed", "reopened"].includes(job.state));
  }

  // Save a write-ahead receipt before every irreversible GitHub request. A
  // timeout or process crash is ambiguous, not permission to send it again.
  async function createIssueOnce(job, payload) {
    if (job.issueNumber) return { ok: true, issueNumber: job.issueNumber, issueUrl: job.issueUrl };
    if (job.issueRequestPending) return { ok: false, error: "Issue creation is unconfirmed; inspect GitHub before retrying." };
    job.issueRequestPending = true;
    if (!save()) { delete job.issueRequestPending; return { ok: false, error: "Repair ledger unavailable." }; }
    let result;
    try { result = await gh.createIssue({ ...payload, body: payload.body.replace(/@(claude|codex)\b/gi, "$1") }); }
    catch { return { ok: false, error: "Issue creation is unconfirmed; inspect GitHub before retrying." }; }
    if (result?.ok && (result.issueNumber || result.number)) {
      job.issueNumber = result.issueNumber || result.number;
      job.issueUrl = result.issueUrl || null;
    } else if (result?.ok || !result || !result.status || result.status >= 500) {
      return { ok: false, error: "Issue creation is unconfirmed; inspect GitHub before retrying." };
    }
    delete job.issueRequestPending;
    save();
    return result;
  }

  async function dispatchOnce(job, payload) {
    if (job.dispatchRequestPending) return { ok: false, error: "Dispatch acceptance is unconfirmed; inspect GitHub before retrying." };
    // A cached failure or delayed webhook must not resurrect a closed issue.
    // Check before clearing labels, recording an attempt or spending provider budget.
    if (job.issueNumber && typeof gh.issueState === "function") {
      let state;
      try { state = await gh.issueState(job.issueNumber); } catch { state = null; }
      if (state === "closed") {
        job.state = "historical_only";
        job.updatedAt = now();
        const message = "Linked GitHub issue is closed. No repair was sent or verified.";
        pushHistory(job, job.state, message);
        save();
        return { ok: false, error: message };
      }
      if (state !== "open") return { ok: false, error: "Cannot verify the linked GitHub issue is open. No repair was sent." };
    }
    if (job.state === "failed" && job.issueNumber && typeof gh.removeIssueLabel === "function") {
      const removed = await gh.removeIssueLabel({ issueNumber: job.issueNumber, label: "autonomous-repair-failed" }).catch(() => null);
      if (!removed?.ok && removed?.status !== 404) return { ok: false, error: "Cannot clear the previous failure marker. No repair was sent." };
    }
    job.dispatchRequestPending = true;
    if (!save()) { delete job.dispatchRequestPending; return { ok: false, error: "Repair ledger unavailable." }; }
    let result;
    try { result = await gh.dispatchWorkflow(payload); }
    catch (err) { job.lastDispatchError = "Dispatch acceptance is unconfirmed; inspect GitHub before retrying."; save(); return { ok: false, error: job.lastDispatchError }; }
    if (result?.ok) {
      delete job.agentStartedAt;
      job.dispatchReceipt = { transport: result.transport || "workflow_dispatch", requestedAt: now(), workflowJobId: payload.inputs?.job_id, status: "accepted_unverified" };
      delete job.lastDispatchError;
    } else if (!result || !result.status || result.status >= 500) {
      return { ok: false, error: "Dispatch acceptance is unconfirmed; inspect GitHub before retrying." };
    }
    delete job.dispatchRequestPending;
    save();
    return result;
  }

  function defaultState() {
    const iso = new Date(now()).toISOString();
    return {
      version: 2,
      projectId: projectScope.id,
      dayKey: iso.slice(0, 10),
      monthKey: iso.slice(0, 7),
      dailyDispatches: 0,
      dailyCostUsd: 0,
      monthlyCostUsd: 0,
      totalCostUsd: 0,
      jobs: {},
    };
  }

  function rollDayIfNeeded(s) {
    const iso = new Date(now()).toISOString();
    const today = iso.slice(0, 10);
    const month = iso.slice(0, 7);
    if (s.dayKey !== today) {
      s.dayKey = today;
      s.dailyDispatches = 0;
      s.dailyCostUsd = 0;
    }
    if (s.monthKey !== month) {
      s.monthKey = month;
      s.monthlyCostUsd = 0;
    }
  }

  function load() {
    if (state) {
      rollDayIfNeeded(state);
      return state;
    }
    state = defaultState();
    if (!file) return state;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object") {
        state = { ...defaultState(), ...parsed, projectId: projectScope.id, jobs: parsed.jobs || {} };
      }
    } catch {}
    rollDayIfNeeded(state);
    return state;
  }

  function save() {
    if (!file) return true;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + ".tmp", JSON.stringify(state, null, 2), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
      return true;
    } catch (e) {
      warn("Repair pipeline save failed:", e.message);
      return false;
    }
  }

  function pushHistory(job, step, detail = "") {
    job.history = Array.isArray(job.history) ? job.history : [];
    job.history.push({ at: now(), step, detail: String(detail || "").slice(0, 160) });
    if (job.history.length > 30) job.history = job.history.slice(-30);
  }

  function checkRecurrence(events = []) {
    const s = load();
    const ts = now();
    const reopened = [];
    const byId = new Map();
    for (const ev of events) {
      if (!ev || !ELIGIBLE_CODES.has(ev.code) || !["testflight", "web"].includes(ev.env)) continue;
      if (ev.class === "recovered" && ev.recovered === true) continue;
      const [feature, severity] = D.CODES[ev.code] || ["app", "warn"];
      const fp = D.fingerprint({
        code: ev.code,
        feature,
        severity,
        stage: ev.stage || ev.lastStage || null,
        op: ev.op || null,
        outcome: ev.outcome || null,
        kind: ev.kind || null,
        detail: ev.detail ? D.redact(ev.detail, 120) : null,
      });
      const prev = byId.get(fp) || 0;
      if (ev.at > prev) byId.set(fp, ev.at);
    }
    for (const job of Object.values(s.jobs)) {
      if (!["monitoring", "resolved", "deployed"].includes(job.state)) continue;
      const latestAt = byId.get(job.id);
      const baselineAt = job.deployedAt || job.resolvedAt || 0;
      if (latestAt && latestAt > baselineAt) {
        job.state = "reopened";
        job.returned = true;
        job.priority = "critical";
        job.reopenCount = (job.reopenCount || 0) + 1;
        job.reopenedAt = ts;
        job.ciStatus = "pending";
        job.deploymentStatus = "pending";
        job.recurrenceHistory = Array.isArray(job.recurrenceHistory) ? job.recurrenceHistory : [];
        job.recurrenceHistory.push({
          at: ts,
          occurredAt: latestAt,
          previousCommit: job.commitSha || null,
          regressionTest: job.regressionTest || null,
          reason: `Defect recurred after resolution; existing regression protection (${job.regressionTest || "none"}) did not prevent recurrence.`,
        });
        if (job.recurrenceHistory.length > 20) job.recurrenceHistory = job.recurrenceHistory.slice(-20);
        if (ownerAutomation) {
          ownerAutomation.recordRegressionProtection({
            id: job.id,
            code: job.code,
            testFile: job.regressionTest || "",
            scenario: job.label,
            correctedCommit: job.commitSha || "",
            status: "reopened",
          });
        }
        pushHistory(job, "reopened", `Recurred at ${new Date(latestAt).toISOString()} after resolution`);
        reopened.push(job);
      }
    }
    if (reopened.length) save();
    return reopened;
  }

  async function refreshRepairExecutions() {
    if (!gh.configured || typeof gh.findRepairExecution !== "function") return;
    const s = load();
    for (const job of Object.values(s.jobs)) {
      if (!["repair_dispatched", "issue_created"].includes(job.state) || !job.dispatchReceipt || job.prNumber) continue;
      const execution = await gh.findRepairExecution(job).catch(() => null);
      if (!execution) continue;
      job.workflowRunId = execution.runId || null;
      job.dispatchReceipt.status = execution.failed ? "failed" : execution.started ? "started" : "accepted_unverified";
      if (execution.failed) {
        job.state = "failed";
        job.lastDispatchError = "Repair agent did not finish successfully; inspect the linked workflow.";
        pushHistory(job, "failed", job.lastDispatchError);
      } else if (execution.started && !job.agentStartedAt) {
        job.agentStartedAt = now();
        pushHistory(job, "agent_started", `Verified agent step in workflow ${execution.runId}`);
      }
      save();
    }
  }

  async function reconcileAndDispatch(events, { statuses = {}, regressionRegistry = {}, autoDispatch = true, activeVersion = currentVersion } = {}) {
    const s = load();
    const ts = now();
    const reg = ownerAutomation ? ownerAutomation.getRegressionRegistry() : regressionRegistry;
    await refreshRepairExecutions();
    const reopened = checkRecurrence(events);
    const planned = planRepairs(events, { statuses, now: ts, regressionRegistry: reg, dispatchConfigured: gh.configured, currentVersion: activeVersion });
    const dispatched = [];
    const blocked = [];

    function escalateExhausted(job) {
      if (!(job.attempts >= maxAttemptsPerIssue || (job.costUsd || 0) >= (job.perIncidentBudgetUsd || perIncidentBudgetUsd))) return false;
      job.state = "escalation_required";
      pushHistory(job, "escalation_required", `Attempts ${job.attempts}/${maxAttemptsPerIssue}, Cost $${Number(job.costUsd || 0).toFixed(2)}`);
      if (ownerAutomation) {
        ownerAutomation.createApproval({
          id: `apr_escalate_${job.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
          title: `Escalated Repair: ${job.label}`,
          severity: "critical",
          whatHappened: `Automated repair exhausted ${job.attempts} attempts or $${Number(job.costUsd || 0).toFixed(2)} budget without verified resolution.`,
          proposedCorrection: "Owner review required before further automated spend.",
          affected: job.feature,
          estimatedCostUsd: 0.5,
        });
      }
      blocked.push({ id: job.id, reason: job.attempts >= maxAttemptsPerIssue ? "max_attempts_reached" : "per_incident_budget_reached" });
      return true;
    }

    let openPrs = [];
    let openBranches = [];
    if (autoDispatch && gh.configured) {
      if (typeof gh.listOpenPullRequests === "function") openPrs = await gh.listOpenPullRequests().catch(() => []);
      if (typeof gh.listBranches === "function") openBranches = await gh.listBranches().catch(() => []);
    }

    const activeCount = Object.values(s.jobs).filter(j => ["repair_dispatched", "pr_opened"].includes(j.state) || j.dispatchRequestPending || (j.state === "issue_created" && j.dispatchReceipt)).length;
    let runningCount = activeCount;

    for (const pj of planned.jobs) {
      let job = s.jobs[pj.id];
      if (!job) {
        job = {
          ...pj,
          state: "detected",
          attempts: 0,
          reopenCount: 0,
          costUsd: 0,
          perIncidentBudgetUsd,
          rootCause: null,
          issueNumber: null,
          issueUrl: null,
          workflowRunId: null,
          prNumber: null,
          prUrl: null,
          branch: null,
          ciStatus: "pending",
          deploymentStatus: "pending",
          recurrenceHistory: [],
          createdAt: ts,
          updatedAt: ts,
          history: [],
        };
        pushHistory(job, "detected", `${pj.occurrences}× (${pj.unresolved} unresolved, ${pj.recovered} recovered)`);
        s.jobs[pj.id] = job;
      } else {
        job.occurrences = pj.occurrences;
        job.unresolved = pj.unresolved;
        job.recovered = pj.recovered;
        job.affectedUsersCount = pj.affectedUsersCount;
        job.affectedVersions = pj.affectedVersions;
        job.versionStatus = pj.versionStatus;
        job.diagnosticEvidence = pj.diagnosticEvidence;
        job.last = pj.last;
        job.updatedAt = ts;
        if (pj.regressionTest) job.regressionTest = pj.regressionTest;
      }

      // A failed CI run remains fenced against duplicate dispatches, but exhausted
      // attempts still require an explicit owner escalation instead of a silent skip.
      if (autoDispatch && job.state === "ci_failed" && escalateExhausted(job)) continue;
      if (alreadyDispatched(job)) continue;

      // Skip code-repair dispatch for purely historical build defects unless they recur on current version.
      if (job.versionStatus === "historical" && !job.returned) {
        job.state = "historical_only";
        blocked.push({ id: job.id, reason: "historical_version_only", versions: job.affectedVersions });
        continue;
      }

      // Level-3 safety gate: security, privacy, billing, auth, account_deletion, infra, backup, deploy MUST wait for explicit owner approval.
      if (job.requiresOwnerApproval) {
        const aprId = `apr_repair_${job.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
        let approved = false;
        if (ownerAutomation) {
          const sum = ownerAutomation.buildPrioritySummary();
          let existing = (sum.approvals || []).find(a => a.id === aprId);
          if (!existing) {
            const cr = ownerAutomation.createApproval({
              id: aprId,
              title: `Level-3 Repair: ${job.label}`,
              severity: "critical",
              whatHappened: `${job.code} on ${job.feature} (${job.occurrences}×, ${job.unresolved} unresolved).`,
              proposedCorrection: job.instruction,
              affected: job.feature,
              estimatedCostUsd: 0.25,
              boundRef: { commit: String(job.last || ""), artifact: job.feature, scope: job.authorizationLevel, costCeilingUsd: perIncidentBudgetUsd },
            });
            existing = cr.approval;
          }
          approved = existing?.status === "approved" && existing?.executionState !== "invalidated_changed";
          job.approvalId = aprId;
          job.approvalStatus = existing?.status || "pending";
        }
        if (!approved) {
          job.state = "awaiting_owner_approval";
          blocked.push({ id: job.id, reason: "level3_owner_approval_required", approvalId: aprId });
          continue;
        }
      }

      if (!autoDispatch) continue;

      // Active developer / PR / branch conflict prevention
      const safeSlug = String(job.id || "").replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
      const matchingPr = openPrs.find(pr =>
        pr.branch.toLowerCase().includes(safeSlug) ||
        pr.title.toLowerCase().includes(job.code.toLowerCase()) ||
        (job.issueNumber && pr.title.includes(`#${job.issueNumber}`))
      );
      const matchingBranch = openBranches.find(b => b.toLowerCase().includes(safeSlug));
      if (matchingPr || matchingBranch) {
        job.state = "skipped_active_dev";
        if (matchingPr) {
          job.prNumber = matchingPr.number;
          job.prUrl = matchingPr.url;
          job.branch = matchingPr.branch;
        } else {
          job.branch = matchingBranch;
        }
        pushHistory(job, "skipped_active_dev", matchingPr ? `Active PR #${matchingPr.number}` : `Active branch ${matchingBranch}`);
        blocked.push({ id: job.id, reason: "active_developer_conflict", prNumber: matchingPr?.number || null, branch: job.branch });
        continue;
      }

      if (escalateExhausted(job)) continue;
      if (runningCount >= maxConcurrentJobs || s.dailyDispatches >= maxDailyDispatches || s.dailyCostUsd >= dailyCostCeilingUsd || (s.monthlyCostUsd || 0) >= monthlyCostCeilingUsd) {
        blocked.push({ id: job.id, reason: "budget_or_concurrency_limit" });
        continue;
      }

      if (!gh.configured) {
        job.state = "awaiting_dispatch_config";
        blocked.push({ id: job.id, reason: "github_dispatch_unconfigured" });
        continue;
      }

      if (!job.issueNumber) {
        const iss = await createIssueOnce(job, {
          title: `[Autonomous Repair] ${job.label} (${job.code})`,
          body: `Sanitized Black Box Fingerprint: \`${job.id}\`\nFeature: \`${job.feature}\`\nOccurrences: ${job.occurrences} (${job.unresolved} unresolved, ${job.recovered} recovered)\nAuthorization: \`${job.authorizationLevel}\`\n\n${job.instruction}\n\nAutomatic repair is requested through the verified repair workflow; issue creation alone does not start an agent.`,
          labels: ["autonomous-repair", job.priority === "critical" ? "priority:critical" : "priority:normal"],
        });
        if (!iss.ok) {
          pushHistory(job, "issue_failed", iss.error || "Issue creation failed");
          blocked.push({ id: job.id, reason: iss.error || "issue_failed" });
          continue;
        }
        job.issueNumber = iss.issueNumber;
        job.issueUrl = iss.issueUrl || null;
        job.state = "issue_created";
        pushHistory(job, "issue_created", `Issue #${job.issueNumber}`);
      }

      const safeJobId = /^[a-z0-9._#-]{1,64}$/.test(String(job.id || "")) ? String(job.id) : "";
      const safeIssueNum = Number.isSafeInteger(Number(job.issueNumber)) && Number(job.issueNumber) > 0 ? String(job.issueNumber) : "";
      if (!safeJobId || !ELIGIBLE_CODES.has(job.code) || !D.FEATURES.includes(job.feature) || !safeIssueNum) {
        pushHistory(job, "dispatch_rejected", "Invalid sanitized workflow dispatch inputs");
        blocked.push({ id: job.id, reason: "invalid_dispatch_inputs" });
        continue;
      }
      const disp = await dispatchOnce(job, {
        workflow: "autonomous-repair-live.yml",
        ref: "main",
        inputs: {
          job_id: safeJobId,
          issue_code: job.code,
          feature: job.feature,
          issue_number: safeIssueNum,
          priority: job.priority === "critical" ? "critical" : "normal",
          root_cause: D.redact(job.rootCause || job.instruction || job.expected || "", 800),
        },
      });
      if (!disp.ok) {
        pushHistory(job, "dispatch_failed", disp.error || "Workflow dispatch failed");
        blocked.push({ id: job.id, reason: disp.error || "dispatch_failed" });
        continue;
      }

      job.attempts += 1;
      s.dailyDispatches += 1;
      runningCount += 1;
      job.workflowRunId = disp.runId || null;
      job.state = "repair_dispatched";
      job.dispatchedAt = ts;
      job.updatedAt = ts;
      pushHistory(job, "repair_dispatched", `Workflow request accepted; start unverified (attempt ${job.attempts})`);
      dispatched.push(job);
    }

    save();
    return {
      ok: true,
      mode: gh.configured ? "active" : "triage-only",
      dispatchConfigured: gh.configured,
      reopenedCount: reopened.length,
      dispatchedCount: dispatched.length,
      message: !gh.configured && blocked.some(b => b.reason === "github_dispatch_unconfigured") ? DISPATCH_SETUP_HINT : "",
      blocked,
      summary: summary(),
    };
  }

  function recordVerification(jobId, {
    prNumber = null,
    prUrl = null,
    branch = null,
    regressionTest = null,
    ciStatus = null,
    deploymentStatus = null,
    costUsd = 0,
    commitSha = null,
    rollbackReason = null,
    rootCause = null,
    verificationResults = null,
    independentVerification = null,
    mergeStatus = null,
  } = {}) {
    const s = load();
    const job = s.jobs[jobId];
    if (!job) return { ok: false, status: 404, error: "Repair job not found." };
    const ts = now();

    if (rootCause != null) {
      job.rootCause = D.redact(String(rootCause), 240);
    }
    if (verificationResults != null && typeof verificationResults === "object") {
      job.verificationResults = {
        passed: Boolean(verificationResults.passed),
        summary: D.redact(String(verificationResults.summary || ""), 200),
        verifiedAt: ts,
      };
    }
    if (independentVerification != null && typeof independentVerification === "object") {
      job.independentVerification = {
        passed: independentVerification.passed === true,
        evaluator: D.redact(String(independentVerification.evaluator || "independent-verifier"), 80),
        summary: D.redact(String(independentVerification.summary || ""), 240),
        verifiedAt: ts,
      };
      pushHistory(job, independentVerification.passed === true ? "independent_verification_passed" : "independent_verification_failed", job.independentVerification.summary);
    }
    if (mergeStatus != null) {
      if (!["pending", "merged"].includes(mergeStatus)) return { ok: false, status: 400, error: "Invalid merge status." };
      job.mergeStatus = mergeStatus;
      if (mergeStatus === "merged") {
        job.mergedAt = ts;
        pushHistory(job, "merged", commitSha ? `Commit ${commitSha}` : "Authorized integration complete");
      }
    }

    if (prNumber != null) {
      const n = Number(prNumber);
      if (!Number.isSafeInteger(n) || n <= 0) return { ok: false, status: 400, error: "Invalid PR number." };
      job.prNumber = n;
      job.relatedPrs = Array.isArray(job.relatedPrs) ? job.relatedPrs : [];
      if (!job.relatedPrs.includes(n)) job.relatedPrs.push(n);
      if (prUrl != null) {
        if (typeof prUrl !== "string" || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/.test(prUrl)) {
          return { ok: false, status: 400, error: "Invalid GitHub PR URL." };
        }
        job.prUrl = prUrl;
      }
      if (branch != null) {
        if (typeof branch !== "string" || !/^[A-Za-z0-9._/-]{1,80}$/.test(branch)) {
          return { ok: false, status: 400, error: "Invalid branch name." };
        }
        job.branch = branch;
      }
      if (job.state === "repair_dispatched" || job.state === "issue_created") job.state = "pr_opened";
      pushHistory(job, "pr_opened", `PR #${n}`);
    }
    if (regressionTest != null) {
      if (typeof regressionTest !== "string" || !/^[A-Za-z0-9._/-]{1,120}$/.test(regressionTest)) {
        return { ok: false, status: 400, error: "Invalid regression test path." };
      }
      job.regressionTest = regressionTest;
    }
    if (commitSha != null) {
      if (typeof commitSha !== "string" || !/^[a-fA-F0-9]{7,40}$/.test(commitSha)) {
        return { ok: false, status: 400, error: "Invalid commit SHA." };
      }
      job.commitSha = commitSha;
    }
    if (Number.isFinite(Number(costUsd)) && Number(costUsd) > 0) {
      const c = Number(costUsd);
      job.costUsd = Math.round(((job.costUsd || 0) + c) * 10000) / 10000;
      s.dailyCostUsd = Math.round((s.dailyCostUsd + c) * 10000) / 10000;
      s.monthlyCostUsd = Math.round(((s.monthlyCostUsd || 0) + c) * 10000) / 10000;
      s.totalCostUsd = Math.round((s.totalCostUsd + c) * 10000) / 10000;
    }
    if (ciStatus != null) {
      if (!["pending", "passed", "failed"].includes(ciStatus)) {
        return { ok: false, status: 400, error: "Invalid CI status." };
      }
      job.ciStatus = ciStatus;
      pushHistory(job, `ci_${ciStatus}`, job.regressionTest ? `Test: ${job.regressionTest}` : "");
      if (ciStatus === "failed") job.state = "ci_failed";
    }
    if (deploymentStatus != null) {
      if (!["pending", "verified", "rolled_back"].includes(deploymentStatus)) {
        return { ok: false, status: 400, error: "Invalid deployment status." };
      }
      job.deploymentStatus = deploymentStatus;
      if (deploymentStatus === "rolled_back") {
        job.state = "rolled_back";
        pushHistory(job, "rolled_back", D.redact(rollbackReason || "Automatic rollback triggered", 160));
      } else if (deploymentStatus === "verified" && job.ciStatus === "passed" &&
        (!job.verificationRequired || (job.mergeStatus === "merged" && job.independentVerification?.passed === true))) {
        job.state = "monitoring";
        job.deployedAt = ts;
        job.resolvedAt = ts;
        pushHistory(job, "deployed_and_monitoring", commitSha ? `Commit ${commitSha}` : "Production verified");
        if (ownerAutomation && job.regressionTest) {
          ownerAutomation.recordRegressionProtection({
            id: job.id,
            code: job.code,
            testFile: job.regressionTest,
            scenario: job.label,
            correctedCommit: commitSha || "",
          });
        }
      } else if (deploymentStatus === "verified" && job.verificationRequired) {
        return { ok: false, status: 409, error: "Autonomous repair requires passed regression tests, authorized merge, and independent verification before deployment can be marked verified." };
      }
    }
    job.updatedAt = ts;
    save();
    if (ownerAutomation && job.approvalId) {
      if (deploymentStatus === "verified" && job.state === "monitoring") ownerAutomation.updateExecutionState(job.approvalId, "verified_complete", `Production verification passed for ${job.label}.`);
      else if (deploymentStatus === "rolled_back") ownerAutomation.updateExecutionState(job.approvalId, "rolled_back", rollbackReason || `Deployment rolled back for ${job.label}.`);
      else if (ciStatus === "failed") ownerAutomation.updateExecutionState(job.approvalId, "failed", `Regression gate failed for ${job.label}.`);
    }
    return { ok: true, job };
  }

  function importAuditFindings(findings = []) {
    const s = load();
    const ts = now();
    let imported = 0;
    for (const f of findings || []) {
      if (!f || !f.id) continue;
      const id = String(f.id);
      const existing = s.jobs[id];
      const verified = Boolean(f.verified);
      // Do not mark an incident resolved solely from a report without verification evidence.
      const nextState = verified ? "monitoring" : (f.requiresOwnerApproval ? "awaiting_owner_approval" : (f.state || "detected"));
      if (!existing) {
        s.jobs[id] = {
          id,
          code: f.code || "app.error",
          feature: f.feature || "app",
          label: D.redact(f.title || id, 120),
          priority: f.severity === "critical" ? "critical" : "normal",
          owner: f.owner || D.OWNERS[f.feature] || "Antigravity",
          occurrences: Number(f.occurrences) || 1,
          unresolved: verified ? 0 : 1,
          recovered: 0,
          affectedUsersCount: Number(f.affectedUsersCount) || 0,
          affectedVersions: Array.isArray(f.affectedVersions) ? f.affectedVersions : [],
          versionStatus: f.versionStatus || "current",
          diagnosticEvidence: { stage: null, op: "audit", outcome: f.evidence || "", detail: D.redact(f.impact || "", 120), builds: f.affectedVersions || [] },
          rootCause: D.redact(f.rootCause || "", 240) || null,
          source: "independent_audit",
          authorizationLevel: authorizationLevelFor(f.feature || "app", f.severity || "normal"),
          requiresOwnerApproval: Boolean(f.requiresOwnerApproval),
          regressionTest: f.regressionTest || null,
          verificationResults: verified ? { passed: true, summary: D.redact(f.verificationSummary || "Verified by automated suite", 200), verifiedAt: ts } : null,
          state: nextState,
          attempts: 0,
          reopenCount: 0,
          costUsd: 0,
          perIncidentBudgetUsd,
          ciStatus: verified ? "passed" : "pending",
          deploymentStatus: verified && f.deployed ? "verified" : "pending",
          commitSha: f.commitSha || null,
          recurrenceHistory: [],
          createdAt: ts,
          updatedAt: ts,
          history: [{ at: ts, step: "audit_imported", detail: D.redact(f.verificationSummary || nextState, 120) }],
        };
        imported++;
      } else if (verified && existing.state !== "monitoring" && f.verificationSummary) {
        existing.state = "monitoring";
        existing.unresolved = 0;
        existing.ciStatus = "passed";
        existing.commitSha = f.commitSha || existing.commitSha;
        existing.regressionTest = f.regressionTest || existing.regressionTest;
        existing.verificationResults = { passed: true, summary: D.redact(f.verificationSummary, 200), verifiedAt: ts };
        existing.updatedAt = ts;
        pushHistory(existing, "audit_verified", D.redact(f.verificationSummary, 120));
      }
      if (ownerAutomation && verified && f.regressionTest) {
        ownerAutomation.recordRegressionProtection({
          id,
          code: f.code || null,
          testFile: f.regressionTest,
          scenario: f.title || id,
          correctedCommit: f.commitSha || "",
        });
      }
    }
    save();
    return { ok: true, imported, total: Object.keys(s.jobs).length };
  }

  function summary() {
    const s = load();
    const list = Object.values(s.jobs).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const counts = {
      total: list.length,
      active: 0,
      investigating: 0,
      awaitingApproval: 0,
      monitoring: 0,
      completed: 0,
      failed: 0,
      reopened: 0,
      rolledBack: 0,
      criticalActive: 0,
    };
    for (const j of list) {
      if (j.state === "investigating" || j.state === "detected") counts.investigating++;
      if (["issue_created", "repair_dispatched", "pr_opened"].includes(j.state)) counts.active++;
      else if (j.state === "awaiting_owner_approval") counts.awaitingApproval++;
      else if (["monitoring", "resolved", "deployed"].includes(j.state)) { counts.monitoring++; counts.completed++; }
      else if (j.state === "reopened") counts.reopened++;
      else if (j.state === "rolled_back") { counts.rolledBack++; counts.failed++; }
      else if (["ci_failed", "escalation_required"].includes(j.state)) counts.failed++;
      if (j.priority === "critical" && !["monitoring", "resolved", "deployed", "historical_only"].includes(j.state)) {
        counts.criticalActive++;
      }
    }
    const hasHistory = (job, ...steps) => Array.isArray(job.history) && steps.some(step => job.history.some(h => h?.step === step || h?.state === step));
    const lifecycle = {
      defectsDiscovered: list.length,
      defectsConfirmed: list.filter(j => j.confirmedAt || j.verificationResults?.passed === true || hasHistory(j, "audit_verified")).length,
      repairsQueued: list.filter(j => j.kind !== "improvement" && !["cancelled", "historical_only"].includes(j.state)).length,
      repairsAssigned: list.filter(j => hasHistory(j, "repair_dispatched", "assigned", "pr_opened") || ["repair_dispatched", "pr_opened"].includes(j.state)).length,
      repairsInProgress: list.filter(j => ["investigating", "fix-in-progress", "pr_opened"].includes(j.state)).length,
      codeChangesCompleted: list.filter(j => Boolean(j.commitSha) || hasHistory(j, "code_changes_completed")).length,
      regressionTestsPassed: list.filter(j => j.ciStatus === "passed").length,
      independentlyVerifiedRepairs: list.filter(j => j.independentVerification?.passed === true).length,
      repairsMerged: list.filter(j => j.mergeStatus === "merged" || Boolean(j.mergedAt) || hasHistory(j, "merged")).length,
      repairsDeployed: list.filter(j => j.deploymentStatus === "verified" || Boolean(j.deployedAt)).length,
      recurringDefects: list.filter(j => Array.isArray(j.recurrenceHistory) && j.recurrenceHistory.length > 0).length,
      failedRepairs: list.filter(j => ["ci_failed", "rolled_back", "escalation_required", "failed"].includes(j.state)).length,
    };
    return {
      project: {
        id: projectScope.id,
        repository: projectScope.repository,
        ledger: projectScope.ledgerRelativePath,
        autonomousDailyBudgetUsd: projectScope.dailyBudgetUsd,
        maxDailyRepairDispatches: projectScope.maxDailyDispatches,
      },
      mode: gh.configured ? "active" : "triage-only",
      dispatchConfigured: gh.configured,
      capabilities: {
        workflowPermissions: ["contents:write", "issues:write", "pull-requests:write (integration workflow only)"],
        workflowRole: "isolated_branch_verified_merge",
        agents: ["codex", "claude"],
        adapterPrCreation: gh.configured,
      },
      limits: { maxConcurrentJobs, maxDailyDispatches, maxAttemptsPerIssue, perIncidentBudgetUsd, dailyCostCeilingUsd, monthlyCostCeilingUsd },
      dayKey: s.dayKey,
      monthKey: s.monthKey,
      dailyDispatches: s.dailyDispatches,
      dailyCostUsd: s.dailyCostUsd,
      monthlyCostUsd: s.monthlyCostUsd || 0,
      totalCostUsd: s.totalCostUsd,
      counts,
      lifecycle,
      agentAvailability: {
        desktopIndependent: true,
        providerConnected: gh.configured,
        agents: Object.keys(REPAIR_AGENTS).map(id => ({
          id,
          name: REPAIR_AGENTS[id],
          authorized: gh.configured && (id === "codex" || process.env.RW_CLAUDE_AGENT_ENABLED === "1"),
          mode: gh.configured && (id === "codex" || process.env.RW_CLAUDE_AGENT_ENABLED === "1") ? "github_actions" : "credential_missing",
        })),
        boundedRetries: maxAttemptsPerIssue,
        persistentQueue: Boolean(file),
      },
      jobs: list.slice(0, MAX_JOBS).map(j => ({
        ...j, agent: repairAgentFor(j),
        requiresAttention: !["pr_opened", "monitoring", "resolved", "deployed", "cancelled", "historical_only"].includes(j.state) &&
          !(["repair_dispatched", "issue_created"].includes(j.state) && j.dispatchReceipt?.status === "started"),
      })),
    };
  }

  async function synchronizeMergedRepairs({ branch = "main" } = {}) {
    if (gh.configured === false || typeof gh.listMergedPullRequests !== "function") {
      return { ok: true, synced: 0, deployed: 0, skipped: true };
    }
    const prs = await gh.listMergedPullRequests({ base: branch, limit: 50 });
    if (!Array.isArray(prs)) return { ok: false, synced: 0, deployed: 0, error: "merged_repairs_unavailable" };
    const s = load();
    const synced = [];
    const deployed = [];
    const current = String(currentVersion || "").toLowerCase();
    const isCurrentCommit = sha => {
      const full = String(sha || "").toLowerCase();
      return Boolean(full && current && (full.startsWith(current) || current.startsWith(full.slice(0, 8))));
    };
    const isDeployedCommit = async sha => {
      if (isCurrentCommit(sha)) return true;
      if (!current || typeof gh.isCommitReachable !== "function") return false;
      try { return await gh.isCommitReachable({ base: sha, head: current }); } catch { return false; }
    };
    const featureFor = code => {
      const first = String(code || "").split(/[._-]/)[0];
      return D.FEATURES.includes(first) ? first : "app";
    };
    for (const pr of prs) {
      const title = String(pr.title || "");
      const branchName = String(pr.branch || "");
      if (!/^\[Autonomous Repair\]/i.test(title) && !/^autonomous-repair\//i.test(branchName)) continue;
      const issueMatch = branchName.match(/(?:^|\/)issue-(\d+)(?:-|$)/i);
      const issueNumber = issueMatch ? Number(issueMatch[1]) : null;
      const jobId = branchName.match(/^autonomous-repair\/(.+)$/i)?.[1] || `github-pr-${pr.number}`;
      let job = Object.values(s.jobs).find(candidate => candidate.prNumber === pr.number || (issueNumber && candidate.issueNumber === issueNumber));
      const code = title.replace(/^\[Autonomous Repair\]\s*/i, "").trim().slice(0, 120) || "app.autonomous_repair";
      const verifiedEvidence = /product regression tests? and an independent (?:unseen|fresh) variation passed|independent (?:unseen|fresh) evaluation passed/i.test(String(pr.body || ""));
      const mergedAt = Date.parse(pr.mergedAt || "") || now();
      const deployedNow = verifiedEvidence && await isDeployedCommit(pr.mergeCommitSha);
      if (!job) {
        job = {
          id: jobId,
          code,
          feature: featureFor(code),
          label: `Synchronized ${code}`,
          priority: "normal",
          owner: "Codex",
          kind: "defect",
          state: deployedNow ? "monitoring" : "resolved",
          occurrences: 1,
          affectedUsersCount: 0,
          unresolved: 0,
          recovered: 0,
          issueNumber,
          issueUrl: issueNumber ? `https://github.com/${gh.repo}/issues/${issueNumber}` : null,
          prNumber: pr.number,
          prUrl: pr.url || null,
          branch: branchName,
          commitSha: pr.mergeCommitSha || null,
          mergedAt,
          mergeStatus: "merged",
          ciStatus: "passed",
          independentVerification: verifiedEvidence ? { passed: true, evaluator: "github-actions", summary: "Workflow recorded product regression and independent unseen evaluation success.", verifiedAt: mergedAt } : null,
          verificationRequired: true,
          deploymentStatus: deployedNow ? "verified" : "pending",
          deployedAt: deployedNow ? now() : null,
          resolvedAt: mergedAt,
          rootCause: "Imported from a verified autonomous GitHub repair pull request.",
          history: [],
          createdAt: mergedAt,
          updatedAt: now(),
        };
        pushHistory(job, "merged", `Synchronized GitHub PR #${pr.number}`);
        if (deployedNow) pushHistory(job, "deployed_and_monitoring", `Running commit matches ${String(pr.mergeCommitSha).slice(0, 8)}`);
        s.jobs[job.id] = job;
      } else {
        const beforeDeployment = job.deploymentStatus;
        job.prNumber = pr.number;
        job.prUrl = pr.url || job.prUrl || null;
        job.branch = branchName || job.branch || null;
        job.commitSha = pr.mergeCommitSha || job.commitSha || null;
        job.mergeStatus = "merged";
        job.mergedAt = mergedAt;
        job.ciStatus = "passed";
        if (verifiedEvidence && job.independentVerification?.passed !== true) {
          job.independentVerification = { passed: true, evaluator: "github-actions", summary: "Workflow recorded product regression and independent unseen evaluation success.", verifiedAt: mergedAt };
        }
        if (deployedNow && job.independentVerification?.passed === true) {
          job.deploymentStatus = "verified";
          job.deployedAt = job.deployedAt || now();
          job.resolvedAt = job.resolvedAt || now();
          job.state = "monitoring";
          if (beforeDeployment !== "verified") pushHistory(job, "deployed_and_monitoring", `Running commit matches ${String(pr.mergeCommitSha).slice(0, 8)}`);
        }
        job.updatedAt = now();
      }
      synced.push(pr.number);
      if (deployedNow) deployed.push(pr.number);
      if (deployedNow && ownerAutomation && job.regressionTest && job.independentVerification?.passed === true) {
        ownerAutomation.recordRegressionProtection({ id: job.id, code: job.code, testFile: job.regressionTest, scenario: job.label, correctedCommit: job.commitSha || "" });
      }
    }
    if (synced.length) save();
    return { ok: true, synced: synced.length, deployed: deployed.length, pullRequests: synced, deployedPullRequests: deployed };
  }

  async function runGitHubMaintenance({ branch = "main", autoDispatch = false } = {}) {
    // A missing token or failed lookup must never read as "nothing is wrong".
    if (gh.configured === false) {
      return { ok: false, status: "disconnected", connected: false, branch, error: "GitHub is not connected. Set RW_REPAIR_DISPATCH_TOKEN to enable CI and PR checks.", openPrCount: null, duplicatePrGroups: [], failedRuns: [], dispatchedCount: 0, blocked: [], summary: summary() };
    }
    await refreshRepairExecutions();
    const errors = [];
    const mergedSync = await synchronizeMergedRepairs({ branch }).catch(() => ({ ok: false, synced: 0, deployed: 0, error: "merged_repairs_unavailable" }));
    if (!mergedSync.ok && mergedSync.error) errors.push(mergedSync.error);
    let openPrs = [];
    try { openPrs = typeof gh.listOpenPullRequests === "function" ? await gh.listOpenPullRequests() : []; }
    catch { errors.push("open_prs_unavailable"); }
    if (!Array.isArray(openPrs)) { errors.push("open_prs_unavailable"); openPrs = []; }
    const byKey = new Map();
    for (const pr of Array.isArray(openPrs) ? openPrs : []) {
      const normTitle = String(pr?.title || "").trim().toLowerCase().replace(/\s+/g, " ");
      if (!normTitle) continue;
      if (!byKey.has(normTitle)) byKey.set(normTitle, []);
      byKey.get(normTitle).push(pr.number);
    }
    const duplicatePrGroups = [];
    for (const [key, prNumbers] of byKey.entries()) {
      if (prNumbers.length > 1) duplicatePrGroups.push({ key, prNumbers });
    }

    let failedRuns = [];
    try { failedRuns = typeof gh.listFailedWorkflowRuns === "function" ? await gh.listFailedWorkflowRuns({ branch }) : []; }
    catch { failedRuns = null; }
    if (!Array.isArray(failedRuns)) { errors.push("workflow_runs_unavailable"); failedRuns = []; }
    let failedRepairIssues = [];
    try { failedRepairIssues = typeof gh.listFailedRepairIssues === "function" ? await gh.listFailedRepairIssues() : []; }
    catch { failedRepairIssues = null; }
    if (!Array.isArray(failedRepairIssues)) { errors.push("failed_repair_issues_unavailable"); failedRepairIssues = []; }
    const failedRepairJobs = [];
    if (failedRepairIssues.length) {
      const s = load();
      for (const issue of failedRepairIssues) {
        const job = Object.values(s.jobs).find(candidate => Number(candidate.issueNumber) === Number(issue.number));
        if (!job || issue.state === "closed" || ["monitoring", "resolved", "deployed", "rolled_back", "paused", "cancelled", "escalation_required", "historical_only"].includes(job.state)) continue;
        job.state = "failed";
        job.deploymentStatus = "pending";
        job.failedAt = now();
        job.lastDispatchError = "Autonomous repair workflow failed its release gate; inspect the linked run before retrying.";
        pushHistory(job, "failed", `Repair workflow failed for issue #${issue.number}`);
        failedRepairJobs.push(job.id);
      }
      if (failedRepairJobs.length) save();
    }
    const failedEvents = (Array.isArray(failedRuns) ? failedRuns : []).map(r => ({
      id: `ci-${r.id}`,
      code: "ci.test_failed",
      feature: "ci",
      severity: "error",
      class: "confirmed",
      env: "ci",
      build: currentVersion || String(r.headSha || "").slice(0, 8),
      tester: "github-actions",
      at: r.createdAt ? (Date.parse(r.createdAt) || now()) : now(),
      note: `Workflow failed on ${branch}: ${r.name || r.id}`,
    }));

    let dispatchResult = { dispatchedCount: 0, blocked: [] };
    if (autoDispatch && failedEvents.length) {
      dispatchResult = await reconcileAndDispatch(failedEvents);
    }

    return {
      ok: errors.length === 0,
      status: errors.length ? "partial" : "ok",
      connected: true,
      errors,
      branch,
      openPrCount: Array.isArray(openPrs) ? openPrs.length : 0,
      duplicatePrGroups,
      failedRuns: Array.isArray(failedRuns) ? failedRuns : [],
      failedRepairIssues: Array.isArray(failedRepairIssues) ? failedRepairIssues : [],
      failedRepairJobs,
      dispatchedCount: dispatchResult.dispatchedCount || 0,
      blocked: dispatchResult.blocked || [],
      mergedSync,
      summary: summary(),
    };
  }

  async function dispatchPendingRepairs({ limit = maxConcurrentJobs } = {}) {
    const s = load();
    const max = Math.max(1, Math.min(maxConcurrentJobs, Number(limit) || maxConcurrentJobs));
    const approvals = ownerAutomation ? ownerAutomation.buildPrioritySummary().approvals || [] : [];
    const approved = job => !job.requiresOwnerApproval || approvals.some(a => a.id === job.approvalId && a.status === "approved" && a.executionState !== "invalidated_changed");
    const candidates = Object.values(s.jobs)
      .filter(job => job && job.kind !== "improvement" && approved(job) &&
        ["detected", "investigating", "issue_created", "failed", "awaiting_owner_approval", "awaiting_dispatch_config"].includes(job.state) && !alreadyDispatched(job) &&
        (job.state !== "failed" || Number(job.attempts || 0) < maxAttemptsPerIssue) &&
        (job.autonomous === true || job.confirmedAt || job.verificationResults?.passed === true || (job.requiresOwnerApproval && approved(job))))
      .sort((a, b) => (b.priority === "critical" ? 1 : 0) - (a.priority === "critical" ? 1 : 0) || (a.updatedAt || 0) - (b.updatedAt || 0))
      .slice(0, max);
    const results = [];
    for (const job of candidates) {
      const result = await submitDeveloperIssue({
        jobId: job.id,
        title: job.label || job.id,
        description: job.rootCause || job.instruction || job.label || job.id,
        category: D.FEATURES.includes(job.feature) ? job.feature : "other",
        kind: "defect",
        priority: job.priority,
        expected: job.evidence?.expected || "The confirmed behavior is repaired and persists.",
        actual: job.evidence?.actual || job.code || "Confirmed defect",
        autonomous: job.autonomous === true,
        confirmed: Boolean(job.confirmedAt || job.verificationResults?.passed || job.autonomous === true),
      }, { autoDispatch: true });
      results.push({ jobId: job.id, dispatched: result.dispatched === true, state: result.state, issueNumber: result.issueNumber || null, message: result.message || "" });
    }
    return { ok: true, attempted: candidates.length, dispatchedCount: results.filter(result => result.dispatched).length, results, summary: summary() };
  }

  async function submitDeveloperIssue(report = {}, { autoDispatch = true } = {}) {
    if (!report || typeof report !== "object" || Array.isArray(report)) {
      return { ok: false, status: 400, error: "Invalid issue report payload." };
    }
    const title = D.redact(String(report.title || "").trim(), 140);
    const description = D.redact(String(report.description || "").trim(), 1500);
    if (!title || !description) {
      return { ok: false, status: 400, error: "Issue title and description are required." };
    }
    const category = /^(coach|schedule|timer|workout|music|sync|ui|other|feature)$/.test(String(report.category || ""))
      ? String(report.category) : "other";
    const kind = report.kind === "improvement" ? "improvement" : "defect";
    const priority = /^(normal|high|critical)$/.test(String(report.priority || ""))
      ? String(report.priority) : "high";
    const expected = D.redact(String(report.expected || "").trim(), 500);
    const actual = D.redact(String(report.actual || "").trim(), 500);
    const acceptanceCriteria = Array.isArray(report.acceptanceCriteria)
      ? report.acceptanceCriteria.slice(0, 8).map(c => D.redact(String(c || "").trim(), 200)).filter(Boolean)
      : [];
    const estimatedCostUsd = Number.isFinite(Number(report.estimatedCostUsd)) ? Math.max(0, Math.min(50, Number(report.estimatedCostUsd))) : 0;
    const autonomous = report.autonomous === true;
    const confirmed = report.confirmed === true;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "issue";
    const requestedJobId = String(report.jobId || "").trim();
    const id = /^[A-Za-z0-9._:#-]{1,120}$/.test(requestedJobId)
      ? requestedJobId
      : `owner.${kind === "improvement" ? "dev" : "report"}.${category}.${slug}`;
    const s = load();
    const ts = now();
    let job = s.jobs[id];
    const duplicate = !!job;

    const evidence = {
      expected,
      actual,
      appVersion: D.redact(String(report.appVersion || ""), 24),
      nativeBuild: D.redact(String(report.nativeBuild || ""), 24),
      webBuild: D.redact(String(report.webBuild || ""), 40),
      hasScreenshot: typeof report.screenshot === "string" && report.screenshot.startsWith("data:image/"),
      blackBoxEvents: Array.isArray(report.blackBox?.events) ? report.blackBox.events.slice(-15) : [],
      coachSummary: D.redact(String(report.coachEvidence || ""), 600),
      reportedAt: ts,
    };

    if (!job) {
      const initialState = kind === "improvement" ? "awaiting_owner_approval" : "investigating";
      const explicitAgent = report.agent && REPAIR_AGENTS[String(report.agent).toLowerCase()] ? String(report.agent).toLowerCase() : null;
      const defaultAgent = explicitAgent || (process.env.RW_CLAUDE_AGENT_ENABLED === "1" ? "claude" : "codex");
      job = {
        id,
        kind,
        code: `owner.${category}`,
        label: title,
        feature: category,
        priority,
        state: initialState,
        level: kind === "improvement" ? "level3" : authorizationLevelFor({ feature: category }),
        owner: "Antigravity",
        agent: defaultAgent,
        occurrences: 1,
        affectedUsersCount: 1,
        rootCause: description,
        instruction: [description, expected ? `Expected: ${expected}` : "", actual ? `Actual: ${actual}` : ""].filter(Boolean).join(" | "),
        proposal: kind === "improvement" ? {
          summary: description,
          acceptanceCriteria,
          estimatedCostUsd,
          revision: 1,
          scope: category,
        } : null,
        autonomous,
        confirmedAt: confirmed ? ts : null,
        verificationRequired: autonomous,
        approval: null,
        evidence,
        issueNumber: null,
        prNumber: null,
        regressionTest: null,
        costUsd: 0,
        createdAt: ts,
        updatedAt: ts,
        history: [{ at: ts, state: initialState, note: kind === "improvement" ? "Proposed improvement awaiting owner approval" : "Submitted via Owner Report an Issue" }],
      };
      s.jobs[id] = job;
      const keys = Object.keys(s.jobs);
      if (keys.length > MAX_JOBS) {
        keys.sort((a, b) => (s.jobs[a]?.updatedAt || 0) - (s.jobs[b]?.updatedAt || 0))
          .slice(0, keys.length - MAX_JOBS).forEach(k => delete s.jobs[k]);
      }
    } else {
      job.occurrences = (job.occurrences || 1) + 1;
      if (confirmed && !job.confirmedAt) job.confirmedAt = ts;
      if (autonomous) { job.autonomous = true; job.verificationRequired = true; }
      job.priority = priority === "critical" ? "critical" : job.priority;
      job.evidence = evidence;
      job.updatedAt = ts;
      pushHistory(job, job.state, "Duplicate developer report merged");
    }

    let dispatched = false;
    let dispatchNote = kind === "improvement"
      ? "Proposal saved and awaiting explicit owner approval before dispatch."
      : "Saved locally; set RW_REPAIR_DISPATCH_TOKEN in Railway for live GitHub dispatch.";
    const ownerApproval = job.requiresOwnerApproval && ownerAutomation
      ? ownerAutomation.buildPrioritySummary().approvals.find(a => a.id === job.approvalId)
      : null;
    const ownerGateBlocked = job.requiresOwnerApproval && !(ownerApproval?.status === "approved" && ownerApproval.executionState !== "invalidated_changed");
    const withinBudget = s.dailyDispatches < maxDailyDispatches && s.dailyCostUsd < dailyCostCeilingUsd && (s.monthlyCostUsd || 0) < monthlyCostCeilingUsd &&
      Number(job.attempts || 0) < maxAttemptsPerIssue && Number(job.costUsd || 0) < (job.perIncidentBudgetUsd || perIncidentBudgetUsd) &&
      Object.values(s.jobs).filter(j => j !== job && (["repair_dispatched", "pr_opened"].includes(j.state) || j.dispatchRequestPending || (j.state === "issue_created" && j.dispatchReceipt))).length < maxConcurrentJobs;
    if (alreadyDispatched(job) || job.state === "historical_only") {
      dispatchNote = job.issueRequestPending || job.dispatchRequestPending
        ? "Repair request unconfirmed; inspect the linked GitHub activity before retrying."
        : "Existing repair retained; no duplicate dispatch was made.";
    } else if (job.kind !== "improvement" && autoDispatch && gh.configured && !ownerGateBlocked) {
      if (!withinBudget) {
        dispatchNote = "Saved locally; dispatch paused by daily/monthly repair budget or dispatch limit.";
        pushHistory(job, job.state, dispatchNote);
      } else {
        try {
          if (!job.issueNumber) {
            const created = await createIssueOnce(job, {
              title: `[Owner Issue] ${D.redact(job.label, 120)}`,
              body: `Sanitized Job ID: \`${job.id}\`\nCategory: \`${job.feature}\`\nPriority: \`${job.priority}\`\n\n${D.redact(job.instruction || job.rootCause || "", 1200)}\n\nAutomatic repair is requested through the verified repair workflow; issue creation alone does not start an agent.`,
              labels: ["autonomous-repair", "owner-reported", job.priority === "critical" ? "priority:critical" : "priority:normal"],
            });
            const issNum = created?.issueNumber || created?.number || null;
            if (created?.ok && issNum) {
              job.issueNumber = issNum;
              job.issueUrl = created.issueUrl || job.issueUrl || null;
              job.state = "issue_created";
              pushHistory(job, "issue_created", `Created GitHub issue #${issNum}`);
            } else { throw new Error(created?.error || "Issue creation failed; no repair dispatched."); }
          }
          const safeJobId = /^[a-z0-9._#-]{1,64}$/i.test(String(job.id || "")) ? String(job.id) : `owner-${ts}`;
          const safeCode = ELIGIBLE_CODES.has(job.code) || /^owner\.[a-z0-9_-]{1,32}$/.test(String(job.code || "")) ? String(job.code) : "app.error";
          const safeFeature = D.FEATURES.includes(job.feature) ? job.feature : "app";
          const disp = await dispatchOnce(job, {
            workflow: "autonomous-repair-live.yml",
            ref: "main",
            inputs: {
              job_id: safeJobId,
              issue_code: safeCode,
              feature: safeFeature,
              ...(job.issueNumber ? { issue_number: String(job.issueNumber) } : {}),
              priority: job.priority === "critical" ? "critical" : "normal",
              root_cause: D.redact(job.rootCause || job.instruction || job.expected || "", 800),
            },
          });
          if (disp?.ok) {
            job.state = "repair_dispatched";
            job.attempts = (job.attempts || 0) + 1;
            job.workflowRunId = disp.runId || null;
            job.dispatchedAt = ts;
            s.dailyDispatches += 1;
            dispatched = true;
            dispatchNote = `Automatic repair requested${job.issueNumber ? ` (Issue #${job.issueNumber})` : ""}; workflow start is not yet verified.`;
            pushHistory(job, "repair_dispatched", dispatchNote);
          } else {
            const detail = D.redact(disp?.error || `GitHub dispatch failed${disp?.status ? ` (${disp.status})` : ""}.`, 160);
            dispatchNote = `Saved locally; remote repair dispatch failed: ${detail}`;
            job.lastDispatchError = detail;
            pushHistory(job, job.state, dispatchNote);
          }
        } catch (err) {
          const detail = D.redact(err.message, 160);
          job.lastDispatchError = detail;
          dispatchNote = `Saved locally; remote repair dispatch failed: ${detail}`;
          pushHistory(job, job.state, dispatchNote);
        }
      }
    }
    if (!save() && !autoDispatch && !duplicate) {
      delete s.jobs[id];
      return {ok:false,status:503,error:"Could not save the repair queue. Retry after storage recovers."};
    }
    return {
      ok: true,
      duplicate,
      dispatched,
      issueNumber: job.issueNumber,
      jobId: job.id,
      state: job.state,
      message: dispatchNote,
      dispatchError: job.lastDispatchError || null,
      job,
    };
  }

  async function manageDevelopmentTask({ jobId, action, priority, agent = null, expectedRevision = null, ownerIdentity = "authenticated-owner" } = {}) {
    const validActions = new Set(["approve", "reject", "pause", "resume", "cancel", "prioritize", "send_to_agent"]);
    if (!validActions.has(action)) return { ok: false, status: 400, error: "Invalid development action." };
    const s = load();
    let job = jobId ? s.jobs[jobId] : null;
    if (!job && action === "approve") {
      job = Object.values(s.jobs).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).find(j => j.state === "awaiting_owner_approval");
    }
    if (!job) return { ok: false, status: 404, error: "Development or repair task not found." };
    const ts = now();
    let dispatched = false;
    let message = "";

    if (action === "approve") {
      if (alreadyDispatched(job) || job.state === "historical_only") return { ok: false, status: 409, error: "Existing repair is already queued, active, or closed; inspect its status before sending again.", job };
      const currentRev = job.proposal?.revision || 1;
      if (expectedRevision != null && Number(expectedRevision) !== currentRev) {
        return { ok: false, status: 409, error: `Proposal revision mismatch (expected ${expectedRevision}, current ${currentRev}); review the latest proposal before approving.` };
      }
      job.approval = {
        approvedBy: ownerIdentity,
        approvedAt: ts,
        revision: currentRev,
        scope: job.proposal?.scope || job.feature,
        acceptanceCriteria: job.proposal?.acceptanceCriteria || [],
        budgetCapUsd: job.proposal?.estimatedCostUsd || 5,
      };
      job.state = "investigating";
      message = `Approved "${job.label}" (rev ${currentRev}).`;
      pushHistory(job, "approved", message);
      const withinBudget = s.dailyDispatches < maxDailyDispatches && s.dailyCostUsd < dailyCostCeilingUsd && (s.monthlyCostUsd || 0) < monthlyCostCeilingUsd &&
      Number(job.attempts || 0) < maxAttemptsPerIssue && Number(job.costUsd || 0) < (job.perIncidentBudgetUsd || perIncidentBudgetUsd) &&
      Object.values(s.jobs).filter(j => j !== job && (["repair_dispatched", "pr_opened"].includes(j.state) || j.dispatchRequestPending || (j.state === "issue_created" && j.dispatchReceipt))).length < maxConcurrentJobs;
      if (gh.configured && withinBudget) {
        try {
          if (!job.issueNumber) {
            const created = await createIssueOnce(job, {
              title: `[Owner Approved] ${D.redact(job.label, 120)}`,
              body: `Sanitized Job ID: \`${job.id}\`\nApproved Revision: ${currentRev}\nCategory: \`${job.feature}\`\n\n${D.redact(job.instruction || job.rootCause || "", 1200)}\n\nAutomatic repair is requested through the verified repair workflow; issue creation alone does not start an agent.`,
              labels: ["autonomous-repair", "owner-approved", job.priority === "critical" ? "priority:critical" : "priority:normal"],
            });
            const issNum = created?.issueNumber || created?.number || null;
            if (created?.ok && issNum) {
              job.issueNumber = issNum;
              job.issueUrl = created.issueUrl || job.issueUrl || null;
              job.state = "issue_created";
              pushHistory(job, "issue_created", `Created GitHub issue #${issNum}`);
            } else { throw new Error(created?.error || "Issue creation failed; no repair dispatched."); }
          }
          const safeJobId = /^[a-z0-9._#-]{1,64}$/i.test(String(job.id || "")) ? String(job.id) : `owner-${ts}`;
          const safeCode = ELIGIBLE_CODES.has(job.code) || /^owner\.[a-z0-9_-]{1,32}$/.test(String(job.code || "")) ? String(job.code) : "app.error";
          const safeFeature = D.FEATURES.includes(job.feature) ? job.feature : "app";
          const disp = await dispatchOnce(job, {
            workflow: "autonomous-repair-live.yml",
            ref: "main",
            inputs: {
              job_id: safeJobId,
              issue_code: safeCode,
              feature: safeFeature,
              ...(job.issueNumber ? { issue_number: String(job.issueNumber) } : {}),
              priority: job.priority === "critical" ? "critical" : "normal",
            },
          });
          if (disp?.ok) {
            job.state = "repair_dispatched";
            job.attempts = (job.attempts || 0) + 1;
            job.workflowRunId = disp.runId || null;
            job.dispatchedAt = ts;
            s.dailyDispatches += 1;
            dispatched = true;
            message = `Approved (rev ${currentRev}) and dispatched "${job.label}"${job.issueNumber ? ` (Issue #${job.issueNumber})` : ""}.`;
            pushHistory(job, "repair_dispatched", message);
          }
        } catch (err) {
          pushHistory(job, job.state, `Dispatch note: ${D.redact(err.message, 120)}`);
        }
      } else if (gh.configured && !withinBudget) {
        message = `Approved "${job.label}" (rev ${currentRev}); dispatch paused by repair budget/dispatch limit.`;
        pushHistory(job, job.state, message);
      }
    } else if (action === "reject" || action === "cancel") {
      job.state = "cancelled";
      message = `${action === "reject" ? "Rejected" : "Cancelled"} "${job.label}".`;
      pushHistory(job, "cancelled", message);
    } else if (action === "pause") {
      job.pausedFromState = job.state;
      job.state = "paused";
      message = `Paused "${job.label}".`;
      pushHistory(job, "paused", message);
    } else if (action === "resume") {
      job.state = job.pausedFromState && job.pausedFromState !== "paused" ? job.pausedFromState : "investigating";
      delete job.pausedFromState;
      message = `Resumed "${job.label}".`;
      pushHistory(job, job.state, message);
    } else if (action === "send_to_agent") {
      const chosen = String(agent || "").toLowerCase();
      if (!REPAIR_AGENTS[chosen]) return { ok: false, status: 400, error: "Choose Claude or Codex." };
      if (alreadyDispatched(job) || job.state === "historical_only") return { ok: false, status: 409, error: "Existing repair is already queued, active, or closed; inspect its status before sending again.", job };
      if ((job.requiresOwnerApproval && !(ownerAutomation?.buildPrioritySummary().approvals || []).some(a => a.id === job.approvalId && a.status === "approved" && a.executionState !== "invalidated_changed")) || (job.kind === "improvement" && !job.approval)) {
        return { ok: false, status: 409, error: "Approve this repair before dispatching it.", job };
      }
      job.agent = chosen;
      if (!gh.configured) {
        job.state = "awaiting_dispatch_config";
        job.updatedAt = ts;
        save();
        return { ok: false, status: 409, code: "dispatch_unconfigured", jobId: job.id, state: job.state, job,
          error: "Nothing was sent. Connect repair dispatch in Railway first." };
      }
      if (chosen === "codex") {
        // GitHub's Codex issue-mention integration reports that starting tasks
        // from issues is unavailable. Do not post a mention or claim acceptance.
        save();
        return { ok: false, status: 409, code: "agent_unavailable", jobId: job.id, state: job.state, job,
          error: "Codex cannot start coding tasks from GitHub issue mentions. Use a Codex session or the automatic repair workflow instead; no Codex task was started." };
      }
      const withinBudget = s.dailyDispatches < maxDailyDispatches && s.dailyCostUsd < dailyCostCeilingUsd &&
        (s.monthlyCostUsd || 0) < monthlyCostCeilingUsd && Number(job.attempts || 0) < maxAttemptsPerIssue &&
        Number(job.costUsd || 0) < (job.perIncidentBudgetUsd || perIncidentBudgetUsd) &&
        Object.values(s.jobs).filter(j => j !== job && (["repair_dispatched", "pr_opened"].includes(j.state) || j.dispatchRequestPending || (j.state === "issue_created" && j.dispatchReceipt))).length < maxConcurrentJobs;
      if (!withinBudget) return { ok: false, status: 409, error: "Repair dispatch is paused by budget or concurrency limits.", job };
      try {
        if (!job.issueNumber) {
          const created = await createIssueOnce(job, {
            title: `[Autonomous Repair] ${D.redact(job.label || job.id, 120)}`,
            body: `Sanitized Job ID: \`${job.id}\`\nFeature: \`${job.feature}\`\n\n${D.redact(job.instruction || job.rootCause || "", 1200)}`,
            labels: ["autonomous-repair", "agent:claude"],
          });
          if (!created?.ok || !job.issueNumber) return { ok: false, status: 502, error: D.redact(created?.error || "Issue creation unconfirmed.", 160), job };
        }
        job.dispatchRequestPending = true;
        if (!save()) { delete job.dispatchRequestPending; return { ok: false, status: 503, error: "Repair ledger unavailable.", job }; }
        const c = await gh.commentIssue({ issueNumber: job.issueNumber, body: repairAgentHandoff(chosen) });
        if (!c?.ok) {
          if (c?.status && c.status < 500) delete job.dispatchRequestPending;
          save();
          return { ok: false, status: 502, error: "Claude handoff not confirmed. Inspect the linked issue before retrying.", job };
        }
        delete job.agentStartedAt;
        job.dispatchReceipt = { transport: "claude_issue_comment", requestedAt: ts, status: "accepted_unverified" };
        delete job.dispatchRequestPending;
        job.state = "issue_created";
        job.attempts = (job.attempts || 0) + 1;
        s.dailyDispatches += 1;
        message = `Requested Claude on issue #${job.issueNumber}. Agent start is not yet verified.`;
        pushHistory(job, job.state, message);
      } catch (err) {
        save();
        return { ok: false, status: 502, error: "GitHub request is unconfirmed; inspect the linked issue before retrying.", job };
      }
    } else if (action === "prioritize") {
      job.priority = /^(normal|high|critical)$/.test(String(priority || "")) ? String(priority) : "critical";
      message = `Set priority of "${job.label}" to ${job.priority}.`;
      pushHistory(job, job.state, message);
    }
    job.updatedAt = ts;
    save();
    return { ok: true, dispatched, jobId: job.id, state: job.state, issueNumber: job.issueNumber, message, job };
  }

  return { reconcileAndDispatch: serial(reconcileAndDispatch), dispatchPendingRepairs: serial(dispatchPendingRepairs), submitDeveloperIssue: serial(submitDeveloperIssue), manageDevelopmentTask: serial(manageDevelopmentTask), checkRecurrence, recordVerification, importAuditFindings, runGitHubMaintenance: serial(runGitHubMaintenance), summary };
}

module.exports = {
  planRepairs,
  authorizationLevelFor,
  classifyVersionStatus,
  createGitHubRepairAdapter,
  createRepairPipeline,
  repairAgentFor,
  repairAgentHandoff,
  MAX_JOBS,
  ELIGIBLE_CODES,
};
