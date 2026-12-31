"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const D = require("../public/diagnostics.js");
const { createOwnerAutomationStore } = require("../owner-automation-store");
const { createRepairPipeline, createGitHubRepairAdapter, ELIGIBLE_CODES, classifyVersionStatus } = require("../repair-manager");
const { CODEX_AUDIT_FINDINGS, runAutomatedRepairAgent, runNodeTest } = require("../repair-agent");

function makeTmpDir(prefix = "rw-repair-e2e-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("Level 1 runtime recovery & full platform diagnostic coverage", () => {
  for (const s of ["ai.reconnect-session", "audio.restore-session", "timer.recover-stalled", "sync.retry-state"]) {
    assert.ok(D.STRATEGIES[s], `Missing Level-1 strategy: ${s}`);
  }
  for (const code of [
    "coach.false_refusal", "voice.fallback", "progression.failed", "exercise_art.mismatch",
    "subscription.verify_failed", "ai.budget_exceeded", "server.unavailable", "backup.failed",
    "deploy.failed", "perf.slow", "security.violation", "ci.test_failed", "ui.sync_failed",
  ]) {
    assert.ok(D.CODES[code], `Missing diagnostic code: ${code}`);
    assert.ok(ELIGIBLE_CODES.has(code), `Code not eligible for repair pipeline: ${code}`);
  }

  const now = 1_760_000_000_000;
  assert.equal(D.mayRecover("ai.reconnect-session", [], { now }).ok, true);
  assert.equal(D.mayRecover("ai.reconnect-session", [{ at: now - 1000, ok: true }], { now }).why, "cooldown");
  assert.equal(
    D.mayRecover("ai.reconnect-session", [
      { at: now - 30000, ok: false },
      { at: now - 20000, ok: false },
      { at: now - 10000, ok: false },
    ], { now }).why,
    "limit"
  );
});

test("unrelated autonomous repairs do not fail on optional exercise-art downloads", () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, "../.github/workflows/autonomous-repair-live.yml"), "utf8").replace(/\r\n/g, "\n");
  assert.match(workflow, /ART_REPAIR:/);
  assert.ok(workflow.includes("if: env.ART_REPAIR == 'true'"), "art download gate must be scoped");
  assert.ok(workflow.includes("for attempt in 1 2 3"), "art gate keeps bounded retries");
  assert.ok(workflow.includes("if: env.ART_REPAIR != 'true'"), "unrelated repairs must skip the art gate");
  assert.ok(workflow.includes("find public/exercise-art -mindepth 1 ! -name ATTRIBUTION.md -delete"), "partial optional art must not poison unrelated tests");
});

test("autonomous project scopes isolate credentials, repositories, budgets, and ledgers", () => {
  const { createAutonomousProjectScope } = require("../autonomous-project-scope");
  const alice = createAutonomousProjectScope({
    RW_AUTONOMOUS_PROJECT_ID: "alice",
    RW_ALICE_REPOSITORY: "example/alice",
    RW_ALICE_REPAIR_DISPATCH_TOKEN: "alice-only-token",
    RW_ALICE_AUTONOMOUS_DAILY_USD: "1.25",
    RW_ALICE_MAX_DAILY_REPAIR_DISPATCHES: "4",
    RW_REPAIR_DISPATCH_TOKEN: "beyondrep-token-must-not-cross-projects",
  });
  assert.deepEqual(
    { id: alice.id, repository: alice.repository, token: alice.repairToken, budget: alice.dailyBudgetUsd, dispatches: alice.maxDailyDispatches, ledger: alice.ledgerRelativePath },
    { id: "alice", repository: "example/alice", token: "alice-only-token", budget: 1.25, dispatches: 4, ledger: "alice/repair-pipeline.json" },
  );
  const beyondrep = createAutonomousProjectScope({ RW_REPAIR_DISPATCH_TOKEN: "beyondrep-token", RW_AUTONOMOUS_COACH_DAILY_USD: "2" });
  assert.equal(beyondrep.id, "beyondrep");
  assert.equal(beyondrep.repository, "robertrichards45/repwright");
  assert.equal(beyondrep.repairToken, "beyondrep-token");
  assert.equal(beyondrep.ledgerRelativePath, "repair-pipeline.json");
});

