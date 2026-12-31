"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const dbJs = fs.readFileSync(path.join(ROOT, "public", "db.js"), "utf8");
const capsJs = fs.readFileSync(path.join(ROOT, "public", "coach-capabilities.js"), "utf8");
const capsDoc = fs.readFileSync(path.join(ROOT, "docs", "COACH_CAPABILITIES.md"), "utf8");
const U = require("../public/coach-unified-tools.js");
const CA = require("../public/coach-actions.js");

function extractBalanced(src, startMarker, openMarker = "{", openCh = "{", closeCh = "}") {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `missing start marker: ${startMarker}`);
  const openPos = src.indexOf(openMarker, start);
  assert.ok(openPos >= 0, `missing opening ${openMarker} after ${startMarker}`);
  const openIdx = src.indexOf(openCh, openPos);
  assert.ok(openIdx >= 0, `missing opening ${openCh} after ${startMarker}`);
  let depth = 0;
  let inStr = null;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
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

function buildExecutorSandbox(opts = {}) {
  const execSrc = extractBalanced(appJs, "async function coachExecuteUnifiedTool(name, rawArgs = {})", ") {");
  const undoSrc = extractBalanced(appJs, "const COACH_UNDO = {", "{");
  const S = opts.S || { settings: { units: "lb" }, notes: {}, exSetup: {} };
  const storedRef = { state: JSON.parse(JSON.stringify(S)) };
  let renderCount = 0;
  let watchPushCount = 0;
  let uidSeq = 1;
  const offers = [];
  const CHAT = [];

  const ctx = {
    window: { RWCoachUnifiedTools: U },
    RWCoachActions: CA,
    S,
    CHAT,
    EX: opts.EX || [
      { id: "leg_press", n: "Leg Press", m: "quads", e: "mc" },
      { id: "bench_press", n: "Barbell Bench Press", m: "chest", e: "bb" },
      { id: "cx_belt_squat", n: "Pit Shark Belt Squat", m: "quads", e: "mc", custom: true },
      { id: "ref_press", n: "Reference Press", m: "chest", e: "mc", reference: true },
    ],
    // Match production app.js: coachKnownExercises() excludes custom exercises; coachSwapLibrary() includes them.
    coachKnownExercises: () => ctx.EX.filter(x => !x.custom),
    coachSwapLibrary: () => [...ctx.EX.filter(x => !x.custom), ...ctx.EX.filter(x => x.custom)],
    uid: () => `n_test_${uidSeq++}`,
    render: () => { renderCount++; },
    lastWatchSummary: "stale",
    pushWatchSummary: () => { watchPushCount++; },
    pendingCoachChange: () => (offers.length ? offers[offers.length - 1] : null),
    offerCoachChange: async (_q, card, applyFn) => {
      offers.push({ card, applyFn });
      if (opts.autoApply) {
        const res = await applyFn();
        if (res?.ok) CHAT.push({ role: "assistant", content: res.message, change: { status: "saved", undo: res.undo } });
        else CHAT.push({ role: "assistant", content: res?.message || "Failed" });
      }
    },
    saveState: async () => {
      if (opts.failSave) throw new Error("disk full");
      if (!opts.staleReadback) {
        storedRef.state = JSON.parse(JSON.stringify(S));
      }
    },
    RWDB: {
      get: async (store, key) => {
        if (store === "kv" && key === "state") {
          return opts.nullReadback ? null : JSON.parse(JSON.stringify(storedRef.state));
        }
        return null;
      },
      compareAndPutExerciseSetup: async (exId, expectedJson, nextSetup, fallback) => {
        if (opts.failSave) throw new Error("disk full");
        const norm = x => {
          if (!x || typeof x !== "object") return null;
          const o = { seat: x.seat || "", grip: x.grip || "", attachment: x.attachment || "", note: x.note || "" };
          if (x.step > 0) { o.step = x.step; o.stepUnit = x.stepUnit || "lb"; }
          return Object.values(o).some(Boolean) ? o : null;
        };
        const latest = storedRef.state || fallback;
        const current = norm((latest.exSetup || {})[exId]);
        if (JSON.stringify(current) !== expectedJson) return { saved: false, reason: "stale", current };
        const nextAll = { ...(latest.exSetup || {}) };
        const cleanNext = norm(nextSetup);
        if (cleanNext) nextAll[exId] = cleanNext; else delete nextAll[exId];
        if (!opts.staleReadback) {
          storedRef.state = { ...latest, exSetup: nextAll };
        }
        return { saved: true, exSetup: nextAll, item: cleanNext };
      },
    },
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Set,
    Map,
    Promise,
    console,
  };
  vm.runInNewContext(`${execSrc}\n${undoSrc}\nthis._exec = coachExecuteUnifiedTool;\nthis._undo = COACH_UNDO;`, ctx);
  return {
    exec: ctx._exec,
    undo: ctx._undo,
    S,
    offers,
    storedRef,
    get renderCount() { return renderCount; },
    get watchPushCount() { return watchPushCount; },
    get lastWatchSummary() { return ctx.lastWatchSummary; },
  };
}

