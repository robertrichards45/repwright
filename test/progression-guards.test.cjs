// RW-17.02/.03: no automatic increase from one set, one session or camera-only logs; large histories stay fast
// and use the most recent comparable sessions.
const test = require("node:test"), assert = require("node:assert");
const P = require("../public/progression.js");
const DAY = 86400000, NOW = Date.UTC(2026, 11, 7, 12);
const target = {sets:3, reps:"6-8"};
const set = (o = {}) => ({t:"n", w:"135", u:"lb", r:"8", rpe:"7", done:true, ...o});
const session = (daysAgo, sets, extra = {}) => ({id:`s${daysAgo}`, start:NOW - daysAgo * DAY, programId:"p",
  exercises:[{exId:"bench", kind:"strength", sets, ...extra}]});
const good = () => [set(), set(), set()];

test("two qualifying sessions on different days are required", () => {
  assert.ok(P.suggest([session(2, good()), session(5, good())], "bench", target, "p", NOW));
  assert.strictEqual(P.suggest([session(2, good())], "bench", target, "p", NOW), null);
  const sameDay = [session(2, good()), {...session(2, good()), id:"x", start:NOW - 2 * DAY + 3600e3}];
  assert.strictEqual(P.suggest(sameDay, "bench", target, "p", NOW), null);
});

test("one set, or fewer sets than planned, never earns an increase", () => {
  assert.strictEqual(P.suggest([session(2, [set()]), session(5, [set()])], "bench", target, "p", NOW), null);
  assert.strictEqual(P.suggest([session(2, [set(), set()]), session(5, good())], "bench", target, "p", NOW), null);
  assert.strictEqual(P.suggest([session(2, [set()]), session(5, [set()])], "bench", {sets:1, reps:"6-8"}, "p", NOW), null);
});

test("camera-only logs (reps counted, no effort reported) never earn an increase", () => {
  const camera = () => [set({rpe:"", source:"camera"}), set({rpe:"", source:"camera"}), set({rpe:"", source:"camera"})];
  assert.strictEqual(P.suggest([session(2, camera()), session(5, camera())], "bench", target, "p", NOW), null);
  assert.strictEqual(P.suggest([session(2, camera()), session(5, good())], "bench", target, "p", NOW), null);
});

test("hard effort, pain or an early stop in either session blocks it", () => {
  for (const extra of [{feedback:{effort:"hard"}}, {feedback:{effort:"pain"}}, {feedback:{stoppedEarly:true}}])
    assert.strictEqual(P.suggest([session(2, good(), extra), session(5, good())], "bench", target, "p", NOW), null);
  assert.strictEqual(P.suggest([session(2, [set(), set({rpe:"9"}), set()]), session(5, good())], "bench", target, "p", NOW), null);
});

test("a 5,000-session history is evaluated quickly and uses the two most recent sessions", () => {
  const history = [];
  for (let d = 1; d <= 5000; d++) history.push(session(d, d <= 4 ? good() : [set({w:"95"}), set({w:"95"}), set({w:"95"})]));
  const t0 = process.hrtime.bigint();
  const ev = P.suggest(history, "bench", target, "p", NOW);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ev && ev[0].weight === 135 && ev[1].weight === 135, JSON.stringify(ev));
  assert.ok(ms < 100, `took ${ms} ms`);
  const t1 = process.hrtime.bigint();
  P.strengthTrend(history, "bench", NOW);
  assert.ok(Number(process.hrtime.bigint() - t1) / 1e6 < 500);
});


test("unfinished working sets cannot be hidden by completed sets",()=>{
  assert.strictEqual(P.suggest([session(2,[...good(),set({done:false})]),session(5,good())],"bench",target,"p",NOW),null);
  assert.strictEqual(P.suggest([session(2,good()),session(5,good())],"bench",{sets:3,reps:"0-8"},"p",NOW),null);
  assert.strictEqual(P.suggest([session(2,[set({r:999}),set(),set()]),session(5,good())],"bench",target,"p",NOW),null);
  assert.ok(P.suggest([session(2,[set({t:"w",done:false}),...good()]),session(5,good())],"bench",target,"p",NOW));
});
test("malformed history inputs fail closed",()=>{
  assert.strictEqual(P.weeklyEvidence(null,"bench",target,"p",NOW),null);
  assert.strictEqual(P.weeklyEvidence([null],"bench",target,"p",NOW),null);
  assert.strictEqual(P.strengthTrend([null],"bench",NOW).status,"insufficient");
  assert.strictEqual(P.strengthStallReview(null,"bench",NOW).status,"insufficient");
});
