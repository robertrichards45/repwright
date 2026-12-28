const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

const root = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const RWReadiness = require("../public/readiness-engine.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("RWReadiness muscleGroupRecovery reads catalog ex.m and assessReadiness supports qualitative check-in answers", () => {
  const now = Date.now();
  const sessions = [{
    start: now - 10 * 3600_000,
    exercises: [
      { kind: "strength", exId: "sq", sets: Array.from({ length: 6 }, () => ({ done: true, t: "n" })) },
      { kind: "strength", exId: "bp", sets: Array.from({ length: 4 }, () => ({ done: true, t: "n" })) },
    ],
  }];
  const catalog = { sq: { id: "sq", n: "Back squat", m: "quads" }, bp: { id: "bp", n: "Bench press", m: "chest" } };
  const mr = RWReadiness.muscleGroupRecovery(sessions, id => catalog[id], { now });
  assert.equal(mr.length, 2);
  assert.ok(mr.some(m => m.muscle === "Quads" && m.status === "fatigued"));
  assert.ok(mr.some(m => m.muscle === "Chest" && m.status === "recovering"));

  // Qualitative S.readinessToday.answers check-in must be recognized (not ignored as unmeasured)
  const qual = RWReadiness.assessReadiness({
    checkIn: { sleep: "poor", energy: "low", soreness: "high" },
    now,
  });
  assert.equal(qual.provenance.checkIn, true);
  assert.ok(qual.score !== null && qual.score < 55, `Expected low readiness score, got ${qual.score}`);
  assert.ok(["deload", "recovery_day"].includes(qual.recommendation.action));

  // Structured pain object { reported: true, area: "knee" } triggers recovery_day
  const qualPain = RWReadiness.assessReadiness({
    checkIn: { sleep: "good", pain: { reported: true, area: "knee" } },
    now,
  });
  assert.equal(qualPain.recommendation.action, "recovery_day");
  assert.equal(qualPain.recommendation.volumeMultiplier, 0);
});

test("beyondrep_body recovery_status and recovery_checkin validate, review, verify storage readback, sync Watch, and Undo", async () => {
  assert.equal(U.validateToolCall("beyondrep_body", { action: "recovery_status" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_body", { action: "recovery_checkin" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_body", { action: "recovery_checkin", fatigue: 6 }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_body", { action: "recovery_checkin", sleepHours: 20 }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_body", { action: "recovery_checkin", pain: "yes" }).ok, false);
  const valid = U.validateToolCall("beyondrep_body", { action: "recovery_checkin", fatigue: 4, soreness: 3, stress: 4, sleepHours: 5.5, pain: false });
  assert.equal(valid.ok, true);
  assert.equal(valid.call.sleepHours, 5.5);

  const offers = [];
  let persistedState = null, dropNextWrite = false, watchPushes = 0;
  const now = Date.now();
  const S = { profile: {}, settings: { units: "lb" } };
  const SESS = [{
    start: now - 8 * 3600_000,
    exercises: [{ kind: "strength", exId: "sq", sets: Array.from({ length: 6 }, () => ({ done: true, t: "n" })) }],
  }];
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U, RWReadiness },
    S, SESS, CHAT: [], ACTIVE: null,
    exOf: id => (id === "sq" ? { id: "sq", n: "Back squat", m: "quads" } : { id, n: id, m: "general" }),
    ymd: () => "2026-12-27",
    lastWatchSummary: "stale",
    pushWatchSummary: () => { watchPushes++; },
    render: () => {},
    pendingCoachChange: () => (offers.length ? offers.at(-1) : null),
    offerCoachChange: async (_q, review, apply) => { offers.push({ id: offers.length + 1, review, apply }); },
    saveState: async () => { if (!dropNextWrite) persistedState = JSON.parse(JSON.stringify(S)); },
    RWDB: { get: async (_store, key) => (key === "state" ? persistedState : null) },
    coachRunCommand: async () => { throw new Error("never coachRunCommand"); },
  });
  vm.runInContext(sliceBetween(appSrc, "async function coachExecuteUnifiedTool(", "const COACH_READS"), ctx);
  vm.runInContext(sliceBetween(appSrc, "const COACH_UNDO = {", "\nfunction coachWeekFor(") + "\nthis.COACH_UNDO = COACH_UNDO;", ctx);

  // Read recovery_status before check-in -> includes 96h muscle recovery for Quads
  const st0 = await ctx.coachExecuteUnifiedTool("body", { action: "recovery_status" });
  assert.equal(st0.ok, true);
  assert.match(st0.text, /Quads: fatigued/);

  // Prepare recovery_checkin review
  const ci = await ctx.coachExecuteUnifiedTool("body", { action: "recovery_checkin", fatigue: 4, soreness: 4, sleepHours: 5.5, pain: false });
  assert.equal(ci.ok, true);
  assert.equal(ci.pending, true);

  // Fail-closed rollback when storage drops write
  dropNextWrite = true;
  const failSave = await offers[0].apply();
  assert.equal(failSave.ok, false);
  assert.equal(failSave.reason, "unverified");
  assert.equal(S.recoveryCheckIn, undefined);

  // Clean save + readback + Watch sync + updated readiness status + Undo
  dropNextWrite = false;
  const okSave = await offers[0].apply();
  assert.equal(okSave.ok, true);
  assert.equal(S.recoveryCheckIn.fatigue, 4);
  assert.equal(S.recoveryCheckIn.sleepHours, 5.5);
  assert.equal(watchPushes, 1);

  const st1 = await ctx.coachExecuteUnifiedTool("body", { action: "recovery_status" });
  assert.equal(st1.ok, true);
  assert.ok(st1.data.score < 60, `Expected lowered readiness score after poor sleep/high fatigue, got ${st1.data.score}`);

  const undone = await ctx.COACH_UNDO.recoveryCheckIn(okSave.undo);
  assert.equal(undone.ok, true);
  assert.equal(S.recoveryCheckIn, undefined);
  assert.equal(watchPushes, 2);
});
