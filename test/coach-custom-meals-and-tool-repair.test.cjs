// Codex P1s on #1294 (2026-12-28):
// 1. Custom meals (#1287): Coach couldn't log to, move food into, add, rename, reorder or remove the person's own meals.
// 2. A refused tool call was shown to the athlete as "I couldn't complete that step" and never went back to the AI.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const N = require("../public/nutrition-core.js");
const U = require("../public/coach-unified-tools.js");
const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const slice = (from, to) => { const a = app.indexOf(from); assert.ok(a >= 0, from); const b = app.indexOf(to, a); assert.ok(b > a, to); return app.slice(a, b); };
const TODAY = "2026-12-28";

function harness({nutritionOn = true, meals = null} = {}) {
  const store = {foodMeals: meals};
  const offers = [], posts = [];
  const ctx = {window:{RWNutrition:N}, RWNutrition:N, S:{settings:{nutritionOn}}, FMEALS:meals, ymd:() => TODAY, route:() => "coach", render:() => {},
    RWDB:{updateFoodMeals:async change => (store.foodMeals = change(store.foodMeals ?? null)), get:async (_, k) => store[k] ?? null},
    offerCoachChange:async (_, card, apply) => { offers.push({card, apply}); }, coachPost:async (_, t) => { posts.push(t); },
    JSON, Object, Array, String, Number};
  vm.createContext(ctx);
  vm.runInContext([slice("function coachMealSlot(word){", "\nasync function coachToolFoodLog(call){"),
    slice("async function coachMealsEdit(c){", "\nasync function coachToolSetting(call){"),
    "const COACH_UNDO={" + slice("  async coachMeals(u) {", "\n  async coachSettings(u) {") + "};",
    "this.edit=coachMealsEdit;this.slot=coachMealSlot;this.line=coachMealsLine;this.undo=COACH_UNDO.coachMeals;"].join("\n"), ctx);
  return {ctx, store, offers, posts, names:() => N.mealSlots(store.foodMeals).map(([, l]) => l)};
}

test("the nutrition tool takes the person's own meal names and the meal-list actions", () => {
  const ok = a => U.validateToolCall("beyondrep_nutrition", a);
  assert.equal(ok({action:"move", foodName:"shake", meal:"Pre-workout"}).call.meal, "Pre-workout");
  assert.equal(ok({action:"meal_add", mealName:"Pre-workout", after:"first"}).ok, true);
  assert.match(ok({action:"meal_rename", meal:"Snacks"}).error, /needs mealName/);
  assert.match(ok({action:"meal_move", meal:"Lunch", direction:"up"}).error, /earlier or later/);
  assert.match(ok({action:"meal_remove"}).error, /needs meal/);
});

test("add a meal after Breakfast, rename, move earlier, then remove it; each through a review card with a read-back", async () => {
  const h = harness();
  const add = await h.ctx.edit({action:"meal_add", mealName:"Pre-workout", after:"Breakfast"});
  assert.equal(add.pending, true, add.text);
  assert.match(add.text, /Breakfast · Lunch · Dinner · Snacks → Breakfast · Pre-workout · Lunch · Dinner · Snacks/);
  assert.equal(h.store.foodMeals, null, "nothing saved before Save");
  assert.equal((await h.offers[0].apply()).ok, true);
  assert.deepEqual(h.names(), ["Breakfast", "Pre-workout", "Lunch", "Dinner", "Snacks"]);
  h.ctx.FMEALS = h.store.foodMeals;
  await h.ctx.edit({action:"meal_rename", meal:"pre-workout", mealName:"Pre-lift"}); await h.offers[1].apply(); h.ctx.FMEALS = h.store.foodMeals;
  await h.ctx.edit({action:"meal_move", meal:"Pre-lift", direction:"earlier"}); await h.offers[2].apply(); h.ctx.FMEALS = h.store.foodMeals;
  assert.deepEqual(h.names(), ["Pre-lift", "Breakfast", "Lunch", "Dinner", "Snacks"]);
  assert.match(h.ctx.line(), /Food journal meals, in order: Pre-lift, Breakfast, Lunch, Dinner, Snacks\./);
});

test("removing a meal keeps its foods (Not sorted) and Undo puts the meal and its foods back", async () => {
  const start = N.setMeal(N.addMealSlot(null, "Pre-workout", {today:TODAY, rand:() => 0.1}).map, TODAY, "f1", "c_dddddd", TODAY);
  const key = N.mealSlots(start).find(([, l]) => l === "Pre-workout")[0];
  const meals = N.setMeal(start, TODAY, "f1", key, TODAY);
  const h = harness({meals});
  const out = await h.ctx.edit({action:"meal_remove", meal:"Pre-workout"});
  assert.match(h.offers[0].card.reason, /1 logged food in Pre-workout will show under “Not sorted”/);
  const saved = await h.offers[0].apply();
  assert.equal(saved.ok, true, saved.message); assert.equal(out.pending, true);
  assert.equal(h.store.foodMeals.days[TODAY].f1, "", "the food stays, unsorted");
  const back = await h.ctx.undo(saved.undo);
  assert.equal(back.ok, true, back.message);
  assert.ok(h.names().includes("Pre-workout")); assert.equal(h.store.foodMeals.days[TODAY].f1, key);
});

