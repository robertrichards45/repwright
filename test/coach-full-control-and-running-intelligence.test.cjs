"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const U = require("../public/coach-unified-tools.js");
const CI = require("../public/coach-intelligence.js");
const { startCoachCall } = require("../live-coach.js");

function loadUnifiedExecutor(sandbox) {
  const src = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const start = src.indexOf("async function coachExecuteUnifiedTool(name, rawArgs = {})");
  const end = src.indexOf("function coachExtractTools(text){", start);
  assert.ok(start > 0 && end > start, "coachExecuteUnifiedTool not found");
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src.slice(start, end), ctx);
  return ctx;
}

test("beyondrep_workout start directly starts today's scheduled workout with verified persistence and falls back to Train when none scheduled", async () => {
  const store = { active: null };
  let watchPushed = 0;
  const activeObj = { id: "w1", name: "Upper A", exercises: [{ name: "Bench", sets: [{ done: false }] }] };
  const ctx = loadUnifiedExecutor({
    window: { RWCoachUnifiedTools: U },
    ACTIVE: null,
    S: { pause: false },
    PROGS: { p1: { id: "p1", name: "Split" } },
    prog: () => ({ id: "p1", name: "Split" }),
    nextPlanned: () => ({ inDays: 0, wk: 1, day: { name: "Upper A", dow: 2 } }),
    startTodayFromCoach: async (_accepts, opts) => {
      assert.equal(opts.skipCheckIn, true);
      ctx.ACTIVE = activeObj;
      store.active = activeObj;
      return { text: "Started Upper A." };
    },
    RWDB: { get: async (_s, k) => store[k] },
    pushWatchSummary: () => { watchPushed++; },
    lastWatchSummary: "prev",
    render: () => {},
    location: { hash: "#coach" },
    routeName: () => "coach",
  });

  const r = await ctx.coachExecuteUnifiedTool("beyondrep_workout", { action: "start" });
  assert.equal(r.ok, true);
  assert.equal(r.saved, true);
  assert.match(r.text, /Started Upper A/);
  assert.equal(watchPushed, 1);

  // Fallback to #train when no workout is scheduled today
  ctx.ACTIVE = null;
  store.active = null;
  ctx.nextPlanned = () => ({ inDays: 2, wk: 1, day: { name: "Lower A", dow: 4 } });
  const r2 = await ctx.coachExecuteUnifiedTool("beyondrep_workout", { action: "start" });
  assert.equal(r2.ok, true);
  assert.equal(r2.saved, false);
  assert.equal(ctx.location.hash, "#train");
});

test("beyondrep_workout skip_exercise skips a specifically named exercise with readback verification and Watch sync", async () => {
  const active = {
    id: "w2",
    name: "Full Body",
    exercises: [
      { uid: "e1", name: "Barbell bench press", sets: [{ done: false }] },
      { uid: "e2", name: "Dumbbell walking lunge", sets: [{ done: false }] },
      { uid: "e3", name: "Cable face pull", sets: [{ done: false }] },
    ],
  };
  let stored = JSON.parse(JSON.stringify(active));
  let watchPushed = 0;
  const ctx = loadUnifiedExecutor({
    window: { RWCoachUnifiedTools: U },
    ACTIVE: active,
    guidedWorkoutKey: w => JSON.stringify(w),
    nextOpenSet: () => ({ ei: 0, e: active.exercises[0] }),
    RWDB: {
      compareAndPutActive: async (_exp, draft) => { stored = JSON.parse(JSON.stringify(draft)); return true; },
      get: async (_s, k) => k === "active" ? JSON.parse(JSON.stringify(stored)) : null,
    },
    pushWatchSummary: () => { watchPushed++; },
    lastWatchSummary: "old",
    render: () => {},
  });

  const res = await ctx.coachExecuteUnifiedTool("beyondrep_workout", { action: "skip_exercise", exercise: "walking lunge", reason: "knee" });
  assert.equal(res.ok, true);
  assert.equal(res.saved, true);
  assert.match(res.text, /Skipped Dumbbell walking lunge/);
  assert.equal(ctx.ACTIVE.exercises[0].skipped, undefined, "must not skip the current exercise when another was named");
  assert.equal(ctx.ACTIVE.exercises[1].skipped, "knee");
  assert.equal(watchPushed, 1);

  const missing = await ctx.coachExecuteUnifiedTool("beyondrep_workout", { action: "skip_exercise", exercise: "leg press" });
  assert.equal(missing.ok, false);
  assert.equal(missing.saved, false);
});

