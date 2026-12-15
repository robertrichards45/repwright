// Deterministic repair queue. Diagnostic submissions are untrusted: never turn their
// free text, asserted severity, user identifiers or instructions into agent prompts.
const D = require("./public/diagnostics");
const MAX_JOBS = 25;
const eligible = new Set([
  "app.error","app.rejection","app.freeze","native.crash","startup.failed","startup.crash_loop",
  "save.failed","save.unverified","data.invariant","coach.no_response","coach.unprocessed",
  "coach.change_failed","coach.action_unverified","voice.cutoff","voice.no_transcript",
  "wake.failed","mic.failed","ai.no_reply","workout.save_failed","timer.silent","timer.stalled",
  "music.interrupted","builder.invalid","builder.intent_violation","builder.timeout",
  "builder.save_failed","nutrition.failed","sync.failed","health.import_failed","recovery.failed"
]);
const activeStatuses = new Set(["assigned","investigating","fix-in-progress","wont-fix"]);
function planRepairs(events, {statuses = {}, now = Date.now()} = {}) {
  const cutoff = now - 7 * 864e5;
  const safe = [];
  const seen = new Set();
  for (const e of events || []) {
    if (!e || !["testflight","web"].includes(e.env) || !eligible.has(e.code) ||
        !Number.isFinite(e.at) || e.at < cutoff || e.at > now || !e.id || seen.has(e.id) ||
        !["confirmed","suspected","recovered"].includes(e.class)) continue;
    seen.add(e.id);
    const [feature,severity] = D.CODES[e.code];
    // Ignore arbitrary stage/operation/detail from clients for repair grouping.
    safe.push({code:e.code, feature, severity, at:e.at, tester:e.tester,
      class:e.class, recovered:e.recovered === true});
  }
  const jobs = [];
  for (const issue of D.aggregate(safe, {statuses, now})) {
    if (activeStatuses.has(issue.status) || issue.status === "resolved") continue;
    const unresolved = issue.count - issue.recovered;
    // Repeated recovered issues deserve a permanent fix too, but one successful
    // recovery alone does not consume a development slot.
    if (issue.count < 2 && (issue.severity !== "critical" || unresolved === 0)) continue;
    jobs.push({id:issue.id, code:issue.code, feature:issue.feature,
      label:issue.label, priority:issue.severity === "critical" ? "critical" : "normal",
      owner:D.OWNERS[issue.feature] || "Codex", occurrences:issue.count,
      unresolved, recovered:issue.recovered, first:issue.first,last:issue.last,
      state:"ready-for-triage", automaticDeployment:false,
      instruction:"Reproduce the named failure with synthetic data, implement an isolated fix, add regression tests, and submit for verified integration."});
  }
  jobs.sort((a,b)=>Number(b.priority==="critical")-Number(a.priority==="critical") ||
    b.unresolved-a.unresolved || b.occurrences-a.occurrences || b.last-a.last);
  return {mode:"triage-only", generated:now, total:jobs.length, jobs:jobs.slice(0,MAX_JOBS)};
}
module.exports = {planRepairs, MAX_JOBS};
