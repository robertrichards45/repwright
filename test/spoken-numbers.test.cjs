// Spoken set check: Coach can only save the reps and weight the person said (public/spoken-numbers.js).
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {numbers, checkSet, sameNumbers} = require("../public/spoken-numbers.js");

test("reads digits, decimals and spoken numbers", () => {
  const v = s => numbers(s).map(n => n.value);
  assert.deepEqual(v("6 at 175"), [6, 175]);
  assert.deepEqual(v("six at one seventy five"), [6, 175]);
  assert.deepEqual(v("twelve at one hundred and thirty five"), [12, 135]);
  assert.deepEqual(v("8 at 22.5 kg"), [8, 22.5]);
  assert.deepEqual(v("ten at two twenty five"), [10, 225]);
  assert.deepEqual(v("five at forty two and a half"), [5, 42.5]);
  assert.deepEqual(v("1,000 lb"), [1000]);
});

test("set numbers, RIR and times are not reps or weight", () => {
  const loads = s => numbers(s).filter(n => n.load).map(n => n.value);
  assert.deepEqual(loads("set 3, 8 reps"), [8]);
  assert.deepEqual(loads("8 reps 2 RIR"), [8]);
  assert.deepEqual(loads("10 reps, rest 90 seconds"), [10]);
  assert.deepEqual(loads("8 with 2 reps in reserve"), [8]);
});

test("only numbers that were said can be saved, and every load number said must be used", () => {
  assert.equal(checkSet({reps:6, weight:175}, "did 6 at 175").ok, true);
  assert.equal(checkSet({reps:8, weight:175}, "did 6 at 175").ok, false);
  assert.equal(checkSet({reps:6}, "did 6 at 175").ok, false, "a dropped weight would save the planned weight");
  assert.equal(checkSet({}, "got 6").ok, false, "a dropped rep count would save the planned reps");
  assert.equal(checkSet({}, "done, log it").ok, true);
  assert.equal(checkSet({reps:6, weight:175}, "").ok, true, "no words to check against (not from a person)");
  assert.deepEqual(checkSet({reps:6, weight:175.3}, "6 at 175"), {ok:true, reps:6, weight:175});
  assert.equal(checkSet({reps:6, weight:176}, "6 at 175").ok, false);
});

test("units must agree", () => {
  assert.equal(checkSet({reps:8, weight:100}, "8 at 100 kilos", {setUnit:"lb"}).ok, false);
  assert.equal(checkSet({reps:8, weight:100, unit:"kg"}, "8 at 100 kilos", {setUnit:"lb"}).ok, true);
  assert.equal(checkSet({reps:8, weight:100}, "8 at 100 kilos", {setUnit:"kg"}).ok, true);
  assert.equal(checkSet({reps:8, weight:135}, "8 at 135 pounds", {setUnit:"lb"}).unit, "lb");
});

test("a retold set must carry the same numbers as what was heard", () => {
  assert.equal(sameNumbers("8 reps at 135 lb", "eight at one thirty five pounds"), true);
  assert.equal(sameNumbers("8 reps at 145 lb", "eight at one thirty five"), false);
  assert.equal(sameNumbers("8 reps", "8 at 135"), false);
  assert.equal(sameNumbers("8 at 60 kg", "8 at 60 pounds"), false);
});
