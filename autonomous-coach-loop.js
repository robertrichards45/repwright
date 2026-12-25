"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");

const QUALITY_FIELDS = Object.freeze([
  "understanding", "execution", "complexity", "context", "memory",
  "coaching", "nutrition", "personality", "proactive", "customerExperience",
]);
const MAX_HISTORY = 365;
const MAX_FINDINGS = 250;
const MAX_REPAIRS = 250;
const REPAIR_LIFECYCLE_FIELDS = Object.freeze([
  "defectsDiscovered", "defectsConfirmed", "repairsQueued", "repairsAssigned",
  "repairsInProgress", "codeChangesCompleted", "regressionTestsPassed",
  "independentlyVerifiedRepairs", "repairsMerged", "repairsDeployed",
  "recurringDefects", "failedRepairs",
]);
const MEASUREMENT_FIELDS = Object.freeze([
  "naturalLanguageUnderstanding", "conversationalIntelligence", "complexRequestExecution",
  "availableCoachCapabilities", "memoryContextRetention", "workoutProgrammingIntelligence",
  "nutritionIntelligence", "constructiveCriticismAccountability", "personalityAuthenticity",
  "voiceQualityResponsiveness",
]);

function boundedNumber(value, min = 0, max = 1) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
}

function boundedInt(value, min = 0, max = 1000000) {
  const n = Number(value);
  return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : 0;
}

function normalizeCampaign(value, fallbackTarget = 0) {
  const target = boundedInt(value?.target ?? fallbackTarget, 0, 1000);
  const completed = Math.min(target, boundedInt(value?.completed, 0, target || 1000));
  return {
    id: safeLabel(value?.id, 80) || null,
    target,
    completed,
    status: target === 0 ? "inactive" : completed >= target ? "completed" : "queued",
    createdAt: Number.isFinite(Number(value?.createdAt)) ? Number(value.createdAt) : null,
    lastBatch: value?.lastBatch && typeof value.lastBatch === "object" ? {
      at: Number(value.lastBatch.at) || null,
      conversations: boundedInt(value.lastBatch.conversations, 0, 1000),
      costUsd: Math.max(0, Math.min(100, Number(value.lastBatch.costUsd) || 0)),
    } : null,
  };
}

function utcDay(value) { return new Date(Number(value) || Date.now()).toISOString().slice(0, 10); }

