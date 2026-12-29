"use strict";
// Meal plans by goal, with carb cycling only when it's turned on (RWMealPlan). Owner request 2026-12-29: "It always
// builds the same nutrition plan ... different meal plans based on what they're looking for. and add Carb cycling".
const test = require("node:test");
const assert = require("node:assert/strict");
const MP = require("../public/meal-plan-builder.js");
const N = require("../public/nutrition-core.js");

const man = {weightLb:200, heightIn:70, age:32, trainingSex:"male", activity:"light", daysPerWeek:4};
const woman = {weightLb:140, heightIn:64, age:29, trainingSex:"female", activity:"light", daysPerWeek:4, bodyFatPct:24};
const byName = new Map(N.table.map(f => [f.n, f])), table = n => byName.get(n);
const kcalOf = t => t.protein * 4 + t.carbs * 4 + t.fat * 9;

test("every plan type gives targets whose macros add up to its calories", () => {
  for (const type of Object.keys(MP.PLAN_TYPES)) {
    const r = MP.targetsFor(type, man);
    assert.equal(r.ok, true, type);
    assert.ok(Math.abs(kcalOf(r.targets) - r.targets.cal) <= 10, `${type}: ${JSON.stringify(r.targets)}`);
    assert.ok(r.targets.cal >= MP.FLOOR && r.targets.protein > 0 && r.targets.fat > 0, type);
  }
});

test("plans differ by goal: fat loss under maintenance, gain over it, contest prep the highest protein", () => {
  const t = Object.fromEntries(Object.keys(MP.PLAN_TYPES).map(k => [k, MP.targetsFor(k, man).targets]));
  assert.ok(t.fatloss.cal < t.maintain.cal && t.gain.cal > t.maintain.cal, JSON.stringify(t));
  assert.ok(t.recomp.cal < t.maintain.cal && t.recomp.cal > t.fatloss.cal);
  assert.ok(t.contest.protein >= Math.max(t.fatloss.protein, t.gain.protein, t.maintain.protein));
  assert.ok(t.performance.carbs > t.maintain.carbs);
  // A faster chosen pace means a bigger deficit.
  assert.ok(MP.targetsFor("fatloss", man, {rate:.01}).targets.cal < MP.targetsFor("fatloss", man, {rate:.005}).targets.cal);
});

test("contest prep follows the published ranges: protein from lean mass, fat 15-30% of calories", () => {
  const r = MP.targetsFor("contest", {...man, bodyFatPct:15});
  const lbm = 200 * 0.45359237 * .85;
  assert.ok(r.targets.protein / lbm >= 2.3 && r.targets.protein / lbm <= 3.1, String(r.targets.protein / lbm));
  const fatPct = r.targets.fat * 9 / r.targets.cal;
  assert.ok(fatPct >= .15 && fatPct <= .30, String(fatPct));
  assert.ok(r.warnings.some(w => /coach or dietitian/.test(w)));
});

test("safety: missing profile asks for it, under-18 gets no deficit plan, the 1,200 kcal floor and women's energy floor hold", () => {
  assert.deepEqual(MP.targetsFor("fatloss", {weightLb:180}).missing, ["height", "age"]);
  const teen = MP.targetsFor("contest", {...man, age:16});
  assert.equal(teen.ok, false); assert.equal(teen.reason, "minor");
  assert.equal(MP.targetsFor("fatloss", {...man, age:16}).ok, false);
  assert.equal(MP.targetsFor("gain", {...man, age:16}).ok, true);
  const small = MP.targetsFor("fatloss", {weightLb:105, heightIn:59, age:60, trainingSex:"female", activity:"sedentary", daysPerWeek:0}, {rate:.01});
  assert.ok(small.targets.cal >= MP.FLOOR, String(small.targets.cal));
  const lean = MP.targetsFor("contest", {...woman, bodyFatPct:18}, {rate:.01});
  assert.ok(lean.targets.cal >= 30 * 140 * 0.45359237 * .82, String(lean.targets.cal));
});

test("carb cycling: hardest training days high, rest days low; weekly carbs and daily protein stay the same", () => {
  const t = MP.targetsFor("contest", man).targets;
  const days = [{dow:1, sets:24}, {dow:2, sets:16}, {dow:4, sets:22}, {dow:5, sets:14}];
  const c = MP.carbCycle(t, days);
  assert.equal(c.ok, true);
  assert.deepEqual(c.byDow, ["low", "high", "medium", "low", "high", "medium", "low"]);
  assert.ok(c.types.high.carbs > c.types.medium.carbs && c.types.medium.carbs > c.types.low.carbs);
  assert.ok(c.types.low.fat > c.types.high.fat);
  for (const k of ["high", "medium", "low"]) assert.equal(c.types[k].protein, t.protein);
  const weekCarbs = c.byDow.reduce((s, k) => s + c.types[k].carbs, 0);
  assert.ok(Math.abs(weekCarbs - t.carbs * 7) <= 20, `${weekCarbs} vs ${t.carbs * 7}`);
  assert.ok(c.types.low.cal >= MP.FLOOR);
  assert.equal(MP.carbCycle(t, []).ok, false);
});

