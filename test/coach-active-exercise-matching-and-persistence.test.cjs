"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const CA = require("../public/coach-actions.js");

function extractBalanced(src, startMarker, openMarker = "{", openCh = "{", closeCh = "}") {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `missing start marker: ${startMarker}`);
  const openPos = src.indexOf(openMarker, start);
  assert.ok(openPos >= 0, `missing opening ${openMarker} after ${startMarker}`);
  const openIdx = src.indexOf(openCh, openPos);
  assert.ok(openIdx >= 0, `missing opening ${openCh} after ${startMarker}`);
  let depth = 0, inStr = null, escaped = false, inLineComment = false, inBlockComment = false;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i], next = src[i + 1];
    if (inLineComment) { if (ch === "\n") inLineComment = false; continue; }
    if (inBlockComment) { if (ch === "*" && next === "/") { inBlockComment = false; i++; } continue; }
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "/" && next === "/") { inLineComment = true; i++; continue; }
    if (ch === "/" && next === "*") { inBlockComment = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { inStr = ch; continue; }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed block for ${startMarker}`);
}

function buildSandbox(opts = {}) {
  const execSrc = extractBalanced(appJs, "async function coachExecuteUnifiedTool(name, rawArgs = {})", ") {");
  const EX = opts.EX || [
    { id: "romanian-deadlift-barbell", n: "Romanian Deadlift (Barbell)", m: "hamstrings", p: "hinge", e: "bb" },
    { id: "standing-overhead-press-barbell", n: "Standing Overhead Press (Barbell)", m: "shoulders", p: "vpush", e: "bb" },
    { id: "cable-face-pull", n: "Cable Face Pull", m: "rear_delts", p: "pull", e: "cb" },
    { id: "treadmill-run", n: "Treadmill Run", m: "cardio", p: "cardio", e: "tm" },
  ];
  const S = opts.S || {
    settings: { units: "lb", activeGymId: "gym_home" },
    activeProgramId: "prog_1",
    exerciseNames: { "cable-face-pull": "Rear Delt Pulls" },
  };
  const ACTIVE = opts.ACTIVE !== undefined ? opts.ACTIVE : {
    id: "w_active_1",
    name: "Full Body A",
    exercises: [
      {
        uid: "e1",
        exId: "romanian-deadlift-barbell",
        name: "Romanian Deadlift (Barbell)",
        kind: "strength",
        rest: 90,
        sets: [{ id: "s1", w: "185", u: "lb", r: "8", t: "n", done: false }],
      },
      {
        uid: "e2",
        exId: "standing-overhead-press-barbell",
        name: "Standing Overhead Press (Barbell)",
        kind: "strength",
        rest: 90,
        sets: [{ id: "s2", w: "95", u: "lb", r: "8", t: "n", done: false }],
      },
      {
        uid: "e3",
        exId: "cable-face-pull",
        name: "Cable Face Pull",
        kind: "strength",
        rest: 60,
        sets: [{ id: "s3", w: "40", u: "lb", r: "15", t: "n", done: false }],
      },
      {
        uid: "e4",
        exId: "treadmill-run",
        name: "Treadmill Run",
        kind: "cardio",
        sets: [{ id: "s4", min: "", dist: "", hr: "", t: "n", done: false }],
      },
    ],
  };
  const kv = {
    state: JSON.parse(JSON.stringify(S)),
    active: ACTIVE ? JSON.parse(JSON.stringify(ACTIVE)) : null,
    gymProfiles: [
      { id: "gym_home", name: "Home Gym", equipment: ["bb", "db"] },
      { id: "gym_work", name: "Work Gym", equipment: ["bb", "db", "cb"] },
    ],
  };
  let compareAndPutActiveCalls = 0;
  let watchPushes = 0;

  const ctx = {
    window: { RWCoachUnifiedTools: U },
    RWCoachActions: CA,
    RW: { EQUIP: { bb: "Barbell", db: "Dumbbells", cb: "Cable", tm: "Treadmill" } },
    RWNamedGyms: {
      normalize: raw => (Array.isArray(raw) ? raw : []),
    },
    S,
    ACTIVE,
    EX,
    PROGS: {
      prog_1: { id: "prog_1", name: "Strength Base" },
      prog_2: { id: "prog_2", name: "Hypertrophy Block" },
    },
    CHAT: [],
    coachKnownExercises: () => EX.filter(x => !x.custom),
    coachSwapLibrary: () => [...EX.filter(x => !x.custom), ...EX.filter(x => x.custom)],
    exOf: id => EX.find(x => x.id === id) || { id, n: id },
    activateSavedProgramId: id => { S.activeProgramId = id; },
    guidedWorkoutKey: w => JSON.stringify(w),
    nextOpenSet: () => {
      if (!ctx.ACTIVE) return null;
      for (let ei = 0; ei < ctx.ACTIVE.exercises.length; ei++) {
        const e = ctx.ACTIVE.exercises[ei];
        if (e.skipped) continue;
        const si = (e.sets || []).findIndex(z => !z.done);
        if (si >= 0) return { e, ei, si };
      }
      return null;
    },
    uid: () => `u_${Math.random().toString(36).slice(2, 8)}`,
    render: () => {},
    lastWatchSummary: "stale",
    pushWatchSummary: () => { watchPushes++; },
    saveState: async () => {
      if (opts.failSaveState) throw new Error("quota exceeded");
      kv.state = JSON.parse(JSON.stringify(S));
    },
    saveActive: async () => {
      if (opts.failSaveActive) throw new Error("disk error");
      kv.active = JSON.parse(JSON.stringify(ctx.ACTIVE));
    },
    RWDB: {
      get: async (_store, key) => JSON.parse(JSON.stringify(kv[key] ?? null)),
      compareAndPutActive: async (expected, draft) => {
        compareAndPutActiveCalls++;
        if (opts.rejectCompareAndPutActive) return false;
        if (JSON.stringify(kv.active) !== expected) return false;
        if (!opts.corruptCardioReadback) {
          kv.active = JSON.parse(JSON.stringify(draft));
        } else {
          const broken = JSON.parse(JSON.stringify(draft));
          const cardio = broken.exercises.find(e => e.uid === "e4");
          if (cardio?.sets?.[0]) { cardio.sets[0].min = ""; cardio.sets[0].dist = ""; }
          kv.active = broken;
        }
        return true;
      },
    },
    Date, Math, JSON, Object, Array, Number, String, Boolean, Set, Map, Promise,
  };
  vm.runInNewContext(`${execSrc}\nthis._exec = coachExecuteUnifiedTool;`, ctx);
  return {
    exec: ctx._exec,
    ctx,
    S,
    kv,
    get compareAndPutActiveCalls() { return compareAndPutActiveCalls; },
    get watchPushes() { return watchPushes; },
  };
}

test("Active workout tools (set, add_set, set_exercise_rest, skip_exercise) resolve aliases (RDL/OHP) and custom display names", async () => {
  const sb = buildSandbox();

  // 1. Log a set via alias "RDL"
  const logRdl = await sb.exec("beyondrep_set", { action: "log", exercise: "RDL", reps: 8, weight: 185, unit: "lb" });
  assert.equal(logRdl.ok, true);
  assert.equal(logRdl.saved, true);
  assert.equal(sb.kv.active.exercises[0].sets[0].done, true);

  // 2. Add a set via alias "OHP"
  const addOhp = await sb.exec("beyondrep_workout", { action: "add_set", exercise: "OHP" });
  assert.equal(addOhp.ok, true);
  assert.equal(addOhp.saved, true);
  assert.equal(sb.kv.active.exercises[1].sets.length, 2);

  // 3. Set exercise rest via athlete's custom display name ("Rear Delt Pulls" -> Cable Face Pull)
  const restCustomName = await sb.exec("beyondrep_workout", { action: "set_exercise_rest", exercise: "Rear Delt Pulls", restSeconds: 75 });
  assert.equal(restCustomName.ok, true);
  assert.equal(restCustomName.saved, true);
  assert.equal(sb.kv.active.exercises[2].rest, 75);

  // 4. Skip exercise via custom display name ("Rear Delt Pulls")
  const skipCustomName = await sb.exec("beyondrep_workout", { action: "skip_exercise", exercise: "Rear Delt Pulls", reason: "busy" });
  assert.equal(skipCustomName.ok, true);
  assert.equal(skipCustomName.saved, true);
  assert.equal(sb.kv.active.exercises[2].skipped, "busy");

  // 5. Attempting to skip already-completed "RDL" via alias reports already completed cleanly
  const skipDone = await sb.exec("beyondrep_workout", { action: "skip_exercise", exercise: "RDL" });
  assert.equal(skipDone.ok, false);
  assert.match(skipDone.text, /already completed/i);
});

test("beyondrep_set verifies cardio minutes/distance/hr readback and fails closed on mismatch", async () => {
  const okSb = buildSandbox();
  const okCardio = await okSb.exec("beyondrep_set", {
    action: "log",
    exercise: "Treadmill Run",
    minutes: 30,
    distance: 3.1,
    distanceUnit: "mi",
    hr: 148,
  });
  assert.equal(okCardio.ok, true);
  assert.equal(okCardio.saved, true);
  assert.equal(okSb.kv.active.exercises[3].sets[0].min, "30");
  assert.equal(okSb.kv.active.exercises[3].sets[0].dist, "3.1 mi");
  assert.equal(okSb.kv.active.exercises[3].sets[0].hr, "148");

  const corruptSb = buildSandbox({ corruptCardioReadback: true });
  const badCardio = await corruptSb.exec("beyondrep_set", {
    action: "log",
    exercise: "Treadmill Run",
    minutes: 30,
    distance: 3.1,
    distanceUnit: "mi",
  });
  assert.equal(badCardio.ok, false);
  assert.equal(badCardio.saved, false);
  assert.equal(badCardio.reason, "unverified");
});

test("beyondrep_workout pause & resume use atomic compareAndPutActive and never leave ACTIVE.pausedAt dirty on conflict", async () => {
  // Atomic happy path
  const sb = buildSandbox();
  const p = await sb.exec("beyondrep_workout", { action: "pause" });
  assert.equal(p.ok, true);
  assert.equal(p.saved, true);
  assert.ok(sb.compareAndPutActiveCalls >= 1);
  assert.ok(sb.kv.active.pausedAt > 0);
  assert.equal(sb.watchPushes, 1);

  const r = await sb.exec("beyondrep_workout", { action: "resume" });
  assert.equal(r.ok, true);
  assert.equal(r.saved, true);
  assert.equal(sb.kv.active.pausedAt, undefined);
  assert.equal(sb.watchPushes, 2);

  // Conflict path: compareAndPutActive rejects -> ACTIVE.pausedAt remains unchanged
  const conflictSb = buildSandbox({ rejectCompareAndPutActive: true });
  const pFail = await conflictSb.exec("beyondrep_workout", { action: "pause" });
  assert.equal(pFail.ok, false);
  assert.equal(pFail.saved, false);
  assert.equal(conflictSb.ctx.ACTIVE.pausedAt, undefined);
});

test("switch_program and beyondrep_gym switch catch saveState rejection and roll back in-memory state", async () => {
  const sb = buildSandbox({ failSaveState: true });

  const swProg = await sb.exec("beyondrep_workout", { action: "switch_program", reason: "Hypertrophy Block" });
  assert.equal(swProg.ok, false);
  assert.equal(swProg.saved, false);
  assert.equal(sb.S.activeProgramId, "prog_1");

  const swGym = await sb.exec("beyondrep_gym", { action: "switch", gymName: "Work Gym" });
  assert.equal(swGym.ok, false);
  assert.equal(swGym.saved, false);
  assert.equal(sb.S.settings.activeGymId, "gym_home");
});

test("Codex P2 regressions: plural ambiguity preserved, stale retry stays bound to original workout, and concurrent discard is not resurrected", async () => {
  // 1. Pluralized query matching two active exercises ("face pulls" -> Cable Face Pull + Band Face Pull) asks instead of mutating one
  const ambSb = buildSandbox({
    EX: [
      { id: "cable-face-pull", n: "Cable Face Pull", m: "rear_delts", p: "pull", e: "cb" },
      { id: "band-face-pull", n: "Band Face Pull", m: "rear_delts", p: "pull", e: "bd" },
    ],
    ACTIVE: {
      id: "w_amb",
      name: "Upper",
      exercises: [
        { uid: "e1", exId: "cable-face-pull", name: "Cable Face Pull", kind: "strength", sets: [{ id: "s1", done: false }] },
        { uid: "e2", exId: "band-face-pull", name: "Band Face Pull", kind: "strength", sets: [{ id: "s2", done: false }] },
      ],
    },
  });
  const ambRes = await ambSb.exec("beyondrep_workout", { action: "add_set", exercise: "face pulls" });
  assert.equal(ambRes.ok, false);
  assert.equal(ambRes.saved, false);
  assert.match(ambRes.text, /Multiple exercises match/i);
  assert.equal(ambSb.kv.active.exercises[0].sets.length, 1);
  assert.equal(ambSb.kv.active.exercises[1].sets.length, 1);

  // 2. Stale retry refuses to mutate a DIFFERENT workout if another window replaced kv.active
  const repSb = buildSandbox();
  repSb.kv.active = {
    id: "w_replacement_other",
    name: "Other Session",
    exercises: [{ uid: "other_1", exId: "romanian-deadlift-barbell", name: "Other Lift", kind: "strength", sets: [{ id: "os1", done: false }] }],
  };
  const repRes = await repSb.exec("beyondrep_workout", { action: "add_set" });
  assert.equal(repRes.ok, false);
  assert.equal(repRes.saved, false);
  assert.equal(repSb.kv.active.id, "w_replacement_other");
  assert.equal(repSb.kv.active.exercises[0].sets.length, 1, "Replacement workout must NOT be modified by stale retry");

  // 3. Concurrent discard between compareAndPutActive and readback must NOT resurrect discarded ACTIVE in memory
  const discSb = buildSandbox();
  const origGet = discSb.ctx.RWDB.get;
  discSb.ctx.RWDB.get = async (store, key) => {
    if (store === "kv" && key === "active") {
      // Simulate concurrent discardActive clearing ACTIVE and deleting storage right before readback
      discSb.ctx.ACTIVE = null;
      discSb.kv.active = null;
      return null;
    }
    return origGet(store, key);
  };
  const discRes = await discSb.exec("beyondrep_workout", { action: "pause" });
  assert.equal(discRes.ok, false);
  assert.equal(discRes.reason, "unverified");
  assert.equal(discSb.ctx.ACTIVE, null, "Discarded ACTIVE must stay null and not be resurrected");
});

