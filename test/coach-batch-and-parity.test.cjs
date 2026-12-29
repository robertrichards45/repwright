"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const H = require("../public/hydration.js");
const R = require("../public/workout-reminders.js");

test("beyondrep_batch auto-queues remaining steps after a pending review and halts dependent steps on failure", async () => {
  const day = "2026-12-25";
  let pending = null;
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U, RWHydration: H },
    RWCoachActions: { ...require("../public/coach-actions.js"), planProfileChange: () => null },
    S: { profile: { goals: ["general"] }, settings: {} },
    CHAT: [], ACTIVE: null, coachChangeQuestion: null,
    coachToolQueue: null, COACH_ACTION_QUEUE_MAX: 128, realtimeToolHistoryDepth: 0,
    RW: { FITNESS_GOALS: { muscle: "Build muscle" }, TRAINING_LEVELS: {}, EQUIP: {} },
    FITNESS_LIMITS: {}, EX: [],
    WATER: H.clean({}),
    uid: (() => { let n = 0; return () => "b" + (++n); })(),
    trainingDay: () => day, waterMetric: () => true,
    render: () => {}, pendingCoachChange: () => pending,
    changeWater: async change => { ctx.WATER = change(ctx.WATER); },
    coachProfileFields: async () => { pending = { id: "rev-1" }; },
    coachRunCommand: async () => { throw new Error("coachRunCommand must never be called"); },
  });
  vm.runInContext(appJs.slice(appJs.indexOf("async function coachExecuteUnifiedTool("), appJs.indexOf("const COACH_READS")), ctx);

  // 1. Step 1 saves, step 2 leaves a review pending, step 3 is auto-queued on coachToolQueue
  const r1 = await ctx.coachExecuteUnifiedTool("batch", {
    calls: [
      { tool: "beyondrep_hydration", action: "log", amount: 250, unit: "ml" },
      { tool: "beyondrep_profile", goal: "muscle" },
      { tool: "beyondrep_hydration", action: "log", amount: 300, unit: "ml" },
    ],
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.pending, true);
  assert.equal(r1.partial, true);
  assert.equal(r1.queued, 1);
  assert.equal(ctx.coachToolQueue?.rest?.length, 1);
  assert.equal(ctx.coachToolQueue.rest[0].tool, "hydration");
  assert.equal(ctx.coachToolQueue.rest[0].amount, 300);

  // 2. When step 2 fails, step 3 is NOT executed and ok is false with partial: true
  pending = null;
  ctx.coachToolQueue = null;
  const r2 = await ctx.coachExecuteUnifiedTool("batch", {
    calls: [
      { tool: "beyondrep_hydration", action: "log", amount: 200, unit: "ml" },
      { tool: "beyondrep_workout", action: "pause" }, // fails: no active workout
      { tool: "beyondrep_hydration", action: "log", amount: 500, unit: "ml" },
    ],
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.saved, true);
  assert.equal(r2.partial, true);
  assert.equal(r2.results[1].ok, false);
  assert.equal(r2.results[2].skipped, true);
  assert.match(r2.results[2].text, /failed step/i);
  assert.equal(ctx.coachToolQueue, null);
});

test("beyondrep_reminders refuses false success when IndexedDB readback fails or mismatches", async () => {
  const diags = [];
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U },
    RWCoachActions: require("../public/coach-actions.js"),
    S: { settings: {} }, CHAT: [], ACTIVE: null,
    RWWorkoutReminders: R, render: () => {}, pendingCoachChange: () => null,
    syncNativeWorkoutReminders: () => {},
    diagRecord: (code, info) => diags.push({ code, info }),
    workoutReminders: { settings: R.normalize({ ...R.defaults, enabled: true }), action: null },
    RWDB: {
      compareAndPutWorkoutReminders: async () => true,
      get: async () => ({ settings: R.normalize({ ...R.defaults, enabled: false }) }), // stale mismatch!
    },
  });
  vm.runInContext(appJs.slice(appJs.indexOf("async function coachExecuteUnifiedTool("), appJs.indexOf("const COACH_READS")), ctx);

  const res = await ctx.coachExecuteUnifiedTool("reminders", { action: "set_days", days: [1, 3, 5] });
  assert.equal(res.ok, false);
  assert.equal(res.saved, false);
  assert.equal(res.reason, "unverified");
  assert.ok(diags.some(d => d.code === "coach.action_unverified" && d.info.op === "workout-reminders"));
});

test("online bulk removal reaches AI Coach and Live Voice onUnifiedTool classifies recovery modes", () => {
  assert.match(appJs, /const bulk=!cloudCoachUsable\(\)&&RWCoachActions\.parseBulkRemoval\(q\);/);
  // The release decides recovery with coachCanRecover (replacing #1231's recovery labels): safety holds and questions
  // for the athlete are final, everything else Coach may correct.
  assert.match(appJs, /function coachCanRecover\(r\)\{\s*return !!r&&r\.ok===false&&!r\.pending&&!r\.question&&!r\.needsInput&&!r\.saved&&!r\.partial&&r\.refused!=="safety"/);
});
