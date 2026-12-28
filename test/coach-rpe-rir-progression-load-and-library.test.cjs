const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

const root = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
const P = require("../public/progression.js");
const TL = require("../public/training-load.js");
const U = require("../public/coach-unified-tools.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("RWProgression nextTime and suggest respect logged RIR as equivalent RPE (blocking RIR 0 failure jumps and allowing RIR 3+ double progression)", () => {
  const makeLift = (reps, w, extraSet = {}) => ({
    name: "Barbell bench press",
    kind: "strength",
    target: { sets: reps.length, reps: "8-10" },
    sets: reps.map(r => ({ t: "n", done: true, r: String(r), w: String(w), u: "lb", ...extraSet })),
  });

  // RIR 0 (to failure) must HOLD — never recommend adding weight!
  const failHold = P.nextTime(makeLift([10, 10, 10], 185, { rir: "0" }));
  assert.equal(failHold.direction, "hold");

  // RIR 1 (RPE 9) must HOLD
  const rir1Hold = P.nextTime(makeLift([10, 10, 10], 185, { rir: "1" }));
  assert.equal(rir1Hold.direction, "hold");

  // RIR 2 (RPE 8) earns progression step
  const rir2Up = P.nextTime(makeLift([10, 10, 10], 185, { rir: "2" }));
  assert.equal(rir2Up.direction, "up");
  assert.equal(rir2Up.next, 190);

  // suggest() accepts RIR >= 3 (equiv RPE <= 7) while still blocking camera-only sets with neither rpe nor rir
  const DAY = 86400000, NOW = Date.UTC(2026, 11, 20, 12);
  const rirSet = (rir) => ({ t: "n", w: "135", u: "lb", r: "8", rir: String(rir), done: true });
  const sess = (daysAgo, sets) => ({ id: `s${daysAgo}`, start: NOW - daysAgo * DAY, programId: "p", exercises: [{ exId: "bench", kind: "strength", sets }] });
  const rirOk = P.suggest([sess(2, [rirSet(3), rirSet(3), rirSet(3)]), sess(5, [rirSet(3), rirSet(3), rirSet(3)])], "bench", { sets: 3, reps: "6-8" }, "p", NOW);
  assert.ok(rirOk && rirOk[0].weight === 135);
  const rirTooHard = P.suggest([sess(2, [rirSet(1), rirSet(1), rirSet(1)]), sess(5, [rirSet(3), rirSet(3), rirSet(3)])], "bench", { sets: 3, reps: "6-8" }, "p", NOW);
  assert.equal(rirTooHard, null);
});

test("RWTrainingLoad hardSetsOf counts RPE 10 failure sets when RIR is omitted", () => {
  const s = {
    exercises: [{
      kind: "strength",
      sets: [
        { t: "n", done: true, w: "185", r: "5", rpe: "10" },
        { t: "n", done: true, w: "185", r: "5", rpe: "8" },
        { t: "n", done: true, w: "185", r: "5", rpe: "10" },
      ],
    }],
  };
  const h = TL.hardSetsOf(s);
  assert.equal(h.n, 3);
  assert.equal(h.rirKnown, 3);
  assert.equal(h.nearFailure, 2);

  const NOW = Date.UTC(2026, 11, 20, 12), DAY = 86400000;
  const load = TL.trainingLoad([
    { id: "a", start: NOW - DAY, exercises: s.exercises },
    { id: "b", start: NOW - 2 * DAY, exercises: s.exercises },
  ], { now: NOW });
  assert.ok(load.failureShare >= 0.6);
  assert.equal(load.status, "watch");
});

test("beyondrep_workout list_library and start_library validate, disambiguate, start standalone workouts, and sync Watch", async () => {
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "list_library" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "list_library", reason: "hotel" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "start_library" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "start_library", reason: "Hotel Express" }).ok, true);

  let watchPushes = 0;
  const workouts = [
    { id: "hotel-1", name: "Hotel Express", category: "home", equipment: "bw", est: 20 },
    { id: "chest-1", name: "Chest Day", category: "upper", equipment: "db", est: 35 },
    { id: "chest-2", name: "Chest & Triceps", category: "upper", equipment: "bb", est: 45 },
  ];
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U, RWWorkoutLibrary: { listWorkouts: () => workouts } },
    S: { settings: { customWorkouts: [] } },
    ACTIVE: null,
    lastWatchSummary: "stale",
    pushWatchSummary: () => { watchPushes++; },
    startStandaloneWorkout: async (tpl) => {
      ctx.ACTIVE = { id: "act_1", name: tpl.name, sourceWorkoutId: tpl.id, standalone: true };
      return true;
    },
    render: () => {},
  });
  vm.runInContext(sliceBetween(appSrc, "async function coachExecuteUnifiedTool(", "const COACH_READS"), ctx);

  const listed = await ctx.coachExecuteUnifiedTool("workout", { action: "list_library", reason: "hotel" });
  assert.equal(listed.ok, true);
  assert.match(listed.text, /Hotel Express/);

  // Ambiguous partial match refuses cleanly without starting
  const ambig = await ctx.coachExecuteUnifiedTool("workout", { action: "start_library", reason: "chest" });
  assert.equal(ambig.ok, false);
  assert.equal(ctx.ACTIVE, null);

  // Exact match starts standalone workout and syncs Watch
  const started = await ctx.coachExecuteUnifiedTool("workout", { action: "start_library", reason: "Hotel Express" });
  assert.equal(started.ok, true);
  assert.equal(started.saved, true);
  assert.equal(ctx.ACTIVE.sourceWorkoutId, "hotel-1");
  assert.equal(watchPushes, 1);

  // Cannot start another library workout while ACTIVE is running
  const blocked = await ctx.coachExecuteUnifiedTool("workout", { action: "start_library", reason: "Chest Day" });
  assert.equal(blocked.ok, false);
});
