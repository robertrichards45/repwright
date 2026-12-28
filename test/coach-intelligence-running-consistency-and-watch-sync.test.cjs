"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const CI = require("../public/coach-intelligence.js");
const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("evaluateProactiveCoaching uses dropPct (never prints NaN%) on fatigue dips", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const sessions = [
    {
      start: now - 10 * 86400000,
      end: now - 10 * 86400000 + 3600000,
      exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, t: "n", w: "200", u: "lb", r: "8", rpe: "8" }] }],
    },
    {
      start: now - 2 * 86400000,
      end: now - 2 * 86400000 + 3600000,
      exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, t: "n", w: "175", u: "lb", r: "6", rpe: "9.5" }] }],
    },
  ];
  const res = CI.evaluateProactiveCoaching({ sessions, now });
  const dip = res.opportunities.find(o => o.id === "fatigue_dip");
  assert.ok(dip, "expected fatigue_dip opportunity");
  assert.doesNotMatch(dip.message, /NaN/);
  assert.match(dip.message, /dipped \d+%/);
});

test("evaluateProgram inspects the active currentWeek block instead of always hardcoding block 0", () => {
  const program = {
    id: "p-multi",
    name: "Multi-Phase",
    blocks: [
      { name: "Phase 1", weeks: [1, 2, 3, 4], days: [{ dow: 1, name: "Push", items: [{ exId: "bench", name: "Bench press", sets: 10, p: "push" }] }] },
      { name: "Phase 2", weeks: [5, 6, 7, 8], days: [
        { dow: 1, name: "Upper", items: [{ exId: "bench", name: "Bench press", sets: 6, p: "push" }, { exId: "row", name: "Cable row", sets: 6, p: "pull" }] },
        { dow: 3, name: "Lower", items: [{ exId: "squat", name: "Back squat", sets: 6, p: "quad" }, { exId: "rdl", name: "RDL", sets: 6, p: "hinge" }] },
      ] },
    ],
  };
  const ev = CI.evaluateProgram({ program, sessions: [], currentWeek: 6 });
  assert.equal(ev.ok, true);
  assert.equal(ev.plannedPerWeek, 2);
  assert.equal(ev.weeklySets.push, 6);
  assert.equal(ev.weeklySets.pull, 6);
  assert.equal(ev.weeklySets.quad, 6);
});

test("recoveryCheckIn signals inform adaptWorkoutForConstraints and planWeeklyRecovery", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const checkIn = { fatigue: 5, soreness: 4, sleepHours: 4.5, pain: false, updatedAt: now - 3600000 };
  const adapted = CI.adaptWorkoutForConstraints({
    day: {
      name: "Upper A",
      items: [
        { name: "Barbell bench press", sets: 4, reps: "6-8", rest: 120 },
        { name: "Seated cable row", sets: 4, reps: "8-10", rest: 90 },
        { name: "Lateral raise", sets: 3, reps: "12-15", rest: 60 },
      ],
    },
    recoveryCheckIn: checkIn,
    now,
  });
  assert.equal(adapted.ok, true);
  assert.equal(adapted.adaptedItems[0].sets, 3);
  assert.equal(adapted.adaptedItems[2].sets, 2);
  assert.match(adapted.explanation, /4\.5h sleep|trimmed volume/i);

  const weekly = CI.planWeeklyRecovery({
    plannedDays: [{ dow: 1, name: "Upper", items: [{ name: "Bench", p: "push" }] }],
    missedWorkouts: [{ day: "Monday", name: "Upper", items: [{ name: "Bench", p: "push" }] }],
    recoveryCheckIn: checkIn,
    todayDow: 2,
    now,
  });
  assert.equal(weekly.strategy, "drop_and_preserve_rhythm");
});

