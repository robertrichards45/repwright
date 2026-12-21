"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");
const RWCoachActions = require("../public/coach-actions.js");

const root = path.resolve(__dirname, "..");

test("continuous speech reliability: patient semantic_vad (low), interrupt_response, idle reset on speech_started, 1200-char transcript & carried turns", () => {
  const serverLive = fs.readFileSync(path.join(root, "live-coach.js"), "utf8");
  const clientLive = fs.readFileSync(path.join(root, "public/live-coach.js"), "utf8");
  const guidedNative = fs.readFileSync(path.join(root, "mobile/guided-native.ts"), "utf8");

  assert.match(serverLive, /type:"semantic_vad",\s*eagerness:"low",\s*create_response:true,\s*interrupt_response:false/);
  assert.match(clientLive, /case "conversation\.item\.input_audio_transcription\.completed":[\s\S]{0,1200}startIdleCountdown\(current\);/);
  assert.match(clientLive, /content\.trim\(\)\.slice\(0,1200\)/);
  assert.match(clientLive, /rolloverDeferCount/);
  assert.match(guidedNative, /slice\(0, 1200\)/);
});

test("beyondrep_program_build and op:new_plan validate and normalize 12-week multi-constraint requests", () => {
  const r1 = RWCoachUnifiedTools.validateToolCall("beyondrep_program_build", {
    name: "12-Week Shoulder-Safe Strength",
    goal: "strength",
    weeks: 12,
    daysPerWeek: 4,
    sessionMinutes: 60,
    split: "upperLower",
    experience: "intermediate",
    equipment: ["barbell", "dumbbell"],
    limitations: ["right shoulder"],
    excludeExercises: ["Overhead press"],
    includeExercises: ["Back squat"],
    deloadFrequency: 4,
    includeCardio: true,
    includeWarmupCooldown: true,
    notes: "Progressive overload with deload every 4th week",
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.tool, "program_build");
  assert.equal(r1.call.weeks, 12);
  assert.equal(r1.call.deloadFrequency, 4);

  const r2 = RWCoachUnifiedTools.validateToolCall("beyondrep_workout_edit", {
    scope: "program",
    operations: [{ op: "new_plan", goal: "hypertrophy", weeks: 8, days: 4, minutes: 50, outcome: "Build muscle" }],
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.tool, "program_build");
  assert.equal(r2.call.weeks, 8);
});

test("stateful 12-week AI program creation -> preview -> confirmation -> persistence -> Coach edit -> readback", async () => {
  const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const start = appSrc.indexOf("async function coachExecuteUnifiedTool(name, rawArgs = {})");
  const end = appSrc.indexOf('  if (c.tool === "command") {', start);
  assert.ok(start > 0 && end > start);

  const kv = new Map();
  const progsStore = new Map([["existing-prog", { id: "existing-prog", name: "Old Plan", weeksTotal: 4, blocks: [] }]]);
  const PROGS = { "existing-prog": progsStore.get("existing-prog") };
  let activeId = "existing-prog";
  let lastApply = null;
  let watchSynced = 0;

  const EX = [
    { id: "squat", n: "Back squat", kind: "strength", eq: ["barbell"] },
    { id: "bench", n: "Barbell bench press", kind: "strength", eq: ["barbell"] },
    { id: "ohp", n: "Overhead press", kind: "strength", eq: ["barbell"] },
    { id: "row", n: "Barbell row", kind: "strength", eq: ["barbell"] },
    { id: "rdl", n: "Romanian deadlift", kind: "strength", eq: ["barbell"] },
    { id: "curl", n: "Dumbbell curl", kind: "strength", eq: ["dumbbell"] },
    { id: "bike", n: "Stationary bike", kind: "cardio", eq: ["cardio"] },
  ];

  const ctx = {
    window: { RWCoachUnifiedTools, RWBlackBox: { record: () => {} } },
    RW: { FITNESS_GOALS: { strength: "Strength", hypertrophy: "Muscle", general: "General fitness" } },
    RWCoachActions,
    RWCoachUnifiedTools,
    EX,
    PROGS,
    S: {
      activeProgram: "existing-prog",
      settings: { units: "lb" },
      profile: { goals: ["strength"], equipment: ["barbell", "dumbbell"], limitations: [] },
      avoidExercises: [],
      dayOverrides: {},
    },
    ACTIVE: null,
    lastWatchSummary: "",
    RWDB: {
      get: async (store, key) => store === "programs" ? (progsStore.has(key) ? JSON.parse(JSON.stringify(progsStore.get(key))) : null) : kv.get(key) || null,
      put: async (store, key, val) => { if (store === "programs") progsStore.set(key, JSON.parse(JSON.stringify(val))); else kv.set(key, val); },
      addImportedPlan: async p => { progsStore.set(p.id, JSON.parse(JSON.stringify(p))); return true; },
      compareAndPutProgram: async (id, _exp, next) => { progsStore.set(id, JSON.parse(JSON.stringify(next))); return { saved: true }; },
    },
    prog: () => PROGS[activeId] || null,
    curWeek: () => 2,
    trainingDate: () => new Date("2026-12-21T12:00:00Z"),
    ymd: d => d.toISOString().slice(0, 10),
    uid: () => `u_${Math.random().toString(36).slice(2, 8)}`,
    render: () => {},
    pushWatchSummary: () => { watchSynced++; },
    offerCoachChange: async (_q, _meta, applyFn) => { lastApply = await applyFn(); },
    Date, Math, Number, String, Set, Array, Object, JSON,
  };
  vm.createContext(ctx);
  vm.runInContext(appSrc.slice(start, end) + '\n  return { ok: false, saved: false, text: "Unsupported" };\n}', ctx);

  // 1. Create 12-week shoulder-safe program with deloads & cardio
  const built = await ctx.coachExecuteUnifiedTool("program_build", {
    name: "12-Week Shoulder-Safe Strength",
    goal: "strength",
    weeks: 12,
    daysPerWeek: 4,
    sessionMinutes: 60,
    equipment: ["barbell", "dumbbell"],
    limitations: ["right shoulder"],
    excludeExercises: ["Overhead press"],
    includeExercises: ["Back squat"],
    deloadFrequency: 4,
    includeCardio: true,
    includeWarmupCooldown: true,
  });
  assert.equal(built.ok, true, built?.text);
  assert.equal(lastApply.ok, true, lastApply?.message);
  assert.ok(watchSynced >= 1);

  // Existing program is preserved!
  assert.ok(progsStore.has("existing-prog"));
  const createdId = [...progsStore.keys()].find(k => k !== "existing-prog");
  assert.ok(createdId);
  const saved = progsStore.get(createdId);
  assert.equal(saved.weeksTotal, 12);
  assert.equal(saved.source, "Coach AI");
  assert.ok(saved.blocks.some(b => /Deload/i.test(b.name)));
  // Shoulder-unsafe / excluded Overhead press must not appear anywhere
  const allExIds = saved.blocks.flatMap(b => b.days.flatMap(d => d.items.map(i => i.exId)));
  assert.equal(allExIds.includes("ohp"), false);
  assert.equal(allExIds.includes("squat"), true);
  assert.equal(allExIds.includes("bike"), true);

  // 2. Post-creation Coach modification on Week 2 of the new 12-week program
  activeId = createdId;
  const edited = await ctx.coachExecuteUnifiedTool("workout_edit", {
    scope: "week",
    operations: [{ op: "prescribe", exercise: "Back squat", sets: 5, reps: "3" }],
  });
  assert.equal(edited.ok, true);
  assert.equal(lastApply.ok, true, lastApply?.message);
  const wk2Squat = progsStore.get(createdId).blocks.find(b => b.weeks.includes(2)).days[0].items.find(i => i.exId === "squat");
  assert.equal(wk2Squat.sets, 5);
  assert.equal(wk2Squat.reps, "3");
});
