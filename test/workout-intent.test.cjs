// Workout intent validation: plain requests become structured intents, and each exercise is checked against the
// request from catalog muscle metadata alone. Includes the observed upper-body + leg press failure.
const test = require("node:test"), assert = require("node:assert/strict");
global.window = global; require("../public/data.js");
const I = require("../public/workout-intent.js");
const slug = n => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const CAT = new Map(RW.EX_RAW.map(([n, m, s, e, p]) => [slug(n), {id:slug(n), n, m, p}]));
const lookup = id => CAT.get(id);
const day = ids => ({items:ids.map(exId => ({exId, kind:lookup(exId)?.p === "cardio" ? "cardio" : "strength"}))});

test("regression: an upper-body day with a leg press is a failed generation", () => {
  const v = I.validateDay(day(["barbell-bench-press", "leg-press-feet-high-and-wide", "lat-pulldown-wide-grip"]), I.fromFocus("upper"), lookup);
  assert.equal(v.ok, false); assert.equal(v.violations[0].exId, "leg-press-feet-high-and-wide"); assert.match(v.violations[0].reason, /lower body/);
  assert.equal(I.validateDay(day(["barbell-bench-press", "lat-pulldown-wide-grip"]), I.fromFocus("upper"), lookup).ok, true);
});

test("named muscles allow only those muscles; regions, push/pull and conditioning have their own rules", () => {
  const arms = I.parse("biceps and triceps");
  assert.equal(I.check(lookup("barbell-curl"), arms), null);
  assert.match(I.check(lookup("barbell-bench-press"), arms), /chest/);
  assert.match(I.check(lookup("back-squat"), I.fromFocus("upper")), /quads/);
  assert.match(I.check(lookup("barbell-bench-press"), I.fromFocus("lower")), /upper body/);
  assert.equal(I.check(lookup("back-squat"), I.fromFocus("full")), null);
  assert.match(I.check(lookup("back-squat"), I.fromFocus("conditioning")), /strength lift/);
  assert.equal(I.parse("push day").label, "Push");
  assert.equal(I.validateDay(day(["front-plank"]), arms, lookup).ok, false, "no arm work at all is a failure too");
});

test("plain words become intents", () => {
  const p = q => { const r = I.parse(q); return r && [r.focus, r.groups.join("+")]; };
  assert.deepEqual(p("upper body workout for today"), ["upper", ""]);
  assert.deepEqual(p("just arms today"), ["muscles", "arms"]);
  assert.deepEqual(p("bis and tris"), ["muscles", "biceps+triceps"]);
  assert.deepEqual(p("leg day"), ["muscles", "legs"]);
  assert.deepEqual(p("abs"), ["muscles", "core"]);
  assert.deepEqual(p("full body"), ["full", ""]);
  assert.equal(p("something fun"), null);
});

test("repair replaces contradicting exercises with fitting ones, or drops them, and the result revalidates", () => {
  const upper = I.fromFocus("upper"), cands = [...CAT.values()].filter(x => ["hpush", "hpull", "vpull", "leg"].some(p => x.p === p));
  const fixed = I.repairDay(day(["barbell-bench-press", "leg-press-feet-high-and-wide"]), upper, {lookup, candidates:cands, makeItem:x => ({exId:x.id, kind:"strength"})});
  assert.equal(fixed.replaced.length, 1); assert.equal(I.validateDay(fixed.day, upper, lookup).ok, true);
  const none = I.repairDay(day(["barbell-bench-press", "leg-press-feet-high-and-wide"]), upper, {lookup, candidates:[], makeItem:x => x});
  assert.deepEqual(none.dropped, ["Leg press — feet high and wide"]); assert.equal(none.day.items.length, 1);
});