test("beyondrep_profile exerciseSetup schema validates get/set/clear and rejects invalid inputs", () => {
  // Exact tool count remains stable (no bloat from adding a separate top-level tool)
  assert.equal(U.UNIFIED_REALTIME_TOOLS.length, 28);

  const g = U.validateToolCall("beyondrep_profile", { exerciseSetup: { action: "get", exercise: "Leg Press" } });
  assert.equal(g.ok, true);
  assert.deepEqual(g.call.exerciseSetup, { action: "get", exercise: "Leg Press" });

  const s = U.validateToolCall("beyondrep_profile", {
    exerciseSetup: { action: "set", exercise: "Leg Press", seat: "4 <pin>", grip: "neutral", attachment: "sled", note: "back pad 2\n", step: 10, stepUnit: "lb" },
  });
  assert.equal(s.ok, true);
  assert.deepEqual(s.call.exerciseSetup, {
    action: "set",
    exercise: "Leg Press",
    seat: "4 pin",
    grip: "neutral",
    attachment: "sled",
    note: "back pad 2",
    step: 10,
    stepUnit: "lb",
  });

  const clrStep = U.validateToolCall("beyondrep_profile", {
    exerciseSetup: { action: "set", exercise: "Leg Press", step: 0 },
  });
  assert.equal(clrStep.ok, true);
  assert.equal(clrStep.call.exerciseSetup.step, 0);

  const clrAll = U.validateToolCall("beyondrep_profile", {
    exerciseSetup: { action: "clear", exercise: "Leg Press" },
  });
  assert.equal(clrAll.ok, true);

  // Reject empty set, out-of-range lb/kg step, boolean step, tiny sub-0.01 step, bad action/unit
  assert.equal(U.validateToolCall("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", step: 55, stepUnit: "lb" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", step: 30, stepUnit: "kg" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", step: true } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", step: 0.001 } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", step: 5, stepUnit: "oz" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { exerciseSetup: { action: "bogus", exercise: "Leg Press" } }).ok, false);
});

test("beyondrep_profile exerciseNote pins Coach notes with valid id/pinned/src, prepends, syncs Watch, and notesSheet handles legacy notes safely", async () => {
  const sb = buildExecutorSandbox({
    S: {
      settings: { units: "lb" },
      notes: { bench_press: [{ id: "existing_1", text: "Existing note", pinned: false, at: 1000, src: "manual" }] },
      exSetup: {},
    },
  });

  const res = await sb.exec("beyondrep_profile", {
    exerciseNote: { action: "add", exercise: "Barbell Bench Press", text: "Retract scapulae" },
  });
  assert.equal(res.ok, true);
  assert.equal(res.saved, true);
  assert.equal(res.verified, true);
  assert.equal(sb.S.notes.bench_press.length, 2);

  const added = sb.S.notes.bench_press[0];
  assert.equal(added.text, "Retract scapulae");
  assert.equal(added.pinned, true);
  assert.equal(added.src, "coach");
  assert.ok(typeof added.id === "string" && added.id.length > 0, "Coach note must have a valid id");
  assert.equal(sb.S.notes.bench_press[1].id, "existing_1", "New note should prepend like manual addNote");
  assert.equal(sb.watchPushCount, 1);
  assert.equal(sb.lastWatchSummary, "");

  // Source check: notesSheet renders "From Coach · ", passes data-idx fallback, and notePin/noteDel guard missing id
  assert.match(appJs, /n\.src === "coach" \? "From Coach · " : ""/);
  assert.match(appJs, /data-act="notePin"[^>]*data-idx="\$\{i\}"/);
  assert.match(appJs, /case "notePin":[\s\S]*if \(!n\) break;/);
});

