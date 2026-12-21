"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");

const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");
const { createRepairPipeline } = require("../repair-manager.js");
const appSource = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("beyondrep_owner_dev schema & validation cover defects, improvements, approvals, and status", () => {
  const schema = RWCoachUnifiedTools.UNIFIED_REALTIME_TOOLS.find(t => t.name === "beyondrep_owner_dev");
  assert.ok(schema, "beyondrep_owner_dev must exist in UNIFIED_REALTIME_TOOLS");

  const r1 = RWCoachUnifiedTools.validateToolCall("beyondrep_owner_dev", {
    action: "report_defect",
    title: "Friday cardio missed when alternative workout logged",
    category: "schedule",
    priority: "critical",
    description: "Logged Arms on Friday; missed cardio not offered today.",
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.call.action, "report_defect");

  const r2 = RWCoachUnifiedTools.validateToolCall("beyondrep_owner_dev", {
    action: "propose_improvement",
    title: "Adaptive missed-workout review banner",
    category: "schedule",
    description: "Show a dismissible Today banner for outstanding missed/substituted workouts.",
    acceptanceCriteria: ["Show missed workout", "Offer Move to Today or Dismiss"],
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.call.action, "propose_improvement");
  assert.equal(r2.call.acceptanceCriteria.length, 2);

  const bad = RWCoachUnifiedTools.validateToolCall("beyondrep_owner_dev", { action: "deploy_prod" });
  assert.equal(bad.ok, false);
});

test("owner voice-dev E2E: defect report, improvement proposal, verbal approval, status, workout safety, and customer rejection", async () => {
  const diagDir = makeTmpDir("rw-voice-dev-");
  try {
    const createdIssues = [], dispatched = [];
    const ghMock = {
      configured: true,
      async listOpenPullRequests() { return []; },
      async listBranches() { return ["main"]; },
      async createIssue(job) { const n = 1200 + createdIssues.length; createdIssues.push({ n, job }); return { ok: true, number: n, issueNumber: n }; },
      async dispatchWorkflow(job) { dispatched.push(job.id); return { ok: true, runId: `run-${dispatched.length}` }; },
    };
    const pipe = createRepairPipeline(diagDir, { github: ghMock });

    const activeWorkout = { id: "w-active", name: "Upper Push", restEnd: 123456, exercises: [{ name: "Bench", sets: [{ w: "185", r: "8", done: false }] }] };
    let currentOwnerKey = "owner-secret-key";

    const startExec = appSource.indexOf("async function coachExecuteUnifiedTool(");
    const endExec = appSource.indexOf("const COACH_READS");
    const ctx = vm.createContext({
      Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
      window: {
        RWCoachUnifiedTools,
        RWBlackBox: { snapshot: () => ({ events: [{ code: "coach.schedule.missed", at: Date.now() }] }) },
        RW_NATIVE: { version: "1.5.1", build: "11" },
      },
      SERVER: { appVersion: "1.5.1" },
      WEB_BUILD: "55",
      currentWebBuild: () => "bfe9c26c66c220b2",
      coachWorkoutAwareness: () => ({ summaryForCoach: { outstanding: [{ missedWorkout: "Friday Cardio" }] } }),
      ACTIVE: activeWorkout,
      ownerKey: async () => currentOwnerKey,
      ownerFetch: async (apiPath, init = {}) => {
        if (!currentOwnerKey) throw Object.assign(new Error("Owner key required"), { status: 401 });
        const body = init.body ? JSON.parse(init.body) : {};
        if (apiPath === "api/owner/repairs") return { pipeline: pipe.summary() };
        if (apiPath === "api/owner/repairs/report") return pipe.submitDeveloperIssue(body);
        if (apiPath === "api/owner/repairs/manage") return pipe.manageDevelopmentTask(body);
        throw new Error(`Unknown path ${apiPath}`);
      },
      RWDB: { get: async () => null, put: async () => {} },
      render: () => {}, saveActive: async () => {}, saveState: async () => {},
      coachRunCommand: async () => ({ ok: true }),
    });
    vm.runInContext(appSource.slice(startExec, endExec), ctx);

    // 1. Owner verbally reports missed Friday cardio during an active workout
    const defectRes = await ctx.coachExecuteUnifiedTool("owner_dev", {
      action: "report_defect",
      title: "Missed Friday cardio recognition",
      category: "schedule",
      priority: "critical",
      description: "Friday Cardio was skipped for Arms; Coach failed to recognize it today.",
    });
    assert.equal(defectRes.ok, true);
    assert.equal(defectRes.saved, true);
    assert.match(defectRes.text, /Issue #1200/);
    // Active workout and rest timer untouched
    assert.equal(activeWorkout.restEnd, 123456);
    assert.equal(activeWorkout.exercises[0].sets[0].done, false);

    // 2. Owner requests an improvement -> awaiting_owner_approval (not dispatched until approved)
    const impRes = await ctx.coachExecuteUnifiedTool("owner_dev", {
      action: "propose_improvement",
      title: "Outstanding workout banner",
      category: "schedule",
      description: "Show missed workouts with Move to Today or Dismiss.",
      acceptanceCriteria: ["Show banner", "Preserve user approval"],
    });
    assert.equal(impRes.ok, true);
    assert.match(impRes.text, /awaiting_owner_approval/);
    assert.equal(createdIssues.length, 1);

    // 3. Owner verbally approves -> persisted approval + GitHub issue #1201 + dispatched
    const aprRes = await ctx.coachExecuteUnifiedTool("owner_dev", { action: "approve" });
    assert.equal(aprRes.ok, true);
    assert.equal(aprRes.saved, true);
    assert.match(aprRes.text, /Issue #1201/);
    assert.equal(createdIssues.length, 2);

    // 4. Owner asks for status
    const stRes = await ctx.coachExecuteUnifiedTool("owner_dev", { action: "status" });
    assert.equal(stRes.ok, true);
    assert.match(stRes.text, /2 active/);

    // 5. Ordinary customer (no owner key) is rejected cleanly
    currentOwnerKey = "";
    const custRes = await ctx.coachExecuteUnifiedTool("owner_dev", { action: "status" });
    assert.equal(custRes.ok, false);
    assert.match(custRes.text, /Owner authorization is required/);
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});
