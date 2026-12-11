// BR3-13: deterministic plateau and deload checks against long histories (RW-17.01 plateau review).
// A 156-week synthetic history is replayed week by week; each evaluation passes the FULL history and
// moves `now`, so later weeks are also exercised as future rows that must be ignored.
const test = require("node:test"), assert = require("node:assert/strict");
const P = require("../public/progression.js");

const DAY = 86400000, WEEKS = 156;
// Noon UTC keeps every row on the same calendar day for any runner time zone between UTC-11 and UTC+11.
const START = Date.UTC(2024, 0, 3, 12);
const at = k => START + k * 7 * DAY;
const evalAt = k => at(k) + 2 * DAY;
const target = {sets:3, reps:"8-10"};
const DELOADS = new Set([40, 82, 94, 106, 118, 130, 142, 154]);

// Phases: progression, plateau, one deload, plateau, progression, long plateau with a deload every 12 weeks.
function plannedWeight(k) {
  if (DELOADS.has(k)) return k < 70 ? 120 : 200;
  if (k <= 29) return 100 + 5 * Math.floor(k / 3);
  if (k <= 49) return 150;
  if (k <= 69) return 150 + 5 * (k - 49);
  return 250;
}
const sets = (w, {reps = 10, rpe = 7, unit = "lb", warmup = false} = {}) => [
  ...(warmup ? [{t:"w", done:true, w:Math.round(w / 2), u:unit, r:8, rpe:3}] : []),
  ...Array.from({length:3}, () => ({t:"n", done:true, w, u:unit, r:reps, rpe}))
];
function benchSession(k, opts = {}) {
  const w = opts.weight ?? plannedWeight(k);
  return {id:`bench-${k}`, start:at(k), programId:"plan", exercises:[{exId:"bench", kind:"strength", target,
    sets:sets(w, {rpe:DELOADS.has(k) ? 5 : 7, ...opts})}]};
}
const history = (edit = () => {}) => {
  const rows = [];
  for (let k = 0; k < WEEKS; k++) { const s = benchSession(k); if (edit(s, k) !== false) rows.push(s); }
  return rows;
};
// Unrelated rows a real log contains: other lifts, other programs, marked-done days and malformed imports.
function withNoise(rows) {
  const noisy = rows.map(s => structuredClone(s));
  noisy.forEach(s => s.exercises[0].sets.unshift({t:"w", done:true, w:45, u:"lb", r:10, rpe:3}));
  for (let k = 0; k < WEEKS; k++) {
    noisy.push({id:`squat-${k}`, start:at(k) + 2 * DAY, programId:"plan",
      exercises:[{exId:"squat", kind:"strength", sets:sets(200 + k)}]});
    noisy.push({id:`run-${k}`, start:at(k) + 4 * DAY, programId:"cardio", exercises:[{exId:"run", kind:"cardio"}]});
    noisy.push({id:`done-${k}`, start:at(k) + 5 * DAY, programId:"cardio", completionOnly:true});
    if (k % 10 === 0) noisy.push({id:`bad-${k}`, start:NaN, programId:"plan",
      exercises:[{exId:"bench", kind:"strength", sets:sets(999)}]});
  }
  return noisy;
}
const statuses = (rows, from = 0, to = WEEKS) => {
  const out = [];
  for (let k = from; k < to; k++) out.push(P.strengthStallReview(rows, "bench", evalAt(k)).status);
  return out;
};
const range = (a, b) => Array.from({length:b - a + 1}, (_, i) => a + i);
const EXPECTED_REVIEW = [
  ...range(35, 39), ...range(46, 49), ...range(74, 81), ...range(88, 93), ...range(100, 105),
  ...range(112, 117), ...range(124, 129), ...range(136, 141), ...range(148, 153)
];
const reviewWeeks = list => list.map((s, k) => s === "review" ? k : -1).filter(k => k >= 0);

test("a 156-week history flags a possible stall only for six unchanged weeks between deloads", () => {
  const rows = history(), result = statuses(rows);
  assert.deepEqual(result.slice(0, 5), Array(5).fill("insufficient"));
  assert.deepEqual(reviewWeeks(result), EXPECTED_REVIEW);
  // Every other week is a load change (progression or deload), never a gap, setup or effort artefact.
  result.forEach((s, k) => { if (k >= 5 && s !== "review") assert.equal(s, "changed", `week ${k}`); });
  const last = P.strengthStallReview(rows, "bench", evalAt(39));
  assert.equal(last.weeks, 5);
  assert.deepEqual(last.sessions.map(s => s.id), range(34, 39).reverse().map(k => `bench-${k}`));
});

