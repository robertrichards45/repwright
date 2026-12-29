"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const U = require("../public/coach-unified-tools.js");

function loadUnifiedExecutor(sandbox) {
  const src = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const start = src.indexOf("async function coachExecuteUnifiedTool(name, rawArgs = {})");
  const end = src.indexOf("function coachExtractTools(text){", start);
  assert.ok(start > 0 && end > start, "coachExecuteUnifiedTool not found");
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src.slice(start, end), ctx);
  return ctx;
}

test("beyondrep_set validates and logs active cardio sets (minutes, distance, distanceUnit, hr, rpe) with storage readback", async () => {
  assert.equal(U.validateToolCall("beyondrep_set", { action: "log", minutes: 999 }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_set", { action: "log", rpe: 12 }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_set", { action: "log", hr: 300 }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_set", { action: "log", distanceUnit: "furlongs" }).ok, false);

  const active = {
    id: "w-cardio",
    name: "Conditioning",
    exercises: [{ uid: "c1", name: "Spin bike — steady", kind: "cardio", sets: [{ id: "s1", done: false }] }],
  };
  let stored = JSON.parse(JSON.stringify(active));
  let watchPushed = 0;
  const ctx = loadUnifiedExecutor({
    window: { RWCoachUnifiedTools: U },
    ACTIVE: active,
    S: { settings: { units: "lb" } },
    guidedWorkoutKey: w => JSON.stringify(w),
    nextOpenSet: () => ({ ei: 0, e: active.exercises[0] }),
    RWDB: {
      compareAndPutActive: async (_exp, draft) => { stored = JSON.parse(JSON.stringify(draft)); return true; },
      get: async (_s, k) => k === "active" ? JSON.parse(JSON.stringify(stored)) : null,
    },
    pushWatchSummary: () => { watchPushed++; },
    lastWatchSummary: "prev",
    render: () => {},
  });

  const res = await ctx.coachExecuteUnifiedTool("beyondrep_set", {
    action: "log", exercise: "Spin bike", minutes: 20, distance: 5.5, distanceUnit: "mi", hr: 148, rpe: 7.5,
  });
  assert.equal(res.ok, true);
  assert.equal(res.saved, true);
  assert.match(res.text, /20 min/);
  assert.match(res.text, /5\.5 mi/);
  assert.match(res.text, /148 bpm/);
  assert.match(res.text, /RPE 7\.5/);
  assert.equal(ctx.ACTIVE.exercises[0].sets[0].done, true);
  assert.equal(ctx.ACTIVE.exercises[0].sets[0].min, "20");
  assert.equal(ctx.ACTIVE.exercises[0].sets[0].dist, "5.5 mi");
  assert.equal(ctx.ACTIVE.exercises[0].distanceUnit, "mi");
  assert.equal(ctx.ACTIVE.exercises[0].sets[0].hr, "148");
  assert.equal(watchPushed, 1);
});

test("beyondrep_set fails closed if storage readback does not confirm the logged set", async () => {
  const active = {
    id: "w-strength",
    name: "Push",
    exercises: [{ uid: "e1", name: "Barbell bench press", sets: [{ id: "s1", done: false, w: "185", r: "8", u: "lb" }] }],
  };
  const ctx = loadUnifiedExecutor({
    window: { RWCoachUnifiedTools: U },
    ACTIVE: active,
    S: { settings: { units: "lb" } },
    guidedWorkoutKey: w => JSON.stringify(w),
    nextOpenSet: () => ({ ei: 0, e: active.exercises[0] }),
    RWDB: {
      compareAndPutActive: async () => true,
      // Simulate stale/failed storage readback where set is still undone
      get: async () => JSON.parse(JSON.stringify(active)),
    },
    render: () => {},
  });

  const res = await ctx.coachExecuteUnifiedTool("beyondrep_set", { action: "log", reps: 8, weight: 205, rpe: 8 });
  assert.equal(res.ok, false);
  assert.equal(res.saved, false);
  assert.match(res.text, /I couldn’t confirm .* was saved on this device/);
});