test("Coach retrieves history for conversational analysis synonyms and gives a proactive first pass", () => {
  const app = fs.readFileSync(path.resolve(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /function coachHistoricalEvidence\(question, now=Date\.now\(\)\)/);
  assert.doesNotMatch(app, /performance\|plateau\|cardio\|run\(\?:ning\)\?\|pace\|speed/);
  assert.match(app, /Proactive coaching rule:/);
  assert.match(app, /Do not respond with questions alone/);
  assert.match(app, /distinguish observations from hypotheses/);
});

test("domain-specific repair context reaches the independent test author", async () => {
  const root = makeTmpDir("rw-repair-context-");
  fs.mkdirSync(path.join(root, "public"), { recursive: true });
  fs.mkdirSync(path.join(root, "test"), { recursive: true });
  for (const [name, source] of [
    ["server.js", "const serverMarker = true;\n"],
    ["public/coach-actions.js", "const actionMarker = true;\n"],
    ["public/coach-unified-tools.js", "const toolMarker = true;\n"],
    ["public/coach-capabilities.js", "const capabilityMarker = true;\n"],
    ["public/nutrition-core.js", "const nutritionMarker = true;\n"],
    ["public/nutrition-review.js", "const reviewMarker = true;\n"],
    ["public/adaptive-nutrition.js", "const adaptiveNutritionMarker = true;\n"],
    ["public/app.js", "const appMarker = true;\n"],
  ]) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
  }
  const exec = require("node:child_process").execFileSync;
  exec("git", ["init", "--quiet"], { cwd: root });
  exec("git", ["add", "."], { cwd: root });
  const calls = [];
  const responses = [
    { apply: true, rootCause: "nutrition routing gap", operations: [{ path: "public/nutrition-core.js", search: "const nutritionMarker = true;", replace: "const nutritionMarker = false;" }], regressionTest: "test/coach-nutrition-direct-action.test.cjs", summary: "repair" },
    { path: "test/coach-nutrition-direct-action.test.cjs", search: "", replace: "const test = require('node:test'); const assert = require('node:assert/strict'); test('behavior', () => assert.equal(1, 1));" },
  ];
  const strategy = require("../repair-agent").createOpenAIPatchStrategy({
    apiKey: "test-key",
    fetchFn: async (_url, options) => { calls.push(JSON.parse(options.body)); return { ok: true, status: 200, json: async () => ({ output_text: JSON.stringify(responses.shift()) }) }; },
  });
  const result = await strategy({
    repoRoot: root,
    safeRepoPath: require("../repair-agent").safeRepoPath,
    job: { code: "owner.coach", feature: "coach", label: "nutrition advice", rootCause: "nutrition guidance was too indirect" },
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(calls.length, 2);
  assert.match(calls[1].input, /FILE public\/nutrition-core\.js/);
  assert.match(calls[1].instructions, /messages array/);
});

test("Level 2 controlled E2E repair lifecycle: deliberate failure -> incident -> fix -> regression test -> PR -> recurrence", async () => {
  const diagDir = makeTmpDir("rw-diag-");
  const repoSandbox = makeTmpDir("rw-repo-");
  try {
    // 1. Deliberately introduce a buggy module and failing test in isolated sandbox
    fs.writeFileSync(
      path.join(repoSandbox, "calc-demo.js"),
      `"use strict";\nmodule.exports.doubleLoad = (x) => x + 1; // deliberate bug\n`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(repoSandbox, "calc-demo.test.cjs"),
      `"use strict";\nconst test = require("node:test");\nconst assert = require("node:assert/strict");\nconst { doubleLoad } = require("./calc-demo");\ntest("doubleLoad doubles input", () => { assert.equal(doubleLoad(100), 200); });\n`,
      "utf8"
    );
    const preFix = runNodeTest(repoSandbox, "calc-demo.test.cjs");
    assert.equal(preFix.ok, false, "Deliberately introduced test must fail before repair");

    // 2. Detect via Black Box / diagnostics & reconcile incident
    let clock = 1_760_000_000_000;
    const ownerAutomation = createOwnerAutomationStore(diagDir, { now: () => clock });
    const createdIssues = [];
    const dispatchedWorkflows = [];
    const createdPrs = [];
    const githubMock = {
      configured: true,
      async listOpenPullRequests() { return []; },
      async listBranches() { return ["main"]; },
      async createIssue({ title, body, labels }) {
        const num = 500 + createdIssues.length + 1;
        createdIssues.push({ num, title, body, labels });
        return { ok: true, issueNumber: num, issueUrl: `https://github.com/robertrichards45/repwright/issues/${num}` };
      },
      async dispatchWorkflow({ workflow, ref, inputs }) {
        dispatchedWorkflows.push({ workflow, ref, inputs });
        return { ok: true, workflow, ref, runId: `run-${dispatchedWorkflows.length}` };
      },
      async createPullRequest(payload) {
        const prNumber = 900 + createdPrs.length + 1;
        createdPrs.push({ prNumber, ...payload });
        return { ok: true, prNumber, prUrl: `https://github.com/robertrichards45/repwright/pull/${prNumber}` };
      },
    };

    const pipeline = createRepairPipeline(diagDir, {
      now: () => clock,
      github: githubMock,
      ownerAutomation,
      currentVersion: "abc12345",
      maxAttemptsPerIssue: 2,
      perIncidentBudgetUsd: 1.5,
    });

    const events = [
      { id: "e1", code: "progression.failed", feature: "progression", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+abc12345", tester: "t1", stage: "action-started", op: "doubleLoad", at: clock - 2000 },
      { id: "e2", code: "progression.failed", feature: "progression", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+abc12345", tester: "t2", stage: "action-started", op: "doubleLoad", at: clock - 1000 },
    ];
    const rec = await pipeline.reconcileAndDispatch(events);
    assert.equal(rec.ok, true);
    assert.equal(rec.dispatchedCount, 1);
    assert.equal(createdIssues.length, 1);
    assert.equal(dispatchedWorkflows.length, 1);

    const job = rec.summary.jobs.find(j => j.code === "progression.failed");
    assert.ok(job);
    assert.equal(job.versionStatus, "current");
    assert.equal(job.affectedUsersCount, 2);
    assert.deepEqual(job.affectedVersions, ["1.5.1+abc12345"]);

    // 3. Run automated repair agent to identify cause, patch, generate regression test, verify, and open PR
    const agentRes = await runAutomatedRepairAgent({
      repoRoot: repoSandbox,
      job,
      candidateFile: "calc-demo.js",
      regressionTestFile: "calc-demo.test.cjs",
      github: githubMock,
      dryRun: false,
      patchStrategy: async ({ repoRoot, safeRepoPath }) => {
        const target = safeRepoPath(repoRoot, "calc-demo.js");
        fs.writeFileSync(target.abs, `"use strict";\nmodule.exports.doubleLoad = (x) => x * 2;\n`, "utf8");
        return { ok: true, files: ["calc-demo.js"], rootCause: "doubleLoad added 1 instead of multiplying by 2" };
      },
    });
    assert.equal(agentRes.ok, true);
    assert.equal(agentRes.verification.ok, true);
    assert.equal(createdPrs.length, 1);
    assert.ok(agentRes.branch.startsWith("autonomous-repair/"));

    // 4. Record CI + verified deployment -> populates Permanent Regression Registry
    const ver = pipeline.recordVerification(job.id, {
      prNumber: createdPrs[0].prNumber,
      prUrl: createdPrs[0].prUrl,
      branch: agentRes.branch,
      regressionTest: "calc-demo.test.cjs",
      rootCause: agentRes.rootCause,
      verificationResults: { passed: true, summary: "calc-demo.test.cjs passed" },
      ciStatus: "passed",
      deploymentStatus: "verified",
      commitSha: "def67890",
      costUsd: 0.15,
    });
    assert.equal(ver.ok, true);
    assert.equal(ver.job.state, "monitoring");
    assert.equal(ownerAutomation.getRegressionRegistry()[job.id].status, "protected");

    // 5. Simulate recurrence after deployment -> automatically reopens incident & marks regression reopened
    clock += 60_000;
    const rec2 = await pipeline.reconcileAndDispatch([
      ...events,
      { id: "e3", code: "progression.failed", feature: "progression", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+abc12345", tester: "t3", stage: "action-started", op: "doubleLoad", at: clock - 500 },
    ], { autoDispatch: false });
    assert.equal(rec2.reopenedCount, 1);
    const reopenedJob = rec2.summary.jobs.find(j => j.id === job.id);
    assert.equal(reopenedJob.state, "reopened");
    assert.equal(reopenedJob.reopenCount, 1);
    assert.equal(reopenedJob.recurrenceHistory.length, 1);
    assert.equal(ownerAutomation.getRegressionRegistry()[job.id].status, "reopened");
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
    fs.rmSync(repoSandbox, { recursive: true, force: true });
  }
});

test("repair agent replans once after exact-match rejection without accepting a partial patch", async () => {
  const repo = makeTmpDir("rw-replan-");
  try {
    fs.writeFileSync(path.join(repo, "calc.js"), 'module.exports = value => value + 1;\n', "utf8");
    require("node:child_process").execFileSync("git", ["init"], { cwd: repo, stdio: "ignore" });
    require("node:child_process").execFileSync("git", ["add", "."], { cwd: repo, stdio: "ignore" });
    require("node:child_process").execFileSync("git", ["commit", "-m", "fixture"], { cwd: repo, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.com", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.com" } });
    let calls = 0;
    const result = await runAutomatedRepairAgent({
      repoRoot: repo,
      job: { id: "replan-fixture", code: "calc.failed", feature: "coach", rootCause: "the calculation increments instead of doubling" },
      regressionTestFile: "test/calc.test.cjs",
      patchStrategy: async ({ repoRoot, safeRepoPath }) => {
        calls++;
        if (calls === 1) return { ok: false, error: "search did not match exactly once" };
        fs.writeFileSync(safeRepoPath(repoRoot, "calc.js").abs, "module.exports = value => value * 2;\n", "utf8");
        fs.mkdirSync(path.join(repoRoot, "test"), { recursive: true });
        fs.writeFileSync(path.join(repoRoot, "test", "calc.test.cjs"), 'const test=require("node:test"); const assert=require("node:assert/strict"); const calc=require("../calc"); test("doubles",()=>assert.equal(calc(3),6));\n', "utf8");
        return { ok: true, files: ["calc.js", "test/calc.test.cjs"], regressionTest: "test/calc.test.cjs" };
      },
    });
    assert.equal(result.ok, true);
    assert.equal(calls, 2);
    assert.ok(result.auditLog.some(step => step.step === "repair_patch_retry"));
    assert.equal(result.verification.ok, true);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test("Conflict prevention, historical version skip, Level-3 gate, escalation cap & audit import", async () => {
  const diagDir = makeTmpDir("rw-guards-");
  try {
    const clock = 1_760_000_000_000;
    const ownerAutomation = createOwnerAutomationStore(diagDir, { now: () => clock });
    const githubMock = {
      configured: true,
      async listOpenPullRequests() {
        return [{ number: 1031, title: "Watch: Talk to Coach (watch.update_failed)", branch: "fix/watch-talk-to-coach", url: "https://github.com/robertrichards45/repwright/pull/1031" }];
      },
      async listBranches() { return ["main", "fix/watch-talk-to-coach"]; },
      async createIssue() { return { ok: true, issueNumber: 801 }; },
      async dispatchWorkflow() { return { ok: true, runId: "r-801" }; },
    };

    const pipeline = createRepairPipeline(diagDir, {
      now: () => clock,
      github: githubMock,
      ownerAutomation,
      currentVersion: "cur99999",
      maxAttemptsPerIssue: 1,
    });

    // Historical version event should be skipped; active PR conflict should be skipped; Level-3 security should await owner approval
    const res = await pipeline.reconcileAndDispatch([
      { id: "h1", code: "timer.stalled", feature: "timers", severity: "error", class: "confirmed", env: "testflight", build: "1.4.0+old11111", tester: "t1", at: clock - 1000 },
      { id: "h2", code: "timer.stalled", feature: "timers", severity: "error", class: "confirmed", env: "testflight", build: "1.4.0+old11111", tester: "t2", at: clock - 500 },
      { id: "w1", code: "watch.update_failed", feature: "watch", severity: "warn", class: "confirmed", env: "testflight", build: "1.5.1+cur99999", tester: "t1", at: clock - 1000 },
      { id: "w2", code: "watch.update_failed", feature: "watch", severity: "warn", class: "confirmed", env: "testflight", build: "1.5.1+cur99999", tester: "t2", at: clock - 500 },
      { id: "s1", code: "security.violation", feature: "security", severity: "critical", class: "confirmed", env: "web", build: "1.5.1+cur99999", tester: "t1", at: clock - 1000 },
      { id: "c1", code: "coach.false_refusal", feature: "coach", severity: "error", class: "confirmed", env: "web", build: "1.5.1+cur99999", tester: "t1", at: clock - 1000 },
      { id: "c2", code: "coach.false_refusal", feature: "coach", severity: "error", class: "confirmed", env: "web", build: "1.5.1+cur99999", tester: "t2", at: clock - 500 },
    ]);

    assert.ok(res.blocked.some(b => b.reason === "historical_version_only"));
    assert.ok(res.blocked.some(b => b.reason === "active_developer_conflict" && b.prNumber === 1031));
    assert.ok(res.blocked.some(b => b.reason === "level3_owner_approval_required"));
    assert.equal(res.dispatchedCount, 1);

    // Failed CI on coach.false_refusal with maxAttemptsPerIssue=1 must escalate instead of infinite retry
    const coachJob = res.summary.jobs.find(j => j.code === "coach.false_refusal");
    pipeline.recordVerification(coachJob.id, { ciStatus: "failed", costUsd: 0.25 });
    const resRetry = await pipeline.reconcileAndDispatch([
      { id: "c1", code: "coach.false_refusal", feature: "coach", severity: "error", class: "confirmed", env: "web", build: "1.5.1+cur99999", tester: "t1", at: clock - 1000 },
      { id: "c2", code: "coach.false_refusal", feature: "coach", severity: "error", class: "confirmed", env: "web", build: "1.5.1+cur99999", tester: "t2", at: clock - 500 },
    ]);
    assert.equal(resRetry.dispatchedCount, 0, "exhausted CI failure must not send a duplicate request");
    assert.ok(resRetry.blocked.some(b => b.id === coachJob.id && b.reason === "max_attempts_reached"));
    assert.equal(resRetry.summary.jobs.find(j => j.id === coachJob.id).state, "escalation_required");

    // Import Codex Independent Audit findings without falsely resolving unverified items
    const auditImport = pipeline.importAuditFindings(CODEX_AUDIT_FINDINGS);
    assert.equal(auditImport.ok, true);
    assert.equal(auditImport.imported, 10);
    // An unverified finding (AC-004) is never marked resolved by the import; a verified one (AC-003) is.
    const ac004 = pipeline.summary().jobs.find(j => j.id === "AC-004");
    assert.notEqual(ac004.state, "monitoring");
    assert.equal(pipeline.summary().jobs.find(j => j.id === "AC-003").state, "monitoring");
    const ac001 = pipeline.summary().jobs.find(j => j.id === "AC-001");
    assert.equal(ac001.state, "monitoring");
    assert.equal(classifyVersionStatus(["1.4.0+old"], "cur99999"), "historical");
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("Owner Center executiveHealth endpoint and first-screen UI rendering", async () => {
  const diagDir = makeTmpDir("rw-srv-");
  const port = 34567 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      RW_DIAGNOSTICS_DIR: diagDir,
      RW_OWNER_KEY: "test-owner-key-1234",
      NODE_ENV: "test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    // Wait for server health
    let ready = false;
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise(r => setTimeout(r, 150));
    }
    assert.equal(ready, true, "Server failed to start for E2E test");

    const autoRes = await fetch(`http://127.0.0.1:${port}/api/owner/automation`, {
      headers: { "x-owner-key": "test-owner-key-1234" },
    });
    assert.equal(autoRes.status, 200);
    const data = await autoRes.json();
    const eh = data.executiveHealth;
    assert.ok(eh, "executiveHealth missing from /api/owner/automation");
    for (const k of [
      "overallHealth", "activeCriticalIncidents", "investigatingCount", "repairsInProgressCount",
      "repairsAwaitingApprovalCount", "completedRepairsCount", "failedRepairsCount",
      "recurringDefectsCount", "currentProductionVersion", "latestTestFlightBuild",
      "deploymentStatus", "aiSpend", "backupStatus", "monitoringStatus",
    ]) {
      assert.ok(Object.hasOwn(eh, k), `Missing executiveHealth field: ${k}`);
    }

    const appJs = fs.readFileSync(path.resolve(__dirname, "..", "public", "app.js"), "utf8");
    assert.match(appJs, /id="ownerCriticalBanner"/);
    assert.match(appJs, /id="ownerExecutiveHealth"/);
  } finally {
    child.kill("SIGTERM");
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("Durable spending limits persist across server restarts and multiple processes", async () => {
  const diagDir = makeTmpDir("rw-budget-persist-");
  try {
    const clock = 1_760_000_000_000;
    const ghMock = {
      configured: true,
      async listOpenPullRequests() { return []; },
      async listBranches() { return ["main"]; },
      async createIssue() { return { ok: true, issueNumber: 901 }; },
      async dispatchWorkflow() { return { ok: true, runId: "r-901" }; },
    };

    // Process 1: dispatch and record $4.90 against $5.00 daily ceiling
    const p1 = createRepairPipeline(diagDir, { now: () => clock, github: ghMock, dailyCostCeilingUsd: 5.0 });
    const events1 = [
      { id: "b1", code: "coach.false_refusal", feature: "coach", severity: "error", class: "confirmed", env: "web", build: "1.5.1+cur", tester: "t1", at: clock - 2000 },
      { id: "b2", code: "coach.false_refusal", feature: "coach", severity: "error", class: "confirmed", env: "web", build: "1.5.1+cur", tester: "t2", at: clock - 1000 },
    ];
    const r1 = await p1.reconcileAndDispatch(events1);
    assert.equal(r1.dispatchedCount, 1);
    const job1 = r1.summary.jobs[0];
    p1.recordVerification(job1.id, { costUsd: 5.05 });

    // Process 2 (fresh instance reading persisted repair-pipeline.json): must enforce $5.00 daily cap
    const p2 = createRepairPipeline(diagDir, { now: () => clock, github: ghMock, dailyCostCeilingUsd: 5.0 });
    assert.equal(p2.summary().dailyCostUsd, 5.05);
    assert.equal(p2.summary().capabilities.workflowRole, "isolated_branch_verified_merge");
    const events2 = [
      ...events1,
      { id: "b3", code: "progression.failed", feature: "progression", severity: "error", class: "confirmed", env: "web", build: "1.5.1+cur", tester: "t1", at: clock - 900 },
      { id: "b4", code: "progression.failed", feature: "progression", severity: "error", class: "confirmed", env: "web", build: "1.5.1+cur", tester: "t2", at: clock - 800 },
    ];
    const r2 = await p2.reconcileAndDispatch(events2);
    assert.equal(r2.dispatchedCount, 0);
    assert.ok(r2.blocked.some(b => b.reason === "budget_or_concurrency_limit"));
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("runGitHubMaintenance detects duplicate open PRs and queues failed main workflows", async () => {
  const diagDir = makeTmpDir("rw-gh-maint-");
  try {
    const clock = 1_760_000_500_000;
    let issuesCreated = 0;
    const ghMock = {
      configured: true,
      async listOpenPullRequests() {
        return [
          { number: 1050, title: "Fix Coach timer", branch: "fix/timer-a" },
          { number: 1051, title: "Fix   Coach timer", branch: "fix/timer-b" },
          { number: 1043, title: "StoreKit rehearsal", branch: "dot/storekit" },
        ];
      },
      async listFailedWorkflowRuns({ branch }) {
        return [
          { id: 9001, name: "BeyondRep full browser acceptance", headSha: "deadbeef1234", branch, createdAt: new Date(clock - 1000).toISOString() },
          { id: 9002, name: "BeyondRep full browser acceptance", headSha: "deadbeef5678", branch, createdAt: new Date(clock - 500).toISOString() },
        ];
      },
      async listBranches() { return ["main"]; },
      async createIssue() { issuesCreated++; return { ok: true, issueNumber: 950 + issuesCreated }; },
      async dispatchWorkflow() { return { ok: true, runId: "r-ci-9001" }; },
    };

    const p = createRepairPipeline(diagDir, { now: () => clock, github: ghMock, currentVersion: "1.5.1" });
    const res = await p.runGitHubMaintenance({ branch: "main", autoDispatch: true });
    assert.equal(res.ok, true);
    assert.equal(res.openPrCount, 3);
    assert.equal(res.duplicatePrGroups.length, 1);
    assert.deepEqual(res.duplicatePrGroups[0].prNumbers, [1050, 1051]);
    assert.equal(res.failedRuns.length, 2);
    assert.equal(res.dispatchedCount, 1);
    assert.equal(res.summary.counts.active, 1);

    // Second run with the same failed workflows must not create duplicate issues or dispatches
    let dispatchCount = 1;
    ghMock.dispatchWorkflow = async () => { dispatchCount++; return { ok: true, runId: "r-dup" }; };
    const res2 = await p.runGitHubMaintenance({ branch: "main", autoDispatch: true });
    assert.equal(res2.dispatchedCount, 0);
    assert.equal(issuesCreated, 1);
    assert.equal(dispatchCount, 1);
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("runGitHubMaintenance synchronizes verified merged repairs and only marks deployment on the running commit", async () => {
  const diagDir = makeTmpDir("rw-gh-merge-sync-");
  try {
    const clock = 1_760_001_100_000;
    const gh = {
      configured: true,
      async listMergedPullRequests() {
        return [{
          number: 1190,
          title: "[Autonomous Repair] coach.run_memory_context",
          body: "Verified routine repair job. Product regression tests and an independent unseen variation passed.",
          branch: "autonomous-repair/issue-1177-r11",
          url: "https://github.com/robertrichards45/repwright/pull/1190",
          mergedAt: new Date(clock - 500).toISOString(),
          mergeCommitSha: "7a30112e248ca32659cbeb4213eb1dd716729358",
        }];
      },
      async listOpenPullRequests() { return []; },
      async listFailedWorkflowRuns() { return []; },
    };
    const pending = createRepairPipeline(diagDir, { now: () => clock, github: gh, currentVersion: "1e8b5782" });
    const first = await pending.runGitHubMaintenance({ branch: "main" });
    assert.equal(first.mergedSync.synced, 1);
    assert.equal(first.mergedSync.deployed, 0);
    assert.equal(first.summary.lifecycle.repairsMerged, 1);
    assert.equal(first.summary.lifecycle.repairsDeployed, 0);

    const live = createRepairPipeline(diagDir, { now: () => clock, github: gh, currentVersion: "7a30112e" });
    const second = await live.runGitHubMaintenance({ branch: "main" });
    assert.equal(second.mergedSync.synced, 1);
    assert.equal(second.mergedSync.deployed, 1);
    assert.equal(second.summary.lifecycle.repairsMerged, 1);
    assert.equal(second.summary.lifecycle.repairsDeployed, 1);
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("runGitHubMaintenance reports disconnected and partial states instead of an all-clear", async () => {
  const diagDir = makeTmpDir("rw-gh-maint-states-");
  try {
    const clock = 1_760_000_900_000;
    // Disconnected: never reads as "0 problems", never dispatches.
    let touched = 0;
    const off = { configured: false, async listOpenPullRequests() { touched++; return []; }, async listFailedWorkflowRuns() { touched++; return []; }, async dispatchWorkflow() { touched++; return { ok: true }; }, async createIssue() { touched++; return { ok: true }; } };
    const p1 = createRepairPipeline(diagDir, { now: () => clock, github: off });
    const r1 = await p1.runGitHubMaintenance({ branch: "main", autoDispatch: true });
    assert.equal(r1.status, "disconnected");
    assert.equal(r1.ok, false);
    assert.equal(r1.connected, false);
    assert.equal(r1.openPrCount, null);
    assert.equal(r1.dispatchedCount, 0);
    assert.equal(touched, 0);

    // Partial: a failed workflow lookup is reported, not hidden as zero failures.
    const flaky = { configured: true, async listOpenPullRequests() { return [{ number: 1, title: "A", branch: "a" }]; }, async listFailedWorkflowRuns() { return null; }, async listBranches() { return ["main"]; } };
    const p2 = createRepairPipeline(diagDir, { now: () => clock, github: flaky });
    const r2 = await p2.runGitHubMaintenance({ branch: "main" });
    assert.equal(r2.status, "partial");
    assert.equal(r2.ok, false);
    assert.deepEqual(r2.errors, ["workflow_runs_unavailable"]);
    assert.equal(r2.openPrCount, 1);

    // Inspection alone (autoDispatch omitted) never dispatches even with failed runs.
    let dispatched = 0;
    const live = { configured: true, async listOpenPullRequests() { return []; }, async listBranches() { return ["main"]; },
      async listFailedWorkflowRuns() { return [{ id: 7, name: "CI", headSha: "abc12345", branch: "main", createdAt: new Date(clock - 100).toISOString() }]; },
      async createIssue() { dispatched++; return { ok: true, issueNumber: 1 }; }, async dispatchWorkflow() { dispatched++; return { ok: true }; } };
    const p3 = createRepairPipeline(diagDir, { now: () => clock, github: live, currentVersion: "1.5.1" });
    const r3 = await p3.runGitHubMaintenance({ branch: "main" });
    assert.equal(r3.status, "ok");
    assert.equal(r3.failedRuns.length, 1);
    assert.equal(r3.dispatchedCount, 0);
    assert.equal(dispatched, 0);
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("HTTP security & validation: /api/owner/repairs/github-maintenance rejects unauthorized and malformed requests", async () => {
  const { spawn } = require("node:child_process");
  const diagDir = makeTmpDir("rw-gh-maint-http-");
  const port = 36225;
  const ownerKey = "owner-maint-secret-key-991";
  const srv = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: String(port), RW_DIAGNOSTICS_DIR: diagDir, RW_OWNER_KEY: ownerKey },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (r.ok) break;
      } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    const url = `http://127.0.0.1:${port}/api/owner/repairs/github-maintenance`;
    const authHdr = { "content-type": "application/json", "x-owner-key": ownerKey };

    // Unauthorized requests must be rejected with 401
    const unauth = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ branch: "main" }) });
    assert.equal(unauth.status, 401);
    const badKey = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-owner-key": "wrong-key" }, body: JSON.stringify({ branch: "main" }) });
    assert.equal(badKey.status, 401);

    // Malformed JSON, non-object bodies, invalid branches, and non-boolean autoDispatch must be rejected with 400
    for (const raw of ["{not-json", "[]", JSON.stringify({ branch: "../evil" }), JSON.stringify({ branch: "-flag" }), JSON.stringify({ branch: 123 }), JSON.stringify({ autoDispatch: "true" })]) {
      const bad = await fetch(url, { method: "POST", headers: authHdr, body: raw });
      assert.equal(bad.status, 400, `expected 400 for payload ${raw}`);
    }

    // Authenticated and well-formed, but GitHub is not configured in this environment:
    // the response must say so rather than report a clean bill of health.
    const okRes = await fetch(url, { method: "POST", headers: authHdr, body: JSON.stringify({ branch: "main", autoDispatch: false }) });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.status, "disconnected");
    assert.equal(okJson.ok, false);
    assert.equal(okJson.connected, false);
    assert.equal(okJson.branch, "main");
    assert.equal(okJson.dispatchedCount, 0);
  } finally {
    srv.kill();
    await new Promise(resolve => { srv.once("exit", resolve); setTimeout(resolve, 500); });
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("pending confirmed autonomous defects are dispatched by the durable repair reconciler", async () => {
  const diagDir = makeTmpDir("rw-pending-dispatch-");
  const dispatches = [];
  const gh = {
    configured: true,
    async createIssue({ title }) { return { ok: true, issueNumber: 1400 + dispatches.length, issueUrl: `https://github.com/robertrichards45/repwright/issues/${1400 + dispatches.length}`, title }; },
    async dispatchWorkflow(payload) { dispatches.push(payload); return { ok: true, runId: `pending-${dispatches.length}` }; },
  };
  try {
    const pipe = createRepairPipeline(diagDir, { github: gh, maxConcurrentJobs: 3 });
    const created = await pipe.submitDeveloperIssue({
      title: "Confirmed autonomous repair waiting for dispatch",
      category: "coach",
      description: "A confirmed Coach execution defect was queued while the remote agent switch was disabled.",
      expected: "The requested action is persisted and confirmed.",
      actual: "The action was not persisted.",
      autonomous: true,
      confirmed: true,
    }, { autoDispatch: false });
    assert.equal(created.state, "investigating");
    const pending = await pipe.dispatchPendingRepairs();
    assert.equal(pending.attempted, 1);
    assert.equal(pending.dispatchedCount, 1);
    assert.equal(dispatches.length, 1);
    assert.equal(pipe.summary().lifecycle.repairsAssigned, 1);
    const again = await pipe.dispatchPendingRepairs();
    assert.equal(again.attempted, 0, "a dispatched job must not be sent twice by reconciliation");
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("GitHub repair dispatch falls back to repository_dispatch when workflow dispatch is forbidden", async () => {
  const calls = [];
  const adapter = createGitHubRepairAdapter({ token: "test-token", repo: "owner/repo", fetchFn: async (url, options) => {
    calls.push({ url, options });
    const status = calls.length === 1 ? 403 : 204;
    return { ok: status >= 200 && status < 300, status, async json() { return status === 403 ? { message: "Resource not accessible by personal access token" } : {}; } };
  } });
  const result = await adapter.dispatchWorkflow({ inputs: { job_id: "queued-job", issue_code: "coach.capability_gap", feature: "coach" } });
  assert.equal(result.ok, true);
  assert.equal(result.transport, "repository_dispatch");
  assert.match(calls[0].url, /actions\/workflows\/autonomous-repair-live\.yml\/dispatches$/);
  assert.match(calls[1].url, /\/dispatches$/);
});

test("maintenance imports failed-repair labels into the failed lifecycle bucket", async () => {
  const diagDir = makeTmpDir("rw-failed-repair-");
  const gh = {
    configured: true,
    async createIssue() { return { ok: true, issueNumber: 1501 }; },
    async dispatchWorkflow() { return { ok: true, runId: "failed-marker" }; },
    async listMergedPullRequests() { return []; },
    async listOpenPullRequests() { return []; },
    async listFailedWorkflowRuns() { return []; },
    async listFailedRepairIssues() { return [{ number: 1501, title: "failed repair" }]; },
  };
  try {
    const pipe = createRepairPipeline(diagDir, { github: gh });
    const submitted = await pipe.submitDeveloperIssue({ title: "Failed repair marker", category: "coach", description: "Confirmed defect", autonomous: true, confirmed: true }, { autoDispatch: false });
    await pipe.submitDeveloperIssue({ title: "Failed repair marker", category: "coach", description: "Confirmed defect", autonomous: true, confirmed: true }, { autoDispatch: true });
    assert.equal(submitted.ok, true);
    const job = pipe.summary().jobs.find(item => item.id === submitted.jobId);
    job.issueNumber = 1501;
    fs.writeFileSync(path.join(diagDir, "repair-pipeline.json"), JSON.stringify({ version: 2, jobs: { [job.id]: job } }));
    const reconciled = createRepairPipeline(diagDir, { github: gh });
    const maintenance = await reconciled.runGitHubMaintenance();
    assert.deepEqual(maintenance.failedRepairJobs, [submitted.jobId]);
    assert.equal(reconciled.summary().lifecycle.failedRepairs, 1);
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("failed routine repairs retry only within the bounded attempt limit", async () => {
  const diagDir = makeTmpDir("rw-failed-retry-");
  const removed = [];
  const dispatched = [];
  const gh = {
    configured: true,
    async removeIssueLabel(payload) { removed.push(payload); return { ok: true }; },
    async dispatchWorkflow(payload) { dispatched.push(payload); return { ok: true, runId: "retry-1" }; },
    async createIssue() { return { ok: true, issueNumber: 1601 }; },
  };
  try {
    const pipe = createRepairPipeline(diagDir, { github: gh, maxAttemptsPerIssue: 2 });
    const created = await pipe.submitDeveloperIssue({ title: "Retryable confirmed defect", category: "coach", description: "Confirmed", autonomous: true, confirmed: true }, { autoDispatch: false });
    const file = path.join(diagDir, "repair-pipeline.json");
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    state.jobs[created.jobId].state = "failed";
    state.jobs[created.jobId].issueNumber = 1601;
    state.jobs[created.jobId].attempts = 1;
    fs.writeFileSync(file, JSON.stringify(state));
    const retryPipe = createRepairPipeline(diagDir, { github: gh, maxAttemptsPerIssue: 2 });
    const retry = await retryPipe.dispatchPendingRepairs();
    assert.equal(retry.dispatchedCount, 1);
    assert.equal(removed.length, 1);
    assert.equal(dispatched.length, 1);
    const noRetryState = JSON.parse(fs.readFileSync(file, "utf8"));
    noRetryState.jobs[created.jobId].state = "failed";
    noRetryState.jobs[created.jobId].attempts = 2;
    fs.writeFileSync(file, JSON.stringify(noRetryState));
    const exhaustedPipe = createRepairPipeline(diagDir, { github: gh, maxAttemptsPerIssue: 2 });
    assert.equal((await exhaustedPipe.dispatchPendingRepairs()).attempted, 0);
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("Developer Report an Issue: Friday missed-cardio submission, dedupe, dispatch, HTTP auth, and auto-triggers", async () => {
  const diagDir = makeTmpDir("rw-dev-report-");
  try {
    const createdIssues = [], dispatched = [];
    const ghMock = {
      configured: true,
      async listOpenPullRequests() { return []; },
      async listBranches() { return ["main"]; },
      async createIssue(payload) { const num = 1100 + createdIssues.length; createdIssues.push({ num, payload }); return { ok: true, issueNumber: num }; },
      async dispatchWorkflow(payload) { dispatched.push(payload.inputs?.job_id || payload.id); return { ok: true, runId: "run-1100" }; },
    };
    const pipe = createRepairPipeline(diagDir, { github: ghMock });

    const r1 = await pipe.submitDeveloperIssue({
      title: "Friday missed cardio not offered for today",
      category: "schedule",
      priority: "critical",
      description: "Did Arms on Friday instead of Friday Cardio; Coach did not offer Friday Cardio today.",
      expected: "Coach identifies substituted Friday Cardio and offers to move it to today.",
      actual: "Coach missed Friday Cardio.",
      appVersion: "1.5.1",
      nativeBuild: "11",
      webBuild: "bfe9c26c66c220b2",
      screenshot: "data:image/png;base64,iVBORw0KGgo=",
      blackBox: { events: [{ code: "coach.schedule.missed", at: Date.now() }] },
      coachEvidence: "outstanding:[Friday Cardio]",
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.duplicate, false);
    assert.equal(r1.dispatched, true);
    assert.equal(r1.issueNumber, 1100);
    assert.equal(r1.state, "repair_dispatched");
    assert.equal(r1.job.evidence.hasScreenshot, true);

    // Duplicate report merges into existing job without creating a second GitHub issue
    const r2 = await pipe.submitDeveloperIssue({
      title: "Friday missed cardio not offered for today",
      category: "schedule",
      priority: "high",
      description: "Same issue happened again.",
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.duplicate, true);
    assert.equal(r2.job.occurrences, 2);
    assert.equal(createdIssues.length, 1);

    // Automatic triggers: timer, workout save, coach tool, music interruption, sync
    const autoEvents = [
      { id: "t1", code: "timer.stalled", feature: "timer", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+cur", tester: "t1", at: Date.now() - 2000 },
      { id: "t2", code: "timer.stalled", feature: "timer", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+cur", tester: "t2", at: Date.now() - 1000 },
      { id: "w1", code: "workout.save_failed", feature: "workout", severity: "critical", class: "confirmed", env: "testflight", build: "1.5.1+cur", tester: "t1", at: Date.now() - 1000 },
      { id: "c1", code: "coach.change_failed", feature: "coach", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+cur", tester: "t1", at: Date.now() },
      { id: "m1", code: "music.interrupted", feature: "music", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+cur", tester: "t1", at: Date.now() },
      { id: "s1", code: "sync.failed", feature: "sync", severity: "error", class: "confirmed", env: "testflight", build: "1.5.1+cur", tester: "t1", at: Date.now() },
    ];
    const diagDirAuto = makeTmpDir("rw-auto-trig-");
    const pipeAuto = createRepairPipeline(diagDirAuto, { github: ghMock });
    const autoRes = await pipeAuto.reconcileAndDispatch(autoEvents, { currentBuild: "1.5.1+cur" });
    fs.rmSync(diagDirAuto, { recursive: true, force: true });
    assert.ok(autoRes.dispatchedCount >= 1);

    // HTTP endpoint security check on POST /api/owner/repairs/report
    const port = 3989;
    const srv = require("node:child_process").spawn(process.execPath, ["server.js"], {
      cwd: path.resolve(__dirname, ".."),
      env: { ...process.env, PORT: String(port), RW_OWNER_KEY: "test-owner-key-1234", RW_DIAGNOSTICS_DIR: diagDir },
      stdio: "ignore",
    });
    try {
      let up = false;
      for (let i = 0; i < 40; i++) {
        try { const h = await fetch(`http://127.0.0.1:${port}/api/health`); if (h.ok) { up = true; break; } } catch {}
        await new Promise(r => setTimeout(r, 100));
      }
      assert.equal(up, true);
      const url = `http://127.0.0.1:${port}/api/owner/repairs/report`;
      const unauth = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "x", description: "y" }) });
      assert.ok(unauth.status === 401 || unauth.status === 403);
      const bad = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-owner-key": "test-owner-key-1234" }, body: JSON.stringify({ title: "", description: "" }) });
      assert.equal(bad.status, 400);
      const good = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-owner-key": "test-owner-key-1234" },
        body: JSON.stringify({ title: "HTTP test report", description: "Verified owner submission", category: "coach", autoDispatch: false }),
      });
      assert.equal(good.status, 200);
      const goodJson = await good.json();
      assert.equal(goodJson.ok, true);
      assert.equal(goodJson.jobId, "owner.report.coach.http-test-report");
    } finally {
      srv.kill();
      await new Promise(r => { srv.once("exit", r); setTimeout(r, 500); });
    }
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("Owner voice-controlled dev: workout state inconsistency repair lifecycle, revision-bound approval, and budget caps", async () => {
  const diagDir = makeTmpDir("rw-owner-dev-lifecycle-");
  try {
    const issues = [];
    const dispatches = [];
    const ghAdapterLike = {
      configured: true,
      async listOpenPullRequests() { return []; },
      async listBranches() { return ["main"]; },
      async createIssue({ title, body, labels }) {
        assert.ok(typeof title === "string" && title.length > 0);
        assert.ok(typeof body === "string" && body.includes("Sanitized Job ID:"));
        assert.ok(Array.isArray(labels) && labels.includes("autonomous-repair"));
        const issueNumber = 1200 + issues.length;
        issues.push({ issueNumber, title, body, labels });
        return { ok: true, issueNumber, issueUrl: `https://github.com/robertrichards45/repwright/issues/${issueNumber}` };
      },
      async dispatchWorkflow({ workflow, ref, inputs }) {
        assert.equal(workflow, "autonomous-repair-live.yml");
        assert.equal(ref, "main");
        assert.ok(/^[a-z0-9._#-]{1,64}$/i.test(inputs.job_id));
        assert.ok(/^[a-z0-9_.:|-]{1,64}$/i.test(inputs.issue_code));
        assert.ok(inputs.feature);
        dispatches.push(inputs);
        return { ok: true, workflow, ref, runId: `run-${dispatches.length}` };
      },
    };

    const pipe = createRepairPipeline(diagDir, { github: ghAdapterLike, dailyCostCeilingUsd: 1.0, maxDailyDispatches: 5 });

    // 1. Representative repair case: workout state inconsistency & false cardio deletion confirmation
    const rep = await pipe.submitDeveloperIssue({
      kind: "defect",
      title: "Workout state inconsistency and false cardio deletion confirmation",
      category: "coach",
      priority: "critical",
      description: "Coach reported today's cardio removed, yet Today screen still showed the cardio workout.",
      expected: "Today screen and RWDB reflect removal after verified compareAndPutProgram readback.",
      actual: "Today screen still rendered cardio on Week 2+.",
      appVersion: "1.5.1",
    });
    assert.equal(rep.ok, true);
    assert.equal(rep.dispatched, true);
    assert.equal(rep.issueNumber, 1200);
    assert.equal(rep.state, "repair_dispatched");
    assert.equal(dispatches.length, 1);

    // 2. Progress through PR -> regression test -> CI -> controlled deployment -> owner notification readiness
    const ver = pipe.recordVerification(rep.jobId, {
      rootCause: "workout_edit targeted S.week/new Date() instead of curWeek()/trainingDate() and lacked readback check.",
      prNumber: 1065,
      prUrl: "https://github.com/robertrichards45/repwright/pull/1065",
      branch: "fix/coach-workout-consistency",
      regressionTest: "test/coach-workout-consistency.test.cjs",
      verificationResults: { passed: true, summary: "30/30 tests passed; release-gate ok" },
      ciStatus: "passed",
      deploymentStatus: "verified",
      commitSha: "8f251281",
      costUsd: 0.45,
    });
    assert.equal(ver.ok, true);
    assert.equal(ver.job.state, "monitoring");
    assert.equal(pipe.summary().counts.completed, 1);

    // 3. Improvement proposal -> awaiting_owner_approval -> revision-bound approval
    const prop = await pipe.submitDeveloperIssue({
      kind: "improvement",
      title: "Add post-edit Today card sync badge",
      category: "today",
      priority: "normal",
      description: "Show verified sync timestamp after Coach workout edits.",
      acceptanceCriteria: ["Badge updates only after compareAndPutProgram readback passes"],
      estimatedCostUsd: 0.4,
    });
    assert.equal(prop.ok, true);
    assert.equal(prop.dispatched, false);
    assert.equal(prop.state, "awaiting_owner_approval");

    const staleApprove = await pipe.manageDevelopmentTask({ jobId: prop.jobId, action: "approve", expectedRevision: 99 });
    assert.equal(staleApprove.ok, false);
    assert.equal(staleApprove.status, 409);

    const okApprove = await pipe.manageDevelopmentTask({ jobId: prop.jobId, action: "approve", expectedRevision: 1 });
    assert.equal(okApprove.ok, true);
    assert.equal(okApprove.dispatched, true);
    assert.equal(okApprove.issueNumber, 1201);
    assert.equal(dispatches.length, 2);

    // 4. Budget ceiling blocks further automated dispatches
    pipe.recordVerification(prop.jobId, { costUsd: 0.65 });
    const blocked = await pipe.submitDeveloperIssue({
      kind: "defect",
      title: "Another minor UI spacing defect",
      category: "today",
      priority: "normal",
      description: "Should be saved locally but blocked from dispatch by daily budget.",
    });
    assert.equal(blocked.ok, true);
    assert.equal(blocked.dispatched, false);
    assert.match(blocked.message, /budget or dispatch limit/i);
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});