test("analyzeRunningAndForm provides form cues, >20% spike & knee pain checks, and adaptive running plan with missed-session rules", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const sessions = [
    {
      start: now - 20 * 86400000,
      end: now - 20 * 86400000 + 1800000,
      exercises: [{ exId: "run", name: "Outdoor run", kind: "cardio", sets: [{ done: true, min: 30, dist: 3, distUnit: "mi", hr: 148 }] }],
    },
    {
      start: now - 5 * 86400000,
      end: now - 5 * 86400000 + 2700000,
      reportedWarning: "mild right knee soreness after mile 4",
      exercises: [{ exId: "run", name: "Outdoor run", kind: "cardio", sets: [{ done: true, min: 45, dist: 5, distUnit: "mi", hr: 162, rpe: 8 }] }],
    },
  ];
  const res = CI.analyzeRunningAndForm({ sessions, runningGoal: "5K speed", daysPerWeek: 4, targetDistance: "5K", missedThisWeek: 1, now });
  assert.equal(res.ok, true);
  assert.equal(res.hasData, true);
  assert.ok(res.volumeSpikePct > 20, `expected >20% spike, got ${res.volumeSpikePct}`);
  assert.equal(res.painFlags.length, 1);
  assert.ok(res.formCues.some(c => /cadence|170/i.test(c.cue)));
  assert.ok(res.formCues.some(c => /pain/i.test(c.cue)));
  assert.equal(res.adaptivePlan.daysPerWeek, 4);
  assert.match(res.adaptivePlan.missedSessionRule, /drop the shortest easy run/i);

  // Without run history: never fabricates past runs, still gives conservative first-pass plan + form cues
  const empty = CI.analyzeRunningAndForm({ sessions: [], daysPerWeek: 3, now });
  assert.equal(empty.hasData, false);
  assert.equal(empty.adaptivePlan.sessions.length, 3);
  assert.match(empty.summary, /No logged running sessions/i);
});

test("analyzeConsistencyAndStreaks tracks active weekly streak, adherence, and reminder guidance", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const sessions = [
    { start: now - 1 * 86400000, end: now - 1 * 86400000 + 3000000, exercises: [] },
    { start: now - 8 * 86400000, end: now - 8 * 86400000 + 3000000, exercises: [] },
    { start: now - 15 * 86400000, end: now - 15 * 86400000 + 3000000, exercises: [] },
  ];
  const program = {
    blocks: [{ weeks: [1], days: [{ dow: 1, items: [{}] }, { dow: 3, items: [{}] }, { dow: 5, items: [{}] }] }],
  };
  const cons = CI.analyzeConsistencyAndStreaks({ sessions, program, reminders: { settings: { enabled: false } }, currentWeek: 1, now });
  assert.equal(cons.ok, true);
  assert.equal(cons.weeklyStreak, 3);
  assert.equal(cons.remindersEnabled, false);
  assert.match(cons.reminderAdvice, /beyondrep_reminders/);
});

test("beyondrep_coach_analyze validates running_coaching & consistency_review and workout mutations trigger Watch sync", async () => {
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_coach_analyze", { mode: "running_coaching", daysPerWeek: 4, runningGoal: "5K" }).ok, true);
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_coach_analyze", { mode: "running_coaching", daysPerWeek: 9 }).ok, false);
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_coach_analyze", { mode: "consistency_review" }).ok, true);

  let watchPushes = 0;
  const kv = new Map();
  const active = { id: "w1", name: "Upper A", exercises: [{ uid: "e1", name: "Bench", sets: [{ id: "s1", done: false }] }] };
  kv.set("active", JSON.parse(JSON.stringify(active)));

  const execSlice = sliceBetween(appJs, "async function coachExecuteUnifiedTool(", "const COACH_READS");
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools, RWCoachIntelligence: CI },
    RWDB: {
      get: async (_store, key) => JSON.parse(JSON.stringify(kv.get(key) ?? null)),
    },
    ACTIVE: active,
    S: { settings: { units: "lb" }, recoveryCheckIn: null, profile: { daysPerWeek: 3 } },
    SESS: [],
    CHAT: [],
    workoutReminders: { settings: { enabled: false } },
    lastWatchSummary: "prev",
    pushWatchSummary: () => { watchPushes++; },
    saveActive: async () => { kv.set("active", JSON.parse(JSON.stringify(ctx.ACTIVE))); },
    prog: () => null,
    curWeek: () => 1,
    render: () => {},
    pendingCoachChange: () => null,
    coachChangeQuestion: null,
  });
  vm.runInContext(execSlice, ctx);

  const pRes = await ctx.coachExecuteUnifiedTool("workout", { action: "pause" });
  assert.equal(pRes.ok, true);
  assert.equal(watchPushes, 1);

  const rRes = await ctx.coachExecuteUnifiedTool("workout", { action: "resume" });
  assert.equal(rRes.ok, true);
  assert.equal(watchPushes, 2);

  const runRes = await ctx.coachExecuteUnifiedTool("coach_analyze", { mode: "running_coaching", daysPerWeek: 3 });
  assert.equal(runRes.ok, true);
  assert.equal(runRes.data.adaptivePlan.daysPerWeek, 3);

  const consRes = await ctx.coachExecuteUnifiedTool("coach_analyze", { mode: "consistency_review" });
  assert.equal(consRes.ok, true);
  assert.match(consRes.text, /reminders/i);
});
