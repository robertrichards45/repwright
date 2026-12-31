"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const N = require("../public/nutrition-core.js");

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
  const undoSrc = extractBalanced(appJs, "const COACH_UNDO = {", "{");
  const ctxSrc = extractBalanced(appJs, "function coachWorkoutContext(p)", ") {");
  const S = opts.S || { settings: { units: "lb", nutritionOn: true }, activeProgramId: "prog_active", exSetup: {} };
  const PROGS = opts.PROGS || {
    prog_active: { id: "prog_active", name: "Active Strength", weeksTotal: 8, blocks: [] },
    prog_old: { id: "prog_old", name: "Old Cut Plan", weeksTotal: 6, blocks: [] },
  };
  const kv = {
    state: JSON.parse(JSON.stringify(S)),
    foodFavorites: opts.foodFavorites ? JSON.parse(JSON.stringify(opts.foodFavorites)) : [],
  };
  const progsStore = new Map(Object.entries(PROGS).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
  const offers = [];
  let watchPushes = 0;

  const ctx = {
    window: { RWCoachUnifiedTools: U, RWNutrition: N },
    RWGuided: { equipmentLoadLimit: () => null },
    S,
    PROGS,
    SESS: [],
    ACTIVE: opts.ACTIVE || null,
    FAVS: kv.foodFavorites,
    CHAT: [],
    offers,
    uid: () => `id_${Math.random().toString(36).slice(2, 8)}`,
    render: () => {},
    lastWatchSummary: "stale",
    pushWatchSummary: () => { watchPushes++; },
    setupLine: id => (S.exSetup?.[id]?.seat ? `Seat/position ${S.exSetup[id].seat}` : ""),
    coachReportedWarning: () => false,
    coachProjectedTarget: t => t,
    coachProjectedFeedback: () => undefined,
    cardioDistance: () => undefined,
    nextOpenSet: () => (ctx.ACTIVE?.exercises?.[0] ? { e: ctx.ACTIVE.exercises[0], ei: 0, si: 0 } : null),
    trainingDay: () => "2026-12-31",
    nextPlanned: () => null,
    prog: () => PROGS.prog_active,
    coachMissedWorkout: async () => {},
    missedThisWeek: () => (opts.missedThisWeek || []),
    startDay: opts.startDay || undefined,
    ymd: () => "2026-12-31",
    pendingCoachChange: () => (offers.length ? offers[offers.length - 1] : null),
    offerCoachChange: async (_q, card, applyFn) => { offers.push({ card, applyFn }); },
    saveState: async () => { kv.state = JSON.parse(JSON.stringify(S)); },
    RWDB: {
      get: async (store, key) => {
        if (store === "kv") return JSON.parse(JSON.stringify(kv[key] ?? null));
        if (store === "programs") return progsStore.has(key) ? JSON.parse(JSON.stringify(progsStore.get(key))) : null;
        return null;
      },
      put: async (store, key, val) => {
        if (opts.failPut) throw new Error("storage full");
        if (store === "kv") kv[key] = JSON.parse(JSON.stringify(val));
        if (store === "programs") progsStore.set(key, JSON.parse(JSON.stringify(val)));
      },
      del: async (store, key) => {
        if (opts.failDel) throw new Error("del failed");
        if (store === "programs") progsStore.delete(key);
      },
      compareAndPutProgram: async (id, expected, next) => {
        if (opts.failPut) throw new Error("storage full");
        if (!progsStore.has(id) || JSON.stringify(progsStore.get(id)) !== expected) return false;
        progsStore.set(id, JSON.parse(JSON.stringify(next)));
        return true;
      },
      updateFoodFavorites: async changeFn => {
        const cur = JSON.parse(JSON.stringify(kv.foodFavorites ?? null));
        const next = changeFn(cur);
        kv.foodFavorites = JSON.parse(JSON.stringify(next));
        return next;
      },
    },
    Date, Math, JSON, Object, Array, Number, String, Boolean, Set, Map, Promise,
  };
  vm.runInNewContext(`${execSrc}\n${undoSrc}\n${ctxSrc}\nthis._exec = coachExecuteUnifiedTool;\nthis._undo = COACH_UNDO;\nthis._ctx = coachWorkoutContext;`, ctx);
  return {
    exec: ctx._exec,
    undo: ctx._undo,
    workoutContext: ctx._ctx,
    ctx,
    S,
    PROGS,
    kv,
    progsStore,
    offers,
    get watchPushes() { return watchPushes; },
  };
}

