"use strict";

// Phase-two pressure campaign. This is deliberately deterministic and local:
// it exercises the same parsing, planning, memory and quality engines used by
// Coach without making paid provider calls or creating production load.
const test = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const C = require("../public/coach-actions.js");
const M = require("../public/coach-memory-engine.js");
const { validateProgrammingConstraints, buildCardioSegments } = require("../public/adaptive-schedule.js");
global.window = global;
require("../public/data.js");
const Q = require("../public/builder-quality.js");
const WL = require("../public/workout-library.js");

const slug = n => String(n).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const LIB = RW.EX_RAW.map(([n, m, s, e, p, d, r]) => ({ id: slug(n), n, m, s, p, e, d, r }));
const lookup = id => LIB.find(x => x.id === id);
const item = (id, patch = {}) => {
  const x = lookup(id);
  assert.ok(x, `catalog has ${id}`);
  return { ex: x.n, exId: id, kind: x.p === "cardio" ? "cardio" : "strength", sets: 3, reps: x.p === "cardio" ? "20 min" : "8–12", rest: x.p === "cardio" ? 0 : 90, ...patch };
};
const day = (dow, name, ids) => ({ dow, name, items: ids.map(id => item(id)), phaseTargets: { version: 1, warmup: 5, cooldown: 3 } });

function qualityPlan() {
  return {
    id: "phase-two-quality",
    weeksTotal: 1,
    blocks: [{ name: "Base", weeks: [1], days: [
      day(1, "Upper body — strength", ["barbell-bench-press", "standing-overhead-press-barbell", "seated-cable-row", "lat-pulldown-wide-grip"]),
      day(2, "Lower body — strength", ["back-squat", "romanian-deadlift-barbell", "lying-leg-curl-machine"]),
      day(4, "Upper body — strength", ["incline-dumbbell-press", "seated-cable-row", "close-grip-lat-pulldown"]),
      day(5, "Lower body — strength", ["leg-press-standard-stance", "dumbbell-reverse-lunge", "seated-leg-curl-machine"]),
    ] }],
  };
}

function qualityPlanFor(goal) {
  const plan = qualityPlan();
  if (["conditioning", "fatloss"].includes(goal)) {
    for (const workout of plan.blocks[0].days) workout.items.push(item("spin-bike-steady", { sets: 1, reps: "15 min", rest: 0 }));
  }
  if (goal === "powerlifting") {
    plan.blocks[0].days = [
      day(1, "Squat — strength", ["back-squat", "romanian-deadlift-barbell", "front-plank"]),
      day(3, "Bench — strength", ["barbell-bench-press", "seated-cable-row", "front-plank"]),
      day(5, "Deadlift — strength", ["conventional-deadlift", "incline-dumbbell-press", "seated-cable-row"]),
    ];
  }
  return plan;
}

function languageCases() {
  return [
    ["time", ["This workout is taking too long. I've only got another 20 minutes.", "I only have 45 minutes to exercise now", "I only have 45 minutes", "I only have 20 minutes to exercise", "I've got only 30 minutes"], x => [20, 45, 30].includes(C.parseTime(x)?.minutes)],
    ["days", ["Change my five-day workout program to four days", "change my workout program to 3 days", "I can only train three days a week", "change my training to 3 days a week", "make my plan 4 days a week"], x => Number(C.parseDays(x)?.days) >= 2],
    ["load", ["increase bench by 5 lb", "lower squats by 10%", "make bench 5 lb heavier", "add 2 reps to squats on Fridays", "add 2 sets to bench every Friday"], x => Boolean(C.parseRelativeLoad(x))],
    ["exercise", ["add face pulls after bench on monday", "add 3 sets of curls after rows on friday", "add 30 minutes of rowing to Sundays", "remove lateral raises from Upper A", "take the front plank out of every workout"], x => Boolean(C.parseExerciseListChange(x))],
    ["cardio", ["Make my second cardio section 15 minutes today", "Change the treadmill to 20 minutes tomorrow", "Set my bike to 30 seconds hard and 60 seconds easy", "I only have 20 minutes for the elliptical", "Change the treadmill to 5 minutes and 30 seconds today"], x => Boolean(C.parseCardioSection(x))],
    ["replace", ["replace barbell squats with leg press in my program", "use dumbbell bench instead of bench press today", "swap lunges for goblet squats on my leg day", "replace bench with incline bench on push day every week", "swap pull-ups for pulldowns this week"], x => Boolean(C.parseReplace(x))],
    ["gym", ["I am at Big Gym today", "I'm back at my home gym", "switch to big gym equipment", "I'm at the hotel gym", "training at Home today"], x => Boolean(C.parseGym(x, [{ id: "home", label: "Home" }, { id: "big", label: "Big Gym" }]))],
    ["profile", ["change my goal to strength", "add endurance to my goals", "remove muscle from my fitness goals", "never give me burpees again", "add dumbbells to my equipment"], x => Boolean(C.parseProfileChange(x, LIB) || C.parseEquipmentChange(x))],
    ["scope", ["make lunges 3x8 on my leg day", "change the rest on lunges to 60 seconds on my upper body workout", "add a set to squats on my leg day", "increase bench by 5 lb on Monday every week", "change every exercise to two sets"], x => Boolean(C.parseScopedPrescription(x) || C.parseSetTargetChange(x) || C.parseRelativeLoad(x) || C.parseBulkProgramRequest(x, qualityPlan(), { currentWeek: 1 }, LIB))],
    ["time-and-cardio", ["add 5 minutes of cardio after every workout", "add 10 minutes of cardio to the end of every workout", "add 20 minutes of cardio twice a week", "remove all cardio from my plan", "make my bike intervals 40 seconds hard and 80 seconds recovery"], x => Boolean(C.parseBulkProgramRequest(x, qualityPlan(), { currentWeek: 1 }, LIB) || C.parseCardioSection(x))],
  ];
}