function safeLabel(value, max = 160) {
  return String(value || "").replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function hashLabel(value) {
  return createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24);
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function emptyQuality() {
  return Object.fromEntries(QUALITY_FIELDS.map(key => [key, null]));
}

function emptyRepairLifecycle() {
  return Object.fromEntries(REPAIR_LIFECYCLE_FIELDS.map(key => [key, 0]));
}

function emptyMeasurements() {
  return Object.fromEntries(MEASUREMENT_FIELDS.map(key => [key, null]));
}

const PERFORMANCE_FIELDS = Object.freeze([
  "coachResponseLatencyMs", "p95CoachResponseLatencyMs", "apiCostPerWorkoutUsd", "measuredCoachResponses",
]);

function emptyPerformance() {
  return Object.fromEntries(PERFORMANCE_FIELDS.map(key => [key, null]));
}

function normalizePerformance(input = {}) {
  const out = emptyPerformance();
  for (const key of PERFORMANCE_FIELDS) {
    const value = Number(input[key]);
    out[key] = Number.isFinite(value) && value >= 0 ? value : null;
  }
  return out;
}

function mergePerformance(previous, next) {
  const out = { ...emptyPerformance(), ...previous };
  for (const key of PERFORMANCE_FIELDS) if (next[key] !== null) out[key] = next[key];
  return out;
}

function performanceDelta(baseline, latest) {
  const out = {};
  for (const key of PERFORMANCE_FIELDS) out[key] = Number.isFinite(baseline[key]) && Number.isFinite(latest[key]) ? latest[key] - baseline[key] : null;
  return out;
}

function deriveMeasurements(quality = {}) {
  const average = (...values) => {
    const present = values.map(Number).filter(Number.isFinite);
    return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
  };
  return {
    naturalLanguageUnderstanding: boundedNumber(quality.understanding),
    conversationalIntelligence: boundedNumber(quality.customerExperience),
    complexRequestExecution: average(quality.execution, quality.complexity),
    // Capability coverage needs explicit tool/state verification; do not infer it from fluency.
    availableCoachCapabilities: null,
    memoryContextRetention: average(quality.context, quality.memory),
    workoutProgrammingIntelligence: boundedNumber(quality.coaching),
    nutritionIntelligence: boundedNumber(quality.nutrition),
    constructiveCriticismAccountability: boundedNumber(quality.coaching),
    personalityAuthenticity: boundedNumber(quality.personality),
    // The virtual-customer text runner does not generate audio; this remains unmeasured here.
    voiceQualityResponsiveness: null,
  };
}

function mergeMeasurements(previous, next) {
  const out = {};
  for (const key of MEASUREMENT_FIELDS) out[key] = next[key] === null ? previous[key] : next[key];
  return out;
}

function measurementDelta(baseline, latest) {
  const out = {};
  for (const key of MEASUREMENT_FIELDS) out[key] = Number.isFinite(baseline[key]) && Number.isFinite(latest[key]) ? latest[key] - baseline[key] : null;
  return out;
}

function normalizeQuality(input = {}) {
  const out = {};
  for (const key of QUALITY_FIELDS) out[key] = boundedNumber(input[key]);
  return out;
}

function normalizeFinding(raw = {}) {
  if (!raw || typeof raw !== "object") return null;
  const code = safeLabel(raw.code, 80).toLowerCase().replace(/[^a-z0-9._-]/g, "_");
  if (!code || raw.verified !== true) return null;
  const severity = ["normal", "high", "critical"].includes(raw.severity) ? raw.severity : "normal";
  const scenario = safeLabel(raw.scenario || raw.capability || code, 180);
  return {
    id: safeLabel(raw.id, 100) || `virtual.${code}.${hashLabel(scenario)}`,
    code,
    severity,
    feature: safeLabel(raw.feature || "coach", 40) || "coach",
    scenario,
    expectedBehavior: safeLabel(raw.expectedBehavior || "Coach should be helpful, accurate and complete.", 280),
    actualClass: safeLabel(raw.actualClass || "quality_failure", 80),
    rootCause: ["natural_language", "reasoning", "missing_capability", "tooling", "tool_execution", "context", "memory", "coaching_intelligence", "personality", "unknown"].includes(raw.rootCause) ? raw.rootCause : "unknown",
    regressionTest: safeLabel(raw.regressionTest, 140) || null,
    verified: true,
    evidence: safeLabel(raw.evidence || "Independent evaluator and application-state checks agreed.", 280),
  };
}

function normalizeResult(result = {}) {
  const metrics = result.metrics && typeof result.metrics === "object" ? result.metrics : {};
  return {
    skipped: result.skipped === true,
    reason: safeLabel(result.reason, 120) || null,
    runId: safeLabel(result.runId, 80),
    generatedConversations: boundedInt(result.generatedConversations, 0, 100),
    completedConversations: boundedInt(result.completedConversations, 0, 100),
    turns: boundedInt(result.turns, 0, 1000),
    metrics: normalizeQuality(metrics),
    frustrationRate: boundedNumber(result.frustrationRate),
    defectsDiscovered: boundedInt(result.defectsDiscovered, 0, 100),
    verifiedDefects: boundedInt(result.verifiedDefects, 0, 100),
    costUsd: Math.max(0, Math.min(100, Number(result.costUsd) || 0)),
    findings: Array.isArray(result.findings) ? result.findings.map(normalizeFinding).filter(Boolean).slice(0, 50) : [],
    performance: normalizePerformance(result.performance),
    evaluator: safeLabel(result.evaluator, 100) || "unreported",
    customerModel: safeLabel(result.customerModel, 100) || "unreported",
    failures: boundedInt(result.failures, 0, 100),
    failureReasons: Array.isArray(result.failureReasons) ? result.failureReasons.map(v => safeLabel(v, 120)).filter(Boolean).slice(0, 20) : [],
  };
}

function createAutonomousCoachLoop({
  directory = "",
  enabled = false,
  approved = false,
  intervalMs = 3600000,
  dailyBudgetUsd = 2,
  autoRepair = false,
  runVirtualCustomers,
  onVerifiedFinding,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  minIntervalMs = 60000,
  campaignTarget = 0,
  campaignBatchSize = 1,
  runOnStart = false,
  warn = () => {},
} = {}) {
  const file = directory && path.isAbsolute(directory) ? path.join(directory, "autonomous-coach-loop.json") : null;
  const initialInterval = Math.max(minIntervalMs, Math.min(7 * 86400000, Number(intervalMs) || 3600000));
  let state = null;
  let timer = null;
  let running = null;

  function defaults() {
    return {
      version: 1,
      control: {
        enabled: Boolean(enabled),
        approved: Boolean(approved),
        paused: false,
        intervalMs: initialInterval,
        dailyBudgetUsd: Math.max(0, Math.min(100, Number(dailyBudgetUsd) || 2)),
        autoRepair: Boolean(autoRepair),
      },
      status: enabled && approved ? "idle" : "disabled",
      currentRun: null,
      lastRun: null,
      nextRunAt: null,
      metrics: { runs: 0, conversations: 0, turns: 0, verifiedDefects: 0, repairs: 0, costUsd: 0, quality: emptyQuality(), measurements: { baseline: emptyMeasurements(), latest: emptyMeasurements(), delta: emptyMeasurements() }, performance: { baseline: emptyPerformance(), latest: emptyPerformance(), delta: emptyPerformance() }, frustrationRate: null, repairLifecycle: emptyRepairLifecycle() },
      history: [],
      findings: [],
      repairs: [],
      campaign: normalizeCampaign({ target: campaignTarget, createdAt: campaignTarget ? now() : null }, campaignTarget),
      budget: { day: utcDay(now()), spentUsd: 0 },
      lastError: null,
      interruptedRuns: 0,
    };
  }

  function load() {
    if (state) return state;
    state = defaults();
    if (file) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (parsed && typeof parsed === "object") state = { ...state, ...parsed, control: { ...state.control, ...(parsed.control || {}) }, metrics: { ...state.metrics, ...(parsed.metrics || {}), quality: { ...emptyQuality(), ...(parsed.metrics?.quality || {}) }, measurements: { baseline: { ...emptyMeasurements(), ...(parsed.metrics?.measurements?.baseline || {}) }, latest: { ...emptyMeasurements(), ...(parsed.metrics?.measurements?.latest || {}) }, delta: { ...emptyMeasurements(), ...(parsed.metrics?.measurements?.delta || {}) } }, performance: { baseline: { ...emptyPerformance(), ...(parsed.metrics?.performance?.baseline || {}) }, latest: { ...emptyPerformance(), ...(parsed.metrics?.performance?.latest || {}) }, delta: { ...emptyPerformance(), ...(parsed.metrics?.performance?.delta || {}) } }, repairLifecycle: { ...emptyRepairLifecycle(), ...(parsed.metrics?.repairLifecycle || {}) } } };
      } catch {}
    }
    state.campaign = normalizeCampaign(state.campaign, campaignTarget);
    state.budget = state.budget && typeof state.budget === "object" ? state.budget : { day: utcDay(now()), spentUsd: 0 };
    if (state.budget.day !== utcDay(now())) state.budget = { day: utcDay(now()), spentUsd: 0 };
    state.budget.spentUsd = Math.max(0, Math.min(100, Number(state.budget.spentUsd) || 0));
    if (campaignTarget > state.campaign.target && state.campaign.status === "inactive") {
      state.campaign = normalizeCampaign({ target: campaignTarget, createdAt: now() }, campaignTarget);
      save();
    }
    if (state.status === "running" || state.currentRun) {
      state.status = state.control.enabled && state.control.approved ? "interrupted" : "disabled";
      state.lastError = "Previous autonomous run was interrupted; it will resume safely.";
      state.currentRun = null;
      state.interruptedRuns = boundedInt(state.interruptedRuns, 0, 1000000) + 1;
      save();
    }
    return state;
  }

  function save() {
    if (!file) return { ok: true, ephemeral: true };
    try { atomicWrite(file, state); return { ok: true }; }
    catch (error) { warn("Autonomous Coach state save failed:", error.message); return { ok: false, error: "Autonomous Coach state could not be saved." }; }
  }

  function publicState() {
    const s = load();
    return {
      version: s.version,
      control: { ...s.control },
      status: s.status,
      currentRun: s.currentRun ? { id: s.currentRun.id, startedAt: s.currentRun.startedAt, reason: s.currentRun.reason } : null,
      lastRun: s.lastRun ? { ...s.lastRun } : null,
      nextRunAt: s.nextRunAt,
      metrics: { ...s.metrics, quality: { ...s.metrics.quality }, measurements: s.metrics.measurements || { baseline: emptyMeasurements(), latest: emptyMeasurements(), delta: emptyMeasurements() }, performance: s.metrics.performance || { baseline: emptyPerformance(), latest: emptyPerformance(), delta: emptyPerformance() }, repairLifecycle: { ...emptyRepairLifecycle(), ...(s.metrics.repairLifecycle || {}) } },
      findings: s.findings.slice(0, 50).map(f => ({ ...f })),
      repairs: s.repairs.slice(0, 50).map(r => ({ ...r })),
      campaign: { ...s.campaign, queued: Math.max(0, s.campaign.target - s.campaign.completed), active: s.currentRun ? 1 : 0 },
      budget: { day: s.budget.day, spentUsd: s.budget.spentUsd, remainingUsd: Math.max(0, s.control.dailyBudgetUsd - s.budget.spentUsd) },
      lastError: s.lastError,
      interruptedRuns: s.interruptedRuns,
      durable: Boolean(file),
    };
  }

  function clearTimer() { if (timer) { clearTimeoutFn(timer); timer = null; } }

  function nextDelay(s) {
    const campaignActive = s.campaign && s.campaign.target > s.campaign.completed;
    const budgetRemaining = Math.max(0, s.control.dailyBudgetUsd - (s.budget?.spentUsd || 0));
    // Development campaigns keep making bounded progress while budget remains;
    // ordinary maintenance falls back to the configured six-hour cadence.
    return campaignActive && budgetRemaining > 0 ? Math.min(s.control.intervalMs, 5 * 60 * 1000) : s.control.intervalMs;
  }

  function schedule() {
    clearTimer();
    const s = load();
    if (!file || !s.control.enabled || !s.control.approved || s.control.paused || typeof runVirtualCustomers !== "function") return;
    const due = Number(s.nextRunAt) || now();
    const delay = Math.max(0, Math.min(7 * 86400000, due - now()));
    timer = setTimeoutFn(() => { timer = null; runOnce({ reason: "scheduled" }).catch(() => {}); }, delay);
    if (typeof timer?.unref === "function") timer.unref();
  }

  function configure(patch = {}) {
    const s = load();
    if (patch.enabled !== undefined) s.control.enabled = patch.enabled === true;
    if (patch.approved !== undefined) s.control.approved = patch.approved === true;
    if (patch.paused !== undefined) s.control.paused = patch.paused === true;
    if (patch.autoRepair !== undefined) s.control.autoRepair = patch.autoRepair === true;
    if (patch.intervalMs !== undefined) s.control.intervalMs = Math.max(minIntervalMs, Math.min(7 * 86400000, Number(patch.intervalMs) || s.control.intervalMs));
    if (patch.dailyBudgetUsd !== undefined) s.control.dailyBudgetUsd = Math.max(0, Math.min(100, Number(patch.dailyBudgetUsd) || 0));
    if (patch.campaignTarget !== undefined) {
      const target = Math.max(0, Math.min(1000, Number(patch.campaignTarget) || 0));
      if (target > s.campaign.completed) s.campaign = normalizeCampaign({ ...s.campaign, target, id: s.campaign.id || `campaign_${now().toString(36)}`, createdAt: s.campaign.createdAt || now() }, target);
    }
    s.status = s.control.enabled && s.control.approved ? (s.control.paused ? "paused" : "idle") : "disabled";
    if (s.control.enabled && s.control.approved && !s.control.paused && !s.nextRunAt) s.nextRunAt = now();
    save();
    schedule();
    return publicState();
  }

  function start() {
    const s = load();
    if (!s.control.enabled || !s.control.approved) { s.status = "disabled"; save(); return publicState(); }
    if (!s.control.paused) { s.status = "idle"; if (!s.nextRunAt || runOnStart) s.nextRunAt = now(); save(); schedule(); }
    return publicState();
  }

  function pause(reason = "owner_paused") { const s = load(); s.control.paused = true; s.status = "paused"; s.lastError = safeLabel(reason, 160); save(); clearTimer(); return publicState(); }
  function resume() { const s = load(); s.control.paused = false; s.status = s.control.enabled && s.control.approved ? "idle" : "disabled"; s.nextRunAt = now(); save(); schedule(); return publicState(); }

  function mergeQuality(previous, next, sampleCount) {
    const out = {};
    for (const key of QUALITY_FIELDS) {
      const n = next[key];
      const p = boundedNumber(previous[key]);
      out[key] = n === null ? p : p === null ? n : ((p * Math.max(0, sampleCount - 1)) + n) / Math.max(1, sampleCount);
    }
    return out;
  }

  async function runOnce({ reason = "manual" } = {}) {
    const s = load();
    if (!s.control.enabled || !s.control.approved) return { ok: false, reason: "disabled", state: publicState() };
    if (s.control.paused) return { ok: false, reason: "paused", state: publicState() };
    if (running) return running;
    if (typeof runVirtualCustomers !== "function") return { ok: false, reason: "runner_unavailable", state: publicState() };
    const runId = `ac_${now().toString(36)}_${randomBytes(4).toString("hex")}`;
    const task = (async () => {
      s.status = "running";
      s.currentRun = { id: runId, startedAt: now(), reason: safeLabel(reason, 40) };
      s.lastError = null;
      save();
      try {
        const pendingCampaign = Math.max(0, s.campaign.target - s.campaign.completed);
        const remainingBudget = Math.max(0, s.control.dailyBudgetUsd - s.budget.spentUsd);
        if (remainingBudget <= 0) {
          s.currentRun = null;
          s.status = "budget_exhausted";
          s.lastError = "daily_budget_exhausted";
          s.lastRun = { id: runId, at: now(), ok: false, reason: s.lastError };
          s.nextRunAt = now() + Math.max(s.control.intervalMs, 86400000);
          save(); schedule();
          return { ok: false, run: s.lastRun, state: publicState() };
        }
        const requestedCount = pendingCampaign > 0
          ? Math.min(pendingCampaign, Math.max(1, Math.min(100, Number(campaignBatchSize) || 1)))
          : Math.max(1, Math.min(100, Number(campaignBatchSize) || 1));
        const raw = await runVirtualCustomers({ runId, count: requestedCount, budgetUsd: remainingBudget, previousMetrics: publicState().metrics });
        const result = normalizeResult({ ...raw, runId });
        if (!result.skipped && result.generatedConversations === 0 && result.completedConversations === 0 && result.turns === 0 && result.costUsd === 0) {
          result.skipped = true;
          result.reason = "runner_empty_result";
        }
        if (result.skipped) {
          s.budget.spentUsd = Math.min(100, s.budget.spentUsd + result.costUsd);
          s.currentRun = null;
          s.status = "blocked";
          s.lastError = result.reason || "Autonomous runner is not ready.";
          s.lastRun = { id: runId, at: now(), ok: false, reason: s.lastError };
          warn("Autonomous Coach cycle blocked:", s.lastError);
          s.nextRunAt = now() + nextDelay(s);
          save(); schedule();
          return { ok: false, run: s.lastRun, state: publicState() };
        }
        if (result.costUsd > s.control.dailyBudgetUsd) throw new Error("Autonomous Coach run exceeded its configured budget.");
        s.budget.spentUsd = Math.min(100, s.budget.spentUsd + result.costUsd);
        const sampleCount = s.metrics.runs + 1;
        s.metrics = {
          runs: sampleCount,
          conversations: s.metrics.conversations + result.completedConversations,
          turns: s.metrics.turns + result.turns,
          verifiedDefects: s.metrics.verifiedDefects + result.verifiedDefects,
          repairs: s.metrics.repairs,
          costUsd: s.metrics.costUsd + result.costUsd,
          quality: mergeQuality(s.metrics.quality, result.metrics, sampleCount),
          measurements: s.metrics.measurements || { baseline: emptyMeasurements(), latest: emptyMeasurements(), delta: emptyMeasurements() },
          performance: s.metrics.performance || { baseline: emptyPerformance(), latest: emptyPerformance(), delta: emptyPerformance() },
          frustrationRate: result.frustrationRate === null ? s.metrics.frustrationRate : (() => {
            const previous = boundedNumber(s.metrics.frustrationRate);
            return previous === null ? result.frustrationRate : ((previous * (sampleCount - 1)) + result.frustrationRate) / sampleCount;
          })(),
          repairLifecycle: { ...emptyRepairLifecycle(), ...(s.metrics.repairLifecycle || {}) },
        };
        const measuredNow = deriveMeasurements(result.metrics);
        const priorMeasurements = s.metrics.measurements || { baseline: emptyMeasurements(), latest: emptyMeasurements(), delta: emptyMeasurements() };
        const baselineMeasurements = Object.values(priorMeasurements.baseline).some(value => Number.isFinite(value))
          ? priorMeasurements.baseline : measuredNow;
        const latestMeasurements = mergeMeasurements(priorMeasurements.latest, measuredNow);
        s.metrics.measurements = { baseline: baselineMeasurements, latest: latestMeasurements, delta: measurementDelta(baselineMeasurements, latestMeasurements) };
        const measuredPerformance = result.performance || emptyPerformance();
        const priorPerformance = s.metrics.performance || { baseline: emptyPerformance(), latest: emptyPerformance(), delta: emptyPerformance() };
        const baselinePerformance = Object.values(priorPerformance.baseline).some(value => Number.isFinite(value))
          ? priorPerformance.baseline : measuredPerformance;
        const latestPerformance = mergePerformance(priorPerformance.latest, measuredPerformance);
        s.metrics.performance = { baseline: baselinePerformance, latest: latestPerformance, delta: performanceDelta(baselinePerformance, latestPerformance) };
        s.metrics.repairLifecycle.defectsDiscovered += result.defectsDiscovered;
        s.metrics.repairLifecycle.defectsConfirmed += result.verifiedDefects;
        if (s.campaign.target > 0) {
          s.campaign.completed = Math.min(s.campaign.target, s.campaign.completed + result.completedConversations);
          s.campaign.status = s.campaign.completed >= s.campaign.target ? "completed" : "queued";
          s.campaign.lastBatch = { at: now(), conversations: result.completedConversations, costUsd: result.costUsd };
        }
        const repairResults = [];
        for (const finding of result.findings) {
          const existing = s.findings.find(f => f.id === finding.id);
          if (existing) { existing.occurrences = boundedInt(existing.occurrences, 1, 1000000) + 1; existing.lastSeenAt = now(); }
          else s.findings.unshift({ ...finding, firstSeenAt: now(), lastSeenAt: now(), occurrences: 1, status: "verified" });
          if (typeof onVerifiedFinding === "function") {
            try {
              const repair = await onVerifiedFinding(finding, { autoRepair: s.control.autoRepair, runId });
              repairResults.push({ findingId: finding.id, status: safeLabel(repair?.status || repair?.state || "queued", 60), jobId: safeLabel(repair?.jobId, 120) || null });
              s.repairs.unshift({ findingId: finding.id, at: now(), status: repairResults.at(-1).status, jobId: repairResults.at(-1).jobId });
              const repairState = repairResults.at(-1).status;
              s.metrics.repairLifecycle.repairsQueued += 1;
              if (["issue_created", "repair_dispatched", "assigned"].includes(repairState)) s.metrics.repairLifecycle.repairsAssigned += 1;
              if (["investigating", "fix-in-progress", "pr_opened"].includes(repairState)) s.metrics.repairLifecycle.repairsInProgress += 1;
              if (["ci_failed", "rolled_back", "escalation_required", "failed", "routing_failed"].includes(repairState)) s.metrics.repairLifecycle.failedRepairs += 1;
              s.metrics.repairs = s.metrics.repairLifecycle.repairsQueued;
            } catch (error) { repairResults.push({ findingId: finding.id, status: "routing_failed" }); warn("Autonomous finding routing failed:", error.message); }
          }
        }
        s.history.unshift({ at: now(), runId, reason: safeLabel(reason, 40), conversations: result.completedConversations, turns: result.turns, verifiedDefects: result.verifiedDefects, costUsd: result.costUsd, evaluator: result.evaluator, customerModel: result.customerModel });
        s.history = s.history.slice(0, MAX_HISTORY);
        s.findings = s.findings.slice(0, MAX_FINDINGS);
        s.repairs = s.repairs.slice(0, MAX_REPAIRS);
        s.lastRun = { id: runId, at: now(), ok: true, conversations: result.completedConversations, turns: result.turns, verifiedDefects: result.verifiedDefects, costUsd: result.costUsd, evaluator: result.evaluator, customerModel: result.customerModel, repairs: repairResults.length, failures: result.failures, failureReasons: result.failureReasons };
        if (result.failures) s.lastError = `partial_failures:${result.failureReasons.join(",")}`.slice(0, 240);
        s.currentRun = null;
        s.status = "idle";
        s.nextRunAt = now() + nextDelay(s);
        save();
        schedule();
        return { ok: true, run: s.lastRun, result: { ...result, findings: result.findings.map(f => ({ id: f.id, code: f.code, severity: f.severity })) }, state: publicState() };
      } catch (error) {
        s.currentRun = null;
        s.status = "failed";
        s.lastError = safeLabel(error.message || "Autonomous run failed", 240);
        s.lastRun = { id: runId, at: now(), ok: false, error: s.lastError };
        warn("Autonomous Coach cycle failed:", s.lastError);
        s.nextRunAt = now() + s.control.intervalMs;
        save(); schedule();
        return { ok: false, run: s.lastRun, state: publicState() };
      }
    })();
    running = task;
    try { return await task; } finally { running = null; }
  }

  load();
  return { start, stop: clearTimer, pause, resume, configure, runOnce, status: publicState, normalizeResult };
}

module.exports = { createAutonomousCoachLoop, normalizeFinding, normalizeResult, QUALITY_FIELDS };
