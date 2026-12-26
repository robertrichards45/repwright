"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const CI = require("../public/coach-intelligence.js");
const U = require("../public/coach-unified-tools.js");
const { createRepairPipeline } = require("../repair-manager.js");

const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");

test("Scenarios D, E, G: Coach remembers earlier back/RDL restriction, handles missed workout, and adapts session to 40 minutes", () => {
  const day = {
    name: "Lower Body Strength",
    items: [
      { exId: "rdl", name: "Romanian deadlift", p: "hinge", sets: 4, reps: "8", rest: 120 },
      { exId: "goblet", name: "Goblet squat", p: "squat", sets: 4, reps: "10", rest: 90 },
      { exId: "curl", name: "Seated leg curl", p: "hinge", sets: 4, reps: "12", rest: 90 },
      { exId: "calf", name: "Standing calf raise", p: "calf", sets: 4, reps: "15", rest: 60 },
      { exId: "abs", name: "Cable crunch", p: "core", sets: 3, reps: "15", rest: 60 },
    ],
  };
  const catalog = [
    { id: "glute-bridge", n: "Glute bridge", p: "hinge", e: "bw" },
    { id: "leg-press", n: "Leg press", p: "squat", e: "mc" },
  ];
  const res = CI.adaptWorkoutForConstraints({
    day,
    availableMinutes: 40,
    limitations: ["back"],
    memoryNotes: [{ category: "restriction", text: "Romanian deadlift aggravates my lower back" }],
    catalog,
    missedWorkouts: [{ day: "Thursday", name: "Upper Push" }],
  });

  assert.equal(res.ok, true);
  assert.equal(res.fitsTimeBudget, true);
  assert.ok(res.estimatedMinutes <= 40, `Expected <= 40 min, got ${res.estimatedMinutes}`);
  assert.ok(res.substitutions.some(s => s.from === "Romanian deadlift" && s.to === "Glute bridge"));
  assert.ok(res.operations.some(op => op.op === "replace" && op.from === "Romanian deadlift" && op.to === "Glute bridge"));
  assert.match(res.explanation, /Upper Push/);
  assert.match(res.explanation, /40 min/);
});

test("Scenario F: Multi-week performance review detects progression readiness, plateaus, fatigue dips, and evaluates prior Coach recommendation outcomes", () => {
  const now = Date.now();
  const DAY = 86400000;
  const sessions = [
    // 21 days ago
    {
      end: now - 21 * DAY,
      exercises: [
        { exId: "ohp", name: "Overhead press", kind: "strength", sets: [{ done: true, w: 115, u: "lb", r: 6, rpe: 8 }] },
      ],
    },
    // 14 days ago
    {
      end: now - 14 * DAY,
      exercises: [
        { exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 185, u: "lb", r: 6, rpe: 8 }, { done: true, w: 185, u: "lb", r: 6, rpe: 8 }] },
        { exId: "squat", name: "Back squat", kind: "strength", sets: [{ done: true, w: 275, u: "lb", r: 5, rpe: 8 }] },
        { exId: "ohp", name: "Overhead press", kind: "strength", sets: [{ done: true, w: 115, u: "lb", r: 6, rpe: 8 }] },
      ],
    },
    // 2 days ago
    {
      end: now - 2 * DAY,
      exercises: [
        { exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 185, u: "lb", r: 8, rpe: 8 }, { done: true, w: 185, u: "lb", r: 8, rpe: 8 }] },
        { exId: "squat", name: "Back squat", kind: "strength", sets: [{ done: true, w: 225, u: "lb", r: 5, rpe: 9.5 }] },
        { exId: "ohp", name: "Overhead press", kind: "strength", sets: [{ done: true, w: 115, u: "lb", r: 6, rpe: 8.5 }] },
      ],
    },
  ];
  const priorRecs = [
    { id: "rec-1", exId: "bench", kind: "increase_load", recommendedLoad: 185, unit: "lb", minReps: 8, at: now - 10 * DAY },
  ];

  const analysis = CI.analyzePerformance({ sessions, units: "lb", plates: [45, 25, 10, 5, 2.5], recommendations: priorRecs, now });
  assert.equal(analysis.hasData, true);
  assert.equal(analysis.consistency.sessionsLast28d, 3);
  const benchProg = analysis.progressionReady.find(x => x.exId === "bench");
  assert.ok(benchProg, "Bench press should be marked ready to progress");
  assert.equal(benchProg.recommendedLoad, 190);
  assert.match(benchProg.explanation, /185 lb × 8/);
  assert.ok(analysis.declining.some(x => x.exId === "squat" && x.recommendedAction === "deload"));
  assert.ok(analysis.plateaus.some(x => x.exId === "ohp" && x.recommendedAction === "break_plateau"));
  assert.equal(analysis.recommendationOutcomes[0].outcome, "effective");
});

