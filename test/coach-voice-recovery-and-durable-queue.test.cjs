"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
const liveJs = fs.readFileSync(path.join(root, "public/live-coach.js"), "utf8");

test("durable coachToolQueue persists unfinished steps, drops expired queues, and never auto-executes on restart", async () => {
  const start = appJs.indexOf('const COACH_QUEUE_STORAGE_KEY="rw_coach_tool_queue_v1";');
  const end = appJs.indexOf("let coachConfirmInFlight=null;", start);
  assert.ok(start >= 0 && end > start);

  const store = new Map();
  const rwdbKv = new Map();
  const ctx = vm.createContext({
    Date, Math, JSON, Array, String, Number, Promise,
    COACH_ACTION_QUEUE_MAX: 128,
    coachAskingQ: "Add cardio Saturday and change my protein goal",
    coachToolQueue: { rest: [{ tool: "nutrition", action: "set_targets", proteinGoal: 190 }], at: Date.now() },
    RWDB: {
      put: async (_s, k, v) => { rwdbKv.set(k, v); },
      get: async (_s, k) => (rwdbKv.has(k) ? rwdbKv.get(k) : null),
      del: async (_s, k) => { rwdbKv.delete(k); },
    },
    sessionStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: k => store.delete(k),
    },
  });
  vm.runInContext(appJs.slice(start, end), ctx);

  // 1. Persists valid unfinished steps to both sessionStorage and RWDB
  ctx.persistCoachToolQueue();
  const restored = ctx.readInterruptedCoachQueue();
  assert.ok(restored);
  assert.match(restored.opId, /^ctq-/);
  assert.equal(restored.rest.length, 1);
  assert.equal(restored.rest[0].tool, "nutrition");
  assert.match(restored.originQ, /Add cardio Saturday/);

  // 2. Survives full WebView/sessionStorage wipe via RWDB hydration
  store.clear();
  const hydrated = await ctx.hydrateInterruptedCoachQueue();
  assert.ok(hydrated);
  assert.equal(hydrated.opId, restored.opId);
  assert.equal(hydrated.rest[0].tool, "nutrition");

  // 2b. Codex P2 on #1302: after a restart (empty session copy and cache) reading before hydration must not delete the
  // device copy; startup hydration then restores it.
  store.clear();
  vm.runInContext("coachInterruptedQueueCache=null;coachInterruptedQueueHydrated=false;", ctx);
  assert.equal(ctx.readInterruptedCoachQueue(), null);
  assert.ok(rwdbKv.has("rw_coach_tool_queue_v1"), "the device copy survives a read before hydration");
  assert.equal((await ctx.hydrateInterruptedCoachQueue()).opId, restored.opId);
  assert.equal(ctx.readInterruptedCoachQueue().opId, restored.opId);
  assert.match(appJs, /coachChatBooted=true;\n[^\n]*\n\s*try \{ if\(!coachToolQueue\)await hydrateInterruptedCoachQueue\(\); \} catch \{\}/);

  // 3. Expired (>10 min) queue is automatically purged so abandoned work never runs
  const expired = { opId: "ctq-old", originQ: "old", rest: [{ tool: "timer" }], at: Date.now() - 11 * 60 * 1000 };
  store.set("rw_coach_tool_queue_v1", JSON.stringify(expired));
  rwdbKv.set("rw_coach_tool_queue_v1", expired);
  assert.equal(ctx.readInterruptedCoachQueue(), null);
  assert.equal(await ctx.hydrateInterruptedCoachQueue(), null);
  assert.equal(store.has("rw_coach_tool_queue_v1"), false);
  assert.equal(rwdbKv.has("rw_coach_tool_queue_v1"), false);

  // 4. Clearing coachToolQueue removes persisted storage
  ctx.coachToolQueue = null;
  ctx.persistCoachToolQueue();
  assert.equal(store.has("rw_coach_tool_queue_v1"), false);
});

