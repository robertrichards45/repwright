"use strict";
// Codex review on #1301 (Workouts tab): deleting rows, weight units, Coach access, non-strength targets, per-set reps.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const MW = require("../public/my-workouts.js");
const U = require("../public/coach-unified-tools.js");
const fn = name => { const i = app.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return app.slice(i, app.indexOf("\n}\n", i) + 2); };

test("deleting a set or exercise doesn't copy its values into the rows that move up", () => {
  const after = app.slice(app.indexOf("VIEWS.myworkout.after"), app.indexOf("VIEWS.myworkout.after") + 8000);
  assert.match(after, /const redraw=\(\)=>\{d\.dirty=true;render\(\);\};/);
  // Every handler that changes rows reads the fields first, once. Removing a set (trash button or swipe) goes through
  // removeSet, which reads them before taking the row out.
  for (const act of ["delEx", "addSet", "kind"]) assert.match(after, new RegExp(`act==="${act}"\\)\\{pullFields\\(\\);`));
  assert.match(after, /act==="delSet"\)return removeSet\(ei,ri\);/);
  assert.match(after, /const removeSet=\(ei,ri\)=>\{\s*pullFields\(\);/);
});

test("a saved weight keeps its unit and converts when Settings change", () => {
  const row = MW.cleanWorkout({id:"w0000001", name:"Push", exercises:[{exId:"bench", rows:[{t:"n", w:"100", u:"lb", r:"8"}, {t:"n", w:"", u:"kg", r:"8"}]}]}).exercises[0].rows;
  assert.deepEqual(row[0], {t:"n", w:"100", r:"8", u:"lb"});
  assert.equal(row[1].u, undefined, "an empty weight carries no unit");
  const ctx = vm.createContext({KG:0.45359237, S:{settings:{units:"kg"}}});
  vm.runInContext(fn("mywWeight"), ctx);
  assert.equal(ctx.mywWeight({w:"100", u:"lb"}), "45.4");
  assert.equal(ctx.mywWeight({w:"100", u:"kg"}), "100");
  assert.equal(ctx.mywWeight({w:"100"}), "100", "older rows are in the units of the time");
  assert.equal(ctx.mywWeight({w:"50", u:"kg"}, "lb"), "110.2");
  // A workout made from History keeps each set's unit and cardio minutes.
  const made = MW.fromSession({name:"Mon", exercises:[{exId:"bench", kind:"strength", sets:[{done:true, w:"60", u:"kg", r:"5"}]},
    {exId:"bike", kind:"cardio", sets:[{done:true, min:"20"}]}]});
  assert.deepEqual(made.exercises[0].rows[0], {t:"n", w:"60", r:"5", u:"kg"});
  assert.equal(made.exercises[1].rows[0].r, "20");
});

function startHarness(kinds) {
  const ctx = vm.createContext({KG:0.45359237, S:{settings:{units:"lb"}}, uid:(() => { let n = 0; return () => "u" + (++n); })(),
    exOf:id => ({id, n:id}), kindOf:x => kinds[x.id] || "strength",
    makeExercise:({exId, sets, reps}) => ({exId, kind:kinds[exId] === "cardio" ? "cardio" : "strength", timed:kinds[exId] === "timed", target:{reps},
      sets:Array.from({length:sets}, () => ({w:"", r:"", min:""}))}),
    RWCoachActions:{storeSetTargets:(item, rows) => { item.setTargets = rows; return true; }}});
  ctx.window = ctx;
  vm.runInContext(fn("mywWeight") + fn("myWorkoutDraft") + fn("myPlanItems"), ctx);
  return ctx;
}

test("cardio minutes and timed targets reach the running workout and the plan", () => {
  const ctx = startHarness({bike:"cardio", plank:"timed"});
  const w = {id:"w1", name:"Mixed", exercises:[{exId:"bike", rest:0, rows:[{t:"n", w:"", r:"20"}]},
    {exId:"plank", rest:60, rows:[{t:"n", w:"", r:"45"}, {t:"n", w:"", r:"40"}]}]};
  const draft = ctx.myWorkoutDraft(w);
  assert.equal(draft.exercises[0].target.reps, "20 min");
  assert.equal(draft.exercises[0].sets[0].min, "20");
  assert.deepEqual(draft.exercises[1].sets.map(z => z.r), ["45", "40"]);
  const items = ctx.myPlanItems(w);
  assert.equal(items[0].reps, "20 min");
});

test("different reps per set are kept in a plan even with no weights", () => {
  const ctx = startHarness({});
  const items = ctx.myPlanItems({exercises:[{exId:"pushup", rest:60, rows:[{t:"n", w:"", r:"12"}, {t:"n", w:"", r:"10"}, {t:"n", w:"", r:"8"}]}]});
  assert.deepEqual(items[0].setTargets.map(r => r.r), ["12", "10", "8"]);
  const same = ctx.myPlanItems({exercises:[{exId:"pushup", rest:60, rows:[{t:"n", w:"", r:"10"}, {t:"n", w:"", r:"10"}]}]});
  assert.equal(same[0].setTargets, undefined, "equal reps stay one target");
  // A pound weight is converted when the plan is made in kilograms.
  ctx.S.settings.units = "kg";
  const kg = ctx.myPlanItems({exercises:[{exId:"bench", rest:90, rows:[{t:"n", w:"100", u:"lb", r:"8"}]}]});
  assert.equal(kg[0].setTargets[0].w, "45.4");
});

test("Coach can list, start, save and delete saved workouts through a structured tool", () => {
  assert.ok(U.UNIFIED_REALTIME_TOOLS.some(t => t.name === "beyondrep_my_workouts"));
  const ok = U.validateToolCall("beyondrep_my_workouts", {action:"save", name:"Push day", exercises:[{exercise:"Bench press", sets:3, reps:"8", weight:135}]});
  assert.equal(ok.ok, true); assert.deepEqual(ok.call.exercises[0], {exercise:"Bench press", sets:3, reps:"8", weight:135});
  assert.equal(U.validateToolCall("beyondrep_my_workouts", {action:"start"}).ok, false);
  assert.equal(U.validateToolCall("beyondrep_my_workouts", {action:"save", name:"X", exercises:[]}).ok, false);
  assert.equal(U.validateToolCall("beyondrep_my_workouts", {action:"save", name:"X", exercises:[{exercise:"Row", sets:30}]}).ok, false);
  assert.equal(U.validateToolCall("beyondrep_my_workouts", {action:"list"}).ok, true);
  const exec = app.slice(app.indexOf('if (c.tool === "my_workouts") {'), app.indexOf('if (c.tool === "workout") {'));
  assert.match(exec, /startMyWorkout\(target\.id\)/);
  assert.match(exec, /stored\.fromMyWorkout === target\.id/, "start is confirmed from storage");
  assert.match(exec, /offerCoachChange\(null, \{ title: `Delete saved workout/, "delete goes through a review");
  assert.match(exec, /RWDB\.get\("kv", "myWorkouts"\)/, "saves and deletes are read back");
});
