// Owner report 2026-12-24: "I wanna do a block of interval training … 45 seconds and then a minute rest … then steady
// state, then another block of intervals." Coach could only add an interval block by total minutes, filled it with
// 30 s hard / 60 s easy, and couldn't go past that. Interval cardio now goes in as rounds, hard and easy seconds
// exactly as said; the app works out the time; anything missing comes back to Coach as a question to ask.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../public/coach-actions.js");
const T = require("../public/coach-unified-tools.js");

const slug = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
global.window = globalThis; eval(fs.readFileSync(require.resolve("../public/data.js"), "utf8"));
const LIB = globalThis.RW.EX_RAW.map(([n, m, s, e, p, r]) => ({id:slug(n), n, m, s, e, p, r}));
const plain = v => JSON.parse(JSON.stringify(v));
const BIKE = LIB.find(x => /^spin bike — intervals$/i.test(x.n)), STEADY = LIB.find(x => /^spin bike — steady$/i.test(x.n));
const plan = () => ({id:"mine", name:"Mine", weeksTotal:12, blocks:[{name:"All", weeks:[1,2,3,4,5,6,7,8,9,10,11,12], days:[
  {dow:1, name:"Upper A", items:[{exId:"barbell-bench-press", ex:"Barbell bench press", kind:"main", sets:4, reps:"6", rest:180, load:""}]},
  {dow:6, name:"Cardio", items:[{exId:"elliptical-steady", ex:"Elliptical — steady", kind:"cardio", sets:1, reps:"20 min", rest:0, load:""}]}]}]});

test("the library has the spin bike blocks these tests use", () => { assert.ok(BIKE && STEADY); });

test("5 min warm-up, 6 × 45 s hard / 60 s easy, 10 min steady, another 6 × 45 s, every Saturday from now on", () => {
  const call = T.validateToolCall("beyondrep_plan_edit", {scope:"program", summary:"Saturday cardio", days:[{day:"Saturday", items:[
    {exercise:STEADY.n, minutes:5}, {exercise:BIKE.n, rounds:6, workSeconds:45, recoverySeconds:60},
    {exercise:STEADY.n, minutes:10}, {exercise:BIKE.n, rounds:6, workSeconds:45, recoverySeconds:60}]}]});
  assert.equal(call.ok, true, call.error);
  const r = C.planEdit(plan(), call.call, {currentWeek:4, todayDow:3}, LIB);
  assert.ok(!r.invalid, r.invalid);
  const sat = r.next.blocks.find(b => b.weeks.includes(5)).days.find(d => d.dow === 6);
  assert.deepEqual(plain(sat.items.map(i => [i.ex, i.sets, i.reps, i.rest])), [
    [STEADY.n, 1, "5 min", 0], [BIKE.n, 6, "45 s hard", 60], [STEADY.n, 1, "10 min", 0], [BIKE.n, 6, "45 s hard", 60]]);
  assert.match(sat.items[1].note, /6 rounds: 45 s hard, 1 min easy \(about 10 min\)/);
});

test("rounds aren't capped at 10, the hard time isn't capped at 30 s, and times are never swapped for a default", () => {
  const r = C.addPrescription({kind:"cardio", rounds:20, workSeconds:90, recoverySeconds:30}, BIKE, plan());
  assert.deepEqual(plain(r.items[0]).sets, 20); assert.equal(r.items[0].reps, "90 s hard"); assert.equal(r.items[0].rest, 30);
  // The exact sets/reps/rest form still works alongside the named fields.
  const s = C.addPrescription({kind:"cardio", exactCardio:true, sets:8, reps:"45 s hard", rest:60}, BIKE, plan());
  assert.deepEqual([s.items[0].sets, s.items[0].reps, s.items[0].rest], [8, "45 s hard", 60]);
  // Hard and easy times with a block length: the rounds are worked out (12 min of 45 s + 60 s = 6 rounds… plus change).
  const m = C.addPrescription({kind:"cardio", minutes:12, workSeconds:45, recoverySeconds:60}, BIKE, plan());
  assert.equal(m.items[0].sets, 6);
});