test("an unchanged lift trained every six days is reviewed across every session in the latest five weeks", () => {
  const rows = Array.from({length:150}, (_, i) => ({...benchSession(30, {rpe:7}), id:`six-${i}`, start:START + i * 6 * DAY}));
  // Six sessions span only 30 days: not yet enough time.
  assert.equal(P.strengthStallReview(rows, "bench", rows[5].start + DAY).status, "gaps");
  for (const i of [6, 60, 149]) {
    const r = P.strengthStallReview(rows, "bench", rows[i].start + DAY);
    assert.equal(r.status, "review", `session ${i}`);
    assert.equal(r.sessions.length, 7);
    assert.equal(r.weeks, 5);
  }
  const spaced = rows.filter((_, i) => i % 2 === 0);
  assert.equal(P.strengthStallReview(spaced, "bench", spaced.at(-1).start + DAY).status, "review");
});

// Twice a week (Mon/Thu) and three times a week (Mon/Wed/Fri) at an unchanged load.
const frequent = (offsets, weeks, edit = () => {}) => {
  const rows = [];
  for (let k = 0; k < weeks; k++) for (const d of offsets) {
    const s = {...benchSession(30, {rpe:7}), id:`f-${k}-${d}`, start:at(k) + d * DAY};
    if (edit(s, k, d) !== false) rows.push(s);
  }
  return rows;
};
const TWICE = [0, 3], THRICE = [0, 2, 4];

test("a lift trained two or three times a week gets a stall review once five weeks are unchanged", () => {
  for (const [offsets, perWeek] of [[TWICE, 2], [THRICE, 3]]) {
    const rows = frequent(offsets, 12);
    const r = P.strengthStallReview(rows, "bench", rows.at(-1).start + DAY);
    assert.equal(r.status, "review", `${perWeek}x`);
    assert.equal(r.weeks, 5);
    // Every session in the span is compared, never a sample of six.
    assert.ok(r.sessions.length >= 5 * perWeek + 1, `${perWeek}x compared ${r.sessions.length}`);
    const ids = rows.slice().reverse().slice(0, r.sessions.length).map(s => s.id);
    assert.deepEqual(r.sessions.map(s => s.id), ids);
    // Under five weeks of history is still not enough time, however many sessions were logged.
    const short = frequent(offsets, 5);
    assert.equal(P.strengthStallReview(short, "bench", short.at(-1).start + DAY).status, "gaps", `${perWeek}x short`);
  }
});

test("a frequent lift is not reviewed when any session in the five-week span changed or was disrupted", () => {
  const latest = rows => rows.at(-1).start + DAY;
  // A heavier set in a mid-span session that the old six-session sample would have skipped.
  const heavier = frequent(THRICE, 12, (s, k, d) => { if (k === 8 && d === 2) s.exercises[0].sets[0].w = 135; });
  assert.equal(P.strengthStallReview(heavier, "bench", latest(heavier)).status, "changed");
  const eased = frequent(TWICE, 12, (s, k, d) => { if (k === 7 && d === 3) s.readiness = {applied:true, level:"ease"}; });
  assert.equal(P.strengthStallReview(eased, "bench", latest(eased)).status, "disrupted");
  const rpe = frequent(TWICE, 12, (s, k, d) => { if (k === 7 && d === 0) s.exercises[0].sets[2].rpe = 9; });
  assert.equal(P.strengthStallReview(rpe, "bench", latest(rpe)).status, "effort_changed");
  const marked = frequent(THRICE, 12);
  marked.push({id:"done", start:at(8) + DAY, programId:"plan", completionOnly:true});
  assert.equal(P.strengthStallReview(marked, "bench", latest(marked)).status, "incomplete");
  // Changes older than the newest five-week span do not block the review.
  const old = frequent(TWICE, 12, (s, k) => { if (k < 5) s.exercises[0].sets[0].w = 95; });
  assert.equal(P.strengthStallReview(old, "bench", latest(old)).status, "review");
  // Two entries on one day inside the span still need checking first.
  const dup = frequent(TWICE, 12);
  dup.push({...benchSession(30, {rpe:7}), id:"dup", start:at(9) + 3 * DAY + 3600000});
  assert.equal(P.strengthStallReview(dup, "bench", latest(dup) + 3600000).status, "same_day");
  // A three-week break inside the span is still a gap.
  const gap = frequent(TWICE, 12, (s, k) => k >= 7 && k <= 9 ? false : undefined);
  assert.equal(P.strengthStallReview(gap, "bench", latest(gap)).status, "gaps");
});

