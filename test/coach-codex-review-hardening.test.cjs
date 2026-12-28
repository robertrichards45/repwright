"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const liveCoachJs = fs.readFileSync(path.join(ROOT, "public", "live-coach.js"), "utf8");
const repairAgentJs = fs.readFileSync(path.join(ROOT, "repair-agent.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const CI = require("../public/coach-intelligence.js");
const CA = require("../public/coach-actions.js");
const UH = require("../public/unified-health.js");
const R = require("../public/readiness-engine.js");
const WT = require("../public/workout-targets.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("Codex hardening: repair-agent runs NL gate unconditionally including backend Coach modules", () => {
  assert.doesNotMatch(repairAgentJs, /if\s*\(\s*!touchesCoachSource\s*\)/);
  assert.match(repairAgentJs, /nlCheckerPath/);
});

test("Codex hardening: unified-health preserves null hydration instead of reporting 0 oz", () => {
  const snap = UH.buildUnifiedHealthSnapshot({ day: "2026-12-27", hydrationOz: null });
  assert.equal(snap.nutrition.hydrationOz, null);
  assert.doesNotMatch(UH.coachSummaryLine(snap), /Hydration: 0 oz/);
  const logged = UH.buildUnifiedHealthSnapshot({ day: "2026-12-27", hydrationOz: 64 });
  assert.equal(logged.nutrition.hydrationOz, 64);
  assert.match(UH.coachSummaryLine(logged), /Hydration: 64 oz/);
});

test("Codex hardening: Live Voice never locks pendingToolReview on screen-owned beyondrep_problem_report and keeps read-only tools available", () => {
  assert.match(liveCoachJs, /data\.name\s*!==\s*"beyondrep_problem_report"/);
  assert.match(liveCoachJs, /result\?\.screenOwned\s*!==\s*true/);
  assert.match(liveCoachJs, /isReadOnlyVoiceTool/);
  assert.match(liveCoachJs, /pendingToolReview&&job\.data\.name!=="beyondrep_confirm"&&!isReadOnlyVoiceTool/);
});

test("Codex hardening: rotation patterns up to 1024 chars are preserved without silent truncation and >1024 rejected", () => {
  const longValid = Array.from({ length: 54 }, (_, i) => (i % 2 === 0 ? "train" : "rest")).join(", ");
  assert.ok(longValid.length > 320 && longValid.length <= 1024);
  const okRes = U.validateToolCall("beyondrep_reminders", {
    action: "set_mode",
    mode: "rotation",
    rotationAnchor: "2026-12-28",
    rotationPattern: longValid,
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.call.rotation.pattern, longValid);

  const tooLong = "train, ".repeat(200);
  assert.ok(tooLong.length > 1024);
  const badRes = U.validateToolCall("beyondrep_reminders", {
    action: "set_mode",
    mode: "rotation",
    rotationAnchor: "2026-12-28",
    rotationPattern: tooLong,
  });
  assert.equal(badRes.ok, false);
});

test("Codex hardening: omitted memory category stays undefined so RWMemoryClient preserves restriction auto-classification", () => {
  const res = U.validateToolCall("beyondrep_memory", { action: "remember", text: "I have a knee injury" });
  assert.equal(res.ok, true);
  assert.equal(res.call.category, undefined);
});

test("Codex hardening: cardio distance respects ex.distanceUnit, meters/yards, cumulative treadmill readings, 2-day pain, volume budget & performance summary", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");

  // 5 km run with ex.distanceUnit: "km" -> 6:00/km (not 6:00/mi)
  const kmProg = CI.analyzeCardioProgression({
    sessions: [{
      start: now - 86400000,
      end: now - 86400000 + 1800000,
      exercises: [{ kind: "cardio", name: "Road run", distanceUnit: "km", sets: [{ done: true, min: 30, dist: 5 }] }],
    }],
    now,
  });
  assert.equal(kmProg.recentSessions[0].pace, "6:00/km");
  assert.equal(kmProg.totalDistance28d, 5);
  assert.match(kmProg.summary, /5 km logged/);

  // Cumulative treadmill readings: 0 mi start with [1, 2, 3] -> 3 mi total, NOT 6 mi
  const cumRun = CI.analyzeRunningAndForm({
    sessions: [{
      start: now - 86400000,
      end: now - 86400000 + 1800000,
      exercises: [{
        kind: "cardio",
        name: "Treadmill run",
        distanceMode: "cumulative",
        distanceUnit: "mi",
        odometerStart: "0 mi",
        sets: [
          { done: true, min: 10, dist: "1 mi" },
          { done: true, min: 10, dist: "2 mi" },
          { done: true, min: 10, dist: "3 mi" },
        ],
      }],
    }],
    now,
  });
  assert.equal(cumRun.recent14d.miles, 3);

  // Explicit meters ("800 m") must NOT become 800 miles
  const meterRun = CI.analyzeRunningAndForm({
    sessions: [{
      start: now - 86400000,
      end: now - 86400000 + 300000,
      exercises: [{ kind: "cardio", name: "Track run", sets: [{ done: true, min: 4, dist: "800 m" }] }],
    }],
    now,
  });
  assert.ok(meterRun.recent14d.miles > 0.4 && meterRun.recent14d.miles < 0.6, `expected ~0.5 mi, got ${meterRun.recent14d.miles}`);

  // Low-volume runner requesting 6 days/wk must stay within targetWeeklyMinutes budget
  const budgetRun = CI.analyzeRunningAndForm({
    sessions: [{
      start: now - 5 * 86400000,
      end: now - 5 * 86400000 + 3600000,
      exercises: [{ kind: "cardio", name: "Easy run", distanceUnit: "mi", sets: [{ done: true, min: 60, dist: 5 }] }],
    }],
    daysPerWeek: 6,
    now,
  });
  const totalPrescribed = budgetRun.adaptivePlan.sessions.reduce((a, s) => a + s.minutes, 0);
  assert.ok(totalPrescribed <= budgetRun.adaptivePlan.targetWeeklyMinutes, `prescribed ${totalPrescribed} exceeded budget ${budgetRun.adaptivePlan.targetWeeklyMinutes}`);

  // Low-volume injured runner (one 10-min run in 14d, pain: true) must NOT inflate to 45 min/wk
  const lowInjured = CI.analyzeRunningAndForm({
    sessions: [{
      start: now - 3 * 86400000,
      end: now - 3 * 86400000 + 600000,
      exercises: [{ kind: "cardio", name: "Easy run", distanceUnit: "mi", sets: [{ done: true, min: 10, dist: 1 }] }],
    }],
    recoveryCheckIn: { pain: true, updatedAt: now },
    now,
  });
  assert.ok(lowInjured.adaptivePlan.targetWeeklyMinutes <= 5, `expected <= 5 min/wk, got ${lowInjured.adaptivePlan.targetWeeklyMinutes}`);
  assert.ok(lowInjured.adaptivePlan.sessions.reduce((a, s) => a + s.minutes, 0) <= lowInjured.adaptivePlan.targetWeeklyMinutes);

  // 2-day running plan with pain removes strides
  const pain2Day = CI.analyzeRunningAndForm({
    sessions: [],
    daysPerWeek: 2,
    recoveryCheckIn: { pain: true, updatedAt: now },
    now,
  });
  assert.ok(pain2Day.adaptivePlan.sessions.every(s => !/strides/i.test(s.type)));

  // analyzePerformance surfaces overdoing effort & recovery guidance in summary
  const overSessions = [1, 2, 3, 4].map(d => ({
    start: now - d * 86400000,
    end: now - d * 86400000 + 3600000,
    exercises: [{ exId: "bp", name: "Bench press", sets: [{ done: true, w: 185, u: "lb", r: 5, rpe: 9.5 }] }],
  }));
  const perf = CI.analyzePerformance({ sessions: overSessions, now });
  assert.equal(perf.effortAssessment, "overdoing");
  assert.match(perf.summary, /overdoing/i);
  assert.match(perf.summary, /25–35%|deload/i);
});

test("Codex hardening: cross-week planExerciseMove preserves sourceWeek and original sets/load", () => {
  const lib = [
    { id: "squat", n: "Back squat", p: "quad" },
    { id: "curl", n: "Bicep curl", p: "acc" },
  ];
  const program = {
    id: "p1",
    name: "Test Plan",
    weeksTotal: 2,
    blocks: [
      {
        name: "Week 1",
        weeks: [1],
        days: [{ dow: 6, name: "Saturday", items: [{ exId: "squat", kind: "main", sets: 3, reps: "5" }, { exId: "curl", kind: "acc", sets: 4, reps: "12", load: "35 lb" }] }],
      },
      {
        name: "Week 2",
        weeks: [2],
        days: [
          { dow: 4, name: "Thursday", items: [{ exId: "squat", kind: "main", sets: 3, reps: "5" }] },
          { dow: 6, name: "Saturday", items: [{ exId: "squat", kind: "main", sets: 3, reps: "5" }, { exId: "curl", kind: "acc", sets: 3, reps: "10", load: "40 lb" }] },
        ],
      },
    ],
  };
  const plan = CA.planExerciseMove(program, {
    exId: "curl",
    from: 6,
    to: 4,
    scope: "week",
    currentWeek: 1,
    sourceWeek: 1,
    week: 2,
    allowFreeDay: true,
    copy: false,
  }, lib);
  assert.ok(!plan.invalid, `unexpected invalid: ${plan.invalid}`);
  const wk1Sat = plan.next.blocks.find(b => b.weeks.includes(1)).days.find(d => d.dow === 6);
  const wk2Thu = plan.next.blocks.find(b => b.weeks.includes(2)).days.find(d => d.dow === 4);
  const wk2Sat = plan.next.blocks.find(b => b.weeks.includes(2)).days.find(d => d.dow === 6);
  assert.equal(wk1Sat.items.some(i => i.exId === "curl"), false, "Week 1 Saturday should have curl removed");
  assert.equal(wk2Sat.items.some(i => i.exId === "curl"), true, "Week 2 Saturday should remain untouched");
  const moved = wk2Thu.items.find(i => i.exId === "curl");
  assert.ok(moved, "Week 2 Thursday should receive curl");
  assert.equal(moved.load, "35 lb", "Original Week 1 load preserved");
});

test("Codex hardening: app.js handlers preserve dismissals, rebase resume startDate, check all eventGoal fields, rollback on write reject, refresh targets on conflict, and prefer today's readiness", async () => {
  const execSlice = sliceBetween(appJs, "async function coachExecuteUnifiedTool(", "const COACH_READS");
  const undoSlice = sliceBetween(appJs, "const COACH_UNDO = {", "\nfunction coachWeekFor(");

  const kv = new Map();
  let throwSave = false;
  let pendingApply = null;
  let pendingObj = null;
  let conflictTarget = false;
  const state = {
    activeProgramId: "p1",
    startDate: "2026-11-02",
    pause: { from: Date.parse("2026-11-16T12:00:00Z"), why: "Travel" },
    missedDismissed: { "p1:1": [1] },
    recoveryCheckIn: { fatigue: 1, soreness: 1, stress: 1, sleepHours: 9, pain: false, updatedAt: Date.parse("2026-12-26T12:00:00Z") },
    readinessToday: { date: "2026-12-27", answers: { sleep: "poor", soreness: "high", pain: true } },
    eventGoal: { event: "strength-milestone", date: "2027-06-01", recentKm: "", recentMin: "", liftId: "bp", targetLb: 225 },
    settings: { units: "lb", readinessCheckIn: true },
  };
  kv.set("state", JSON.parse(JSON.stringify(state)));
  kv.set("workoutTargets", { version: 1, targets: [{ id: "t-other", name: "Other Tab Target", start: "2026-12-01", end: "2027-01-31", count: 8, baseline: 0, baselineThrough: "2026-11-30" }] });

  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error, Boolean,
    window: { RWCoachUnifiedTools: U, RWReadiness: R, RWWorkoutTargets: WT, RWEventPrep: { EVENTS: { "strength-milestone": { label: "Strength milestone" } } } },
    RWCoachActions: CA,
    RWDB: {
      get: async (_s, k) => JSON.parse(JSON.stringify(kv.get(k) ?? null)),
      compareAndPutWorkoutTargets: async () => !conflictTarget,
    },
    S: state,
    SESS: [{ programId: "p1", wk: 2, start: Date.parse("2026-11-14T12:00:00Z") }],
    ACTIVE: null,
    CHAT: [],
    workoutTargets: { version: 1, targets: [] },
    prog: () => ({ id: "p1", name: "Strength 12", weeksTotal: 12 }),
    curWeek: () => 8,
    programWeekAt: () => 2,
    trainingDate: () => new Date("2026-12-27T12:00:00Z"),
    mondayOf: d => { const m = new Date(d); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; },
    ymd: (d = new Date("2026-12-27T12:00:00Z")) => d.toISOString().slice(0, 10),
    missedThisWeek: () => [{ key: "p1:1", wk: 1, d: { dow: 3, name: "Upper B" } }],
    coachMissedWorkout: async () => {},
    startDay: async () => ({ openCheckIn: true }),
    coachKnownExercises: () => [{ id: "bp", n: "Barbell bench press" }],
    saveState: async () => {
      if (throwSave) throw new Error("QuotaExceededError");
      kv.set("state", JSON.parse(JSON.stringify(ctx.S)));
    },
    offerCoachChange: async (_q, _p, apply) => { pendingApply = apply; pendingObj = { id: `chg-${Math.random()}` }; },
    render: () => {},
    pushWatchSummary: () => {},
    lastWatchSummary: "",
    pendingCoachChange: () => pendingObj,
    coachChangeQuestion: null,
  });
  vm.runInContext(execSlice + "\n" + undoSlice + "\nthis.COACH_UNDO = COACH_UNDO;", ctx);

  // 1. recovery_status prefers today's qualitative pain report over yesterday's stale check-in
  const recSt = await ctx.coachExecuteUnifiedTool("body", { action: "recovery_status" });
  assert.equal(recSt.ok, true);
  assert.equal(recSt.data.recommendation.action, "recovery_day");

  // 2. recovery_checkin rolls back S.recoveryCheckIn when saveState(true) rejects
  await ctx.coachExecuteUnifiedTool("body", { action: "recovery_checkin", fatigue: 5, sleepHours: 4 });
  throwSave = true;
  const recReject = await pendingApply();
  assert.equal(recReject.ok, false);
  assert.equal(ctx.S.recoveryCheckIn.fatigue, 1);
  throwSave = false;

  // 3. missed skip merges with existing Monday dismissal [1] -> [1, 3]
  const skipRes = await ctx.coachExecuteUnifiedTool("schedule", { action: "missed", choice: "skip" });
  assert.equal(skipRes.ok, true);
  assert.deepEqual(Array.from(ctx.S.missedDismissed["p1:1"]), [1, 3]);

  // 4. missed start with readinessCheckIn enabled returns screenOwned pending instead of false failure
  const startPending = await ctx.coachExecuteUnifiedTool("schedule", { action: "missed", choice: "today" });
  assert.equal(startPending.ok, true);
  assert.equal(startPending.pending, true);
  assert.equal(startPending.screenOwned, true);

  // 5. resume_program without explicit week rebases startDate from pause context (away > 14d -> week 1) & verifies readback
  await ctx.coachExecuteUnifiedTool("schedule", { action: "resume_program" });
  const resumed = await pendingApply();
  assert.equal(resumed.ok, true);
  assert.equal(ctx.S.pause, null);
  assert.equal(ctx.S.startDate, "2026-12-21");

  // 6. eventGoal rejects mismatched targetLb in storage & rolls back on saveState rejection
  await ctx.coachExecuteUnifiedTool("profile", {
    eventGoal: { event: "strength-milestone", date: "2027-06-01", lift: "Barbell bench press", targetWeight: 275, targetUnit: "lb" },
  });
  throwSave = true;
  const egReject = await pendingApply();
  assert.equal(egReject.ok, false);
  assert.equal(ctx.S.eventGoal.targetLb, 225);
  throwSave = false;

  // 7. workoutTarget refreshes cached workoutTargets after a compareAndPut conflict
  conflictTarget = true;
  const wtOffer = await ctx.coachExecuteUnifiedTool("profile", {
    workoutTarget: { action: "add", name: "Winter Push", end: "2027-02-28", count: 12 },
  });
  assert.equal(wtOffer.ok, true);
  assert.equal(wtOffer.pending, true);
  const wtConflict = await pendingApply();
  assert.equal(wtConflict.ok, false);
  assert.equal(ctx.workoutTargets.targets.length, 1);
  // 8. skip_exercise refuses already-completed named exercise so it stays in progression history
  ctx.ACTIVE = {
    id: "w-done-check",
    exercises: [
      { uid: "e1", name: "Barbell bench press", sets: [{ id: "s1", done: true, w: "185", r: "8" }] },
      { uid: "e2", name: "Cable fly", sets: [{ id: "s2", done: false }] },
    ],
  };
  const skipDone = await ctx.coachExecuteUnifiedTool("workout", { action: "skip_exercise", exercise: "Barbell bench press" });
  assert.equal(skipDone.ok, false);
  assert.equal(skipDone.saved, false);
  assert.match(skipDone.text, /already completed/i);
  assert.equal(ctx.ACTIVE.exercises[0].skipped, undefined);
});