test("beyondrep_profile exerciseSetup supports get, partial merge set, clear, Undo, stale-review guard, and fail-closed rollback", async () => {
  // 1. Get when empty -> set -> merge -> clear -> Undo round-trip
  const sb = buildExecutorSandbox();
  const emptyGet = await sb.exec("beyondrep_profile", { exerciseSetup: { action: "get", exercise: "Leg Press" } });
  assert.equal(emptyGet.ok, true);
  assert.equal(emptyGet.data, null);

  // Reference-only exercise rejected cleanly
  const refRes = await sb.exec("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Reference Press", seat: "2" } });
  assert.equal(refRes.ok, false);

  // Set initial seat + step
  const set1 = await sb.exec("beyondrep_profile", {
    exerciseSetup: { action: "set", exercise: "Leg Press", seat: "4", step: 10, stepUnit: "lb" },
  });
  assert.equal(set1.ok, true);
  assert.equal(set1.pending, true);
  assert.equal(sb.offers.length, 1);
  const applied1 = await sb.offers[0].applyFn();
  assert.equal(applied1.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(sb.S.exSetup.leg_press)), { seat: "4", grip: "", attachment: "", note: "", step: 10, stepUnit: "lb" });
  assert.equal(sb.watchPushCount, 1);
  assert.equal(applied1.undo.type, "exerciseSetup");

  // Partial update preserves existing seat and step
  const set2 = await sb.exec("beyondrep_profile", {
    exerciseSetup: { action: "set", exercise: "Leg Press", note: "feet high on sled" },
  });
  assert.equal(set2.ok, true);
  const applied2 = await sb.offers[1].applyFn();
  assert.equal(applied2.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(sb.S.exSetup.leg_press)), {
    seat: "4",
    grip: "",
    attachment: "",
    note: "feet high on sled",
    step: 10,
    stepUnit: "lb",
  });

  // Get now returns full setup
  const got = await sb.exec("beyondrep_profile", { exerciseSetup: { action: "get", exercise: "Leg Press" } });
  assert.equal(got.ok, true);
  assert.equal(got.data.seat, "4");
  assert.equal(got.data.note, "feet high on sled");

  // Undo restores previous setup
  const undone = await sb.undo.exerciseSetup(applied2.undo);
  assert.equal(undone.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(sb.S.exSetup.leg_press)), { seat: "4", grip: "", attachment: "", note: "", step: 10, stepUnit: "lb" });

  // Stale review guard: if ANOTHER WINDOW changed persisted setup while in-memory S stayed stale, apply rejects without overwriting
  await sb.exec("beyondrep_profile", { exerciseSetup: { action: "clear", exercise: "Leg Press" } });
  const clearOffer = sb.offers[sb.offers.length - 1];
  sb.storedRef.state.exSetup.leg_press = { seat: "6", grip: "", attachment: "", note: "" };
  const staleRes = await clearOffer.applyFn();
  assert.equal(staleRes.ok, false);
  assert.equal(sb.storedRef.state.exSetup.leg_press.seat, "6");

  // Undo also compares against persisted state (not stale in-memory S) and refuses if another window edited it
  sb.S.exSetup.leg_press = { seat: "4", grip: "", attachment: "", note: "", step: 10, stepUnit: "lb" };
  const staleUndo = await sb.undo.exerciseSetup(applied1.undo);
  assert.equal(staleUndo.ok, false);
  assert.equal(sb.storedRef.state.exSetup.leg_press.seat, "6");

  // Concurrent unrelated setup in another window is preserved on apply and synced into S.exSetup
  sb.storedRef.state.exSetup.bench_press = { seat: "pin 2", grip: "", attachment: "", note: "" };
  await sb.exec("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", grip: "wide" } });
  const mergeOffer = sb.offers[sb.offers.length - 1];
  const mergedApplied = await mergeOffer.applyFn();
  assert.equal(mergedApplied.ok, true);
  assert.equal(sb.storedRef.state.exSetup.leg_press.seat, "6");
  assert.equal(sb.storedRef.state.exSetup.leg_press.grip, "wide");
  assert.equal(sb.storedRef.state.exSetup.bench_press.seat, "pin 2", "Unrelated setup from another window must be preserved");
  assert.equal(sb.S.exSetup.bench_press.seat, "pin 2", "In-memory S.exSetup should sync preserved setups");

  // Custom exercises resolve cleanly for both exerciseSetup and exerciseNote (even though coachKnownExercises excludes custom)
  const customSet = await sb.exec("beyondrep_profile", {
    exerciseSetup: { action: "set", exercise: "Pit Shark Belt Squat", seat: "hole 3", step: 5, stepUnit: "lb" },
  });
  assert.equal(customSet.ok, true);
  const customApplied = await sb.offers[sb.offers.length - 1].applyFn();
  assert.equal(customApplied.ok, true);
  assert.equal(sb.storedRef.state.exSetup.cx_belt_squat.seat, "hole 3");
  const customGet = await sb.exec("beyondrep_profile", {
    exerciseSetup: { action: "get", exercise: "Pit Shark Belt Squat" },
  });
  assert.equal(customGet.ok, true);
  assert.equal(customGet.data.seat, "hole 3");
  const customNote = await sb.exec("beyondrep_profile", {
    exerciseNote: { action: "add", exercise: "Pit Shark Belt Squat", text: "Keep torso upright" },
  });
  assert.equal(customNote.ok, true);
  assert.equal(sb.S.notes.cx_belt_squat[0].pinned, true);

  // Verify real public/db.js implements atomic compareAndPutExerciseSetup
  assert.match(dbJs, /compareAndPutExerciseSetup:\s*\(exId,\s*expectedJson,\s*nextSetup,\s*fallback\)\s*=>\s*tx\("kv",\s*"readwrite"/);

  // 2. Unit-consistent kg cap in executor (when stepUnit omitted and user units are kg)
  const kgSb = buildExecutorSandbox({ S: { settings: { units: "kg" }, notes: {}, exSetup: {} } });
  const tooBigKg = await kgSb.exec("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", step: 30 } });
  assert.equal(tooBigKg.ok, false);
  assert.match(tooBigKg.text, /25 kg/);

  // 3. Fail-closed rollback when saveState throws
  const failSaveSb = buildExecutorSandbox({ failSave: true });
  await failSaveSb.exec("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", seat: "5" } });
  const saveErr = await failSaveSb.offers[0].applyFn();
  assert.equal(saveErr.ok, false);
  assert.equal(failSaveSb.S.exSetup.leg_press, undefined);

  // 4. Fail-closed rollback when RWDB readback does not match written setup
  const staleReadSb = buildExecutorSandbox({ staleReadback: true });
  await staleReadSb.exec("beyondrep_profile", { exerciseSetup: { action: "set", exercise: "Leg Press", seat: "5" } });
  const readErr = await staleReadSb.offers[0].applyFn();
  assert.equal(readErr.ok, false);
  assert.equal(readErr.reason, "unverified");
  assert.equal(staleReadSb.S.exSetup.leg_press, undefined);
});