test("whatever wasn't said comes back as a question for Coach to ask, not a guess", () => {
  assert.match(C.addPrescription({kind:"cardio", rounds:6, recoverySeconds:60}, BIKE, plan()).invalid, /ask how long each hard interval/);
  assert.match(C.addPrescription({kind:"cardio", rounds:6, workSeconds:45}, BIKE, plan()).invalid, /ask how long the easy recovery/);
  assert.match(C.addPrescription({kind:"cardio", workSeconds:45, recoverySeconds:60}, BIKE, plan()).invalid, /ask how many rounds/);
  // Only minutes for an interval exercise and no pattern of their own in the plan: ask, never 30 s / 60 s.
  assert.match(C.addPrescription({kind:"cardio", minutes:10}, BIKE, plan()).invalid, /ask how long each hard interval and each easy recovery/);
  assert.match(C.addPrescription({kind:"cardio", rounds:61, workSeconds:45, recoverySeconds:60}, BIKE, plan()).invalid, /1 to 60/);
});

test("an existing interval block's rounds and times can be changed as said", () => {
  const p = plan(); p.blocks[0].days[1].items = [{exId:BIKE.id, ex:BIKE.n, kind:"cardio", sets:4, reps:"30 s hard", rest:60, load:"Hard (8/10)"}];
  const call = T.validateToolCall("beyondrep_workout_edit", {scope:"program", operations:[{op:"prescribe", exercise:BIKE.n, day:"Saturday", rounds:12, workSeconds:45, recoverySeconds:60}]});
  assert.equal(call.ok, true, call.error);
  const done = C.applyOperations(p, {scope:"program", operations:call.call.operations}, {currentWeek:4, todayDow:3}, LIB);
  assert.ok(done && !done.invalid && done.next, JSON.stringify(done && (done.invalid || done.rejected)));
  const item = done.next.blocks.find(b => b.weeks.includes(5)).days.find(d => d.dow === 6).items[0];
  assert.deepEqual([item.sets, item.reps, item.rest], [12, "45 s hard", 60]);
});

test("the AI is told how to send intervals and never to ask for a total time", () => {
  const plan = T.UNIFIED_REALTIME_TOOLS.find(t => t.name === "beyondrep_plan_edit"), edit = T.UNIFIED_REALTIME_TOOLS.find(t => t.name === "beyondrep_workout_edit");
  const item = plan.parameters.properties.days.items.properties.items.items.properties;
  for (const k of ["rounds", "workSeconds", "recoverySeconds"]) assert.ok(item[k], k);
  assert.match(plan.description, /work out the total time yourself and never ask the person to/);
  assert.match(plan.description, /A workout moved to another day is still its plan day/);
  assert.match(edit.parameters.properties.operations.description, /never ask them for a total time and never substitute a default/);
});

test("with AI on, a full new request isn't read as the answer to an older on-device question", () => {
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /function coachFullNewRequest\(q\)\{\n\s*return cloudCoachUsable\(\) && !coachCapture && String\(q\|\|""\)\.trim\(\)\.split\(\/\\s\+\/\)\.filter\(Boolean\)\.length > 8;/);
  assert.match(app, /const cloudNewRequest = coachFullNewRequest\(q\);\n\s*if\(cloudNewRequest\)coachChangeQuestion=null;\n\s*const allowLegacyLocalEdit = !cloudNewRequest && /);
  assert.match(app, /if\(\(!cloudNewRequest&&!!coachChangeQuestion\|\|allowLegacyLocalEdit\)&&await coachChangeTurn\(q,"answers"\)\)return;/);
});

// Owner report 2026-12-24: the interval screen asked for each round's average heart rate while the Apple Watch was
// recording it. Live watch heart rate for this workout counts as automatic, like Apple Health auto heart rate.
test("live watch heart rate for the workout stops the per-round heart rate question", () => {
  const vm = require("node:vm");
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const a = app.indexOf("const watchHeartRateLive = "), b = app.indexOf("\n", app.indexOf("const healthHeartRate = ", a));
  const ctx = {ACTIVE:{id:42}, watchHr:null, window:{RW_NATIVE:{}}, S:{settings:{}}, Date, Number};
  vm.createContext(ctx); vm.runInContext(app.slice(a, b) + "\nthis.live=watchHeartRateLive;this.auto=healthHeartRate;", ctx);
  assert.equal(ctx.auto(), false, "no watch, no Health setting: the app may ask");
  ctx.watchHr = {id:"42", samples:[[Date.now() - 5000, 141]]};
  assert.equal(ctx.live(), true); assert.equal(ctx.auto(), true, "the watch is streaming it: don't ask");
  ctx.watchHr = {id:"42", samples:[[Date.now() - 10 * 60000, 141]]};
  assert.equal(ctx.auto(), false, "the watch stopped sending ten minutes ago");
  ctx.watchHr = {id:"7", samples:[[Date.now(), 141]]};
  assert.equal(ctx.auto(), false, "samples from another workout don't count");
  assert.match(app, /const showHeart=!paused&&!!heartSet&&guide\.heartRateOn\?\.\(\)&&!watchHeartRateLive\(\);/);
});