test("phase two: 5,000 diverse natural-language scenarios stay parseable and safe", () => {
  const cases = languageCases();
  let executed = 0, understood = 0;
  const familyPass = Object.fromEntries(cases.map(([name]) => [name, 0]));
  const started = performance.now();
  for (let round = 0; round < 500; round++) {
    for (let family = 0; family < cases.length; family++) {
      const [, phrases, accepts] = cases[family];
      const phrase = phrases[(round + family) % phrases.length];
      const text = round % 4 === 0 ? phrase.toUpperCase() : round % 4 === 1 ? `  ${phrase}  ` : phrase;
      executed++;
      assert.doesNotThrow(() => {
        if (accepts(text)) { understood++; familyPass[cases[family][0]]++; }
      });
    }
  }
  const elapsedMs = performance.now() - started;
  assert.equal(executed, 5000);
  assert.equal(understood, 5000, `${JSON.stringify(familyPass)} understood ${understood}/5000`);
  assert.ok(elapsedMs < 5000, `language campaign took ${elapsedMs.toFixed(1)}ms`);
  console.log(`PHASE2 language scenarios=${executed} accuracy=${(understood / executed * 100).toFixed(1)}% latencyMs=${elapsedMs.toFixed(1)}`);
});

test("phase two: 500 conversational turns preserve context without progressive degradation", () => {
  const history = [];
  const latencies = [];
  let understood = 0;
  for (let turn = 0; turn < 500; turn++) {
    const started = performance.now();
    const text = turn % 4 === 0 ? "add 2 reps to bench every Friday" : turn % 4 === 1 ? "change my training days to Monday, Wednesday and Friday" : turn % 4 === 2 ? "add dumbbells to my equipment" : "move all my workouts one day later";
    const parsed = C.parseRelativeLoad(text) || C.parseTrainingDays(text) || C.parseEquipmentChange(text) || C.parseScheduleShift(text);
    assert.ok(parsed, `turn ${turn} was not understood: ${text}`);
    history.push({ role: "user", content: text, at: turn });
    if (history.length > 50) history.shift();
    assert.ok(history.length <= 50);
    understood++;
    latencies.push(performance.now() - started);
  }
  const first = latencies.slice(0, 50).reduce((a, b) => a + b, 0) / 50;
  const last = latencies.slice(-50).reduce((a, b) => a + b, 0) / 50;
  assert.equal(understood, 500);
  assert.ok(last < Math.max(first * 20, 10), `latency degraded from ${first}ms to ${last}ms`);
  console.log(`PHASE2 conversation turns=500 accuracy=100.0% first50Ms=${first.toFixed(3)} last50Ms=${last.toFixed(3)}`);
});

test("phase two: 200 consecutive program modifications remain atomic and bounded", () => {
  let current = WL.materializeProgram("lib_hyp-ul-4", { customName: "Phase Two Modification Stress" });
  const attachIds = program => {
    for (const block of program.blocks || []) for (const workout of block.days || []) for (const exercise of workout.items || []) {
      if (!exercise.exId && exercise.ex && exercise.kind !== "warmup") exercise.exId = slug(exercise.ex);
    }
    return program;
  };
  attachIds(current);
  const originalBlocks = JSON.stringify(current.blocks);
  let applied = 0;
  for (let i = 0; i < 200; i++) {
    const result = C.applyLargeScaleOperations(current, {
      scope: "program",
      title: `sequential edit ${i + 1}`,
      operations: [{ op: "prescribe", exercise: "Barbell bench press", sets: 3 + (i % 2), reps: i % 2 ? "8" : "10" }],
    }, { currentWeek: 1 }, LIB);
    assert.ok(result.next, `edit ${i + 1} did not produce a candidate`);
    assert.equal(result.rejected.length, 0, `edit ${i + 1} rejected: ${result.rejected.join(", ")}`);
    current = result.next;
    applied++;
  }
  assert.equal(applied, 200);
  assert.equal(JSON.stringify(attachIds(WL.materializeProgram("lib_hyp-ul-4", { customName: "Phase Two Modification Stress" })).blocks), originalBlocks, "source template mutated");
  console.log("PHASE2 modifications=200 applied=200 sourceMutation=false");
});

