const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

const root = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const RWWorkoutTargets = require("../public/workout-targets.js");
const RWEventPrep = require("../public/event-prep.js");
const RWCoachActions = require("../public/coach-actions.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("beyondrep_navigate supports plan, history, body, and event while still blocking owner/unknown screens", async () => {
  for (const screen of ["plan", "history", "body", "event"]) {
    const v = U.validateToolCall("beyondrep_navigate", { screen });
    assert.equal(v.ok, true, `${screen} should validate`);
    assert.equal(v.call.screen, screen);
  }
  assert.equal(U.validateToolCall("beyondrep_navigate", { screen: "owner" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_navigate", { screen: "admin" }).ok, false);

  const location = { hash: "#coach" };
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U },
    location,
    routeName: () => location.hash.replace(/^#/, ""),
    render: () => {},
  });
  vm.runInContext(sliceBetween(appSrc, "async function coachExecuteUnifiedTool(", "const COACH_READS"), ctx);
  for (const screen of ["plan", "history", "body", "event"]) {
    const r = await ctx.coachExecuteUnifiedTool("navigate", { screen });
    assert.equal(r.ok, true);
    assert.equal(location.hash, `#${screen}`);
  }
});

test("beyondrep_profile eventGoal and clearEventGoal validate, review, verify storage readback, sync Watch, and Undo", async () => {
  assert.equal(U.validateToolCall("beyondrep_profile", { eventGoal: { event: "half marathon", date: "2027-05-15" } }).call.eventGoal.event, "half-marathon");
  assert.equal(U.validateToolCall("beyondrep_profile", { eventGoal: { event: "5K", date: "2027-06-01", recentKm: 5, recentMin: 26.5 } }).call.eventGoal.event, "5k");
  assert.equal(U.validateToolCall("beyondrep_profile", { eventGoal: { event: "unknown-race", date: "2027-05-15" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { eventGoal: { event: "5k", date: "2027-02-30" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { eventGoal: { event: "strength-milestone", date: "2027-08-01" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { eventGoal: { event: "strength-milestone", date: "2027-08-01", lift: "Back squat", targetWeight: 140, targetUnit: "kg" } }).ok, true);

  const offers = [];
  let persistedState = null, dropNextWrite = false, watchPushes = 0;
  const S = { profile: { goals: ["strength"] }, settings: { units: "lb" } };
  const EX = [{ id: "sq", n: "Back squat", p: "squat", m: "quads" }];
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U, RWEventPrep },
    RWCoachActions,
    S, EX, CHAT: [], ACTIVE: null,
    lastWatchSummary: "stale",
    pushWatchSummary: () => { watchPushes++; },
    coachKnownExercises: () => EX,
    render: () => {},
    pendingCoachChange: () => (offers.length ? offers.at(-1) : null),
    offerCoachChange: async (_q, review, apply) => { offers.push({ id: offers.length + 1, review, apply }); },
    saveState: async () => { if (!dropNextWrite) persistedState = JSON.parse(JSON.stringify(S)); },
    RWDB: { get: async (_store, key) => (key === "state" ? persistedState : null) },
    coachRunCommand: async () => { throw new Error("never coachRunCommand"); },
  });
  vm.runInContext(sliceBetween(appSrc, "async function coachExecuteUnifiedTool(", "const COACH_READS"), ctx);
  vm.runInContext(sliceBetween(appSrc, "const COACH_UNDO = {", "\nfunction coachWeekFor(") + "\nthis.COACH_UNDO = COACH_UNDO;", ctx);

  // Set strength-milestone in kg -> stored in lb, verified via readback, synced to Watch, undoable
  const setRes = await ctx.coachExecuteUnifiedTool("profile", {
    eventGoal: { event: "strength-milestone", date: "2027-08-01", lift: "Back squat", targetWeight: 140, targetUnit: "kg" },
  });
  assert.equal(setRes.ok, true);
  assert.equal(setRes.pending, true);
  const applied = await offers[0].apply();
  assert.equal(applied.ok, true);
  assert.equal(S.eventGoal.event, "strength-milestone");
  assert.equal(S.eventGoal.liftId, "sq");
  assert.equal(S.eventGoal.targetLb, 308.6);
  assert.equal(watchPushes, 1);

  // Fail-closed rollback if storage drops the clear write
  const clearRes = await ctx.coachExecuteUnifiedTool("profile", { clearEventGoal: true });
  assert.equal(clearRes.ok, true);
  assert.equal(clearRes.pending, true);
  dropNextWrite = true;
  const failedClear = await offers[1].apply();
  assert.equal(failedClear.ok, false);
  assert.equal(failedClear.reason, "unverified");
  assert.equal(S.eventGoal.event, "strength-milestone", "S.eventGoal must roll back when readback fails");

  // Clean clear + Undo restores previous eventGoal
  dropNextWrite = false;
  const okClear = await offers[1].apply();
  assert.equal(okClear.ok, true);
  assert.equal(S.eventGoal, undefined);
  assert.equal(watchPushes, 2);

  const undone = await ctx.COACH_UNDO.eventGoal(okClear.undo);
  assert.equal(undone.ok, true);
  assert.equal(S.eventGoal.event, "strength-milestone");
  assert.equal(S.eventGoal.targetLb, 308.6);
  assert.equal(watchPushes, 3);
});

test("beyondrep_profile workoutTarget supports list, add, remove with readback verification and Undo off any route", async () => {
  assert.equal(U.validateToolCall("beyondrep_profile", { workoutTarget: { action: "list" } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { workoutTarget: { action: "add", name: "Spring Streak", count: 12, start: "2027-03-01", end: "2027-03-31" } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { workoutTarget: { action: "add", name: "Bad", count: 0, end: "2027-03-31" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { workoutTarget: { action: "add", name: "Bad span", count: 5, start: "2027-05-01", end: "2027-04-01" } }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_profile", { workoutTarget: { action: "remove" } }).ok, false);

  const offers = [];
  let storedTargets = null, dropNextWrite = false;
  const S = { profile: {}, settings: { units: "lb" } };
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U, RWWorkoutTargets },
    RWCoachActions,
    S, SESS: [], CHAT: [], ACTIVE: null,
    workoutTargets: null,
    uid: () => "wt_1",
    ymd: d => d.toISOString().slice(0, 10),
    trainingDate: d => d || new Date("2027-03-01T12:00:00Z"),
    route: () => "coach",
    render: () => {},
    pendingCoachChange: () => (offers.length ? offers.at(-1) : null),
    offerCoachChange: async (_q, review, apply) => { offers.push({ id: offers.length + 1, review, apply }); },
    RWDB: {
      compareAndPutWorkoutTargets: async (expected, next) => {
        if (JSON.stringify(storedTargets) !== expected) return false;
        if (!dropNextWrite) storedTargets = JSON.parse(JSON.stringify(next));
        return true;
      },
      get: async (_store, key) => (key === "workoutTargets" ? storedTargets : null),
    },
    coachRunCommand: async () => { throw new Error("never coachRunCommand"); },
  });
  vm.runInContext(sliceBetween(appSrc, "async function coachExecuteUnifiedTool(", "const COACH_READS"), ctx);
  vm.runInContext(sliceBetween(appSrc, "const COACH_UNDO = {", "\nfunction coachWeekFor(") + "\nthis.COACH_UNDO = COACH_UNDO;", ctx);

  const empty = await ctx.coachExecuteUnifiedTool("profile", { workoutTarget: { action: "list" } });
  assert.equal(empty.ok, true);
  assert.match(empty.text, /No workout targets/);

  const addRes = await ctx.coachExecuteUnifiedTool("profile", {
    workoutTarget: { action: "add", name: "Spring Streak", count: 12, start: "2027-03-01", end: "2027-03-31" },
  });
  assert.equal(addRes.ok, true);
  assert.equal(addRes.pending, true);

  // Fail-closed rollback if storage drops write
  dropNextWrite = true;
  const badSave = await offers[0].apply();
  assert.equal(badSave.ok, false);
  assert.equal(badSave.reason, "unverified");
  assert.equal(ctx.workoutTargets, null);

  // Clean add + list + remove + Undo
  dropNextWrite = false;
  const okSave = await offers[0].apply();
  assert.equal(okSave.ok, true);
  assert.equal(ctx.workoutTargets.targets.length, 1);

  const listed = await ctx.coachExecuteUnifiedTool("profile", { workoutTarget: { action: "list" } });
  assert.equal(listed.ok, true);
  assert.match(listed.text, /Spring Streak/);

  const rmRes = await ctx.coachExecuteUnifiedTool("profile", { workoutTarget: { action: "remove", name: "Spring Streak" } });
  assert.equal(rmRes.ok, true);
  assert.equal(rmRes.pending, true);
  const okRm = await offers[1].apply();
  assert.equal(okRm.ok, true);
  assert.equal(ctx.workoutTargets.targets.length, 0);

  const undoneRm = await ctx.COACH_UNDO.workoutTargets(okRm.undo);
  assert.equal(undoneRm.ok, true);
  assert.equal(ctx.workoutTargets.targets.length, 1);
  assert.equal(ctx.workoutTargets.targets[0].name, "Spring Streak");
});

test("confirmCoachChangeOnce pushes updated summary to Apple Watch after saving a confirmed review", async () => {
  const fnSrc = sliceBetween(appSrc, "async function confirmCoachChangeOnce(", "async function cancelCoachChange(");
  let watchPushes = 0;
  const CHAT = [{ role: "assistant", content: "Review", change: { id: "c1", status: "pending", title: "Move Thursday" } }];
  const coachChangeHandlers = new Map([
    ["c1", { apply: async () => ({ ok: true, message: "Saved move." }), q: "move thursday", workoutTrace: false }],
  ]);
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    setTimeout, clearTimeout, AbortController,
    window: {},
    CHAT,
    ACTIVE: null,
    coachChangeHandlers,
    coachConfirmInFlight: null,
    coachChangeBusy: false,
    coachCapture: null,
    // Coach action queue ownership (#1262).
    coachToolQueue: null, coachWriteOwner: null, finishWaitingCoachQueue: () => null, coachRunToolNext: async () => {},
    lastWatchSummary: "old-summary",
    pushWatchSummary: () => { watchPushes++; },
    route: () => "coach",
    render: () => {},
    toast: () => {},
    coachPost: async () => {},
    diagRecord: () => {},
    noteIncident: () => {},
  });
  vm.runInContext(fnSrc, ctx);
  const result = await ctx.confirmCoachChangeOnce("c1", true);
  assert.equal(result.ok, true);
  assert.equal(CHAT[0].change.status, "saved");
  assert.equal(watchPushes, 1, "confirmCoachChangeOnce must push updated Watch summary after saving");
  assert.equal(ctx.lastWatchSummary, "");
});
