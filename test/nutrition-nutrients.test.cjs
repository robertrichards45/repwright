"use strict";
// Optional nutrients: the default stays fiber, sugar and sodium; anything else is opt-in and never guessed.
const test = require("node:test");
const assert = require("node:assert/strict");
const N = require("../public/nutrition-core.js");
const A = require("../public/coach-actions.js");
const U = require("../public/coach-unified-tools.js");
const {productDetails} = require("../barcode.js");
const keys = N.NUTRIENTS.map(n => n.key);

test("the default list is unchanged and a choice is kept in order, ignoring unknown keys", () => {
  assert.deepEqual(N.trackedNutrients(undefined), ["fiber", "sugar", "sodium"]);
  assert.deepEqual(N.trackedNutrients(["potassium", "nope", "fiber"]), ["fiber", "potassium"]);
  assert.deepEqual(N.trackedNutrients([]), []);
});

test("totals count only foods that record a nutrient, and zero counts as recorded", () => {
  assert.deepEqual(N.nutrientTotal([{potassium:422}, {potassium:0}, {cal:90}, {potassium:null}], "potassium"), {sum:422, known:2, of:4});
  assert.deepEqual(N.nutrientTotal([], "potassium"), {sum:0, known:0, of:0});
});

test("common foods carry USDA values scaled to the amount; brand-dependent foods stay unrecorded", () => {
  const [banana, egg] = N.parseMeal("1 banana and 2 eggs").items;
  assert.equal(banana.potassium, 422);
  assert.equal(egg.cholesterol, 372); assert.equal(egg.vitaminD, 2);
  assert.equal(N.parseMeal("2 bananas").items[0].potassium, 845);
  assert.equal(N.parseMeal("1 protein bar").items[0].potassium, undefined);
  assert.equal(N.searchFoods("banana", {}, 1)[0].potassium, 422);
  // Saturated fat is part of fat for every table food, within rounding of two sources.
  for (const f of N.table) { const i = N.parseMeal(`1 ${f.a[0]}`).items[0]; if (i?.satFat != null) assert.ok(i.satFat <= i.fat + 1, `${f.n}: ${i.satFat} > ${i.fat}`); }
});

test("a barcode's minerals convert from grams; impossible values are dropped", () => {
  const product = nutriments => ({status:1, product:{product_name:"X", nutriments}});
  const base = {"energy-kcal_100g":400, proteins_100g:20, carbohydrates_100g:50, fat_100g:12};
  assert.deepEqual(productDetails("12345678", product({...base, potassium_100g:.35, "saturated-fat_100g":4, "vitamin-d_100g":.000005, iron_100g:.0021})).extra,
    {potassium:350, satFat:4, iron:2.1, vitaminD:5});
  assert.equal(productDetails("12345678", product({...base, "saturated-fat_100g":30, potassium_100g:90})).extra, undefined);
});

test("a label photo keeps printed values, scales them and never invents one", () => {
  const l = N.labelFromAi({name:"Bar", calories:200, fat_g:8, potassium_mg:210, saturated_fat_g:20, iron_mg:null});
  assert.equal(l.per.potassium, 210); assert.equal(l.per.satFat, undefined); assert.equal("iron" in l.per, false);
  assert.deepEqual(N.scaleLabel({cal:200, potassium:210, iron:1.2}, 1.5), {cal:300, potassium:315, iron:1.8});
});

test("favorites and changed servings keep every recorded nutrient", () => {
  const entry = {id:"a", name:"Banana", cal:105, potassium:422, vitaminC:10.3};
  assert.equal(N.toggleFavorite([], entry, "f1")[0].potassium, 422);
  const half = A.scaleFoodEntry(entry, .5);
  assert.equal(half.potassium, 211); assert.equal(half.iron, undefined);
  assert.equal(A.scaleFoodEntry({name:"Day", cal:3000, potassium:4000}, 1).potassium, 4000);
});

test("Coach can choose tracked nutrients and correct one, using the same list as the screen", () => {
  assert.deepEqual([...U.SETTINGS_SCHEMA.fuelNutrients.values], keys);
  assert.deepEqual([...U.checkSetting("fuelNutrients", ["potassium", "fiber"]).value], ["fiber", "potassium"]);
  assert.equal(U.checkSetting("fuelNutrients", ["caffeine"]).ok, false);
});

test("custom nutrients are validated, self-describing, copied and scaled without guessing", () => {
  const caffeine = N.customNutrientKey("Caffeine", "mg");
  const b12 = N.customNutrientKey("Vitamin B12", "mcg");
  assert.equal(caffeine, "custom_caffeine_mg");
  assert.equal(N.nutrientOf(b12).unit, "mcg");
  assert.equal(N.customNutrientKey("Potassium", "mg"), "potassium");
  assert.equal(N.customNutrientKey("Potassium", "g"), null);
  assert.equal(N.customNutrientKey("fat", "g"), null);
  assert.equal(N.customNutrientKey("<img>", "mg"), null);
  assert.equal(N.customNutrientOf("custom___proto___mg"), null);
  assert.deepEqual(N.trackedNutrients(["potassium", caffeine, caffeine, "garbage"]), ["potassium", caffeine]);
  const entry = {name:"Coffee",cal:5,[caffeine]:80.125,[b12]:0};
  assert.deepEqual(N.nutrientTotal([entry,{cal:3}],caffeine), {sum:80.125,known:1,of:2});
  assert.equal(N.toggleFavorite([],entry,"f")[0][caffeine],80.125);
  assert.deepEqual(N.nutrientsOf(entry), {[caffeine]:80.125,[b12]:0});
  assert.equal(A.scaleFoodEntry(entry,2)[caffeine],160.25);
  assert.equal(A.scaleFoodEntry({cal:3},2)[caffeine],undefined);
  assert.deepEqual(U.checkSetting("fuelNutrients", [caffeine, "potassium"]).value, ["potassium",caffeine]);
  const validated=U.validateToolCall("beyondrep_food_edit",{op:"update",food:"coffee",date:"today",set:{customNutrients:[{key:caffeine,amount:70.125}]}});
  assert.equal(validated.ok,true,JSON.stringify(validated));
  assert.equal(validated.call.set[caffeine],70.125);
  assert.equal(U.validateToolCall("beyondrep_food_edit",{op:"update",food:"coffee",date:"today",set:{customNutrients:[{key:"__proto__",amount:1}]}}).ok,false);
});
