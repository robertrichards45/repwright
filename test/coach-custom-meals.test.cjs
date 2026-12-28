"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const T = require("../public/coach-unified-tools.js"), N = require("../public/nutrition-core.js");
const call = a => T.validateToolCall("beyondrep_nutrition", a), names = m => N.mealSlots(m).map(([, l]) => l);
test("Coach can manage the person's own meals, and bad calls say why", () => {
  assert.deepEqual(call({action:"meal_add", meal:"Pre-workout", place:"before", otherMeal:"Dinner"}).call, {tool:"nutrition", action:"meal_add", meal:"Pre-workout", place:"before", otherMeal:"Dinner"});
  assert.equal(call({action:"meal_rename", meal:"Snacks", newName:"Late night"}).ok, true);
  assert.match(call({action:"meal_rename", meal:"Snacks"}).error, /newName/);
  assert.match(call({action:"meal_reorder", meal:"Snacks"}).error, /place/);
  assert.match(call({action:"meal_add", meal:"x", place:"after"}).error, /otherMeal/);
  assert.match(call({action:"meal_add"}).error, /name/);
  assert.match(call({action:"meal_add", meal:"y".repeat(31)}).error, /30/);
});
test("foods can be logged or moved to a custom meal by name; built-in names keep working", () => {
  assert.equal(call({action:"move", foodName:"Shake", meal:"Pre-workout"}).call.meal, "Pre-workout");
  assert.equal(call({action:"log_entry", foodName:"Shake", meal:"LUNCH", calories:200}).call.meal, "lunch");
});
test("meals are found by name and placed exactly", () => {
  const added = N.addMealSlot(null, "Pre-workout", {after:"lunch"}); assert.deepEqual(names(added.map), ["Breakfast", "Lunch", "Pre-workout", "Dinner", "Snacks"]);
  for (const n of ["pre-workout", " Pre-Workout "]) assert.equal(N.findMealSlot(added.map, n), added.key);
  assert.equal(N.findMealSlot(added.map, "snack"), "snack"); assert.equal(N.findMealSlot(added.map, "brunch"), "");
  const first = N.placeMealSlot(added.map, added.key, 0); assert.deepEqual(names(first.map), ["Pre-workout", "Breakfast", "Lunch", "Dinner", "Snacks"]);
  assert.equal(N.placeMealSlot(first.map, added.key, 0).reason, "same");
  const renamed = N.renameMealSlot(null, "snack", "Late night"); assert.equal(N.findMealSlot(renamed.map, "snack"), "snack"); assert.equal(N.findMealSlot(renamed.map, "late night"), "snack");
});
