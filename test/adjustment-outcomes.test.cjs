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

test("invalid readiness and timestamps cannot establish comparison groups",()=>{
  const rows=[sess(1),{...sess(2),readiness:{level:"invented",applied:true}},
    {...sess(3),readiness:{level:"ease",applied:"false"}},{...sess(4),start:NaN},
    {...sess(5),end:Infinity},{...sess(6),end:1},sess(7,{level:"ease",applied:false})];
  const r=A.adjustmentOutcomes(rows);
  assert.strictEqual(r.eased.count,1);
  assert.strictEqual(r.kept.count,1);
  assert.strictEqual(r.comparable,false);
});
test("malformed completion and effort records are not measured performance",()=>{
  const a=sess(1,{warm:0,planned:3,done:1});
  a.exercises[0].sets[1].done="false";
  a.exercises[0].sets[2].rpe=Infinity;
  a.exercises[0].feedback={effort:"unknown"};
  const r=A.adjustmentOutcomes([a]);
  assert.strictEqual(r.eased.completion,0.5);
  assert.strictEqual(r.eased.reportedEffort,0);
  assert.strictEqual(r.eased.reportedHard,0);
  for(const value of [true,"0xA",11,NaN]){
    const row=sess(2,{rpe:value});
    assert.strictEqual(A.adjustmentOutcomes([row]).eased.reportedEffort,0);
  }
  const valid=A.adjustmentOutcomes([sess(3,{rpe:"9.5"})]);
  assert.strictEqual(valid.eased.reportedHard,1);
  assert.strictEqual(valid.eased.reportedEffort,1);
});
