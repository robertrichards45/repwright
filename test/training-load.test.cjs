// Training load and recovery check: compares this week's hard sets with the athlete's usual week and reads
// their own check-ins and set feedback. Pure; never changes sessions.
const test = require("node:test"), assert = require("node:assert/strict");
const {trainingLoad, hardSetsOf} = require("../public/training-load.js");
const DAY = 86400000, NOW = Date.UTC(2026, 11, 14, 12);
const session = (daysAgo, sets, extra = {}) => ({id: "s" + daysAgo + Math.random(), start: NOW - daysAgo * DAY, exercises: [{exId: "x", kind: "strength",
  sets: [{t: "w", done: true}, ...Array.from({length: sets}, () => ({t: "n", done: true, w: "100", r: "8", ...(extra.set || {})}))]}], ...(extra.session || {})});

test("hard sets count completed working sets only", () => {
  const s = {exercises: [{kind: "strength", sets: [{t: "w", done: true}, {t: "n", done: true, rir: "0"}, {t: "n", done: false}, {t: "n", done: true, feedback: {effort: "pain"}}]},
    {kind: "strength", skipped: "pain", sets: [{t: "n", done: true}]}, {kind: "cardio", sets: [{done: true}]}]};
  assert.deepEqual(hardSetsOf(s), {n: 2, rirKnown: 1, nearFailure: 1, pain: 1});
});

test("a steady month is ok and a big jump asks for a lighter week", () => {
  const usual = [8, 10, 15, 17, 22, 24].map(d => session(d, 10)); // ~20 sets a week for 3 weeks
  const steady = trainingLoad([...usual, session(1, 10), session(3, 10)], {now: NOW});
  assert.equal(steady.status, "ok"); assert.equal(steady.usual, 20); assert.equal(steady.acute, 20);
  const jump = trainingLoad([...usual, session(1, 12), session(2, 12), session(4, 12)], {now: NOW});
  assert.equal(jump.status, "recover"); assert.match(jump.reasons[0], /36 hard sets in the last 7 days, 80% more than your usual 20/);
  const mild = trainingLoad([...usual, session(1, 14), session(3, 13)], {now: NOW});
  assert.equal(mild.status, "watch");
});

test("check-ins asking for easier sessions and pain trigger the check without load data", () => {
  const eased = [1, 3, 6].map(d => session(d, 6, {session: {readiness: {level: "ease"}}}));
  const r = trainingLoad(eased, {now: NOW});
  assert.equal(r.status, "recover"); assert.equal(r.usual, null);
  assert.match(r.reasons.join(" "), /asked for an easier session 3 times/);
  const pain = trainingLoad([session(2, 3, {set: {feedback: {effort: "pain"}}})], {now: NOW});
  assert.equal(pain.status, "recover"); assert.match(pain.reasons.join(" "), /3 sets as painful/);
});

test("too little history makes no comparison claim", () => {
  const r = trainingLoad([session(1, 10)], {now: NOW});
  assert.equal(r.status, "ok"); assert.equal(r.usual, null); assert.match(r.advice, /Log a few more weeks/);
});
