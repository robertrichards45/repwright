"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");
const RWFasting = require("../public/fasting.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("beyondrep_schedule pause_program and resume_program review, verify storage readback, sync Watch, and support Undo", async () => {
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_schedule", { action: "pause_program", notes: "Vacation" }).ok, true);
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_schedule", { action: "resume_program", week: 3 }).ok, true);
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_schedule", { action: "resume_program", week: 99 }).ok, false);

  const kv = new Map();
  let watchPushes = 0;
  let pendingApply = null;
  let staleState = false;
  const state = { activeProgramId: "p1", startDate: "2026-12-07", pause: null, settings: { units: "lb" } };
  kv.set("state", JSON.parse(JSON.stringify(state)));

  const execSlice = sliceBetween(appJs, "async function coachExecuteUnifiedTool(", "const COACH_READS");
  const undoSlice = sliceBetween(appJs, "const COACH_UNDO = {", "\nfunction coachWeekFor(");

  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error, Boolean,
    window: { RWCoachUnifiedTools },
    RWDB: {
      get: async (_store, key) => {
        if (key === "state" && staleState) return { activeProgramId: "p1", startDate: "2026-12-07", pause: null };
        return JSON.parse(JSON.stringify(kv.get(key) ?? null));
      },
    },
    S: state,
    ACTIVE: null,
    CHAT: [],
    lastWatchSummary: "prev",
    pushWatchSummary: () => { watchPushes++; },
    prog: () => ({ id: "p1", name: "Strength 12", weeksTotal: 12 }),
    curWeek: () => 2,
    trainingDate: () => new Date("2026-12-27T12:00:00Z"),
    mondayOf: d => { const m = new Date(d); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; },
    ymd: d => d.toISOString().slice(0, 10),
    saveState: async () => { if (!staleState) kv.set("state", JSON.parse(JSON.stringify(ctx.S))); },
    offerCoachChange: async (_q, _p, apply) => { pendingApply = apply; },
    render: () => {},
    pendingCoachChange: () => null,
    coachChangeQuestion: null,
  });
  vm.runInContext(execSlice + "\n" + undoSlice + "\nthis.COACH_UNDO = COACH_UNDO;", ctx);

  // Pause stages review; stale readback fails closed and rolls back S.pause
  const pOffer = await ctx.coachExecuteUnifiedTool("schedule", { action: "pause_program", notes: "Vacation" });
  assert.equal(pOffer.ok, true);
  assert.equal(pOffer.pending, true);
  staleState = true;
  const badPause = await pendingApply();
  assert.equal(badPause.ok, false);
  assert.equal(ctx.S.pause, null);

  // Confirmed pause persists, verifies, syncs Watch, and returns programPause Undo
  staleState = false;
  const goodPause = await pendingApply();
  assert.equal(goodPause.ok, true);
  assert.equal(ctx.S.pause.why, "Vacation");
  assert.equal(watchPushes, 1);
  assert.equal(goodPause.undo.type, "programPause");

  // Resume at week 3 updates startDate, clears pause, verifies, and syncs Watch
  const rOffer = await ctx.coachExecuteUnifiedTool("schedule", { action: "resume_program", week: 3 });
  assert.equal(rOffer.ok, true);
  assert.equal(rOffer.pending, true);
  const goodResume = await pendingApply();
  assert.equal(goodResume.ok, true);
  assert.equal(ctx.S.pause, null);
  assert.equal(watchPushes, 2);

  // Undo restores paused state and previous startDate
  const undone = await ctx.COACH_UNDO.programPause(goodResume.undo);
  assert.equal(undone.ok, true);
  assert.ok(ctx.S.pause);
  assert.equal(ctx.S.startDate, "2026-12-07");
  assert.equal(watchPushes, 3);
});