test("Live Voice Coach runChangeTool bounds tool recovery per thing said and tracks unified pendingToolReview", () => {
  // #1231's consecutive/per-turn budgets became the release's single per-utterance budget: at most two corrected
  // tries for one thing the athlete said, then Coach stops and explains. Safety holds, questions for the athlete and
  // unverified saves are never retried.
  assert.match(liveJs, /if\(result\?\.pending===true&&data\.name!=="beyondrep_problem_report"&&result\?\.screenOwned!==true\)\{current\.pendingToolReview=true;/);
  assert.match(liveJs, /if \(current\.retryTurn !== turnKey\) \{ current\.retryTurn = turnKey; current\.retries = 0; \}/);
  assert.match(liveJs, /current\.retries\+\+ < 2/);
  assert.match(liveJs, /result\.refused !== "safety"/);
  assert.match(liveJs, /!result\.needsInput/);
  assert.match(liveJs, /\["unverified","timeout"\]\.includes\(result\.reason\)/);
  assert.match(liveJs, /Stop trying\. Tell them briefly what couldn.t be done and why\./);
});

test("failure injection: beyondrep_set and beyondrep_hydration refuse false success when RWDB readback mismatches requested values", async () => {
  const U = require("../public/coach-unified-tools.js");
  const H = require("../public/hydration.js");
  const diags = [];
  const active = {
    id: "w-1",
    exercises: [{ uid: "e1", name: "Barbell bench press", sets: [{ id: "s1", w: "135", u: "lb", r: "8", done: false }] }],
  };
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U, RWHydration: H },
    RWCoachActions: require("../public/coach-actions.js"),
    S: { settings: { units: "lb" } }, CHAT: [], ACTIVE: active,
    WATER: H.clean({}), uid: () => "w1", trainingDay: () => "2026-12-25", waterMetric: () => true,
    render: () => {}, pendingCoachChange: () => null, guidedWorkoutKey: a => JSON.stringify(a),
    nextOpenSet: () => ({ ei: 0, si: 0, e: active.exercises[0] }),
    coachSetWords: null,
    diagRecord: (code, info) => diags.push({ code, info }),
    changeWater: async change => { ctx.WATER = change(ctx.WATER); },
    RWDB: {
      compareAndPutActive: async () => true,
      get: async (_s, k) => {
        if (k === "active") {
          // Simulate silent value drop: done=true persisted, but wrong weight 135 instead of 185!
          return { id: "w-1", exercises: [{ uid: "e1", name: "Barbell bench press", sets: [{ id: "s1", w: "135", u: "lb", r: "8", done: true }] }] };
        }
        if (k === "hydration") return H.clean({}); // Simulate water write never persisted in IndexedDB!
        return null;
      },
    },
  });
  vm.runInContext(appJs.slice(appJs.indexOf("async function coachExecuteUnifiedTool("), appJs.indexOf("const COACH_READS")), ctx);

  const setRes = await ctx.coachExecuteUnifiedTool("set", { action: "log", weight: 185, reps: 8, unit: "lb" });
  assert.equal(setRes.ok, false);
  assert.equal(setRes.saved, false);
  assert.equal(setRes.reason, "unverified");
  assert.ok(diags.some(d => d.code === "coach.action_unverified" && d.info.op === "set-log"));

  const hydRes = await ctx.coachExecuteUnifiedTool("hydration", { action: "log", amount: 500, unit: "ml" });
  assert.equal(hydRes.ok, false);
  assert.equal(hydRes.saved, false);
  assert.equal(hydRes.reason, "unverified");
});

