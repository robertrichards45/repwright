// Advanced programming checks (programIssues): the specific deficiencies the owner identified are reproduced with
// real catalog exercises — a lunge stack in one session, two leg curls, near-identical chest presses, pulldowns in
// place of rows, cardio before lifting, generic day names — and the builder's own clean plans pass.
const test = require("node:test"), assert = require("node:assert/strict");
global.window = global; require("../public/data.js");
const Q = require("../public/builder-quality.js");
const slug = n => n.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const CAT = new Map(RW.EX_RAW.map(([n, m, s, e, p]) => [slug(n), {id: slug(n), n, m, p, e}]));
const lookup = id => CAT.get(id);
const item = id => { const x = lookup(id); assert.ok(x, `catalog has ${id}`); return {ex: x.n, exId: id, kind: x.p === "cardio" ? "cardio" : "strength", sets: 3, reps: x.p === "cardio" ? "20 min" : "8–12", rest: 90}; };
const day = (dow, name, ids) => ({dow, name, items: ids.map(item)});
const issues = (days, goal = "muscle", more = {}) => Q.programIssues([{name: "Base", weeks: [1], days}], {goal}, {lookup, ...more});
const keys = list => list.map(i => i.key.replace(/-\d.*$/, ""));

test("regression: split squat, Bulgarian split squat and walking lunge in one lower-body session is redundant", () => {
  const r = issues([day(1, "Lower body — hypertrophy", ["back-squat", "dumbbell-split-squat", "rear-foot-elevated-split-squat-bulgarian", "dumbbell-walking-lunge", "romanian-deadlift-barbell"])]);
  const hit = r.find(i => i.key.startsWith("redundant-1-lunge"));
  assert.ok(hit, JSON.stringify(r)); assert.equal(hit.level, "hard"); assert.match(hit.text, /3 lunges or split squats/);
});

test("regression: two leg curls, and flat plus incline plus machine chest presses, are each flagged", () => {
  assert.ok(issues([day(2, "Lower body — strength", ["back-squat", "lying-leg-curl-machine", "seated-leg-curl-machine", "romanian-deadlift-barbell"])])
    .some(i => i.key === "redundant-2-hamcurl" && i.level === "hard"));
  const presses = issues([day(1, "Upper body — hypertrophy", ["barbell-bench-press", "incline-dumbbell-press", "machine-chest-press", "seated-cable-row"])]);
  assert.ok(presses.some(i => i.key === "redundant-1-chestpress" && /3 chest presses/.test(i.text)), JSON.stringify(presses));
});

test("regression: pulldown grips replacing every row is hard when rows are available, advisory when they aren't", () => {
  const week = [day(1, "Upper body — strength", ["barbell-bench-press", "lat-pulldown-wide-grip"]), day(4, "Upper body — strength", ["incline-dumbbell-press", "close-grip-lat-pulldown"])];
  assert.equal(issues(week, "muscle", {eligible: new Set(["seated-cable-row", "lat-pulldown-wide-grip"])}).find(i => i.key === "rows").level, "hard");
  assert.equal(issues(week, "muscle", {eligible: new Set(["lat-pulldown-wide-grip"])}).find(i => i.key === "rows").level, "advisory");
  assert.ok(!issues([day(1, "Upper body — strength", ["barbell-bench-press", "lat-pulldown-wide-grip", "seated-cable-row"])]).some(i => i.key === "rows"));
});

test("regression: cardio before the lifts on a strength or muscle day is flagged; conditioning days may lead with cardio", () => {
  const d = day(1, "Upper body — strength + cycling", ["spin-bike-steady", "barbell-bench-press", "seated-cable-row"]);
  assert.ok(issues([d], "strength").some(i => i.key === "cardio-first-1" && i.level === "hard"));
  assert.ok(!issues([d], "conditioning").some(i => i.key.startsWith("cardio-first")));
  assert.ok(!issues([day(1, "Upper body — strength + cycling", ["barbell-bench-press", "seated-cable-row", "spin-bike-steady"])], "strength").some(i => i.key.startsWith("cardio-first")));
});

test("regression: activity-numbered or generic day names ('Cycling 1', 'Other cardio 3', 'Day 2') are flagged", () => {
  for (const name of ["Cycling 1", "Other cardio 3", "Weights and strength machines 2", "Day 2", "Workout 4"])
    assert.ok(issues([day(1, name, ["back-squat"])]).some(i => i.key === "name-1"), name);
  assert.ok(!issues([day(1, "Upper body — strength + cycling", ["barbell-bench-press"])]).some(i => i.key.startsWith("name")));
});

test("muscle-focus days may repeat a movement on purpose; broad days may not", () => {
  const arms = issues([day(1, "Biceps & triceps", ["barbell-curl", "cable-triceps-pressdown-bar", "cable-triceps-pressdown-rope"])]);
  assert.ok(!arms.some(i => i.key.startsWith("redundant")), JSON.stringify(arms));
  const chest = issues([day(1, "Chest", ["barbell-bench-press", "incline-dumbbell-press", "machine-chest-press"])]);
  assert.ok(!chest.some(i => i.key.startsWith("redundant")));
});

