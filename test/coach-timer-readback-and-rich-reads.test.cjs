"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const U = require("../public/coach-unified-tools.js");

function loadAppBlock(startMarker, endMarker, sandbox) {
  const src = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker, start);
  assert.ok(start > 0 && end > start, `Block ${startMarker} not found`);
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src.slice(start, end), ctx);
  return ctx;
}

test("beyondrep_timer pauses, reports status, extends, and resumes a timed exercise (phaseTimer) with storage readback", async () => {
  const active = { id: "w-timer", name: "Core", exercises: [] };
  let stored = JSON.parse(JSON.stringify(active));
  const ctx = loadAppBlock("async function coachExecuteUnifiedTool(name, rawArgs = {})", "function coachExtractTools(text){", {
    window: { RWCoachUnifiedTools: U },
    ACTIVE: active,
    restEnd: 0, restFor: "",
    guidedWrite: false, restControlWrite: false, workoutPhaseWrite: false, equipmentTodayWrite: false, finishingWorkout: false, intervalClockWrite: false,
    waitForLocalActiveWrites: async () => {},
    guidedWorkoutKey: w => JSON.stringify(w),
    invalidateRestCompletion: () => {},
    queueOtherWindowRefresh: () => {},
    native: () => {},
    render: () => {},
    RWDB: {
      guardsActiveWriteLease: true,
      compareAndPutActive: async (_exp, draft) => { stored = JSON.parse(JSON.stringify(draft)); return true; },
      get: async (_s, k) => k === "active" ? JSON.parse(JSON.stringify(stored)) : null,
    },
  });

  const started = await ctx.coachExecuteUnifiedTool("beyondrep_timer", { action: "start_timed_exercise", seconds: 60, label: "Plank" });
  assert.equal(started.ok, true);
  assert.equal(started.saved, true);
  assert.ok(ctx.ACTIVE.phaseTimer && ctx.ACTIVE.phaseTimer.end > Date.now());

  const extended = await ctx.coachExecuteUnifiedTool("beyondrep_timer", { action: "extend", seconds: 15 });
  assert.equal(extended.ok, true);
  assert.equal(extended.saved, true);
  assert.match(extended.text, /Plank/);
  assert.equal(ctx.ACTIVE.phaseTimer.durationSec, 75);

  const paused = await ctx.coachExecuteUnifiedTool("beyondrep_timer", { action: "pause" });
  assert.equal(paused.ok, true);
  assert.equal(paused.saved, true);
  assert.ok(ctx.ACTIVE.phaseTimer.pausedMs > 0);
  assert.equal(ctx.ACTIVE.phaseTimer.end, 0);

  const st = await ctx.coachExecuteUnifiedTool("beyondrep_timer", { action: "status" });
  assert.equal(st.ok, true);
  assert.match(st.text, /paused/);

  const resumed = await ctx.coachExecuteUnifiedTool("beyondrep_timer", { action: "resume" });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.saved, true);
  assert.ok(ctx.ACTIVE.phaseTimer.end > Date.now());
  assert.equal(ctx.ACTIVE.phaseTimer.pausedMs, undefined);
});

test("beyondrep_reminders verifies readback and fails closed when storage disagrees", async () => {
  const cur = { settings: { enabled: false, start: "08:00", end: "20:00", mode: "program", days: [1, 3, 5] }, action: null };
  let storageMismatch = false;
  let stored = JSON.parse(JSON.stringify(cur));
  const ctx = loadAppBlock("async function coachExecuteUnifiedTool(name, rawArgs = {})", "function coachExtractTools(text){", {
    window: { RWCoachUnifiedTools: U },
    RWWorkoutReminders: {
      defaults: cur.settings,
      normalize: s => ({ ...s }),
      updateSettings: (_prev, settings) => ({ settings, action: null }),
    },
    workoutReminders: JSON.parse(JSON.stringify(cur)),
    syncNativeWorkoutReminders: () => {},
    render: () => {},
    RWDB: {
      compareAndPutWorkoutReminders: async (_exp, next) => { stored = JSON.parse(JSON.stringify(next)); return true; },
      get: async (_s, k) => k === "workoutReminders" ? (storageMismatch ? cur : stored) : null,
    },
  });

  storageMismatch = true;
  const bad = await ctx.coachExecuteUnifiedTool("beyondrep_reminders", { action: "enable" });
  assert.equal(bad.ok, false);
  assert.equal(bad.saved, false);
  assert.match(bad.text, /I couldn’t confirm the reminder settings saved/);

  storageMismatch = false;
  const good = await ctx.coachExecuteUnifiedTool("beyondrep_reminders", { action: "enable" });
  assert.equal(good.ok, true);
  assert.equal(good.saved, true);
  assert.equal(ctx.workoutReminders.settings.enabled, true);
});