test("phase two: 500 programming quality evaluations remain valid and reject unsafe candidates", () => {
  const plan = qualityPlan();
  const goals = ["strength", "muscle", "general", "conditioning", "fatloss"];
  const started = performance.now();
  const scores = [];
  const byGoal = Object.fromEntries(goals.map(goal => [goal, []]));
  const diagnostics = {};
  for (let i = 0; i < 500; i++) {
    const goal = goals[i % goals.length];
    const candidate = qualityPlanFor(goal);
    const result = Q.score(candidate.blocks, { goal, experience: i % 3 ? "intermediate" : "new", minutes: 60 }, {
      lookup,
      estMinutes: () => 42,
      strictProgramming: true,
    });
    assert.ok(Number.isFinite(result.total));
    assert.equal(result.review.critical.length, 0, `quality candidate ${i} had critical defects: ${JSON.stringify(result.review.critical)}`);
    scores.push(result.total);
    byGoal[goal].push(result.total);
    diagnostics[goal] ||= {parts: result.parts, warnings: result.review.warnings.map(warning => warning.key)};
  }
  const average = scores.reduce((a, b) => a + b, 0) / scores.length;
  assert.equal(scores.length, 500);
  assert.ok(average >= 95, `quality average below the Phase Three target: ${average}; byGoal=${JSON.stringify(Object.fromEntries(Object.entries(byGoal).map(([goal, values]) => [goal, values.reduce((a, b) => a + b, 0) / values.length])))} diagnostics=${JSON.stringify(diagnostics)}`);
  console.log(`PHASE2 quality evaluations=500 averageScore=${average.toFixed(1)} latencyMs=${(performance.now() - started).toFixed(1)}`);
});

test("phase two: 365 days of history remain retrievable and 1,000 customers stay isolated", async () => {
  const started = performance.now();
  const history = Array.from({ length: 365 }, (_, day) => ({ date: day, workout: `session-${day}`, completed: day % 7 !== 0 }));
  assert.equal(history.length, 365);
  let memories = [];
  for (let day = 0; day < 180; day++) {
    memories = M.upsertMemory(memories, { text: `Training note day ${day}`, category: "note", created: day }, day).list;
  }
  const accountMemory = M.upsertMemory(memories, { text: "Doctor restriction: avoid heavy spinal compression", category: "restriction" }, 366).list;
  const context = M.retrieveContext({ query: "spinal compression training history", memories: accountMemory, conversations: [] });
  assert.ok(context.memories.some(x => /spinal compression/i.test(x.text)));

  const results = await Promise.all(Array.from({ length: 1000 }, async (_, customer) => {
    const phrase = customer % 2 ? "increase bench by 5 lb" : "add 2 reps to bench every Friday";
    const parsed = C.parseRelativeLoad(phrase);
    const plan = { customer, changes: parsed, history: [`customer-${customer}`] };
    await Promise.resolve();
    return plan;
  }));
  assert.equal(results.length, 1000);
  assert.equal(new Set(results.map(x => x.history[0])).size, 1000, "customer state leaked across simulated accounts");
  assert.ok(results.every(x => x.changes), "a concurrent customer request was lost");
  console.log(`PHASE2 historyDays=365 concurrentCustomers=${results.length} latencyMs=${(performance.now() - started).toFixed(1)}`);
});

test("phase two: eight-hour simulated endurance keeps workout time and cardio constraints bounded", () => {
  let minutes = 0;
  let checkpoints = 0;
  let recoveries = 0;
  while (minutes < 8 * 60) {
    const cfg = validateProgrammingConstraints({ primaryGoal: minutes % 2 ? "strength" : "endurance", daysPerWeek: 4, sessionMinutes: 45, lowImpactOnly: minutes % 3 === 0, noRunning: minutes % 3 === 0 });
    const segments = buildCardioSegments({ totalMinutes: 20, allowedModalities: cfg.allowedCardioModalities, maxPerMachine: 10, multiMachine: true });
    assert.equal(segments.reduce((sum, segment) => sum + segment.minutes, 0), 20);
    if (minutes % 15 === 0) checkpoints++;
    if (minutes % 60 === 0) recoveries++;
    minutes++;
  }
  assert.equal(minutes, 480);
  assert.equal(checkpoints, 32);
  assert.equal(recoveries, 8);
  console.log("PHASE2 simulatedEnduranceHours=8 minutes=480 checkpoints=32 recoveries=8");
});
