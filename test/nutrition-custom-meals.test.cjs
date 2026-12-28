"use strict";
// Custom meals: add with a name and position, rename (built-ins too), reorder, remove (foods go to Not sorted).
const test = require("node:test");
const assert = require("node:assert/strict");
const N = require("../public/nutrition-core.js");
const TODAY = "2026-12-28";
const seq = () => { let i = 0; return () => ((i++ * 7) % 36) / 36; };

test("defaults are the four built-in meals until the person changes them", () => {
  assert.deepEqual(N.mealSlots(null).map(([k]) => k), ["breakfast", "lunch", "dinner", "snack"]);
  assert.equal(N.slotLabel(null, "snack"), "Snacks");
});

test("add a named meal first, after breakfast, or at the end", () => {
  let r = N.addMealSlot(null, "  Pre-breakfast ", {after:"", today:TODAY, rand:seq()});
  assert.ok(r.ok); assert.match(r.key, /^c_[a-z0-9]{6}$/);
  assert.deepEqual(N.mealSlots(r.map).map(([, l]) => l), ["Pre-breakfast", "Breakfast", "Lunch", "Dinner", "Snacks"]);
  r = N.addMealSlot(r.map, "Pre-lunch", {after:"breakfast", today:TODAY, rand:seq()});
  assert.deepEqual(N.mealSlots(r.map).map(([, l]) => l), ["Pre-breakfast", "Breakfast", "Pre-lunch", "Lunch", "Dinner", "Snacks"]);
  const end = N.addMealSlot(r.map, "Late night", {today:TODAY});
  assert.equal(N.mealSlots(end.map).at(-1)[1], "Late night");
});

test("names are required, unique and kept short", () => {
  assert.equal(N.addMealSlot(null, "   ", {today:TODAY}).reason, "name");
  assert.equal(N.addMealSlot(null, "lunch", {today:TODAY}).reason, "duplicate");
  const long = N.addMealSlot(null, "x".repeat(80), {today:TODAY});
  assert.equal(N.slotLabel(long.map, long.key).length, 30);
});

test("any meal can be renamed, moved or removed, but one always stays", () => {
  let r = N.renameMealSlot(null, "lunch", "Midday", TODAY);
  assert.ok(r.ok); assert.equal(N.slotLabel(r.map, "lunch"), "Midday");
  assert.equal(N.renameMealSlot(r.map, "dinner", "midday", TODAY).reason, "duplicate");
  r = N.moveMealSlot(r.map, "snack", -1, TODAY);
  assert.deepEqual(N.mealSlots(r.map).map(([k]) => k), ["breakfast", "lunch", "snack", "dinner"]);
  assert.equal(N.moveMealSlot(r.map, "breakfast", -1, TODAY).ok, false);
  let m = r.map;
  for (const k of ["lunch", "snack", "dinner"]) m = N.removeMealSlot(m, k, TODAY).map;
  assert.deepEqual(N.mealSlots(m).map(([k]) => k), ["breakfast"]);
  assert.equal(N.removeMealSlot(m, "breakfast", TODAY).reason, "last");
});

test("the tester's layout: Breakfast, Miscellaneous, Protein shakes for the day, Dinner", () => {
  let m = null;
  for (const k of ["lunch", "snack"]) m = N.removeMealSlot(m, k, TODAY).map;
  m = N.addMealSlot(m, "Miscellaneous", {after:"breakfast", today:TODAY}).map;
  const shakes = N.addMealSlot(m, "Protein shakes for the day", {after:N.mealSlots(m)[1][0], today:TODAY});
  assert.deepEqual(N.mealSlots(shakes.map).map(([, l]) => l), ["Breakfast", "Miscellaneous", "Protein shakes for the day", "Dinner"]);
  // Logged at lunchtime with no meal chosen: Lunch and Snacks are gone, so it goes to the nearest remaining meal.
  assert.equal(N.assignMeals({...shakes.map, days:{[TODAY]:{}}}, TODAY, ["f1"], {today:TODAY, hour:13}).map.days[TODAY].f1, "breakfast");
  assert.equal(N.assignMeals({...shakes.map, days:{[TODAY]:{}}}, TODAY, ["f1"], {today:TODAY, hour:19}).map.days[TODAY].f1, "dinner");
});

test("foods go into an added meal, stay through saves, and move to Not sorted if it's removed", () => {
  const add = N.addMealSlot({v:1, days:{}}, "Pre-workout", {after:"lunch", today:TODAY});
  let map = N.assignMeals(add.map, TODAY, ["f1"], {today:TODAY, hour:15, pending:add.key}).map;
  assert.equal(map.days[TODAY].f1, add.key);
  map = N.setMeal(map, TODAY, "f2", add.key, TODAY);
  map = N.cleanMealMap(JSON.parse(JSON.stringify(map)), TODAY);   // a save round-trip keeps the meal list
  const groups = N.groupByMeal([{id:"f1", cal:200, protein:20}, {id:"f2", cal:100, protein:5}], map, TODAY, {showEmpty:true});
  const g = groups.find(x => x.key === add.key);
  assert.equal(g.label, "Pre-workout"); assert.equal(g.cal, 300); assert.equal(g.rows.length, 2);
  const gone = N.removeMealSlot(map, add.key, TODAY);
  assert.ok(gone.ok);
  assert.equal(gone.map.days[TODAY].f1, "");
  assert.equal(N.groupByMeal([{id:"f1", cal:200}], gone.map, TODAY).find(x => x.key === "").rows.length, 1);
});

test("a stored list keeps the person's meals and drops junk; an empty one falls back to the defaults", () => {
  const map = N.cleanMealMap({v:1, days:{}, slots:[{key:"c_abc123", label:"Brunch"}, {key:"lunch", label:"Lunch"}, {key:"evil", label:"x"}, {key:"c_abc123", label:"dup"}]}, TODAY);
  assert.deepEqual(map.slots.map(s => s.key), ["c_abc123", "lunch"]);
  assert.equal(N.mealSlots({slots:[]}).length, 4);
  assert.equal(N.setMeal(map, TODAY, "f1", "c_zzzzzz", TODAY).days[TODAY], undefined);
});