test("refusals: unknown meal, duplicate name, last meal, already first, nutrition off; nothing is offered", async () => {
  const h = harness();
  assert.match((await h.ctx.edit({action:"meal_rename", meal:"Brunch", mealName:"X"})).text, /no meal called “Brunch”\. The meals are: Breakfast, Lunch, Dinner, Snacks/);
  assert.match((await h.ctx.edit({action:"meal_add", mealName:"lunch"})).text, /already a meal called “lunch”/);
  assert.match((await h.ctx.edit({action:"meal_move", meal:"Breakfast", direction:"earlier"})).text, /Breakfast is already first/);
  const one = harness({meals:{v:1, days:{}, slots:[{key:"breakfast", label:"Breakfast"}]}});
  assert.match((await one.ctx.edit({action:"meal_remove", meal:"Breakfast"})).text, /needs at least one meal/);
  assert.match((await harness({nutritionOn:false}).ctx.edit({action:"meal_add", mealName:"X"})).text, /Nutrition is turned off/);
  assert.equal(h.offers.length + one.offers.length, 0);
});

test("logging and moving food use the person's meals: the logged food is filed under the meal named", () => {
  assert.match(app, /const slot=named\?coachMealSlot\(call\.meal\):coachMealSlot\("snack"\)/);
  assert.match(app, /saved\.reduce\(\(m,x\)=>window\.RWNutrition\.setMeal\(m,day,x\.id,slot\.key,ymd\(\)\),cur\)/);
  assert.match(app, /There's no meal called “\$\{String\(call\.meal\)\.slice\(0,30\)\}” in the food journal/);
  assert.match(app, /RWNutrition\.setMeal\(cur, day, entry\.id, slot\.key, ymd\(\)\)/);
  assert.match(app, /if \(\["meal_add", "meal_rename", "meal_move", "meal_remove"\]\.includes\(c\.action\)\) return coachMealsEdit\(c\);/);
});

function repairHarness(aiReply, {cloud = true} = {}) {
  const posts = [], ran = [], prompts = [];
  const ctx = {CHAT:[{role:"user", content:"Make my second bench set 5 reps"}, {role:"assistant", content:"On it."}], coachToolRun:null, coachCapture:null, coachAskingQ:null, pendingCoachChange:() => null,
    cloudCoachUsable:() => cloud, coachSystem:() => "SYSTEM", coachPost:async (_, t) => { posts.push(t); },
    aiCall:async req => { prompts.push(req.messages.at(-1).content); return {text:aiReply}; },
    coachVisibleReply:t => String(t).replace(/```[\s\S]*?```/g, "").trim(),
    coachExtractTools:t => { const m = /```json\n([\s\S]*?)\n```/.exec(t); return {text:t, calls:m ? [JSON.parse(m[1])] : []}; },
    coachExecuteUnifiedTool:async (tool, c) => (ran.push(c), c.setIndex === 2 ? {ok:true, text:"Set 2 is now 5 reps."} : {ok:false, text:"setIndex must be between 1 and 4."}),
    COACH_TOOL_NAMES:new Set(["set"]), JSON, String, Array, Promise, Object};
  vm.createContext(ctx);
  vm.runInContext([slice("function coachPlainToolError(text){", "\nasync function coachRunToolActions(calls){"), "this.run=coachRunToolAction;"].join("\n"), ctx);
  return {ctx, posts, ran, prompts};
}

test("a refused tool call goes back to the AI once; its corrected call runs and the athlete sees the real result", async () => {
  const h = repairHarness("Fixing that.\n```json\n" + JSON.stringify({tool:"set", action:"edit", setIndex:2, reps:5}) + "\n```");
  await h.ctx.run({tool:"set", action:"edit", setIndex:9, reps:5});
  assert.match(h.prompts[0], /was refused: setIndex must be between 1 and 4\. Nothing changed\. Make ONE corrected tool call/);
  assert.deepEqual(h.ran.map(c => c.setIndex), [9, 2]);
  assert.deepEqual(h.posts, ["Fixing that.", "Set 2 is now 5 reps."]);
});

test("the correction isn't retried, a question comes through, and without AI the plain message stays", async () => {
  const loop = repairHarness("```json\n" + JSON.stringify({tool:"set", action:"edit", setIndex:7, reps:5}) + "\n```");
  await loop.ctx.run({tool:"set", action:"edit", setIndex:9, reps:5});
  assert.equal(loop.prompts.length, 1, "one repair only");
  assert.deepEqual(loop.posts, ["I couldn’t complete that step, so nothing changed."]);
  const ask = repairHarness("Which set did you mean: 1, 2, 3 or 4?");
  await ask.ctx.run({tool:"set", action:"edit", setIndex:9, reps:5});
  assert.deepEqual(ask.posts, ["Which set did you mean: 1, 2, 3 or 4?"]);
  const off = repairHarness("unused", {cloud:false});
  await off.ctx.run({tool:"set", action:"edit", setIndex:9, reps:5});
  assert.equal(off.prompts.length, 0); assert.deepEqual(off.posts, ["I couldn’t complete that step, so nothing changed."]);
});