test("beyondrep_schedule missed honors choice (today / skip) and toDay move routing", async () => {
  const missed = [{ wk: 1, key: "2026-12-21", d: { dow: 2, name: "Lower A" } }];
  let movedReq = null;
  let startedArgs = null;
  let storedActive = null;
  const S = { missedDismissed: {} };
  let storedState = null;

  const ctx = loadUnifiedExecutor({
    window: { RWCoachUnifiedTools: U },
    RWCoachActions: { resolvePlanDay: (_p, day) => ({ dow: day === "sunday" ? 0 : 6 }) },
    DOWL: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    ACTIVE: null,
    S,
    CHAT: [],
    prog: () => ({ id: "p1", name: "Split" }),
    curWeek: () => 1,
    trainingDate: () => new Date(2026, 11, 26, 12, 0, 0),
    missedThisWeek: () => missed,
    coachMissedWorkout: async () => {},
    coachDayMove: async (_q, req) => { movedReq = req; ctx.CHAT.push({ role: "assistant", change: { status: "saved" }, content: "Moved" }); },
    startDay: async (wk, dow) => { startedArgs = [wk, dow]; storedActive = { id: "missed-w1", name: "Lower A" }; },
    saveState: async () => { storedState = JSON.parse(JSON.stringify(S)); },
    RWDB: { get: async (_s, k) => k === "active" ? storedActive : storedState },
    pushWatchSummary: () => {},
    lastWatchSummary: "",
    render: () => {},
  });

  const moveRes = await ctx.coachExecuteUnifiedTool("beyondrep_schedule", { action: "missed", toDay: "sunday" });
  assert.equal(moveRes.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(movedReq)), { from: 2, to: 0, scope: "week" });

  const todayRes = await ctx.coachExecuteUnifiedTool("beyondrep_schedule", { action: "missed", choice: "today" });
  assert.equal(todayRes.ok, true);
  assert.equal(todayRes.saved, true);
  assert.deepEqual(JSON.parse(JSON.stringify(startedArgs)), [1, 2]);

  const skipRes = await ctx.coachExecuteUnifiedTool("beyondrep_schedule", { action: "missed", choice: "skip" });
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.saved, true);
  assert.deepEqual(JSON.parse(JSON.stringify(S.missedDismissed["2026-12-21"])), [2]);
});

