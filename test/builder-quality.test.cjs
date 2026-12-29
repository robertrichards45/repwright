// Workout Builder quality engine: deterministic review, scoring, explanations and multi-machine cardio.
const test = require("node:test"), assert = require("node:assert/strict");
const Q = require("../public/builder-quality.js");

const CAT = {
  squat: {p: "squat", m: "quads"}, bench: {p: "hpush", m: "chest"}, ohp: {p: "vpush", m: "shoulders"}, row: {p: "hpull", m: "back"},
  pulldown: {p: "vpull", m: "lats"}, rdl: {p: "hinge", m: "hamstrings"}, curl: {p: "biceps", m: "biceps"}, fly: {p: "fly", m: "chest"},
  bike: {p: "cardio", m: "cardio"}, ell: {p: "cardio", m: "cardio"}, row2: {p: "cardio", m: "cardio"}, intervals: {p: "cardio", m: "cardio"}
};
const lookup = id => CAT[id];
// Same shape as the app's estimate: 1 min setup per exercise, 1 min per set plus rest, cardio by minutes, plus phases.
const estMinutes = day => Math.round(day.items.reduce((a, i) => a + 1 + (Q.minutesOf(i.reps) || i.sets * (1 + (i.rest || 0) / 60)), 0)
  + (day.phaseTargets?.warmup || 0) + (day.phaseTargets?.cooldown || 0));
const S = (exId, sets = 3, extra = {}) => ({ex: exId, exId, kind: "strength", sets, reps: "8–12", rest: 90, ...extra});
const C = (exId, reps, extra = {}) => ({ex: exId, exId, kind: "cardio", sets: 1, reps, rest: 0, ...extra});
const W = {version: 1, warmup: 5, cooldown: 3};
const plan = days => [{name: "Base", weeks: [1, 2], days}];
const cfg = (more = {}) => ({goal: "muscle", experience: "intermediate", minutes: "60", recovery: "unknown", ...more});
const ctx = more => ({lookup, estMinutes, eligible: new Set(Object.keys(CAT)), ...more});

test("a balanced, timed plan passes with no critical failures or warnings", () => {
  const r = Q.review(plan([
    {dow: 1, name: "Full body 1", phaseTargets: W, items: [S("squat"), S("bench"), S("row"), S("rdl", 3)]},
    {dow: 3, name: "Full body 2", phaseTargets: W, items: [S("rdl"), S("ohp"), S("pulldown"), S("squat", 2)]},
    {dow: 5, name: "Full body 3", phaseTargets: W, items: [S("squat"), S("bench"), S("row"), S("curl", 2)]}
  ]), cfg(), ctx());
  assert.deepEqual(r.critical, []);
  assert.deepEqual(r.warnings, []);
  assert.ok(r.checks.length >= 8);
});

test("critical failures: over time, duplicates, ineligible exercises, cardio written as sets, intervals with no recovery", () => {
  const r = Q.review(plan([
    {dow: 1, name: "Long day", items: Array.from({length: 4}, () => S("squat", 6, {rest: 180})).map((x, i) => ({...x, exId: ["squat", "bench", "row", "rdl"][i]}))},
    {dow: 2, name: "Dup", items: [S("bench"), S("bench")]},
    {dow: 3, name: "Banned", items: [S("deadlift-from-floor")]},
    {dow: 4, name: "Bike", items: [C("bike", "15 min", {sets: 3})]},
    {dow: 5, name: "Intervals", items: [C("intervals", "30 s brisk", {sets: 6, rest: 0})]}
  ]), cfg({minutes: "45"}), ctx());
  const keys = r.critical.map(c => c.key);
  for (const k of ["time", "duplicate", "eligibility", "cardio-sets", "interval-rest"]) assert.ok(keys.includes(k), k);
  assert.match(r.critical.find(c => c.key === "cardio-sets").text, /continuous cardio but is written as 3 sets/);
});

test("a high score never overrides a safety failure", () => {
  const bad = plan([{dow: 1, name: "X", phaseTargets: W, items: [S("squat"), S("bench"), S("row"), S("deadlift-from-floor")]}]);
  assert.equal(Q.score(bad, cfg(), ctx()).total, 0);
  const good = plan([{dow: 1, name: "X", phaseTargets: W, items: [S("squat"), S("bench"), S("row"), S("rdl")]}]);
  assert.ok(Q.score(good, cfg(), ctx()).total > 50);
});

test("warnings: push/pull imbalance, no lower body for a muscle goal, isolation first, no warm-up", () => {
  const r = Q.review(plan([
    {dow: 1, name: "Upper", items: [S("fly"), S("bench", 4), S("ohp", 4)]},
    {dow: 4, name: "Upper 2", items: [S("bench", 4), S("ohp", 3)]}
  ]), cfg(), ctx());
  const keys = r.warnings.map(w => w.key);
  for (const k of ["balance", "lower", "order-1", "warmup"]) assert.ok(keys.includes(k), k);
  assert.deepEqual(r.critical, []);
});