test("beyondrep_nutrition fasting controls enforce age>=18, fastingOn setting, >24h confirmation, and readback verification", async () => {
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_nutrition", { action: "fast_start", protocol: "16:8" }).call.hours, 16);
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_nutrition", { action: "fast_start", hours: 48 }).ok, false);

  const kv = new Map();
  kv.set("fasting", RWFasting.clean(null));
  let pendingApply = null;
  let age = 16;

  const execSlice = sliceBetween(appJs, "async function coachExecuteUnifiedTool(", "const COACH_READS");
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools, RWFasting },
    RWDB: {
      updateFasting: async fn => {
        const next = fn(kv.get("fasting"));
        kv.set("fasting", JSON.parse(JSON.stringify(next)));
        return next;
      },
      get: async (_store, key) => JSON.parse(JSON.stringify(kv.get(key) ?? null)),
    },
    FAST: kv.get("fasting"),
    S: { settings: { fastingOn: false, units: "lb" }, profile: {} },
    ACTIVE: null,
    CHAT: [],
    fastingAllowed: () => !(age > 0 && age < 18),
    offerCoachChange: async (_q, _p, apply) => { pendingApply = apply; },
    render: () => {},
    pendingCoachChange: () => null,
    coachChangeQuestion: null,
  });
  vm.runInContext(execSlice, ctx);

  // Under 18 strictly blocked
  const under18 = await ctx.coachExecuteUnifiedTool("nutrition", { action: "fast_start", protocol: "16:8" });
  assert.equal(under18.ok, false);
  assert.match(under18.text, /under 18/i);

  // Adult with fastingOn disabled guided to settings instead of silent enable
  age = 35;
  const disabled = await ctx.coachExecuteUnifiedTool("nutrition", { action: "fast_start", protocol: "16:8" });
  assert.equal(disabled.ok, false);
  assert.match(disabled.text, /fastingOn/i);

  // Enabled: 16:8 starts, verifies readback, reports status, and stops cleanly
  ctx.S.settings.fastingOn = true;
  const started = await ctx.coachExecuteUnifiedTool("nutrition", { action: "fast_start", protocol: "16:8" });
  assert.equal(started.ok, true);
  assert.equal(started.saved, true);
  assert.equal(kv.get("fasting").active.hours, 16);

  const statusRes = await ctx.coachExecuteUnifiedTool("nutrition", { action: "fast_status" });
  assert.equal(statusRes.ok, true);
  assert.match(statusRes.text, /16:8/);

  const stopped = await ctx.coachExecuteUnifiedTool("nutrition", { action: "fast_stop" });
  assert.equal(stopped.ok, true);
  assert.equal(stopped.saved, true);
  assert.equal(kv.get("fasting").active, null);

  // >24h fast requires explicit review confirmation first
  const longFast = await ctx.coachExecuteUnifiedTool("nutrition", { action: "fast_start", hours: 30 });
  assert.equal(longFast.ok, true);
  assert.equal(longFast.pending, true);
  assert.equal(kv.get("fasting").active, null);
  const confirmedLong = await pendingApply();
  assert.equal(confirmedLong.ok, true);
  assert.equal(kv.get("fasting").active.hours, 30);
});

test("beyondrep_gym set_today_equipment validates equipment keys and routes through coachGearToday while keeping today_equipment read-only", async () => {
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_gym", { action: "set_today_equipment", equipment: ["db", "bw"] }).ok, true);
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_gym", { action: "set_today_equipment", equipment: ["spaceship"] }).ok, false);
  assert.equal(RWCoachUnifiedTools.validateToolCall("beyondrep_gym", { action: "set_today_equipment", equipment: [] }).ok, false);

  const gearCalls = [];
  const execSlice = sliceBetween(appJs, "async function coachExecuteUnifiedTool(", "const COACH_READS");
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools, RWGymProfiles: { list: () => [{ id: "default", name: "Home" }] } },
    S: { settings: { activeGymId: "default" } },
    ACTIVE: null,
    CHAT: [],
    coachEquipmentReadback: () => "Confirmed equipment: barbell, dumbbells.",
    coachGearToday: async (_q, arg) => { gearCalls.push(arg); ctx.coachChangeQuestion = { kind: "gearToday" }; ctx.CHAT.push({ role: "assistant", content: "Got it, only dumbbells today." }); },
    render: () => {},
    pendingCoachChange: () => null,
    coachChangeQuestion: null,
  });
  vm.runInContext(execSlice, ctx);

  // today_equipment stays strictly read-only
  const readOnly = await ctx.coachExecuteUnifiedTool("gym", { action: "today_equipment" });
  assert.equal(readOnly.ok, true);
  assert.equal(readOnly.saved, false);
  assert.equal(gearCalls.length, 0);

  // set_today_equipment routes to reviewed coachGearToday
  const setRes = await ctx.coachExecuteUnifiedTool("gym", { action: "set_today_equipment", equipment: ["db", "pb"] });
  assert.equal(setRes.ok, true);
  assert.equal(setRes.question, true);
  assert.deepEqual(JSON.parse(JSON.stringify(gearCalls)), [{ gear: ["db", "pb"] }]);
});
