"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const RWMemory = require("../public/coach-memory.js");
const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("beyondrep_memory normalizes dietary category to restriction/dislike and coachMemoryTurn forwards category + verifies readback up to 120 notes", async () => {
  const v = RWCoachUnifiedTools.validateToolCall("beyondrep_memory", {
    action: "remember",
    text: "Allergic to peanuts and lactose intolerant",
    category: "dietary",
  });
  assert.equal(v.ok, true);
  assert.equal(v.call.category, "restriction");
  assert.equal(v.call.kind, "dislike");

  const memCalls = [];
  let pendingApply = null;
  let staleStateReadback = false;
  const kv = new Map();
  const fiftyNotes = Array.from({ length: 50 }, (_, i) => ({ id: `m${i}`, text: `Note ${i}`, kind: "note", source: "you", created: i + 1, updated: i + 1 }));
  const state = { coachMemory: fiftyNotes, settings: { units: "lb" } };
  kv.set("state", JSON.parse(JSON.stringify(state)));

  const memTurnSlice = sliceBetween(appJs, "async function coachMemoryTurn(", "function coachHistoryDay(").split("\nfunction ")[0];
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: {
      RWMemoryClient: {
        addMemory: async entry => { memCalls.push(entry); return { ok: true, entry, synced: true, action: "added" }; },
      },
      RWMemoryEngine: null,
    },
    RWMemory,
    RWDB: {
      get: async (_store, key) => {
        if (key === "state" && staleStateReadback) return { coachMemory: fiftyNotes };
        return JSON.parse(JSON.stringify(kv.get(key) ?? null));
      },
    },
    S: state,
    coachCapture: false,
    coachChatKey: () => "chat",
    coachLegacyNotes: () => ctx.S.coachMemory,
    parseYmd: d => new Date(`${d}T12:00:00Z`),
    offerCoachChange: async (_q, _p, apply) => { pendingApply = apply; },
    coachPost: async () => {},
    saveState: async () => { if (!staleStateReadback) kv.set("state", JSON.parse(JSON.stringify(ctx.S))); },
    warnSave: () => {},
    aiReady: () => true,
  });
  vm.runInContext(memTurnSlice, ctx);

  // Works with 50 existing notes (beyond old stale 40 cap) and fails closed on stale readback
  await ctx.coachMemoryTurn(null, v.call.text, { type: "remember", text: v.call.text, kind: v.call.kind, category: v.call.category });
  assert.equal(typeof pendingApply, "function");

  staleStateReadback = true;
  const failRes = await pendingApply();
  assert.equal(failRes.ok, false);
  assert.equal(failRes.reason, "unverified");
  assert.equal(ctx.S.coachMemory.length, 50);

  // Succeeds when storage confirms, and forwards category="restriction" to RWMemoryClient
  staleStateReadback = false;
  const okRes = await pendingApply();
  assert.equal(okRes.ok, true);
  assert.equal(ctx.S.coachMemory.length, 51);
  assert.equal(memCalls.length, 1);
  assert.equal(memCalls[0].category, "restriction");
  assert.equal(memCalls[0].kind, "dislike");
});

test("COACH_UNDO honors RWMemory.MAX_ENTRIES (120), verifies active set/load readback, and syncs Watch", async () => {
  assert.equal(RWMemory.MAX_ENTRIES, 120);

  let watchPushes = 0;
  let staleActiveReadback = false;
  const kv = new Map();
  const active = {
    id: "w1",
    exercises: [{
      uid: "e1",
      name: "Barbell bench press",
      sets: [
        { id: "s1", done: true, w: "175", r: "6", u: "lb" },
        { id: "s2", done: false, w: "190", r: "8", u: "lb" },
      ],
    }],
  };
  kv.set("active", JSON.parse(JSON.stringify(active)));
  const fiftyNotes = Array.from({ length: 50 }, (_, i) => ({ id: `m${i}`, text: `Note number ${i}`, kind: "note", source: "you", created: i + 1, updated: i + 1 }));
  const state = { coachMemory: fiftyNotes, settings: { units: "lb" } };
  kv.set("state", JSON.parse(JSON.stringify(state)));

  const undoSlice = sliceBetween(appJs, "const COACH_UNDO = {", "\nfunction coachWeekFor(");
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWMemoryClient: null },
    RWMemory,
    RWDB: {
      get: async (_store, key) => {
        if (key === "active" && staleActiveReadback) {
          return { id: "w1", exercises: [{ uid: "e1", name: "Barbell bench press", sets: [{ id: "s1", done: true, w: "175", r: "6", u: "lb" }, { id: "s2", done: false, w: "190", r: "8", u: "lb" }] }] };
        }
        return JSON.parse(JSON.stringify(kv.get(key) ?? null));
      },
    },
    ACTIVE: active,
    S: state,
    lastWatchSummary: "prev",
    pushWatchSummary: () => { watchPushes++; },
    saveActive: async () => { if (!staleActiveReadback) kv.set("active", JSON.parse(JSON.stringify(ctx.ACTIVE))); },
    saveState: async () => { kv.set("state", JSON.parse(JSON.stringify(ctx.S))); },
    warnSave: () => {},
    render: () => {},
    route: () => "coach",
  });
  vm.runInContext(undoSlice + "\nthis.COACH_UNDO = COACH_UNDO;", ctx);

  // 1. coachMemoryRestore works past 40 notes up to RWMemory.MAX_ENTRIES (120)
  const restoreRes = await ctx.COACH_UNDO.coachMemoryRestore({
    entry: JSON.stringify({ id: "m-restored", text: "Avoid behind-the-neck press", kind: "dislike", source: "coach" }),
    v: 1,
  });
  assert.equal(restoreRes.ok, true);
  assert.equal(ctx.S.coachMemory.length, 51);

  // 2. setValues undo verifies storage readback and pushes Watch summary
  const setUndo = await ctx.COACH_UNDO.setValues({
    workout: "w1", exercise: "e1", set: "s1",
    prior: { r: "8", w: "185", u: "lb" },
    after: { r: "6", w: "175", u: "lb" },
  });
  assert.equal(setUndo.ok, true);
  assert.equal(watchPushes, 1);
  assert.equal(kv.get("active").exercises[0].sets[0].w, "185");

  // 3. openLoad undo fails closed and rolls back in-memory weight when storage readback is stale
  staleActiveReadback = true;
  const staleLoadUndo = await ctx.COACH_UNDO.openLoad({
    workout: "w1", exercise: "e1",
    sets: [{ id: "s2", w: "180" }],
    after: "190",
  });
  assert.equal(staleLoadUndo.ok, false);
  assert.equal(staleLoadUndo.reason, "unverified");
  assert.equal(ctx.ACTIVE.exercises[0].sets[1].w, "190");

  // 4. openLoad undo succeeds when storage confirms and syncs Watch
  staleActiveReadback = false;
  const loadUndo = await ctx.COACH_UNDO.openLoad({
    workout: "w1", exercise: "e1",
    sets: [{ id: "s2", w: "180" }],
    after: "190",
  });
  assert.equal(loadUndo.ok, true);
  assert.equal(watchPushes, 2);
  assert.equal(kv.get("active").exercises[0].sets[1].w, "180");
});