test("recovery: beginners working the same muscles hard on back-to-back days get a warning", () => {
  const day = dow => ({dow, name: `Legs ${dow}`, phaseTargets: W, items: [S("squat", 4), S("rdl", 4), S("bench", 2), S("row", 2)]});
  const r = Q.review(plan([day(1), day(2)]), cfg({experience: "new"}), ctx());
  assert.ok(r.warnings.some(w => w.key === "recovery" && /quads and hamstrings/.test(w.text)));
  assert.ok(!Q.review(plan([day(1), day(3)]), cfg({experience: "new"}), ctx()).warnings.some(w => w.key === "recovery"));
});

test("weekly volume above the experience flag is reported, not blocked", () => {
  const r = Q.review(plan([1, 3, 5].map(dow => ({dow, name: "Chest", phaseTargets: W, items: [S("bench", 6), S("row", 6)]}))), cfg({experience: "new"}), ctx());
  assert.ok(r.warnings.some(w => /^volume-chest/.test(w.key)));
  assert.deepEqual(r.critical, []);
});

test("fat-loss goal without any cardio is flagged", () => {
  const r = Q.review(plan([{dow: 1, name: "FB", phaseTargets: W, items: [S("squat"), S("row"), S("bench")]}]), cfg({goal: "fatloss"}), ctx());
  assert.ok(r.warnings.some(w => w.key === "cardio"));
});

test("multi-machine cardio: no block exceeds the cap, total time preserved, no machine repeated", () => {
  const plan30 = Q.splitCardio(30, ["bike", "ell", "row2"], 10);
  assert.deepEqual(plan30.map(s => s.minutes), [10, 10, 10]);
  assert.deepEqual(plan30.map(s => s.machine), ["bike", "ell", "row2"]);
  const plan25 = Q.splitCardio(25, ["bike", "ell"], 15);
  assert.deepEqual(plan25.map(s => s.minutes), [13, 12]);
  assert.equal(Q.splitCardio(25, ["bike"], 10), null, "one machine cannot be split without repeating it");
  assert.deepEqual(Q.splitCardio(12, ["bike"], 15), [{machine: "bike", minutes: 12}]);
  assert.deepEqual(Q.splitCardio(20, ["bike", "ell"], 0), [{machine: "bike", minutes: 20}], "no cap leaves one block");
});

