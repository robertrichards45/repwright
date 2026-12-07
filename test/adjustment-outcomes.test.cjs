// RW-P47.05: outcomes of check-in adjustments; reported effort kept separate from measured completion.
const test = require("node:test");
const assert = require("node:assert");
const A = require("../public/session-adjust.js");
const day = 864e5;
const sess = (i, {level = "light", applied = true, done = 3, planned = 3, effort, rpe, warm = 1} = {}) => ({
  id:"s" + i, start:i * day, end:i * day + 3600e3, readiness:level ? {level, applied} : undefined,
  exercises:[{uid:"u", name:"Bench", feedback:effort ? {effort} : undefined,
    sets:[...Array(warm)].map(() => ({t:"w", done:true})).concat([...Array(planned)].map((_, k) => ({t:"n", done:k < done, rpe:rpe ?? ""})))}]});

test("groups low-readiness days by whether the suggestion was used, and measures the next session too", () => {
  const list = [sess(1, {done:3}), sess(2, {level:null, done:3}), sess(3, {done:3, effort:"right"}), sess(4, {level:null}),
    sess(5, {done:3}), sess(6, {level:null}), sess(7, {applied:false, done:1, effort:"hard"}), sess(8, {level:null, done:2}),
    sess(9, {applied:false, done:2}), sess(10, {level:null, done:2}), sess(11, {applied:false, done:2, rpe:"10"}), sess(12, {level:null, done:1})];
  const r = A.adjustmentOutcomes(list);
  assert.strictEqual(r.eased.count, 3); assert.strictEqual(r.kept.count, 3);
  assert.strictEqual(r.eased.completion, 1);
  assert.ok(Math.abs(r.kept.completion - 5 / 9) < 1e-9, "warm-ups are not counted");
  assert.strictEqual(r.eased.nextCompletion, 1);
  assert.ok(Math.abs(r.kept.nextCompletion - 5 / 9) < 1e-9);
  assert.strictEqual(r.eased.reportedEffort, 1, "only sessions with reported effort count");
  assert.strictEqual(r.kept.reportedHard, 2, "a hard check-in and RPE 10 are both reported effort");
  assert.ok(r.comparable);
  assert.match(r.sources.effort, /reported/);
});

test("not comparable until both groups have enough sessions; keep, urgent and unfinished days are left out", () => {
  const list = [sess(1), sess(2), sess(3, {applied:false}), sess(4, {level:"keep"}), sess(5, {level:"urgent", applied:false}), {...sess(6), end:null}];
  const r = A.adjustmentOutcomes(list);
  assert.strictEqual(r.eased.count, 2); assert.strictEqual(r.kept.count, 1);
  assert.strictEqual(r.comparable, false);
  assert.strictEqual(A.adjustmentOutcomes([]).eased.count, 0);
});
