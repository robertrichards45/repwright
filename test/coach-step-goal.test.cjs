// Codex P1 on #1297 (2026-12-28): Coach couldn't change the daily step goal or restore the automatic goal; only the
// Steps card's buttons could. The goal is now the settings key stepGoal, changed through the same review card as
// every other setting, saved with healthSteps.setGoal/useAutoGoal (which read the value back), and undoable.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const U = require("../public/coach-unified-tools.js");
const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const slice = (from, to) => { const a = app.indexOf(from); assert.ok(a >= 0, from); const b = app.indexOf(to, a); assert.ok(b > a, to); return app.slice(a, b); };

test("stepGoal takes whole steps 100–100,000 or auto, and nothing else", () => {
  const ok = v => U.validateToolCall("beyondrep_settings", {changes:[{key:"stepGoal", value:v}]});
  assert.equal(ok(8000).ok, true); assert.equal(ok("auto").ok, true); assert.equal(ok("Auto").call.changes[0].value, "auto");
  for (const bad of [99, 100001, 7500.5, "lots", null]) assert.equal(ok(bad).ok, false, String(bad));
  assert.match(ok(99).error, /whole number of steps from 100 to 100,000, or "auto"/);
});

function harness({enabled = true, goal = 7000, automatic = true, failSave = false} = {}) {
  const steps = {enabled, goal, automatic};
  const healthSteps = {
    status: () => ({enabled:steps.enabled, goal:steps.goal, automaticGoal:steps.automatic}),
    setGoal: n => failSave ? {ok:false, error:"Couldn't verify saved step goal."} : (steps.goal = n, steps.automatic = false, {ok:true, goal:n}),
    useAutoGoal: () => (steps.goal = 7000, steps.automatic = true, {ok:true, goal:7000, automatic:true}),
    context: () => "Apple Health steps so far today: 4210, goal 7000. Steps alone do not establish fatigue or readiness.",
  };
  const offers = [];
  const ctx = {RWCoachUnifiedTools:U, healthSteps, S:{settings:{units:"lb"}}, RWDB:{get:async () => ({settings:{units:"lb"}})},
    fastingAllowed:() => true, coachSettingLabel:(k, v) => String(v), JSON, Number, String, Object, Array,
    offerCoachChange:async (_, card, apply) => { offers.push({card, apply}); },
    coachSettingsWrite:async writes => ({ok:true, message:`wrote ${writes.map(w => w.key).join(",")}`})};
  vm.createContext(ctx);
  vm.runInContext([slice("const coachSettingShowAny = ", "\nasync function coachSettingsChange"),
    slice("async function coachSettingsChange(c) {", "\nasync function coachSettingsWrite"),
    "const COACH_UNDO={" + slice("  async coachSettings(u) {", "\n  async coachHistory(u) {") + "};",
    slice("function coachStepsLine() {", "\nfunction coachSystem("),
    "this.change=coachSettingsChange;this.undo=COACH_UNDO.coachSettings;this.line=coachStepsLine;"].join("\n"), ctx);
  return {ctx, steps, offers};
}

test("Coach sets a step goal through the review card, it saves and reads back, and Undo restores the automatic goal", async () => {
  const {ctx, steps, offers} = harness();
  const out = await ctx.change({changes:[{key:"stepGoal", value:10000}], summary:"Raise the step goal"});
  assert.equal(out.pending, true); assert.match(out.text, /Daily step goal Automatic → 10,000 steps/);
  assert.equal(steps.automatic, true, "nothing is saved before Save");
  const saved = await offers[0].apply();
  assert.equal(saved.ok, true, saved.message); assert.match(saved.message, /Saved and checked: Daily step goal → 10,000 steps/);
  assert.deepEqual([steps.goal, steps.automatic], [10000, false]);
  const back = await ctx.undo(saved.undo);
  assert.equal(back.ok, true); assert.equal(steps.automatic, true);
});

test("back to automatic, already-set, not connected, and a save that can't be verified", async () => {
  const set = harness({goal:9000, automatic:false});
  await set.ctx.change({changes:[{key:"stepGoal", value:"auto"}]});
  assert.equal((await set.offers[0].apply()).ok, true); assert.equal(set.steps.automatic, true);
  const same = harness({goal:9000, automatic:false});
  assert.match((await same.ctx.change({changes:[{key:"stepGoal", value:9000}]})).text, /Already set: Daily step goal 9,000 steps/);
  const off = harness({enabled:false});
  const refused = await off.ctx.change({changes:[{key:"stepGoal", value:9000}]});
  assert.equal(refused.ok, false); assert.match(refused.text, /Apple Health steps aren't connected/); assert.equal(off.offers.length, 0);
  const bad = harness({failSave:true});
  await bad.ctx.change({changes:[{key:"stepGoal", value:9000}]});
  const r = await bad.offers[0].apply();
  assert.equal(r.ok, false); assert.match(r.message, /Couldn't verify saved step goal/);
});

test("a step goal and a regular setting together: both save; if the regular one fails, the goal goes back", async () => {
  const {ctx, steps, offers} = harness();
  await ctx.change({changes:[{key:"stepGoal", value:12000}, {key:"units", value:"kg"}]});
  assert.match(offers[0].card.title, /Change 2 settings/);
  assert.equal((await offers[0].apply()).ok, true); assert.equal(steps.goal, 12000);
  const h = harness(); h.ctx.coachSettingsWrite = async () => ({ok:false, message:"stale"});
  await h.ctx.change({changes:[{key:"stepGoal", value:12000}, {key:"units", value:"kg"}]});
  assert.equal((await h.offers[0].apply()).ok, false); assert.equal(h.steps.automatic, true, "the goal was put back");
});

test("Coach is told today's steps (when shared) and how to change the goal; nothing when steps aren't connected", () => {
  assert.match(harness().ctx.line(), /Apple Health steps so far today: 4210.*Daily step goal: automatic \(7000\)\. Change it with beyondrep_settings key stepGoal/s);
  assert.equal(harness({enabled:false}).ctx.line(), "");
  assert.match(app, /\$\{coachStepsLine\(\)\}This calendar week/);
});
