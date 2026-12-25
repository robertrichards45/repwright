"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const { planRepairs, authorizationLevelFor, createRepairPipeline } = require("../repair-manager");
const { createOwnerAutomationStore, classifyFeedback, redactPII } = require("../owner-automation-store");
const { createOwnerNotificationAdapter } = require("../owner-notification-adapter");

test("repair-manager: privacy-minimized triage, Level-3 gating, and recurrence promotion", () => {
  const now = Date.now();
  const events = [
    { id: "e1", env: "testflight", code: "music.interrupted", class: "confirmed", at: now - 1000, recovered: true },
    { id: "e2", env: "testflight", code: "music.interrupted", class: "recovered", at: now - 500, recovered: true },
    { id: "e3", env: "web", code: "save.failed", class: "confirmed", at: now - 200, recovered: false },
    { id: "e4", env: "automated", code: "app.error", class: "confirmed", at: now - 100, recovered: false },
  ];
  const queue = planRepairs(events, { now });
  assert.equal(queue.mode, "triage-only");
  assert.ok(queue.jobs.some(j => j.code === "music.interrupted" && j.occurrences === 2 && j.recovered === 2));
  assert.ok(queue.jobs.some(j => j.code === "save.failed" && j.priority === "critical"));
  assert.ok(!queue.jobs.some(j => j.code === "app.error"), "automated traffic must stay excluded");
  assert.equal(authorizationLevelFor("subscriptions", "critical"), "level3_owner_approval");
});

test("owner-automation-store: approvals, material-change invalidation, expiry, and PII redaction", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-owner-auto-"));
  let clock = 1_700_000_000_000;
  const store = createOwnerAutomationStore(dir, { now: () => clock });

  const red = redactPII("Contact bob@example.com or 555-123-4567 with Bearer secret123");
  assert.ok(!red.includes("bob@example.com") && !red.includes("555-123-4567") && !red.includes("secret123"));

  const created = store.createApproval({
    id: "apr_1",
    title: "Deploy StoreKit JWS fix",
    severity: "critical",
    whatHappened: "Subscription renewal webhook returned 500 on malformed JWS.",
    affected: "Elite subscribers",
    estimatedCostUsd: 0.25,
    boundRef: { commit: "abc123", artifact: "server.js", scope: "backend", costCeilingUsd: 1 },
    expiresAtMs: clock + 10_000,
    reminderDueAt: clock + 1_000,
  });
  assert.equal(created.ok, true);
  assert.equal(created.approval.status, "pending");
  const details = store.decideApproval("apr_1", { decision: "request_details", reason: "Show the exact verification evidence." });
  assert.equal(details.ok, true);
  assert.equal(details.approval.status, "pending", "requesting details must not remove an approval from the actionable queue");
  assert.ok(details.approval.detailsRequestedAt);
  assert.equal(store.buildPrioritySummary().notifications.pending, 1, "approval notification is deduplicated");

  // Material change invalidates prior approval if already approved
  const d1 = store.decideApproval("apr_1", { decision: "approve", reason: "Verified tests pass" });
  assert.equal(d1.ok, true);
  assert.equal(d1.approval.status, "approved");
  assert.equal(d1.approval.executionState, "executing");

  // Idempotent repeat
  const d1Repeat = store.decideApproval("apr_1", { decision: "approve", reason: "Verified tests pass" });
  assert.equal(d1Repeat.idempotent, true);

  // Changed commit invalidates approval
  const changed = store.createApproval({
    id: "apr_1",
    boundRef: { commit: "def456", artifact: "server.js", scope: "backend", costCeilingUsd: 1 },
  });
  assert.equal(changed.invalidated, true);
  assert.equal(changed.approval.status, "invalidated_changed");

  // Expired approval cannot be approved
  store.createApproval({ id: "apr_exp", title: "Expired item", expiresAtMs: clock + 500 });
  clock += 2000;
  const expDec = store.decideApproval("apr_exp", { decision: "approve" });
  assert.equal(expDec.ok, false);
  assert.equal(expDec.status, 409);

  fs.rmSync(dir, { recursive: true, force: true });
});

