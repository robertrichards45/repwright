// BR3-28.01: Guided Coach starts at the right phase.
const test = require("node:test");
const assert = require("node:assert");
const P = require("../public/workout-phases.js");
const G = require("../public/guided-coach.js");
const workout = (extra = {}) => ({exercises:[{kind:"strength", sets:[{t:"n", done:false}, {t:"n", done:false}]}], ...extra});
const next = w => ({e:w.exercises[0], si:0});

test("no plan warm-up: optional general warm-up first, never claims work was done", () => {
  const w = workout(), cue = P.nextGuidedCue(w, next(w));
  assert.strictEqual(cue.phase, "warmup"); assert.strictEqual(cue.general, true);
  assert.match(cue.message, /optional warm-up/); assert.match(cue.message, /skip warm-up/);
  assert.strictEqual(P.records(w).warmup, undefined);
});
test("offer off, a recorded skip, started work, intervals and runs: no general offer", () => {
  const w = workout();
  assert.strictEqual(P.nextGuidedCue(w, next(w), Date.now(), {offerGeneral:false}), null);
  const skipped = workout({prePost:{version:1, warmup:{status:"skipped", category:"general", at:1}}});
  assert.strictEqual(P.nextGuidedCue(skipped, next(skipped)), null);
  const started = workout(); started.exercises[0].sets[0] = {t:"n", done:true, w:"135", r:"8"};
  assert.strictEqual(P.nextGuidedCue(started, next(started))?.phase, undefined);
  assert.strictEqual(P.nextGuidedCue(workout({interval:{}}), next(workout())), null);
  assert.strictEqual(P.nextGuidedCue(workout({outdoorRun:{}}), next(workout())), null);
});
test("planned warm-up keeps its own cue and note", () => {
  const w = workout({warmupNote:"5 min bike"}), cue = P.nextGuidedCue(w, next(w));
  assert.match(cue.message, /planned warm-up/); assert.strictEqual(cue.showNote, true); assert.ok(!cue.general);
});
test("after the final set, guided cool-down is optional and a saved target still takes precedence", () => {
  const w = workout(); w.exercises[0].sets.forEach(z => { z.done = true; z.w = "135"; z.r = "8"; });
  const cue = P.nextGuidedCue(w, null);
  assert.strictEqual(cue.phase, "cooldown");
  assert.strictEqual(cue.general, true);
  assert.match(cue.message, /finish your workout/);
  assert.strictEqual(P.records(w).cooldown, undefined);
  w.phaseTargets={version:1,cooldown:4};
  assert.match(P.nextGuidedCue(w,null).message,/planned cool-down.*4 minutes/);
});
test("'I already warmed up' asks for minutes; it never records a guess", () => {
  for (const t of ["I already warmed up", "already warmed up", "I warmed up at home"])
    assert.deepStrictEqual(G.parse(t), {type:"workout_phase_finished", phase:"warmup"}, t);
  assert.strictEqual(G.parse("warmed up the engine").type, "question");
});