test("RWCapabilities and docs/COACH_CAPABILITIES.md accurately advertise recovery check-in, exercise setup/notes/names, and stay compact", () => {
  const ctx = { window: {} };
  vm.runInNewContext(capsJs, ctx);
  const C = ctx.window.RWCapabilities;

  const byId = new Map(C.LIST.map(item => [item.id, item]));
  assert.equal(byId.get("recovery.checkin")?.status, "supported");
  assert.equal(byId.get("exercise.setup")?.status, "supported");
  assert.equal(byId.get("exercise.notes")?.status, "supported");
  assert.equal(byId.get("exercise.names")?.status, "supported");

  const prompt = C.prompt();
  assert.ok(Buffer.byteLength(prompt, "utf8") < 2500, `RWCapabilities.prompt() should stay compact (<2500 bytes), got ${Buffer.byteLength(prompt, "utf8")}`);
  for (const token of ["running_coaching", "consistency_review", "recovery_status", "recovery_checkin", "exerciseSetup", "exerciseNote", "exerciseName", "eat_reminders", "pause_program", "list_library"]) {
    assert.ok(prompt.includes(token), `RWCapabilities.prompt() should advertise ${token}`);
  }

  // Docs regenerated cleanly
  assert.match(capsDoc, /Per-exercise machine setup and weight jumps/);
  assert.match(capsDoc, /Pinned per-exercise notes shown before the first set/);
  assert.match(capsDoc, /Custom display names for any exercise/);
  assert.match(capsDoc, /Daily recovery check-in.*tool:body\+tool:schedule.*supported/);
});
