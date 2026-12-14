// Coach requests from the Workout Builder directive (§15) that run on the device: moving a planned day named by
// what it trains ("move leg day to Thursday") and asking for an easier day today ("I barely slept").
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../public/coach-actions.js"), A = require("../public/session-adjust.js");

test("a planned day named by what it trains is moved to a weekday", () => {
  assert.deepEqual(C.parseDayMove("Move leg day to Thursday."), {fromName:"leg", to:4, swap:false, scope:null});
  assert.equal(C.parseDayMove("move my upper body workout to friday every week").scope, "program");
  assert.equal(C.parseDayMove("push leg day to saturday next week").nextWeek, true);
  assert.deepEqual(C.parseDayMove("move my Tuesday workout to Wednesday"), {from:2, to:3, swap:false, scope:null});
  assert.equal(C.parseDayMove("move squats to thursday"), null);
  assert.equal(C.parseDayMove("should I move leg day to thursday?"), null);
});

test("the named day is found among the planned day names, and several matches are reported", () => {
  const P = {blocks:[{weeks:[1, 2], days:[{dow:1, name:"Upper A"}, {dow:3, name:"Lower A"}, {dow:5, name:"Upper B"}]},
    {weeks:[3], days:[{dow:2, name:"Legs"}]}]};
  assert.deepEqual(C.namedPlanDay(P, "leg", 1), {dow:3, name:"Lower A"});
  assert.deepEqual(C.namedPlanDay(P, "legs", 3), {dow:2, name:"Legs"});
  assert.equal(C.namedPlanDay(P, "upper body", 1).ambiguous.length, 2);
  assert.equal(C.namedPlanDay(P, "push", 1), null);
});

test("an easier day today is told apart from making the program easier", () => {
  assert.deepEqual(C.parseEasierToday("Give me something easier because I barely slept."), {sleep:"poor"});
  assert.deepEqual(C.parseEasierToday("go easy on me today, I'm wiped"), {energy:"low"});
  assert.deepEqual(C.parseEasierToday("take it easy today"), {});
  for (const q of ["make my workouts easier", "make my workouts easier from now on", "I want an easier program", "is it easier to squat or deadlift?", "easier"])
    assert.equal(C.parseEasierToday(q), null, q);
});

test("the check-in counts an explicit ask for an easier day, so with poor sleep it suggests an easier session", () => {
  const said = A.parseCheckIn("Give me something easier because I barely slept.");
  assert.equal(said.askedEasier, true);
  assert.equal(said.sleep, "poor");
  assert.equal(A.parseCheckIn("not any easier please").askedEasier, undefined);
  const w = {exercises:[{uid:"a", name:"Bench", kind:"strength", rest:120, sets:[{w:185, r:8}, {w:185, r:8}, {w:185, r:8}]}]};
  const p = A.proposeReadiness(w, said, {});
  assert.equal(p.level, "ease");
  assert.match(p.reasons[0], /you asked for an easier session/);
  assert.ok(p.changes.some(c => c.type === "load" && c.factor < 1));
  assert.equal(A.proposeReadiness(w, {sleep:"poor"}, {}).level, "steady");
});