test("explanations are plain language and reflect experience, recovery and splits", () => {
  assert.match(Q.explainItem(S("squat", 2), CAT.squat, cfg({experience: "new"})), /main leg-strength movement.*You're new/);
  assert.match(Q.explainItem(S("row", 2), CAT.row, cfg({recovery: "limited"})), /balance your pressing.*recovery is limited/);
  assert.match(Q.explainItem(S("squat", 3, {rest: 180, reps: "5–8"}), CAT.squat, cfg({goal: "strength"})), /longer rest build strength/);
  assert.match(Q.explainItem(C("bike", "10 min"), CAT.bike, cfg(), {segment: "2 of 3"}), /Part 2 of 3/);
  assert.equal(Q.explainItem(S("x"), undefined, cfg()), "");
  assert.doesNotMatch(Q.explainItem(S("squat", 2), CAT.squat, cfg({experience: "new"}), {dose: false}), /You're new/, "session-level dose is said once");
  assert.match(Q.doseNote(cfg({experience: "returning"})), /start light/);
  assert.match(Q.doseNote(cfg({goal: "strength"})), /longer rest/);
  const lines = Q.explainPlan({blocks: [{name: "Foundation", days: [{name: "Upper body"}, {name: "Lower body"}]}, {name: "Recovery and reassessment", days: []}]}, cfg({days: "4", maxCardioBlock: "10"}));
  assert.match(lines[0], /Upper and lower body/);
  assert.ok(lines.some(l => /lighter recovery week/.test(l)));
  assert.ok(lines.some(l => /no more than 10 minutes on one machine/.test(l)));
  assert.ok(lines.some(l => /never past your equipment's limits/.test(l)));
});

test("plan explanation covers volume, reps and rest, supersets, recovery, rules and kept-out exercises", () => {

  const lib = {sq: {m: "quads"}, bp: {m: "chest"}, row: {m: "back"}};
  const plan = {blocks: [{name: "Foundation", weeks: [1, 2], days: [
    {dow: 1, name: "Full body 1", items: [{exId: "sq", kind: "strength", sets: 3, reps: "5–8", rest: 150}, {exId: "bp", kind: "strength", sets: 3, reps: "8–12", rest: 90, group: "A"}, {exId: "row", kind: "strength", sets: 3, reps: "8–12", rest: 0, group: "A"}]},
    {dow: 3, name: "Conditioning & core 1", items: [{exId: "bike", kind: "cardio", sets: 1, reps: "12 min"}]}]}]};
  const lines = Q.explainPlan(plan, {days: "2", limits: ["spine"], avoid: ""}, {lookup: id => lib[id], keptOut: 2});
  const text = lines.join("\n");
  assert.match(text, /Weekly working sets to start: quads 3, chest 3, back 3/);
  assert.match(text, /lower reps \(5–8\)/);
  assert.match(text, /Rest runs 90–150 s/);
  assert.match(text, /supersets/);
  assert.match(text, /5 rest days a week, plus 1 lighter conditioning-and-core day/);
  assert.match(text, /Your 1 movement rule/);
  assert.match(text, /2 exercises you kept out of your plans were never considered/);
});

test("score rewards goal-aligned work and sessions with a little slack, and never scores a critical failure", () => {
  const strengthDay = {dow: 1, name: "A", items: [{exId: "sq", kind: "strength", sets: 3, reps: "5–8", rest: 150}, {exId: "bp", kind: "strength", sets: 3, reps: "8–12", rest: 90}]};
  const ctxs = {lookup: id => ({sq: {p: "squat", m: "quads"}, bp: {p: "hpush", m: "chest"}})[id], estMinutes: () => 40};
  const heavy = Q.score([{name: "P", weeks: [1], days: [strengthDay]}], {goal: "strength", minutes: "45"}, ctxs);
  const light = Q.score([{name: "P", weeks: [1], days: [{...strengthDay, items: strengthDay.items.map(i => ({...i, reps: "8–12"}))}]}], {goal: "strength", minutes: "45"}, ctxs);
  assert.ok(heavy.parts.goal > light.parts.goal);
  assert.equal(heavy.parts.sustainability, 5);
  const tight = Q.score([{name: "P", weeks: [1], days: [strengthDay]}], {goal: "strength", minutes: "41"}, ctxs);
  assert.equal(tight.parts.sustainability, 3);
  assert.equal(Q.score([{name: "P", weeks: [1], days: [{dow: 1, name: "A", items: []}]}], {goal: "strength", minutes: "45"}, ctxs).total, 0);
});

test("quality score stays on the documented 0–100 scale when every bonus applies", () => {
  const r = Q.score([{name: "P", weeks: [1], days: [
    {dow: 1, name: "Upper body — strength", phaseTargets: W, items: [S("bench"), S("row")]},
    {dow: 3, name: "Lower body — strength", phaseTargets: W, items: [S("squat"), S("rdl")]},
  ]}], {goal: "strength", experience: "intermediate", minutes: "60"}, {
    lookup: id => ({bench: {p: "hpush", m: "chest"}, row: {p: "hpull", m: "back"}, squat: {p: "squat", m: "quads"}, rdl: {p: "hinge", m: "hamstrings"}})[id],
    estMinutes: () => 45,
    preferred: () => true,
  });
  assert.ok(r.total >= 0 && r.total <= 100, `score escaped 0–100: ${r.total}`);
});

test("Workout Builder preserves customer inputs and offers retry/offline fallback on HTTP 504 timeouts and network failures", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const premSrc = fs.readFileSync(path.join(__dirname, "..", "public", "premium.js"), "utf8");
  assert.ok(premSrc.includes("const networkErr = error &&"), "Expected explicit networkErr handling in buildAI catch");
  assert.ok(premSrc.includes("Number(error?.status) >= 500"), "Expected 5xx timeouts/outages to mark buildFailure retryable");
  assert.ok(premSrc.includes("Your choices are kept"), "Expected buildFailure banner to preserve customer choices");
});

test("the whole program is reviewed: copied days, flat phases and shrinking cardio are named; a real program passes", () => {
  const I = (exId, sets = 3, reps = "8–12") => ({exId, ex:exId, kind:"strength", sets, reps, load:""}), walk = m => ({exId:"walk", ex:"Walk", kind:"cardio", sets:1, reps:`${m} min`});
  const A = n => [I("squat", n), I("press", n), I("row", n)], B = n => [I("hinge", n), I("press", n), I("pulldown", n)];
  const block = (weeks, a, b) => ({weeks, days:[{dow:1, items:a}, {dow:4, items:b}]}), keys = (bs, goal = "general") => require("../public/builder-quality.js").programReview(bs, {goal}).map(x => x.key);
  assert.deepStrictEqual(keys([block([1], [...A(2), walk(10)], B(2)), block([2], [...A(3), walk(12)], B(3))]), []);
  assert.deepStrictEqual(keys([block([1], A(2), A(2))]), ["same-0"]);
  assert.deepStrictEqual(keys([block([1], [...A(2), walk(10)], B(2)), block([2], [...A(2), walk(6)], B(2))]), ["flat-1", "cardio-1"]);
  assert.deepStrictEqual(keys([block([1], [...A(2), walk(10)], B(2)), block([2], [...A(3), walk(6)], B(3))], "strength"), []);
});
