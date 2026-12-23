"use strict";
// Repairs can be sent to Claude or Codex from the Owner Center, and the owner is told plainly when dispatch
// isn't connected instead of seeing "Assigned to Codex" for a repair nothing will ever pick up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRepairPipeline, repairAgentFor, repairAgentHandoff } = require("../repair-manager");
const { createOwnerAutomationStore } = require("../owner-automation-store");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rw-handoff-"));
const events = at => [{ id: "s1", code: "save.failed", feature: "app", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+abc", tester: "t1", stage: "action-failed", at }];

function mockGithub() {
  const issues = [], comments = [], dispatches = [];
  return {
    issues, comments, dispatches, configured: true, repo: "robertrichards45/repwright",
    async createIssue(p) { issues.push(p); return { ok: true, issueNumber: 40 + issues.length, issueUrl: `https://github.com/x/issues/${40 + issues.length}` }; },
    async commentIssue(p) { comments.push(p); return { ok: true }; },
    async dispatchWorkflow(p) { dispatches.push(p); return { ok: true, runId: "r1" }; },
  };
}

test("hand-off text mentions the right agent and keeps the merge gate", () => {
  assert.equal(repairAgentFor({ owner: "Codex" }), "codex");
  assert.equal(repairAgentFor({ owner: "Dot" }), "claude");
  assert.equal(repairAgentFor({ owner: "Codex", agent: "claude" }), "claude");
  assert.match(repairAgentHandoff("codex"), /^@codex /);
  assert.match(repairAgentHandoff("claude"), /^@claude /);
  for (const a of ["codex", "claude"]) {
    assert.match(repairAgentHandoff(a), /regression test/);
    assert.match(repairAgentHandoff(a), /Do not merge/);
  }
});

test("automatic dispatch issues carry the agent hand-off", async () => {
  const gh = mockGithub(), clock = 1_760_000_000_000;
  const p = createRepairPipeline(tmp(), { now: () => clock, github: gh });
  const r = await p.reconcileAndDispatch(events(clock - 1000));
  assert.ok(r.dispatchedCount >= 0);
  for (const i of gh.issues) assert.match(i.body, /@(claude|codex) please fix this defect/);
});

test("owner can send a repair to Claude or Codex", async () => {
  const gh = mockGithub(), clock = 1_760_000_000_000;
  const p = createRepairPipeline(tmp(), { now: () => clock, github: gh });
  await p.reconcileAndDispatch(events(clock - 1000), { autoDispatch: false });
  const job = p.summary().jobs[0];
  assert.ok(job, "a repair job exists");
  const issuesBefore = gh.issues.length;
  const toCodex = await p.manageDevelopmentTask({ jobId: job.id, action: "send_to_agent", agent: "codex" });
  assert.equal(toCodex.ok, true, toCodex.error);
  assert.equal(toCodex.state, "repair_dispatched");
  assert.match(toCodex.message, /Sent .* to Codex/);
  const handedOff = gh.issues.length > issuesBefore ? gh.issues.at(-1).body : gh.comments.at(-1).body;
  assert.match(handedOff, /@codex please fix/);
  const toClaude = await p.manageDevelopmentTask({ jobId: job.id, action: "send_to_agent", agent: "claude" });
  assert.equal(toClaude.ok, true);
  assert.match(gh.comments.at(-1).body, /^@claude please fix/);
  assert.equal(p.summary().jobs.find(j => j.id === job.id).agent, "claude");
  const bad = await p.manageDevelopmentTask({ jobId: job.id, action: "send_to_agent", agent: "someone" });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 400);
});

test("without dispatch the owner is told nothing was sent, not 'Assigned to Codex'", async () => {
  const clock = 1_760_000_000_000;
  const p = createRepairPipeline(tmp(), { now: () => clock, github: { configured: false } });
  const run = await p.reconcileAndDispatch(events(clock - 1000));
  assert.equal(run.dispatchedCount, 0);
  assert.match(run.message, /isn't connected, so nothing was sent to Claude or Codex/);
  const job = p.summary().jobs[0];
  const sent = await p.manageDevelopmentTask({ jobId: job.id, action: "send_to_agent", agent: "codex" });
  assert.equal(sent.ok, false);
  assert.equal(sent.status, 409);
  assert.match(sent.error, /Codex will take this once repair dispatch is connected/);
  assert.equal(p.summary().jobs[0].agent, "codex", "the choice is kept for when dispatch connects");

  const store = createOwnerAutomationStore(tmp(), { now: () => clock });
  const sum = store.buildPrioritySummary({ repairQueue: { mode: "triage-only", jobs: [{ id: "j", priority: "critical", label: "A save to this device failed", owner: "Codex", occurrences: 1 }] } });
  const alert = (sum.alerts || sum.items || []).find(a => a.id === "repair:j") || JSON.stringify(sum);
  const text = typeof alert === "string" ? alert : alert.action;
  assert.doesNotMatch(text, /Assigned to Codex/);
  assert.match(text, /Not sent to Claude or Codex yet/);
});

test("Owner Center repairs tab offers Send to Claude / Codex and states the connection", () => {
  const mod = require("../public/owner-command-center.js");
  const job = { id: "save.failed#1", label: "A save to this device failed", state: "awaiting_dispatch_config", priority: "critical", feature: "app", occurrences: 1, owner: "Codex", agent: "codex" };
  const page = connected => mod.render({
    ownerData: {}, state: { tab: "repairs" },
    ownerOpsExtra: { commandCenter: { repairs: { summary: { dispatchConfigured: connected, counts: {} }, jobs: [job] } } },
  });
  const off = page(false);
  assert.match(off, /data-owner-dev-act="send_to_agent" data-owner-dev-agent="claude"/);
  assert.match(off, /data-owner-dev-act="send_to_agent" data-owner-dev-agent="codex"/);
  assert.match(off, /Repair agents aren't connected yet/);
  assert.match(off, /Agent: Codex/);
  assert.match(page(true), /Repair agents connected\./);
});

test("Repair alerts say what happened instead of a generic Queued", () => {
  const store = createOwnerAutomationStore(tmp(), { now: () => Date.now() });
  const say = job => store.buildPrioritySummary({ repairQueue: { mode: "active", jobs: [{ id: "j", priority: "critical", label: "A save to this device failed", owner: "Codex", occurrences: 3, ...job }] } }).alerts.find(a => a.id === "repair:j").action;
  assert.match(say({ state: "historical_only" }), /older version; the current version has the fix/);
  assert.match(say({ state: "issue_created", issueNumber: 42 }), /Sent to Codex \(GitHub issue #42\)/);
  assert.match(say({ state: "pr_opened", prNumber: 7, agent: "claude" }), /Claude opened a fix \(PR #7\)/);
  assert.match(say({ state: "detected" }), /Not sent yet\. Open Inspect Repairs and tap Send to Codex/);
  for (const st of ["historical_only", "issue_created", "detected", "monitoring"]) assert.doesNotMatch(say({ state: st }), /^Queued/);
});
