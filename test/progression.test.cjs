const test = require("node:test");
const assert = require("node:assert/strict");
const {suggest} = require("../public/progression");

const target = {sets:3, reps:"8–12"};
const NOW = Date.parse("2026-01-08");
function session(date, effort = 7, weight = 40) {
  return {start:Date.parse(date), programId:"plan", exercises:[{exId:"row", kind:"strength", sets:Array.from(
    {length:3}, () => ({done:true, t:"n", w:weight, u:"lb", r:12, rpe:effort})
  )}]};
}
test("suggests a load review after two comparable, logged sessions", () => {
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", target, "plan", NOW).length, 2);
});
test("withholds advice after hard effort, missing effort, or changed loads", () => {
  for (const b of [session("2026-01-04",8), session("2026-01-04",""), session("2026-01-04",7,45)]) {
    assert.equal(suggest([session("2026-01-07"), b], "row", target, "plan", NOW), null);
  }
});
test("requires matching program, separate dates, and all planned sets", () => {
  assert.equal(suggest([session("2026-01-07"), session("2026-01-07")], "row", target, "plan", NOW), null);
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", target, "other", NOW), null);
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", {...target,sets:4}, "plan", NOW), null);
});
test("explicit hard effort, pain and early stopping override a low RPE", () => {
  for (const feedback of [{effort:"hard"},{effort:"pain"},{stoppedEarly:true}]) {
    const recent = session("2026-01-07");
    recent.exercises[0].sets[0].feedback = feedback;
    assert.equal(suggest([recent,session("2026-01-04")],"row",target,"plan", NOW),null);
  }
});

test("no increase after a layoff or a long gap between sessions", () => {
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", target, "plan", Date.parse("2026-02-10")), null);
  assert.equal(suggest([session("2026-01-07"), session("2025-11-20")], "row", target, "plan", NOW), null);
  assert.equal(suggest([session("2026-01-07"), session("2025-12-20")], "row", target, "plan", NOW).length, 2);
});

test("a workout eased by the readiness check-in never counts toward an increase", () => {
  const eased = {...session("2026-01-07"), readiness:{applied:true, level:"steady"}};
  assert.equal(suggest([eased, session("2026-01-04")], "row", target, "plan", NOW), null);
  const kept = {...session("2026-01-07"), readiness:{applied:false, level:"ease"}};
  assert.equal(suggest([kept, session("2026-01-04")], "row", target, "plan", NOW).length, 2);
});

test("mixed units, short history, pain and duplicate same-day imports never suggest an increase", () => {
  const kg = session("2026-01-04"); kg.exercises[0].sets.forEach(z => { z.u = "kg"; });
  assert.equal(suggest([session("2026-01-07"), kg], "row", target, "plan", NOW), null);
  assert.equal(suggest([session("2026-01-07")], "row", target, "plan", NOW), null);
  const pain = session("2026-01-07"); pain.exercises[0].sets[1].feedback = {effort:"pain"};
  assert.equal(suggest([pain, session("2026-01-04")], "row", target, "plan", NOW), null);
  const dup = session("2026-01-07"); dup.start += 3600000;
  assert.equal(suggest([dup, session("2026-01-07")], "row", target, "plan", NOW), null);
  const unlogged = session("2026-01-04"); unlogged.exercises[0].sets[2].done = false;
  assert.equal(suggest([session("2026-01-07"), unlogged], "row", target, "plan", NOW), null);
});