test("RWCoachIntelligence surfaces running pace, distance, volume-spike injury risk, and pain watchouts inside performance_review", () => {
  const now = Date.UTC(2026, 11, 27, 12, 0, 0);
  const day = 86400000;
  const sessions = [
    // Prior 14d: 35 min total
    { start: now - 20 * day, end: now - 20 * day + 2100000, exercises: [{ name: "Outdoor run", kind: "cardio", sets: [{ done: true, min: 35, dist: 3.5, distUnit: "mi", hr: 148, rpe: 6 }] }] },
    // Recent 14d: 90 min total (+157% spike) + knee soreness + high RPE
    { start: now - 5 * day, end: now - 5 * day + 2700000, workoutNote: "Right knee felt sore after mile 3", exercises: [{ name: "Outdoor run", kind: "cardio", sets: [{ done: true, min: 45, dist: 5, distUnit: "mi", hr: 168, rpe: 9 }] }] },
    { start: now - 2 * day, end: now - 2 * day + 2700000, exercises: [{ name: "Tempo run", kind: "cardio", sets: [{ done: true, min: 45, dist: 5, distUnit: "mi", hr: 172, rpe: 9 }] }] },
  ];

  const perf = CI.analyzePerformance({ sessions, units: "lb", now });
  assert.equal(perf.hasData, true);
  assert.equal(perf.cardioProgression.hasData, true);
  assert.equal(perf.cardioProgression.totalDistance28d, 13.5);
  assert.equal(perf.cardioProgression.recentSessions.at(-1).pace, "9:00/mi");
  assert.ok(perf.cardioProgression.volumeSpikePct > 100);
  assert.ok(perf.cardioProgression.injuryRiskSignals.length >= 2, `Expected volume-spike and soreness signals: ${JSON.stringify(perf.cardioProgression.injuryRiskSignals)}`);
  assert.match(perf.summary, /Cardio\/Running:/);
  assert.match(perf.summary, /9:00\/mi/);
  assert.match(perf.summary, /Injury\/load watchouts:/);
});

test("coach_analyze weekly_plan uses current program phase block and actual completedDows", async () => {
  const p = {
    id: "p1",
    name: "Phased Split",
    blocks: [
      { name: "Phase 1", weeks: [1, 2], days: [{ dow: 1, name: "P1 Mon", items: [{ exId: "bench", name: "Bench" }] }] },
      { name: "Phase 2", weeks: [3, 4], days: [
        { dow: 1, name: "Upper A", items: [{ exId: "bench", name: "Bench", p: "push" }] },
        { dow: 3, name: "Lower A", items: [{ exId: "squat", name: "Squat", p: "quad" }] },
      ] },
    ],
  };
  const ctx = loadUnifiedExecutor({
    window: { RWCoachUnifiedTools: U, RWCoachIntelligence: CI },
    S: {},
    // Already completed Wednesday (dow 3) and Friday (dow 5) in week 3!
    SESS: [
      { programId: "p1", wk: 3, dow: 3, start: Date.now() - 86400000 },
      { programId: "p1", wk: 3, dow: 5, start: Date.now() - 3600000 },
    ],
    prog: () => p,
    curWeek: () => 3,
    blockFor: (pr, wk) => pr.blocks.find(b => b.weeks.includes(wk)),
    trainingDate: () => new Date(2026, 11, 25, 12, 0, 0), // Friday (dow 5)
    coachWorkoutAwareness: () => ({ summaryForCoach: { outstanding: [{ day: "Monday", name: "Upper A", items: [{ name: "Bench", p: "push" }] }] } }),
  });

  const res = await ctx.coachExecuteUnifiedTool("beyondrep_coach_analyze", { mode: "weekly_plan" });
  assert.equal(res.ok, true);
  assert.equal(res.data.targetDay, "Saturday", "must avoid already-completed Friday and pick open Saturday");
});

test("Live Voice Realtime session advertises full unified tool suite and proactive coaching rule", async () => {
  let capturedSession = null;
  await startCoachCall(
    { name: "openai", key: "test-key" },
    { sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", context: "Bench 3x8", style: "trainer", voice: "auto", unifiedTools: true },
    async (_url, opts) => {
      capturedSession = JSON.parse(opts.body.get("session"));
      return { ok: true, status: 200, text: async () => "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" };
    }
  );
  assert.ok(capturedSession);
  assert.match(capturedSession.instructions, /beyondrep_coach_analyze/);
  assert.match(capturedSession.instructions, /beyondrep_plan_edit/);
  assert.match(capturedSession.instructions, /beyondrep_schedule/);
  assert.match(capturedSession.instructions, /beyondrep_batch/);
  assert.match(capturedSession.instructions, /Proactive coaching rule/i);
  assert.match(capturedSession.instructions, /Never reply with questions alone/i);
});