test("online nutrition/planning parsers are gated behind !cloudCoachUsable() while instant workout controls stay on-device", () => {
  assert.match(appJs, /if\(hit\.action==="schedule_read"&&!cloudCoachUsable\(\)\)return coachScheduleRead\(q,hit\);/);
  assert.match(appJs, /if\(hit\.action==="skip_day"&&!cloudCoachUsable\(\)\)return coachSkipDay\(q,hit\);/);
  assert.match(appJs, /if\(hit\.action==="missed"&&!cloudCoachUsable\(\)\)return coachMissedWorkout\(q\);/);
  assert.match(appJs, /if\(hit\.action==="new_split"&&!cloudCoachUsable\(\)\)return coachAsk/);
  // Coach-first (#1283) puts conditions before this on-device change turn; it still returns once handled.
  assert.match(appJs, /&&await coachChangeTurn\(q,"requests"\)\)return;/);
  assert.match(appJs, /coachToolQueue=null;coachConfirmInFlight=null;[\s\S]{0,200}persistCoachToolQueue\(\);/);
});

test("coachTrainingIntelligenceSnapshot computes verified progression, fatigue dips, and missed workouts without fabricating history", () => {
  const start = appJs.indexOf("function coachTrainingIntelligenceSnapshot(");
  const end = appJs.indexOf("function coachAppSnapshot(", start);
  assert.ok(start >= 0 && end > start);

  const now = Date.now();
  const ctx = vm.createContext({
    Date, Math, Array, Number, Map,
    SESS: [
      {
        end: now - 1 * 864e5,
        exercises: [
          { exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 205, u: "lb", r: 8 }] },
          { exId: "squat", name: "Back squat", kind: "strength", sets: [{ done: true, w: 225, u: "lb", r: 5 }] },
        ],
      },
      {
        end: now - 5 * 864e5,
        exercises: [
          { exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 185, u: "lb", r: 8 }] },
          { exId: "squat", name: "Back squat", kind: "strength", sets: [{ done: true, w: 275, u: "lb", r: 5 }] },
        ],
      },
    ],
    toLb: w => w,
    e1rm: (w, r) => w * (1 + r / 30),
    coachWorkoutAwareness: () => ({ summaryForCoach: { outstanding: [{ day: "Friday" }] } }),
  });
  vm.runInContext(appJs.slice(start, end), ctx);

  const snap = ctx.coachTrainingIntelligenceSnapshot(now);
  assert.match(snap, /2 workouts in last 14 days/);
  assert.match(snap, /trending up: Barbell bench press/);
  assert.match(snap, /recent dip\/fatigue: Back squat/);
  assert.match(snap, /1 missed scheduled workout available to reschedule/);

  ctx.SESS = [];
  ctx.coachWorkoutAwareness = () => ({ summaryForCoach: { outstanding: [] } });
  assert.equal(ctx.coachTrainingIntelligenceSnapshot(now), "");

  // Codex P2 on #1302: 40 lb per dumbbell then 80 lb total is the same work, not a trend; reversed, not a dip.
  const appSrc = appJs;
  vm.runInContext(appSrc.slice(appSrc.indexOf("function recordedLoadBasis("), appSrc.indexOf("const handsFor =")), ctx);
  ctx.defaultLoadBasis = () => "each"; ctx.exOf = id => ({ id }); ctx.S = { loadBasis: {} };
  const db = (daysAgo, w, basis) => ({ end: now - daysAgo * 864e5, exercises: [{ exId: "db", name: "Dumbbell press", kind: "strength", loadBasis: basis, sets: [{ done: true, w, u: "lb", r: 10 }] }] });
  ctx.SESS = [db(1, 80, "total"), db(4, 40, "each")];
  assert.doesNotMatch(ctx.coachTrainingIntelligenceSnapshot(now), /trending up|dip/);
  ctx.SESS = [db(1, 40, "each"), db(4, 80, "total")];
  assert.doesNotMatch(ctx.coachTrainingIntelligenceSnapshot(now), /trending up|dip/);
  // Logged the same way, a real change still counts, even past an incompatible record in between.
  ctx.SESS = [db(1, 50, "each"), db(3, 80, "total"), db(6, 40, "each")];
  assert.match(ctx.coachTrainingIntelligenceSnapshot(now), /trending up: Dumbbell press/);
});