// Review findings on PR #1281 (2026-12-28).
test("replacing a day that already has the interval block keeps the new rounds and times", () => {
  const p = plan(); p.blocks[0].days[1].items = [{exId:BIKE.id, ex:BIKE.n, kind:"cardio", sets:4, reps:"30 s hard", rest:60, load:"Hard (8/10)"}];
  const call = T.validateToolCall("beyondrep_plan_edit", {scope:"program", days:[{day:"Saturday", mode:"replace", items:[
    {exercise:BIKE.n, rounds:12, workSeconds:45, recoverySeconds:90}]}]});
  assert.equal(call.ok, true, call.error);
  const r = C.planEdit(p, call.call, {currentWeek:4, todayDow:3}, LIB);
  assert.ok(!r.invalid, r.invalid);
  const item = r.next.blocks.find(b => b.weeks.includes(5)).days.find(d => d.dow === 6).items[0];
  assert.deepEqual([item.sets, item.reps, item.rest], [12, "45 s hard", 90]);
});

test("rounds with no easy recovery are refused, since the timer can't run them; one round is fine", () => {
  assert.match(C.addPrescription({kind:"cardio", rounds:6, workSeconds:45, recoverySeconds:0}, BIKE, plan()).invalid, /need some easy recovery between rounds/);
  assert.ok(C.addPrescription({kind:"cardio", rounds:1, workSeconds:45, recoverySeconds:0}, BIKE, plan()).items);
  const p = plan(); p.blocks[0].days[1].items = [{exId:BIKE.id, ex:BIKE.n, kind:"cardio", sets:4, reps:"30 s hard", rest:60}];
  const bad = C.applyOperations(p, {scope:"program", operations:[{op:"prescribe", exercise:BIKE.n, day:"Saturday", recoverySeconds:0}]}, {currentWeek:4, todayDow:3}, LIB);
  assert.ok(!bad?.next || bad.invalid || bad.rejected?.length, "0 s recovery isn't saved");
});

test("today's workout: change and replace carry rounds, hard and easy seconds", () => {
  const vm = require("node:vm");
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const a = app.indexOf("function coachTodayOpsFromAi(ops){"), b = app.indexOf("let coachAskingQ", a);
  const active = {exercises:[{uid:"b1", exId:BIKE.id, name:BIKE.n, kind:"cardio", target:{sets:4, reps:"30 s hard", rest:60}, sets:[]}]};
  const ctx = {ACTIVE:active, RWCoachActions:C, coachKnownExercises:() => LIB, S:{settings:{units:"lb"}}, prog:() => plan(),
    kindOf:x => x.p === "cardio" ? "cardio" : "strength", coachEnsureExercise:n => LIB.find(x => x.n === n), JSON, Number, String, Object, Array};
  vm.createContext(ctx); vm.runInContext(app.slice(a, b) + "\nthis.ops=coachTodayOpsFromAi;", ctx);
  const [pre] = plain(ctx.ops([{op:"change", exercise:BIKE.n, rounds:12, workSeconds:45, recoverySeconds:60}]));
  assert.deepEqual([pre.op, pre.rounds, pre.workSeconds, pre.recoverySeconds], ["cardio_prescribe", 12, 45, 60]);
  const [swap] = plain(ctx.ops([{op:"replace", from:BIKE.n, to:BIKE.n, rounds:8, workSeconds:40, recoverySeconds:80}]));
  assert.equal(swap.op, "swap"); assert.deepEqual([swap.cardioItem.sets, swap.cardioItem.reps, swap.cardioItem.rest], [8, "40 s hard", 80]);
  const [miss] = plain(ctx.ops([{op:"replace", from:BIKE.n, to:BIKE.n, rounds:8, workSeconds:40}]));
  assert.equal(miss.op, "?"); assert.match(miss.error, /ask how long the easy recovery/);
  // Applying it: unsaid values keep the block's own (12 rounds keeps 30 s hard / 60 s easy).
  assert.match(app, /workSeconds:c\.workSeconds\?\?\(Number\.isFinite\(priorWork\)\?priorWork:undefined\),recoverySeconds:c\.recoverySeconds\?\?prior\.rest/);
});