test("owner notification adapter delivers push/email through configured idempotent webhooks", async () => {
  const calls = [];
  const adapter = createOwnerNotificationAdapter({
    env: { RW_OWNER_PUSH_WEBHOOK_URL: "https://push.invalid", RW_OWNER_EMAIL_WEBHOOK_URL: "https://email.invalid" },
    fetchFn: async (url, options) => { calls.push({ url, options }); return { ok: true, status: 202 }; },
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-owner-notify-"));
  const store = createOwnerAutomationStore(dir, { notificationAdapter: adapter });
  store.setNotificationPrefs({ emailEnabled: true });
  store.createApproval({ id: "apr_notify", title: "Deploy verified repair", proposedCorrection: "Ship the isolated fix." });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.options.headers["x-idempotency-key"]));
  assert.equal(store.buildPrioritySummary().notifications.delivered, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("owner-automation-store: feedback ingestion, correlation, and explicit unconfigured sources", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-owner-fb-"));
  const store = createOwnerAutomationStore(dir);

  const cls = classifyFeedback({ rating: 1, title: "Music stops every set", body: "Email me at test@example.com" });
  assert.equal(cls.kind, "defect");
  assert.equal(cls.severity, "critical");
  assert.equal(cls.correlatedCode, "music.interrupted");

  const ing = store.ingestFeedbackBatch([
    { externalId: "r1", rating: 1, title: "Music stops", body: "Music stopped after set on build 100.2" },
    { externalId: "r1", rating: 1, title: "Music stops", body: "Duplicate" },
    { externalId: "r2", rating: 5, title: "Love Coach", body: "Great workout!" },
  ], { source: "app_store", build: "100.2" });
  assert.equal(ing.ok, true);
  assert.equal(ing.added, 2);
  assert.equal(ing.escalated, 1);

  const sum = store.buildPrioritySummary();
  assert.equal(sum.launchStatus, "action_required");
  assert.equal(sum.feedbackMonitor.averageRating, 3);
  assert.equal(sum.feedbackMonitor.dailyDigest.total, 2);
  assert.equal(sum.feedbackMonitor.weeklyDigest.defects, 1);
  assert.equal(sum.feedbackMonitor.sources.app_store.status, "active");
  assert.equal(sum.feedbackMonitor.sources.testflight.status, "unconfigured");

  fs.rmSync(dir, { recursive: true, force: true });
});

test("approved Level-3 repairs resume the same durable job without duplicating it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-owner-resume-"));
  const calls = [];
  const ownerAutomation = createOwnerAutomationStore(dir);
  const github = {
    configured: true,
    async listOpenPullRequests() { return []; },
    async listBranches() { return ["main"]; },
    async createIssue() { return { ok: true, issueNumber: 1901, issueUrl: "https://github.com/robertrichards45/repwright/issues/1901" }; },
    async dispatchWorkflow(input) { calls.push(input); return { ok: true, runId: "resume-1901" }; },
  };
  const pipeline = createRepairPipeline(dir, { ownerAutomation, github, currentVersion: "build-1" });
  const now = Date.now();
  const first = await pipeline.reconcileAndDispatch([
    { id: "sec-a", code: "security.violation", env: "web", class: "confirmed", at: now - 1000, build: "build-1", tester: "a" },
    { id: "sec-b", code: "security.violation", env: "web", class: "confirmed", at: now - 500, build: "build-1", tester: "b" },
  ]);
  const gated = first.summary.jobs.find(job => job.code === "security.violation");
  assert.equal(gated.state, "awaiting_owner_approval");
  const approval = ownerAutomation.buildPrioritySummary().approvals.find(item => item.id === gated.approvalId);
  assert.ok(approval);
  assert.equal(ownerAutomation.decideApproval(approval.id, { decision: "approve" }).ok, true);
  const resumed = await pipeline.dispatchPendingRepairs({ limit: 3 });
  assert.equal(resumed.dispatchedCount, 1);
  assert.equal(resumed.results[0].jobId, gated.id);
  assert.equal(pipeline.summary().jobs.filter(job => job.code === "security.violation").length, 1);
  assert.equal(calls.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("server: owner automation & repair endpoints enforce auth and persist state", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-srv-owner-"));
  const port = 3399;
  const ownerKey = "test-owner-secret-key-987654";
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: { ...process.env, PORT: String(port), RW_DIAGNOSTICS_DIR: dir, RW_OWNER_KEY: ownerKey },
    stdio: "ignore",
  });

  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 30; i++) {
      try {
        const h = await fetch(`${base}/api/health`);
        if (h.ok) break;
      } catch {}
      await new Promise(r => setTimeout(r, 150));
    }

    // Unauthenticated must be rejected with 401
    const unauth = await fetch(`${base}/api/owner/automation`);
    assert.equal(unauth.status, 401);

    const headers = { "x-owner-key": ownerKey, "content-type": "application/json" };

    // Create approval & ingest feedback
    const rApr = await fetch(`${base}/api/owner/approvals/create`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: "apr_srv_1", title: "Approve hotfix", severity: "critical", whatHappened: "Timer stalled" }),
    });
    assert.equal(rApr.status, 200);

    const rIng = await fetch(`${base}/api/owner/monitoring/ingest`, {
      method: "POST",
      headers,
      body: JSON.stringify({ source: "testflight", items: [{ externalId: "tf1", rating: 2, title: "Timer froze", body: "Timer stalled on plank" }] }),
    });
    assert.equal(rIng.status, 200);

    const autoRes = await fetch(`${base}/api/owner/automation`, { headers });
    assert.equal(autoRes.status, 200);
    const autoJson = await autoRes.json();
    assert.equal(autoJson.launchStatus, "action_required");
    assert.equal(autoJson.pendingApprovalsCount, 1);
    assert.equal(autoJson.feedbackMonitor.sources.testflight.status, "active");

    const decRes = await fetch(`${base}/api/owner/approvals/decide`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: "apr_srv_1", decision: "approve", reason: "Owner approved" }),
    });
    assert.equal(decRes.status, 200);
    const decJson = await decRes.json();
    assert.equal(decJson.approval.status, "approved");

    const repRes = await fetch(`${base}/api/owner/repairs`, { headers });
    assert.equal(repRes.status, 200);
    const repJson = await repRes.json();
    assert.equal(repJson.mode, "triage-only");
  } finally {
    child.kill("SIGTERM");
    await new Promise(r => setTimeout(r, 200));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