test("COACH_READS exposes all SETTINGS_SCHEMA keys, plan freeDays, nutrition 7-day average + hydration, and history warnings", () => {
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12, 0, 0);
  const parseYmd = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12, 0, 0); };
  const S = {
    voiceStyle: "drill",
    voiceEngine: "cedar",
    settings: {
      units: "lb", restDefault: 90, appearance: "dark", coachIntensity: "high", coachAutonomy: "adaptive",
      nutritionOn: true, plates: [45, 25, 10, 5, 2.5], bar: 45, fastingOn: true, liveActivity: true,
    },
  };
  const FOOD = {
    "2026-12-27": [{ name: "Eggs", cal: 400, protein: 30, carbs: 4, fat: 28 }],
    "2026-12-26": [{ name: "Chicken bowl", cal: 600, protein: 50, carbs: 60, fat: 15 }],
  };
  const SESS = [{
    start: Date.now() - 3600000, end: Date.now(), name: "Run", workoutNote: "Right knee felt sore",
    exercises: [{ name: "Outdoor run", kind: "cardio", feedback: { note: "hard" }, sets: [{ done: true, min: 30, dist: 3, hr: 162 }] }],
  }];
  const ctx = loadAppBlock("const COACH_READS={", "async function coachReadTools(calls){", {
    window: {
      RWCoachUnifiedTools: U,
      RWHydration: { total: () => 1800, targetOf: () => 2500 },
    },
    COACH_SETTING_KEYS: { units: () => true },
    RWDB: { workoutDayStart: () => "04:00" },
    DOWL: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    S, FOOD, WATER: { days: {} }, SESS,
    ymd, addDays, parseYmd,
    curWeek: () => 2,
    prog: () => ({ id: "p1", name: "4-Day", weeksTotal: 8 }),
    coachToolDay: d => d === "today" ? "2026-12-27" : d,
    setTargets: () => ({ calories: 2400, protein: 180 }),
    coachPlannedOn: (_p, d) => d.getDay() === 0 ? null : { day: { name: "Lifting", items: [] } },
    coachWorkoutAwareness: () => ({ summaryForCoach: { outstanding: [] } }),
    coachReportedWarning: ({ note }) => note && note.includes("knee") ? "knee soreness" : null,
    coachProjectedFeedback: f => f?.note || null,
    exOf: () => null,
    RWCoachActions: { matchExercise: () => null },
    coachKnownExercises: () => [],
  });
  const reads = vm.runInContext("COACH_READS", ctx);

  const settings = reads.settings();
  assert.equal(settings.voiceStyle, "drill");
  assert.equal(settings.voiceEngine, "cedar");
  assert.equal(settings.appearance, "dark");
  assert.equal(settings.coachAutonomy, "adaptive");
  assert.equal(settings.fastingOn, true);

  const plan = reads.plan({ days: 7 });
  assert.equal(plan.currentWeek, 2);
  assert.equal(plan.weeksTotal, 8);
  assert.ok(Array.isArray(plan.freeDays) && plan.freeDays.some(s => s.startsWith("Sunday (")));

  const nutr = reads.nutrition({ date: "2026-12-27" });
  assert.equal(nutr.recent7d.loggedDays, 2);
  assert.equal(nutr.recent7d.avgCal, 500);
  assert.equal(nutr.recent7d.avgProtein, 40);
  assert.equal(nutr.hydration.totalMl, 1800);

  const hist = reads.history({ days: 7 });
  assert.equal(hist[0].reportedWarning, "knee soreness");
  assert.equal(hist[0].exercises[0].feedback, "hard");
});

test("beyondrep_read in coachExecuteUnifiedTool allows rich read payloads beyond old 1800-char truncation", async () => {
  const bigPayload = { entries: Array.from({ length: 80 }, (_, i) => ({ day: `2026-12-${String((i % 28) + 1).padStart(2, "0")}`, workout: `Session ${i} Full Body Strength` })) };
  const ctx = loadAppBlock("async function coachExecuteUnifiedTool(name, rawArgs = {})", "function coachExtractTools(text){", {
    window: { RWCoachUnifiedTools: U },
    COACH_READS: { plan: async () => bigPayload },
  });
  const res = await ctx.coachExecuteUnifiedTool("beyondrep_read", { kind: "plan" });
  assert.equal(res.ok, true);
  assert.ok(res.text.length > 2500, `Expected >2500 chars returned instead of old 1800-char truncation, got ${res.text.length}`);
});

test("Live Voice unified tool runner sets pendingToolReview on pending reviews and reports ok/awaitingAnswer to Realtime", () => {
  const liveSrc = fs.readFileSync(path.join(ROOT, "public", "live-coach.js"), "utf8");
  assert.match(liveSrc, /result\?\.pending===true&&data\.name!=="beyondrep_problem_report"&&result\?\.screenOwned!==true\)\{current\.pendingToolReview=true;if\(source\)current\.proposalSource=source;\}/);
  assert.match(liveSrc, /typeof result\.ok === "boolean" \? \{ ?ok: ?result\.ok ?\} : \{\}/);
  assert.match(liveSrc, /awaitingAnswer: ?result\.pending === true \|\| result\.question === true \|\| result\.needsInput === true/);
});
