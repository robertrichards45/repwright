// "Next time" verdict from one workout's logged numbers (RWProgression.nextTime, 2026-12-22).
// Owner: suggestions must follow the evidence in either direction, never an arbitrary cut.
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../public/progression.js");

const lift = (reps, w, target, {rpe = "", feedback, hard = 0, sets} = {}) => ({
  name:"Barbell bench press", kind:"strength", target:{sets:sets ?? reps.length, reps:target}, feedback,
  sets:reps.map((r, i) => ({t:"n", done:r != null, r:r == null ? "" : String(r), w:String(w), u:"lb", rpe,
    feedback:i < hard ? {effort:"hard"} : undefined})),
});

test("every set at the top of the range goes heavier by one step, with the exact weight", () => {
  const v = P.nextTime(lift([10, 10, 10], 185, "8-10"));
  assert.equal(v.direction, "up");
  assert.equal(v.next, 190);
  assert.match(v.text, /go to 190 lb \(up 5 lb\)/);
});

test("a fixed rep target (5x5) can go heavier too", () => {
  const v = P.nextTime(lift([5, 5, 5, 5, 5], 135, "5"));
  assert.equal(v.direction, "up");
  assert.equal(v.next, 140);
});

test("the equipment step is used when the app knows it", () => {
  assert.equal(P.nextTime(lift([10, 10, 10], 50, "8-10"), {step:() => 2.5}).next, 52.5);
});

test("most sets well short of the target goes lighter by one step, never a share of sets", () => {
  const v = P.nextTime(lift([8, 5, 4], 120, "8-10"));
  assert.equal(v.direction, "down");
  assert.equal(v.next, 115);
  assert.doesNotMatch(v.text, /%|half/);
});

test("reps inside the range hold and say what earns the next step", () => {
  const v = P.nextTime(lift([9, 8, 8], 180, "8-10"));
  assert.equal(v.direction, "hold");
  assert.match(v.text, /Stay at 180 lb.*every set reaches 10 reps, go up 5 lb/);
});

test("missed sets with good reps hold the weight instead of cutting it", () => {
  const v = P.nextTime(lift([10, 10, null, null], 180, "8-10"));
  assert.equal(v.direction, "hold");
  assert.match(v.text, /2 of 4 sets.*Finish all 4 sets/);
});

test("pain never adds weight", () => {
  const v = P.nextTime(lift([10, 10, 10], 185, "8-10", {feedback:{effort:"pain"}}));
  assert.equal(v.direction, "hold");
  assert.equal(v.safety, true);
});

test("all reps made at the limit (RPE 10 or logged hard) holds; it doesn't go up or down", () => {
  assert.equal(P.nextTime(lift([10, 10, 10], 185, "8-10", {rpe:"10"})).direction, "hold");
  assert.equal(P.nextTime(lift([10, 10, 10], 185, "8-10", {hard:2})).direction, "hold");
  assert.equal(P.nextTime(lift([10, 10, 10], 185, "8-10", {rpe:"8"})).direction, "up");
  assert.equal(P.nextTime(lift([10, 10, 10], 185, "8-10", {rpe:"9"})).direction, "hold");
});

test("nothing to judge returns null", () => {
  assert.equal(P.nextTime({...lift([10], 185, "8-10"), skipped:true}), null);
  assert.equal(P.nextTime({...lift([10], 185, "8-10"), kind:"cardio"}), null);
  assert.equal(P.nextTime(lift([null, null], 185, "8-10")), null);
});
