"use strict";

// Deterministic Autonomous Repair Manager.
// Diagnostic submissions and customer feedback are untrusted: never turn raw
// free text, asserted severity, or user identifiers into executable agent prompts.
const D = require("./public/diagnostics");

const MAX_JOBS = 25;
const ELIGIBLE_CODES = new Set([
  "app.error", "app.rejection", "app.freeze", "native.crash", "startup.failed", "startup.crash_loop",
  "save.failed", "save.unverified", "data.invariant", "coach.no_response", "coach.unprocessed",
  "coach.change_failed", "coach.action_unverified", "voice.cutoff", "voice.no_transcript",
  "wake.failed", "mic.failed", "ai.no_reply", "workout.save_failed", "timer.silent", "timer.stalled",
  "music.interrupted", "builder.invalid", "builder.intent_violation", "builder.timeout",
  "builder.save_failed", "nutrition.failed", "sync.failed", "health.import_failed", "recovery.failed",
]);

const ACTIVE_STATUSES = new Set(["assigned", "investigating", "fix-in-progress", "wont-fix"]);

// Repair authorization levels per Master Directive:
// - level1: bounded internal runtime recovery (safe, reversible, automatic)
// - level2: eligible low-risk software repair assignment (triage / PR / regression)
// - level3: consequential security, privacy, billing, destructive data, or infra changes (requires owner approval)
const LEVEL3_FEATURES = new Set(["auth", "subscriptions", "privacy", "security", "account_deletion", "billing"]);

function authorizationLevelFor(feature, severity) {
  if (LEVEL3_FEATURES.has(feature)) return "level3_owner_approval";
  if (severity === "critical") return "level2_or_3_review";
  return "level2_eligible";
}

function planRepairs(events, { statuses = {}, now = Date.now(), regressionRegistry = {} } = {}) {
  const cutoff = now - 7 * 864e5;
  const safe = [];
  const seen = new Set();
  for (const e of events || []) {
    if (!e || !["testflight", "web"].includes(e.env) || !ELIGIBLE_CODES.has(e.code) ||
        !Number.isFinite(e.at) || e.at < cutoff || e.at > now || !e.id || seen.has(e.id) ||
        !["confirmed", "suspected", "recovered"].includes(e.class)) continue;
    seen.add(e.id);
    const [feature, severity] = D.CODES[e.code];
    // Ignore arbitrary stage/operation/detail from clients for repair grouping.
    safe.push({ code: e.code, feature, severity, at: e.at, class: e.class, recovered: e.recovered === true });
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
      first: issue.first,
      last: issue.last,
      returned: !!issue.returned,
      stillFailing: !!issue.stillFailing,
      authorizationLevel: authLevel,
      requiresOwnerApproval: authLevel === "level3_owner_approval",
      regressionTest: regEntry ? regEntry.testFile : null,
      state: issue.returned ? "reopened" : "ready-for-triage",
      automaticDeployment: false,
      instruction: "Reproduce the named failure with synthetic data, implement an isolated fix, add permanent regression tests, and submit for verified integration.",
    });
  }

  jobs.sort((a, b) => Number(b.priority === "critical") - Number(a.priority === "critical")
    || Number(b.returned) - Number(a.returned)
    || b.unresolved - a.unresolved
    || b.occurrences - a.occurrences
    || b.last - a.last);

  return { mode: "triage-only", generated: now, total: jobs.length, jobs: jobs.slice(0, MAX_JOBS) };
}

module.exports = { planRepairs, authorizationLevelFor, MAX_JOBS, ELIGIBLE_CODES };