test("back-to-back heavy leg days and repeated exercises on consecutive days are recovery advisories", () => {
  const r = issues([day(1, "Lower body — strength", ["back-squat", "romanian-deadlift-barbell"]), day(2, "Lower body — strength", ["back-squat", "leg-press-standard-stance"])]);
  assert.equal(r.find(i => i.key === "lower-recovery-1")?.level, "advisory");
  assert.equal(r.find(i => i.key === "repeat-1")?.level, "advisory");
  assert.ok(!issues([day(1, "Lower body — strength", ["back-squat"]), day(3, "Lower body — strength", ["back-squat"])]).some(i => /recovery|repeat/.test(i.key)));
});

test("review: programming defects block only in strict mode; otherwise they are plain notes (manual, AI and Coach plans)", () => {
  const blocks = [{name: "Base", weeks: [1], days: [day(1, "Lower body — hypertrophy", ["back-squat", "dumbbell-split-squat", "dumbbell-walking-lunge", "romanian-deadlift-barbell"])]}];
  const base = {lookup, estMinutes: () => 30};
  const soft = Q.review(blocks, {goal: "muscle", minutes: "60"}, base);
  assert.ok(!soft.critical.some(i => i.key.startsWith("redundant")));
  assert.ok(soft.warnings.some(i => i.key.startsWith("redundant")));
  assert.ok(Q.review(blocks, {goal: "muscle", minutes: "60"}, {...base, strictProgramming: true}).critical.some(i => i.key.startsWith("redundant")));
  assert.ok(soft.checks.includes("No redundant movements"));
});

test("a well-built upper/lower week has no programming issues and explains its strategy", () => {
  const week = [
    day(1, "Upper body — strength + cycling", ["barbell-bench-press", "seated-cable-row", "lat-pulldown-wide-grip", "spin-bike-steady"]),
    day(2, "Lower body — strength", ["back-squat", "romanian-deadlift-barbell", "dumbbell-walking-lunge", "lying-leg-curl-machine"]),
    day(4, "Upper body — strength", ["incline-dumbbell-press", "seated-cable-row", "close-grip-lat-pulldown", "seated-overhead-press-barbell"]),
    day(5, "Lower body — strength", ["leg-press-standard-stance", "dumbbell-reverse-lunge", "seated-leg-curl-machine"])
  ];
  assert.deepEqual(issues(week, "strength"), []);
  const why = Q.explainPlan({blocks: [{days: week}]}, {goal: "strength", days: 4, split: "upperLower"}, {lookup}).join(" ");
  assert.match(why, /different movements/); assert.match(why, /lifting comes first/); assert.match(why, /at least a day between/);
});

test("weekly volume floor: a muscle-goal week that barely trains an area gets an advisory, a balanced one doesn't", () => {
  const thin = issues([day(1, "Upper body — hypertrophy", ["barbell-bench-press", "seated-cable-row"]), day(3, "Lower body — hypertrophy", ["back-squat", "romanian-deadlift-barbell"])], "muscle");
  const low = thin.filter(i => i.key.startsWith("low-volume")).map(i => i.key);
  assert.ok(low.includes("low-volume-chest") && low.includes("low-volume-quads") && !low.includes("low-volume-shoulders"), JSON.stringify(low));
  assert.ok(thin.filter(i => i.key.startsWith("low-volume")).every(i => i.level === "advisory"));
  assert.ok(!issues([day(1, "Upper body — hypertrophy", ["barbell-bench-press"])], "muscle").some(i => i.key.startsWith("low-volume")), "one lifting day is not judged");
});

test("progression: heavy lifts get small steps with a reset, moderate lifts double progression, cardio adds time", () => {
  const d = {dow: 1, name: "Lower body — strength", items: [
    {...item("back-squat"), reps: "5–8"}, {...item("romanian-deadlift-barbell"), reps: "8–12"}, item("spin-bike-steady")]};
  const n = Q.progressionNote(d, {goal: "strength", experience: "intermediate"}, {lookup});
  assert.match(n, /Back squat/); assert.match(n, /10%/); assert.match(n, /2\.5–5 kg/);
  assert.match(n, /every set reaches 12, then add the smallest weight step and start again near 8/);
  assert.match(n, /2–3 minutes a week/);
  assert.match(Q.progressionNote(d, {goal: "strength", experience: "new"}, {lookup}), /3 reps left/);
  assert.match(Q.progressionNote(d, {goal: "strength", experience: "intermediate", recovery: "limited"}, {lookup}), /no more than once a week/);
  assert.equal(Q.progressionNote({items: [item("front-plank")].map(i => ({...i, kind: "mobility"}))}, {goal: "general"}, {lookup}), "");
  assert.match(Q.progressionSummary({blocks: [{days: [d]}]}, {goal: "strength", experience: "intermediate"}), /double progression/);
});

test("regression: a broad day that opens with an isolation exercise before its main lifts is flagged", () => {
  const r = issues([day(1, "Upper body — strength + cycling", ["barbell-curl", "barbell-bench-press", "seated-cable-row"])]);
  assert.ok(r.some(i => i.key === "order-first-1" && i.level === "hard"));
  assert.ok(!issues([day(1, "Arms", ["barbell-curl", "cable-triceps-pressdown-bar"])]).some(i => i.key.startsWith("order-first")));
});
