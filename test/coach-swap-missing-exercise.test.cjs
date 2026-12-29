"use strict";
// Owner report (2026-12-29): Coach tried to swap exercises that weren't in the plan. When an update names an exercise
// that isn't in that workout, the reply lists what IS there (and the days the exercise is on), so the AI corrects
// itself from the plan instead of guessing another name.
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../public/coach-actions.js");
const LIB = [["cable-curl","Cable curl","biceps"],["machine-curl","Machine curl","biceps"],["hammer-curl","Hammer curl","biceps"],
  ["barbell-bench-press","Barbell bench press","hpush"],["lat-pulldown","Lat pulldown","vpull"]].map(([id, n, p]) => ({id, n, p, m:"x", s:"", e:"db", r:0, f:""}));
const plan = () => ({id:"p", weeksTotal:4, blocks:[{name:"Base", weeks:[1,2,3,4], days:[
  {dow:1, name:"Push", items:[{exId:"barbell-bench-press", ex:"Barbell bench press", kind:"main", sets:3, reps:"8"}]},
  {dow:4, name:"Pull", items:[{exId:"lat-pulldown", ex:"Lat pulldown", kind:"main", sets:3, reps:"10"}, {exId:"machine-curl", ex:"Machine curl", kind:"acc", sets:3, reps:"12"}]}]}]});
const swap = (day, exercise) => C.planEdit(plan(), {scope:"program", days:[{day, mode:"update", items:[{exercise, to:"Hammer curl"}]}]}, {currentWeek:1, todayDow:3}, LIB);

test("swapping an exercise that isn't in that workout names what the workout has and where the exercise is", () => {
  const r = swap("monday", "Machine curl");
  assert.ok(r.invalid, "nothing is guessed or added");
  assert.match(r.invalid, /Machine curl isn't in that workout \(it has Barbell bench press\)/);
  assert.match(r.invalid, /Machine curl is on thursday/i);
});
test("an exercise that's nowhere in the plan gets the workout's real list", () => {
  const r = swap("thursday", "Cable curl");
  assert.match(r.invalid, /Cable curl isn't in that workout \(it has Lat pulldown, Machine curl\)/);
  assert.doesNotMatch(r.invalid, /Cable curl is on/);
  assert.doesNotMatch(r.invalid, /needs sets and reps/, "a swap is not an addition");
});
test("the right exercise on the right day swaps as before", () => {
  const r = swap("thursday", "Machine curl");
  assert.equal(r.invalid, undefined, r.invalid);
  assert.deepEqual(r.next.blocks[0].days.find(d => d.dow === 4).items.map(i => i.exId), ["lat-pulldown", "hammer-curl"]);
});