test("beyondrep_nutrition favorites prepend at 30-item cap, merge atomically against concurrent edits, and disambiguate partial matches", async () => {
  // 1. Pre-fill 30 favorites so an appending bug would drop #31 and fail readback
  const thirty = Array.from({ length: 30 }, (_, i) => ({ id: `f_${i}`, name: `Meal ${i + 1}`, cal: 300 + i, protein: 25, carbs: 30, fat: 8 }));
  const sb = buildSandbox({ foodFavorites: thirty });

  const addRes = await sb.exec("beyondrep_nutrition", {
    action: "add_favorite",
    foodName: "Greek Yogurt Bowl",
    calories: 240,
    protein: 24,
    carbs: 22,
    fat: 5,
  });
  assert.equal(addRes.ok, true);
  assert.equal(addRes.saved, true);
  assert.equal(sb.kv.foodFavorites.length, 30);
  assert.equal(sb.kv.foodFavorites[0].name, "Greek Yogurt Bowl", "New favorite must prepend so 30-cap keeps it");

  // 2. Concurrent addition from another window is preserved inside updateFoodFavorites transaction
  const sb2 = buildSandbox({
    foodFavorites: [
      { id: "c1", name: "Chicken Breast", cal: 220, protein: 42, carbs: 0, fat: 5 },
      { id: "c2", name: "Chicken Salad", cal: 380, protein: 34, carbs: 14, fat: 18 },
    ],
  });
  // Partial query matching both asks for disambiguation instead of deleting the first
  const amb = await sb2.exec("beyondrep_nutrition", { action: "remove_favorite", foodName: "chicken" });
  assert.equal(amb.ok, false);
  assert.equal(amb.needsInput, true);
  assert.equal(sb2.kv.foodFavorites.length, 2);

  // Exact removal preserves an item added concurrently by another window inside updateFoodFavorites
  const origUpdate = sb2.ctx.RWDB.updateFoodFavorites;
  sb2.ctx.RWDB.updateFoodFavorites = async fn => {
    sb2.kv.foodFavorites.unshift({ id: "other_tab", name: "Oatmeal", cal: 180, protein: 6, carbs: 32, fat: 3 });
    return origUpdate(fn);
  };
  const rem = await sb2.exec("beyondrep_nutrition", { action: "remove_favorite", foodName: "Chicken Breast" });
  assert.equal(rem.ok, true);
  assert.equal(rem.saved, true);
  assert.ok(sb2.kv.foodFavorites.some(f => f.name === "Oatmeal"), "Concurrent favorite from another window must be preserved");
  assert.ok(!sb2.kv.foodFavorites.some(f => f.name === "Chicken Breast"));
});

test("delete_program rechecks active program & staleness at apply, supports COACH_UNDO.deleteProgram, and rename_program catches storage error", async () => {
  const sb = buildSandbox();

  // 1. Delete review prepared while prog_old is inactive, then prog_old becomes active before confirm -> refused!
  await sb.exec("beyondrep_workout", { action: "delete_program", programName: "Old Cut Plan" });
  const offer1 = sb.offers[0];
  sb.S.activeProgramId = "prog_old";
  sb.kv.state.activeProgramId = "prog_old";
  const becameActiveRes = await offer1.applyFn();
  assert.equal(becameActiveRes.ok, false);
  assert.match(becameActiveRes.message, /active program/i);
  assert.ok(sb.progsStore.has("prog_old"));

  // Switch back and prepare clean delete -> apply -> Undo restores full program!
  sb.S.activeProgramId = "prog_active";
  sb.kv.state.activeProgramId = "prog_active";
  await sb.exec("beyondrep_workout", { action: "delete_program", programName: "Old Cut Plan" });
  const offer2 = sb.offers[1];
  const delRes = await offer2.applyFn();
  assert.equal(delRes.ok, true);
  assert.equal(delRes.undo?.type, "deleteProgram");
  assert.equal(sb.progsStore.has("prog_old"), false);
  assert.equal(sb.PROGS.prog_old, undefined);

  const undoRes = await sb.undo.deleteProgram(delRes.undo);
  assert.equal(undoRes.ok, true);
  assert.equal(sb.progsStore.has("prog_old"), true);
  assert.equal(sb.PROGS.prog_old?.name, "Old Cut Plan");

  // 2. rename_program catches storage rejection cleanly instead of throwing
  const failSb = buildSandbox({ failPut: true });
  const renRes = await failSb.exec("beyondrep_workout", { action: "rename_program", programName: "Old Cut Plan", newName: "Renamed Plan" });
  assert.equal(renRes.ok, false);
  assert.equal(renRes.saved, false);
});

test("coachWorkoutContext surfaces saved machine setup for active exercises and omits setup when unset", () => {
  const sb = buildSandbox({
    S: { settings: { units: "lb" }, exSetup: { leg_press: { seat: "4" } } },
    ACTIVE: {
      id: "w1",
      name: "Lower A",
      exercises: [
        { uid: "e1", exId: "leg_press", name: "Leg Press", kind: "strength", sets: [{ done: false, w: "270", u: "lb", r: "10" }] },
        { uid: "e2", exId: "back_squat", name: "Back Squat", kind: "strength", sets: [{ done: false, w: "225", u: "lb", r: "5" }] },
      ],
    },
  });
  const txt = sb.workoutContext(null);
  assert.match(txt, /"setup":"Seat\/position 4"/);
  assert.doesNotMatch(txt, /"Back Squat"[^}]*"setup":/);
});

test("beyondrep_batch halts dependent steps and returns them in unfinished when an earlier step is screenOwned pending (Codex P2)", async () => {
  const sb = buildSandbox({
    S: { settings: { units: "lb", readinessCheckIn: true }, activeProgramId: "prog_active", exSetup: {} },
    missedThisWeek: [{ wk: 1, key: "2026-12-28", d: { dow: 1, name: "Upper A" } }],
    startDay: async () => true, // opens readiness check-in without creating kv.active yet
  });
  const res = await sb.exec("beyondrep_batch", {
    calls: [
      { tool: "schedule", action: "missed", choice: "today" },
      { tool: "set", action: "log", reps: 8, weight: 135, unit: "lb" },
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.pending, true);
  assert.equal(res.partial, true);
  assert.equal(res.results[0].screenOwned, true);
  assert.equal(res.results[1].skipped, true, "Dependent set log must wait for on-screen readiness check-in");
  assert.equal(res.unfinished?.length, 1);
  assert.equal(res.unfinished[0].tool, "set");
});
