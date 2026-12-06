const test = require("node:test");
const assert = require("node:assert/strict");
const {suggest} = require("../public/progression");

const target = {sets:3, reps:"8–12"};
function session(date, effort = 7, weight = 40) {
  return {start:Date.parse(date), programId:"plan", exercises:[{exId:"row", kind:"strength", sets:Array.from(
    {length:3}, () => ({done:true, t:"n", w:weight, u:"lb", r:12, rpe:effort})
  )}]};
}
test("suggests a load review after two comparable, logged sessions", () => {
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", target, "plan").length, 2);
});
test("withholds advice after hard effort, missing effort, or changed loads", () => {
  for (const b of [session("2026-01-04",8), session("2026-01-04",""), session("2026-01-04",7,45)]) {
    assert.equal(suggest([session("2026-01-07"), b], "row", target, "plan"), null);
  }
});
test("requires matching program, separate dates, and all planned sets", () => {
  assert.equal(suggest([session("2026-01-07"), session("2026-01-07")], "row", target, "plan"), null);
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", target, "other"), null);
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", {...target,sets:4}, "plan"), null);
});
test("explicit hard effort, pain and early stopping override a low RPE", () => {
  for (const feedback of [{effort:"hard"},{effort:"pain"},{stoppedEarly:true}]) {
    const recent = session("2026-01-07");
    recent.exercises[0].sets[0].feedback = feedback;
    assert.equal(suggest([recent,session("2026-01-04")],"row",target,"plan"),null);
  }
});