test("carb cycling is opt-in: day targets are the saved goals unless it's on and the goals are unchanged", () => {
  const t = MP.targetsFor("contest", man).targets, c = MP.carbCycle(t, [{dow:1, sets:20}, {dow:3, sets:20}]);
  const saved = {cal:t.cal, protein:t.protein, carbs:t.carbs, fat:t.fat};
  assert.equal(MP.dayTargets(saved, {targets:t, carbCycle:null}, 1).dayType, null);
  assert.equal(MP.dayTargets(saved, {targets:t, carbCycle:{on:false, byDow:c.byDow, types:c.types}}, 1).dayType, null);
  const on = {targets:t, carbCycle:{on:true, byDow:c.byDow, types:c.types}};
  assert.equal(MP.dayTargets(saved, on, 1).dayType, "high");
  assert.equal(MP.dayTargets(saved, on, 0).dayType, "low");
  // The person changed their calorie goal by hand: cycling no longer applies.
  assert.equal(MP.dayTargets({...saved, cal:saved.cal + 100}, on, 1).dayType, null);
});

test("meals come from the food table with portions that land near the day's targets", () => {
  assert.deepEqual(MP.CATALOG.map(c => c[0]).filter(n => !byName.has(n)), []);
  for (const type of ["fatloss", "gain", "contest"]) for (const count of [3, 4, 5]) {
    const t = MP.targetsFor(type, man).targets;
    const day = MP.buildDay(t, {count, seed:7, table});
    assert.equal(day.meals.length, count);
    assert.ok(Math.abs(day.totals.cal - t.cal) / t.cal < .2, `${type}/${count}: ${day.totals.cal} vs ${t.cal}`);
    assert.ok(Math.abs(day.totals.protein - t.protein) / t.protein < .2, `${type}/${count}: ${day.totals.protein} vs ${t.protein}`);
  }
});

test("meals respect the eating style and exclusions, and a new build gives a different mix", () => {
  const t = MP.targetsFor("maintain", woman).targets;
  const foods = d => d.meals.flatMap(m => m.items.map(i => i.name));
  const vegan = foods(MP.buildDay(t, {count:4, diet:"vegan", seed:3, table}));
  const kind = new Map(MP.CATALOG.map(c => [c[0], c[3]]));
  assert.ok(vegan.length && vegan.every(n => kind.get(n) === "vegan"), vegan.join(", "));
  const noDairy = foods(MP.buildDay(t, {count:4, exclusions:["milk", "eggs"], avoid:["chicken"], seed:3, table}));
  const allergens = new Map(MP.CATALOG.map(c => [c[0], c[4]]));
  assert.ok(noDairy.every(n => !allergens.get(n).some(a => a === "milk" || a === "eggs") && !/chicken/i.test(n)), noDairy.join(", "));
  const mixes = new Set([1, 2, 3, 4, 5].map(seed => foods(MP.buildDay(t, {count:3, seed, table})).join("|")));
  assert.ok(mixes.size >= 4, `only ${mixes.size} different plans`);
  const plan = MP.buildPlan(MP.carbCycle(t, [{dow:1, sets:20}, {dow:4, sets:18}]), {count:3, seed:9, table});
  // Two training days: the harder one high, the other medium (one high day when training 1-3 days a week).
  assert.deepEqual(Object.keys(plan.byType).sort(), ["high", "low", "medium"]);
});

test("every cycle day keeps the 1,200 kcal floor and its calories match its macros (Codex P1 on #1322)", () => {
  const small = MP.targetsFor("fatloss", {weightLb:105, heightIn:59, age:60, trainingSex:"female", activity:"sedentary", daysPerWeek:3});
  const days = [{dow:1, sets:15}, {dow:3, sets:15}, {dow:5, sets:15}];
  const c = MP.carbCycle(small.targets, days);
  if (c.ok) for (const d of Object.values(c.types)) {
    assert.ok(d.cal >= MP.FLOOR, JSON.stringify(c.types));
    assert.ok(Math.abs(kcalOf(d) - d.cal) <= 5, JSON.stringify(d));
  } else assert.equal(c.reason, "floor");
  // Right at the floor, cycling carbs isn't possible without going under it on some day.
  const flat = MP.carbCycle({cal:1200, protein:120, carbs:110, fat:30}, days);
  assert.ok(!flat.ok || Object.values(flat.types).every(d => d.cal >= MP.FLOOR), JSON.stringify(flat));
  for (const type of Object.keys(MP.PLAN_TYPES)) {
    const r = MP.carbCycle(MP.targetsFor(type, man).targets, days);
    assert.equal(r.ok, true, type);
    for (const d of Object.values(r.types)) assert.ok(Math.abs(kcalOf(d) - d.cal) <= 5 && d.cal >= MP.FLOOR, `${type} ${JSON.stringify(d)}`);
  }
});

test("a protein, carb or fat goal changed on its own also turns the cycle's day targets off (Codex P2 on #1322)", () => {
  const t = MP.targetsFor("contest", man).targets, c = MP.carbCycle(t, [{dow:1, sets:20}, {dow:3, sets:20}]);
  const saved = {cal:t.cal, protein:t.protein, carbs:t.carbs, fat:t.fat}, on = {targets:t, carbCycle:{on:true, byDow:c.byDow, types:c.types}};
  for (const k of ["protein", "carbs", "fat"]) assert.equal(MP.dayTargets({...saved, [k]:saved[k] + 10}, on, 1).dayType, null, k);
});
