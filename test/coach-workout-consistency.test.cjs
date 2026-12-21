"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");
const RWCoachActions = require("../public/coach-actions.js");
const appSource = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");

test("continuous Week 2+ sequence: remove suitcase carry tomorrow & all future, remove today cardio + override, verify readback & fail closed", async () => {
  const mkDays = (cardio = true) => [
    ...(cardio ? [{ dow: 1, name: "Cardio", items: [
      { exId: "bike", n: "Stationary bike", kind: "cardio", sets: 1, reps: "15 min" },
      { exId: "row", n: "Rowing machine", kind: "cardio", sets: 1, reps: "10 min" },
      { exId: "walk", n: "Incline treadmill walk", kind: "cardio", sets: 1, reps: "10 min" },
      { exId: "jump", n: "Jump rope", kind: "cardio", sets: 1, reps: "5 min" },
    ] }] : []),
    { dow: 2, name: "Pull & Core", items: [
      { exId: "pull", n: "Lat pulldown", kind: "main", sets: 3, reps: "10" },
      { exId: "carry", n: "Suitcase carry", kind: "acc", sets: 3, reps: "40s" },
    ] },
  ];

  const initialProg = {
    id: "p-seq",
    name: "Forged 4-Week",
    weeksTotal: 4,
    blocks: [
      { weeks: [1], days: mkDays(true) },
      { weeks: [2, 3], days: mkDays(true) },
      { weeks: [4], days: mkDays(true) },
    ],
  };

  const kv = new Map();
  kv.set("programs", { "p-seq": JSON.parse(JSON.stringify(initialProg)) });
  const state = {
    activeProgram: "p-seq",
    startDate: "2026-12-14",
    dayOverrides: { "2026-12-21": { type: "moved", wk: 2, dow: 1, from: "2026-12-20" } },
    missedDismissed: {},
  };
  kv.set("state", JSON.parse(JSON.stringify(state)));

  let renders = 0;
  let forceStaleReadback = false;
  const EX = [
    { id: "bike", n: "Stationary bike", kind: "cardio" },
    { id: "row", n: "Rowing machine", kind: "cardio" },
    { id: "walk", n: "Incline treadmill walk", kind: "cardio" },
    { id: "jump", n: "Jump rope", kind: "cardio" },
    { id: "pull", n: "Lat pulldown", kind: "main" },
    { id: "carry", n: "Suitcase carry", kind: "acc" },
  ];

  const PROGS = kv.get("programs");
  const RWDB = {
    scheduleStamp: s => JSON.stringify(s.dayOverrides || {}),
    get: async (store, k) => {
      if (store === "programs") {
        if (forceStaleReadback) return JSON.parse(JSON.stringify(initialProg));
        return PROGS[k] ? JSON.parse(JSON.stringify(PROGS[k])) : null;
      }
      return kv.get(k) ? JSON.parse(JSON.stringify(kv.get(k))) : null;
    },
    put: async (store, k, v) => {
      if (store === "programs") { PROGS[k] = JSON.parse(JSON.stringify(v)); return v; }
      kv.set(k, JSON.parse(JSON.stringify(v))); return v;
    },
    compareAndPutProgram: async (id, _expected, next) => {
      PROGS[id] = JSON.parse(JSON.stringify(next));
      return { saved: true };
    },
  };

  let lastApplyResult = null;
  const startExec = appSource.indexOf("async function coachExecuteUnifiedTool(");
  const endExec = appSource.indexOf("const COACH_READS");
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools },
    RWCoachActions,
    RWDB,
    EX,
    PROGS,
    S: state,
    ACTIVE: null,
    prog: () => PROGS["p-seq"],
    curWeek: () => 2, // CRITICAL: Week 2, not Week 1!
    trainingDate: () => new Date("2026-12-21T12:00:00Z"), // Monday (dow 1)
    ymd: d => d.toISOString().slice(0, 10),
    scheduleFields: () => ({ dayOverrides: JSON.parse(JSON.stringify(state.dayOverrides)), missedDismissed: {} }),
    applyScheduleChange: async (_exp, next) => {
      Object.assign(state, next);
      kv.set("state", JSON.parse(JSON.stringify(state)));
      return true;
    },
    offerCoachChange: async (_q, _meta, applyFn) => {
      lastApplyResult = await applyFn();
    },
    render: () => { renders++; },
    saveActive: async () => {},
    saveState: async () => {},
    coachRunCommand: async () => ({ ok: true }),
  });
  vm.runInContext(appSource.slice(startExec, endExec), ctx);

  // Step 1: Remove Suitcase carry from tomorrow's workout (Tuesday, Week 2)
  const rTomorrow = await ctx.coachExecuteUnifiedTool("workout_edit", {
    scope: "week",
    operations: [{ op: "remove", exercise: "Suitcase carry", day: "Tuesday" }],
  });
  assert.equal(rTomorrow.ok, true);
  assert.equal(lastApplyResult.ok, true);
  // Week 2 Tuesday must no longer have Suitcase carry; Week 1 & Week 3 still have it
  assert.equal(PROGS["p-seq"].blocks.find(b => b.weeks.includes(2)).days.find(d => d.dow === 2).items.some(i => i.exId === "carry"), false);
  assert.equal(PROGS["p-seq"].blocks.find(b => b.weeks.includes(1)).days.find(d => d.dow === 2).items.some(i => i.exId === "carry"), true);

  // Step 2: Remove Suitcase carry from all future workouts (Week 2+ including already-removed Week 2 and remaining Week 3 & 4)
  const rFuture = await ctx.coachExecuteUnifiedTool("workout_edit", {
    scope: "program",
    operations: [{ op: "remove", exercise: "Suitcase carry" }],
  });
  assert.equal(rFuture.ok, true);
  assert.equal(lastApplyResult.ok, true);
  for (const wk of [2, 3, 4]) {
    const blk = PROGS["p-seq"].blocks.find(b => b.weeks.includes(wk));
    assert.equal(blk.days.find(d => d.dow === 2).items.some(i => i.exId === "carry"), false, `Week ${wk} must not have carry`);
  }

  // Step 3: Remove today's cardio workout (4 cardio activities in Week 2 Monday + dayOverride on 2026-12-21)
  const rCardio = await ctx.coachExecuteUnifiedTool("workout_edit", {
    scope: "today",
    operations: [
      { op: "remove", exercise: "Stationary bike", day: "Monday" },
      { op: "remove", exercise: "Rowing machine", day: "Monday" },
      { op: "remove", exercise: "Incline treadmill walk", day: "Monday" },
      { op: "remove", exercise: "Jump rope", day: "Monday" },
    ],
  });
  assert.equal(rCardio.ok, true);
  assert.equal(lastApplyResult.ok, true);
  // Week 2 Monday empty day must be pruned AND 2026-12-21 override cleared AND render() called!
  const wk2Blk = PROGS["p-seq"].blocks.find(b => b.weeks.includes(2));
  assert.equal(wk2Blk.days.some(d => d.dow === 1), false, "Week 2 Monday cardio day must be removed");
  assert.equal(state.dayOverrides["2026-12-21"], undefined, "Today date override must be cleared");
  assert.ok(renders >= 1, "UI must re-render after verified save");
  // Week 1 & Week 4 cardio remain untouched
  assert.equal(PROGS["p-seq"].blocks.find(b => b.weeks.includes(1)).days.some(d => d.dow === 1), true);

  // Step 3b: Repeated removal ("already removed") must fail closed with clear reason, never falsely report saved
  const rRepeat = await ctx.coachExecuteUnifiedTool("workout_edit", {
    scope: "today",
    operations: [{ op: "remove", exercise: "Stationary bike", day: "Monday" }],
  });
  assert.equal(rRepeat.ok, false);
  assert.equal(rRepeat.saved, false);
  assert.match(rRepeat.text, /isn’t in/i);

  // Step 4: False-save prevention: if persisted readback is stale, applyFn MUST fail closed
  forceStaleReadback = true;
  await ctx.coachExecuteUnifiedTool("workout_edit", {
    scope: "program",
    operations: [{ op: "prescribe", exercise: "Lat pulldown", sets: 4, reps: "8" }],
  });
  assert.equal(lastApplyResult.ok, false);
  assert.match(lastApplyResult.message, /Could not verify saved program update/);

  // Step 5: Undo restoration via compareAndPutProgram restores the prior snapshot cleanly
  forceStaleReadback = false;
  const currentJson = JSON.stringify(PROGS["p-seq"]);
  const restored = await ctx.RWDB.compareAndPutProgram("p-seq", currentJson, JSON.parse(JSON.stringify(initialProg)));
  assert.equal(restored.saved, true);
  PROGS["p-seq"] = await ctx.RWDB.get("programs", "p-seq");
  assert.equal(PROGS["p-seq"].blocks.find(b => b.weeks.includes(2)).days.find(d => d.dow === 1).items.length, 4);
});
