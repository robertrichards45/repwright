// Builder history: what logged workouts say for a new plan. Synthetic sessions, no storage.
const test = require("node:test"), assert = require("node:assert/strict");
const H = require("../public/builder-history.js");
const DAY = 864e5, now = Date.UTC(2026, 11, 16);
const set = (extra = {}) => ({t:"n", w:"100", r:"8", done:true, ...extra});
const session = (daysAgo, ...ids) => ({start:now - daysAgo * DAY, exercises:ids.map(id => ({exId:id, sets:[set(), set()]}))});
const lookup = id => ({id, n:id.replace(/-/g, " ")});

test("no log: nothing to say and nothing favored", () => {
  const s = H.summarize([], {now});
  assert.equal(s.workouts, 0); assert.deepEqual(s.familiar, []); assert.deepEqual(H.explain(s), []);
  assert.equal(H.summarize(undefined, {now}).workouts, 0);
});

test("regular exercises are familiar; a one-off, an unfinished one and a painful one are not", () => {
  const sessions = [session(3, "back-squat", "leg-press"), session(10, "back-squat", "dumbbell-curl"), session(17, "back-squat", "leg-press"),
    {start:now - 20 * DAY, exercises:[{exId:"leg-curl", sets:[{...set(), done:false}]}]}, {start:now - 24 * DAY, exercises:[{exId:"leg-curl", sets:[{...set(), done:false}]}]},
    {start:now - 5 * DAY, exercises:[{exId:"lunge", sets:[set()]}]}, {start:now - 12 * DAY, exercises:[{exId:"lunge", sets:[set({feedback:{effort:"pain"}})]}]}];
  const s = H.summarize(sessions, {now, lookup});
  assert.deepEqual(s.familiar, ["back-squat", "leg-press"]);
  assert.deepEqual(s.avoidFamiliar, ["lunge"]);
  assert.equal(s.returning, false);
  assert.equal(s.recentWorkouts, 5);
  assert.match(H.explain(s).join(" "), /back squat, leg press/);
});

test("a break of four weeks after a real log is a returning start; a brand-new log isn't", () => {
  const old = [40, 47, 54, 61].map(d => session(d, "back-squat"));
  const s = H.summarize(old, {now});
  assert.equal(s.returning, true); assert.equal(s.daysSinceLast, 40);
  assert.match(H.explain(s).join(" "), /40 days ago, so the plan starts with fewer sets/);
  assert.match(H.explain(s, {gentleStart:false}).join(" "), /Coach was told your last logged workout was 40 days ago/);
  assert.equal(H.summarize([session(40, "back-squat")], {now}).returning, false);
  assert.equal(H.summarize([session(400, "x"), session(401, "x"), session(402, "x"), session(403, "x")], {now}).familiar.length, 0);
});

test("warm-up sets and future dates don't count", () => {
  const s = H.summarize([{start:now - DAY, exercises:[{exId:"a", sets:[{...set(), t:"w"}]}]}, session(-2, "b")], {now});
  assert.equal(s.workouts, 0);
});
