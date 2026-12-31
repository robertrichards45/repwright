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
  assert.doesNotMatch(repairAgentHandoff("codex"), /@codex/);
  assert.match(repairAgentHandoff("claude"), /^@claude /);
  for (const a of ["codex", "claude"]) {
    assert.match(repairAgentHandoff(a), /regression test/);
    assert.match(repairAgentHandoff(a), /Do not merge/);
  }
});

test("automatic dispatch issues never trigger competing agents", async () => {
  const gh = mockGithub(), clock = 1_760_000_000_000;
  const p = createRepairPipeline(tmp(), { now: () => clock, github: gh });
  const r = await p.reconcileAndDispatch(events(clock - 1000));
  assert.equal(r.dispatchedCount, 1);
  assert.equal(gh.dispatches.length, 1);
  for (const i of gh.issues) assert.doesNotMatch(i.body, /@(claude|codex)/);
});

test("owner can send a repair to Claude or Codex", async () => {
  const gh = mockGithub(), clock = 1_760_000_000_000;
  const p = createRepairPipeline(tmp(), { now: () => clock, github: gh });
  await p.reconcileAndDispatch(events(clock - 1000), { autoDispatch: false });
  const job = p.summary().jobs[0];
  assert.ok(job, "a repair job exists");
  const issuesBefore = gh.issues.length;
  const toCodex = await p.manageDevelopmentTask({ jobId: job.id, action: "send_to_agent", agent: "codex" });
  assert.equal(toCodex.ok, false);
  assert.equal(toCodex.code, "agent_unavailable");
  assert.equal(gh.issues.length, issuesBefore);
  assert.equal(gh.comments.length, 0);
  const toClaude = await p.manageDevelopmentTask({ jobId: job.id, action: "send_to_agent", agent: "claude" });
  assert.equal(toClaude.ok, true);
  assert.equal(toClaude.dispatched, false, "a comment does not prove the agent has started");
  assert.match(gh.comments.at(-1).body, /^@claude please fix/);
  assert.equal(p.summary().jobs.find(j => j.id === job.id).agent, "claude");
  const retry = await p.manageDevelopmentTask({ jobId: job.id, action: "send_to_agent", agent: "claude" });
  assert.equal(retry.status, 409);
  assert.equal(gh.comments.length, 1);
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
  assert.match(sent.error, /Nothing was sent/);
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
  const alert = job => store.buildPrioritySummary({ repairQueue: { mode: "active", jobs: [{ id: "j", priority: "critical", label: "A save to this device failed", owner: "Codex", occurrences: 3, ...job }] } }).alerts.find(a => a.id === "repair:j");
  assert.equal(alert({ state: "historical_only" }), undefined);
  assert.match(alert({ state: "issue_created", issueNumber: 42 }).action, /agent start not verified/);
  assert.equal(alert({ state: "pr_opened", prNumber: 7, agent: "claude" }), undefined);
  assert.match(alert({ state: "detected" }).action, /Not sent yet/);
  assert.equal(alert({ state: "monitoring" }), undefined);
  assert.equal(alert({ state: "repair_dispatched", dispatchReceipt: { status: "started" } }), undefined);
  assert.match(alert({ state: "failed", dispatchReceipt: { status: "failed" } }).action, /Repair failed/);
});

test("parallel diagnostic, pending and manual submissions keep a single issue and workflow", async () => {
  const gh = mockGithub(), clock = 1_760_000_000_000, dir = tmp();
  const p = createRepairPipeline(dir, { now: () => clock, github: gh });
  await p.reconcileAndDispatch(events(clock - 1000), { autoDispatch: false });
  const job = p.summary().jobs[0];
  const report = { jobId: job.id, title: job.label, description: "Reproduced", autonomous: true, confirmed: true };
  await Promise.all([p.submitDeveloperIssue(report), p.reconcileAndDispatch(events(clock - 1000)), p.dispatchPendingRepairs(), p.submitDeveloperIssue(report), p.manageDevelopmentTask({ jobId: job.id, action: "send_to_agent", agent: "claude" })]);
  assert.equal(p.summary().jobs.length, 1);
  assert.equal(gh.issues.length, 1);
  assert.equal(gh.dispatches.length, 1);
  assert.equal(gh.comments.length, 0);
  const restarted = createRepairPipeline(dir, { now: () => clock, github: gh });
  await restarted.submitDeveloperIssue(report);
  assert.equal(gh.dispatches.length, 1);
});

test("ambiguous dispatch stays visible and cannot be retried blindly after restart", async () => {
  const gh = mockGithub(), clock = 1_760_000_000_000, dir = tmp();
  gh.dispatchWorkflow = async p => { gh.dispatches.push(p); throw Error("response lost"); };
  const p = createRepairPipeline(dir, { now: () => clock, github: gh });
  await p.reconcileAndDispatch(events(clock - 1000));
  const restarted = createRepairPipeline(dir, { now: () => clock, github: gh });
  await restarted.reconcileAndDispatch(events(clock - 1000));
  const job = restarted.summary().jobs[0];
  assert.equal(job.dispatchRequestPending, true);
  assert.equal(job.requiresAttention, true);
  assert.equal(gh.issues.length, 1);
  assert.equal(gh.dispatches.length, 1);
});

test("only verified agent execution clears owner action list; failed execution returns", async () => {
  const gh = mockGithub(), clock = 1_760_000_000_000;
  const p = createRepairPipeline(tmp(), { now: () => clock, github: gh });
  await p.reconcileAndDispatch(events(clock - 1000));
  assert.equal(p.summary().jobs[0].requiresAttention, true);
  gh.findRepairExecution = async () => ({ runId: 42, started: true, failed: false });
  await p.reconcileAndDispatch(events(clock - 1000), { autoDispatch: false });
  assert.equal(p.summary().jobs[0].requiresAttention, false);
  gh.findRepairExecution = async () => ({ runId: 42, started: true, failed: true });
  await p.reconcileAndDispatch(events(clock - 1000), { autoDispatch: false });
  assert.equal(p.summary().jobs[0].requiresAttention, true);
  assert.equal(p.summary().jobs[0].state, "failed");
});