test("Scenario H: Complex multi-block cardio planner computes duration budget, Watch HR calibration, and structured operations", () => {
  const plan = CI.planCardioSession({
    blocks: [
      { mode: "steady", machine: "Spin bike", minutes: 10, count: 3 },
      { mode: "intervals", machine: "Spin bike", minutes: 15, workSec: 30, restSec: 60 },
    ],
    maxMinutes: 60,
    watchHrHistory: [142, 148, 151],
    targetDate: "tomorrow",
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.totalMinutes, 45);
  assert.equal(plan.fitsBudget, true);
  assert.equal(plan.overBudgetBy, 0);
  assert.equal(plan.avgRecentHr, 147);
  assert.equal(plan.operations.length, 2);
  assert.equal(plan.operations[0].count, 3);
  assert.equal(plan.operations[0].minutes, 10);
  assert.equal(plan.operations[1].minutes, 15);
  assert.match(plan.summary, /45-minute cardio session/);
});

test("Scenario L: Personalized nutrition analysis identifies verified training-day protein shortfalls without fabricating unlogged days", () => {
  const rev = CI.analyzeNutritionAndRecovery({
    foodByDay: {
      "2026-12-23": [{ name: "Chicken & rice", cal: 1900, protein: 130 }],
      "2026-12-24": [{ name: "Eggs & oats", cal: 2000, protein: 140 }],
      "2026-12-25": [], // unlogged day must NOT pull average down as 0!
    },
    targets: { calories: 2300, protein: 185 },
    sessions: [
      { end: Date.parse("2026-12-23T18:00:00Z") },
      { end: Date.parse("2026-12-24T18:00:00Z") },
    ],
    days: 7,
    todayYmd: "2026-12-25",
  });
  assert.equal(rev.hasData, true);
  assert.equal(rev.loggedDays, 2);
  assert.equal(rev.avgProtein, 135);
  assert.equal(rev.avgTrainProtein, 135);
  assert.ok(rev.recommendations.some(r => /135 g protein/.test(r) && /185 g target/.test(r)));

  const empty = CI.analyzeNutritionAndRecovery({ foodByDay: {}, targets: { protein: 185 } });
  assert.equal(empty.hasData, false);
  assert.match(empty.summary, /no values fabricated/i);
});

test("Scenarios A, C, J, K: Unified tool parity (Typed + Live Voice) exposes beyondrep_coach_analyze and routes defect reports to repair pipeline", async () => {
  assert.ok(U.UNIFIED_REALTIME_TOOLS.some(t => t.name === "beyondrep_coach_analyze"));
  assert.equal(U.validateToolCall("beyondrep_coach_analyze", { mode: "performance_review" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_coach_analyze", { mode: "invalid_mode" }).ok, false);

  // Execute through real coachExecuteUnifiedTool in VM
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U, RWCoachIntelligence: CI },
    RWCoachActions: require("../public/coach-actions.js"),
    S: { settings: { units: "lb", plates: [45, 25, 10, 5, 2.5] }, avoidExercises: [] },
    SESS: [], ACTIVE: null, CHAT: [], FOOD: {}, WATER: null,
    render: () => {}, pendingCoachChange: () => null, setTargets: () => ({ calories: 2400, protein: 180 }), ymd: () => "2026-12-25",
  });
  vm.runInContext(appJs.slice(appJs.indexOf("async function coachExecuteUnifiedTool("), appJs.indexOf("const COACH_READS")), ctx);
  const cardioRes = await ctx.coachExecuteUnifiedTool("coach_analyze", {
    mode: "plan_cardio",
    blocks: [{ mode: "steady", machine: "Spin bike", minutes: 10, count: 3 }, { mode: "intervals", machine: "Spin bike", minutes: 15 }],
    maxMinutes: 60,
  });
  assert.equal(cardioRes.ok, true);
  assert.equal(cardioRes.data.totalMinutes, 45);

  // Scenario J: Software defect routes cleanly into repair-manager without claiming repaired
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-defect-j-"));
  try {
    const pipeline = createRepairPipeline(dir, { github: { configured: false } });
    const rep = await pipeline.submitDeveloperIssue({
      title: "Rest timer did not announce completion",
      description: "Customer reported spoken timer completion cue did not fire after rest ended.",
      category: "voice",
      priority: "high",
    }, { autoDispatch: false });
    assert.equal(rep.ok, true);
    assert.equal(pipeline.summary().jobs[0].state, "investigating");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Scenarios B, C, F, G, I & Decision History: Program manager, recovery-aware weekly planner, cardio progression, weekly PT review, and ineffective-recommendation avoidance", async () => {
  const now = Date.now();
  const DAY = 86400000;

  // B: 6-day program with push-heavy imbalance vs 2.5 days/wk actual attendance
  const program = {
    name: "6-Day PPL",
    blocks: [{
      days: [
        { dow: 1, name: "Push A", items: [{ exId: "bench", name: "Barbell bench press", p: "push", sets: 12 }, { exId: "ohp", name: "Overhead press", p: "push", sets: 8 }] },
        { dow: 2, name: "Pull A", items: [{ exId: "row", name: "Seated row", p: "pull", sets: 8 }] },
        { dow: 3, name: "Legs A", items: [{ exId: "squat", name: "Back squat", p: "squat", sets: 8 }] },
        { dow: 4, name: "Push B", items: [{ exId: "incline", name: "Incline press", p: "push", sets: 6 }] },
        { dow: 5, name: "Pull B", items: [{ exId: "lat", name: "Lat pulldown", p: "pull", sets: 4 }] },
        { dow: 6, name: "Legs B", items: [{ exId: "rdl", name: "Romanian deadlift", p: "hinge", sets: 6 }] },
      ],
    }],
  };
  const sessions = [
    { end: now - 25 * DAY, exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 185, u: "lb", r: 6, rpe: 8 }] }, { exId: "bike", name: "Spin bike", kind: "cardio", sets: [{ done: true, min: 30, hr: 144 }] }] },
    { end: now - 18 * DAY, exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 195, u: "lb", r: 3, rpe: 9.8 }] }, { exId: "bike", name: "Spin bike", kind: "cardio", sets: [{ done: true, min: 30, hr: 146 }] }] },
    { end: now - 10 * DAY, exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 185, u: "lb", r: 8, rpe: 8 }] }, { exId: "bike", name: "Spin bike", kind: "cardio", sets: [{ done: true, min: 35, hr: 142 }] }] },
    { end: now - 3 * DAY, exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 190, u: "lb", r: 8, rpe: 8 }] }, { exId: "bike", name: "Spin bike", kind: "cardio", sets: [{ done: true, min: 40, hr: 140 }] }] },
  ];

  // F: Prior aggressive 195 lb recommendation resulted in 3 reps at RPE 9.8 -> marked ineffective & placed in avoidRepeating
  const recs = [{ id: "rec-bad", exId: "bench", kind: "increase_load", recommendedLoad: 195, unit: "lb", minReps: 6, at: now - 20 * DAY }];
  const progEval = CI.evaluateProgram({ program, sessions, profile: { goals: ["strength"] }, units: "lb", recommendations: recs, now });
  assert.equal(progEval.ok, true);
  assert.ok(progEval.actions.some(a => a.kind === "adjust_frequency"));
  assert.ok(progEval.actions.some(a => a.kind === "balance_volume"));
  assert.equal(progEval.performance.avoidRepeating.length, 1);
  assert.equal(progEval.performance.avoidRepeating[0].recommendedLoad, 195);

  // C: Recovery-aware weekly planner avoids stacking consecutive Lower Body days
  const weekly = CI.planWeeklyRecovery({
    plannedDays: [
      { dow: 1, name: "Upper Push", items: [{ name: "Bench press", p: "push" }] },
      { dow: 3, name: "Lower Body", items: [{ name: "Back squat", p: "squat" }] },
      { dow: 5, name: "Upper Pull", items: [{ name: "Seated row", p: "pull" }] },
    ],
    missedWorkouts: [{ day: "tuesday", name: "Lower Accessory", items: [{ name: "Leg press", p: "squat" }] }],
    fatigueLevel: "normal",
    todayDow: 2,
  });
  assert.equal(weekly.ok, true);
  assert.equal(weekly.strategy, "shift_to_open_rest_day");
  assert.equal(weekly.targetDay, "Saturday"); // Skips Tue/Thu adjacent to Wed Lower Body!
  const tired = CI.planWeeklyRecovery({
    plannedDays: [{ dow: 1, name: "Push", items: [] }],
    missedWorkouts: [{ day: "tuesday", name: "Legs", items: [] }],
    fatigueLevel: "high",
    todayDow: 2,
  });
  assert.equal(tired.strategy, "drop_and_preserve_rhythm");

  // I: Multi-week cardio progression with observed Watch HR
  const cardio = CI.analyzeCardioProgression({ sessions, now });
  assert.equal(cardio.hasData, true);
  assert.equal(cardio.recent14dMinutes, 75);
  assert.equal(cardio.prior14dMinutes, 60);
  assert.equal(cardio.observedAvgHr, 141);
  assert.equal(cardio.hrSource, "observed_watch_or_logged");

  // G: Weekly Personal Trainer Review synthesizes all domains
  const review = CI.generateWeeklyReview({
    program,
    sessions,
    missedWorkouts: [{ day: "Thursday", name: "Push B" }],
    foodByDay: { "2026-12-24": [{ name: "Bowl", cal: 2100, protein: 140 }] },
    targets: { calories: 2400, protein: 185 },
    profile: { goals: ["strength", "endurance"] },
    units: "lb",
    recommendations: recs,
    todayYmd: "2026-12-25",
    now,
  });
  assert.equal(review.ok, true);
  assert.equal(review.completedThisWeek, 1);
  assert.equal(review.missedThisWeek, 1);
  assert.ok(review.nextWeekPriorities.length >= 2);
  assert.match(review.summary, /Weekly PT Review/);

  // Decision History: record & read back through real coachExecuteUnifiedTool
  const S = { settings: { units: "lb" }, coachDecisions: [] };
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U, RWCoachIntelligence: CI },
    RWCoachActions: require("../public/coach-actions.js"),
    S, SESS: sessions, ACTIVE: null, CHAT: [], FOOD: {}, WATER: null,
    saveState: async () => {},
    render: () => {}, pendingCoachChange: () => null, setTargets: () => ({}), ymd: () => "2026-12-25",
  });
  vm.runInContext(appJs.slice(appJs.indexOf("async function coachExecuteUnifiedTool("), appJs.indexOf("const COACH_READS")), ctx);
  const recRes = await ctx.coachExecuteUnifiedTool("coach_analyze", {
    mode: "decision_history",
    decision: { topic: "bench_progression", exId: "bench", kind: "increase_load", recommendation: "Move bench to 195 lb", evidence: "Hit 190x8 @ RPE 8", recommendedLoad: 195, unit: "lb", authorized: true, verified: true },
  });
  assert.equal(recRes.ok, true);
  assert.equal(recRes.saved, true);
  const histRes = await ctx.coachExecuteUnifiedTool("coach_analyze", { mode: "decision_history" });
  assert.equal(histRes.ok, true);
  assert.equal(histRes.data.length, 1);
  assert.match(histRes.text, /bench_progression/);
});