test("strength trend through progression, plateau, a single deload outlier and recovery", () => {
  const rows = history();
  const trend = k => P.strengthTrend(rows, "bench", evalAt(k)).status;
  assert.equal(trend(2), "insufficient");
  assert.equal(trend(38), "steady");
  // One lighter week inside four exposures is an outlier, not a downward trend, and neither is the rebound.
  for (const k of [40, 41, 42, 43]) assert.equal(trend(k), "mixed", `week ${k}`);
  assert.equal(trend(44), "steady");
  assert.equal(trend(50), "mixed");
  for (const k of [51, 55, 69]) assert.equal(trend(k), "higher", `week ${k}`);
  for (const k of [73, 120, 155]) assert.ok(["steady", "mixed"].includes(trend(k)), `week ${k}`);
  assert.equal(trend(81), "steady");
});

test("a lighter deload week never drives a load increase, before or after the deload", () => {
  const rows = history();
  const suggest = k => P.suggest(rows, "bench", target, "plan", evalAt(k));
  assert.equal(suggest(39).length, 2);
  for (const k of [40, 41, 82, 83, 154, 155]) assert.equal(suggest(k), null, `week ${k}`);
  assert.deepEqual(suggest(42).map(e => e.weight), [150, 150]);
  assert.deepEqual(suggest(84).map(e => e.weight), [250, 250]);
  // Reps stuck below the top of the range: a stall can be reviewed but no increase is offered.
  const stuck = history(s => { s.exercises[0].sets.forEach(z => { z.r = 9; }); });
  for (const k of range(35, 39)) {
    assert.equal(P.suggest(stuck, "bench", target, "plan", evalAt(k)), null);
    assert.equal(P.strengthStallReview(stuck, "bench", evalAt(k)).status, "review");
  }
  // Weekly evidence uses only the last 28 days and needs a session in the last 7.
  assert.ok(P.weeklyEvidence(rows, "bench", target, "plan", evalAt(39)));
  assert.equal(P.weeklyEvidence(rows, "bench", target, "plan", at(39) + 10 * DAY), null);
});

test("a readiness-eased deload at full load is a disruption, not stall evidence", () => {
  const rows = history((s, k) => {
    if (k === 40) { s.exercises[0].sets = sets(150); s.readiness = {applied:true, level:"ease"}; }
  });
  const result = statuses(rows, 0, 50);
  assert.deepEqual(result.slice(40, 46), Array(6).fill("disrupted"));
  assert.deepEqual(result.slice(46, 50), Array(4).fill("review"));
  for (const k of range(40, 43)) assert.deepEqual(P.strengthTrend(rows, "bench", evalAt(k)), {status:"modified"});
  assert.equal(P.strengthTrend(rows, "bench", evalAt(44)).status, "steady");
  for (const k of [40, 41]) assert.equal(P.suggest(rows, "bench", target, "plan", evalAt(k)), null);
  assert.ok(P.suggest(rows, "bench", target, "plan", evalAt(42)));
});

test("a marked-done deload day inside the evidence span makes the review incomplete", () => {
  const rows = history((s, k) => { if (k === 40) { delete s.exercises; s.completionOnly = true; } });
  const result = statuses(rows, 0, 50);
  assert.deepEqual(result.slice(41, 46), Array(5).fill("incomplete"));
  assert.deepEqual(result.slice(46, 50), Array(4).fill("review"));
  // Marked-done rows supply no load evidence; the measured sessions either side still compare.
  assert.equal(P.strengthTrend(rows, "bench", evalAt(41)).status, "steady");
  assert.deepEqual(P.suggest(rows, "bench", target, "plan", evalAt(41)).map(e => e.date), [at(41), at(39)]);
});

test("a five-week layoff breaks the stall window, the trend and load advice until training resumes", () => {
  const rows = history((s, k) => {
    if (k > 39 && k < 45) return false;
    if (k >= 45 && k <= 50) s.exercises[0].sets = sets(150);
  });
  for (const k of range(45, 49)) assert.equal(P.strengthStallReview(rows, "bench", evalAt(k)).status, "gaps");
  assert.equal(P.strengthStallReview(rows, "bench", at(39) + 25 * DAY).status, "gaps");
  assert.equal(P.strengthStallReview(rows, "bench", evalAt(50)).status, "review");
  assert.equal(P.strengthTrend(rows, "bench", at(39) + 25 * DAY).status, "insufficient");
  assert.equal(P.strengthTrend(rows, "bench", evalAt(45)).status, "setup");
  assert.equal(P.suggest(rows, "bench", target, "plan", at(39) + 25 * DAY), null);
  assert.equal(P.suggest(rows, "bench", target, "plan", evalAt(45)), null);
  assert.ok(P.suggest(rows, "bench", target, "plan", evalAt(46)));
});

test("unrelated lifts, other programs, warm-ups, undated imports and future rows do not change outcomes", () => {
  const clean = history(), noisy = withNoise(clean);
  assert.deepEqual(statuses(noisy), statuses(clean));
  for (const k of [5, 39, 40, 42, 51, 81, 82, 155]) {
    const now = evalAt(k);
    assert.deepEqual(P.strengthTrend(noisy, "bench", now), P.strengthTrend(clean, "bench", now), `trend ${k}`);
    assert.deepEqual(P.suggest(noisy, "bench", target, "plan", now), P.suggest(clean, "bench", target, "plan", now), `suggest ${k}`);
  }
  // The same lift logged under another program inside the window is a different setup, not a plateau.
  const mixed = history((s, k) => { if (k === 72) s.programId = "other"; });
  assert.equal(P.strengthStallReview(mixed, "bench", evalAt(74)).status, "setup");
  assert.equal(P.strengthStallReview(mixed, "bench", evalAt(78)).status, "review");
});

test("switching units mid-plateau is a setup change until six sessions share the new unit", () => {
  const rows = history((s, k) => { if (k >= 30 && k <= 39) s.exercises[0].sets = sets(68, {unit:"kg"}); });
  const result = statuses(rows, 0, 40);
  assert.deepEqual(result.slice(30, 35), Array(5).fill("setup"));
  assert.deepEqual(result.slice(35, 40), Array(5).fill("review"));
  assert.equal(P.strengthTrend(rows, "bench", evalAt(31)).status, "setup");
  assert.equal(P.strengthTrend(rows, "bench", evalAt(33)).status, "steady");
  assert.equal(P.suggest(rows, "bench", target, "plan", evalAt(30)), null);
  assert.deepEqual(P.suggest(rows, "bench", target, "plan", evalAt(31)).map(e => e.unit), ["kg", "kg"]);
});

test("shuffled long histories give identical results and are never mutated", () => {
  const base = withNoise(history()), snapshot = JSON.stringify(base);
  let seed = 0;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const expected = [39, 40, 46, 81, 155].map(k => [
    P.strengthStallReview(base, "bench", evalAt(k)), P.strengthTrend(base, "bench", evalAt(k)),
    P.suggest(base, "bench", target, "plan", evalAt(k))
  ]);
  for (const s of [1, 7, 42, 2026]) {
    seed = s;
    const shuffled = base.slice();
    for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    const actual = [39, 40, 46, 81, 155].map(k => [
      P.strengthStallReview(shuffled, "bench", evalAt(k)), P.strengthTrend(shuffled, "bench", evalAt(k)),
      P.suggest(shuffled, "bench", target, "plan", evalAt(k))
    ]);
    assert.deepEqual(actual, expected, `seed ${s}`);
  }
  assert.equal(JSON.stringify(base), snapshot);
});

test("replaying every week of a noisy three-year history stays fast", () => {
  const rows = withNoise(history());
  const t0 = process.hrtime.bigint();
  for (let k = 0; k < WEEKS; k++) {
    const now = evalAt(k);
    P.strengthStallReview(rows, "bench", now); P.strengthTrend(rows, "bench", now);
    P.suggest(rows, "bench", target, "plan", now);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 3000, `took ${ms} ms`);
});
