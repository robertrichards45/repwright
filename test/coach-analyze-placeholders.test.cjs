const test = require("node:test"), assert = require("node:assert/strict");
const U = require("../public/coach-unified-tools");
const { settledTop, install } = require("../public/viewport-settle");
// What the model really sent for "How am I progressing?": every optional field, blank.
const blank = {mode:"performance_review", availableMinutes:0, maxMinutes:0, days:0, daysPerWeek:0, fatigueLevel:"", runningGoal:"", limitations:[], decision:{topic:"", recommendation:""}, blocks:[]};
test("blank optional fields never fail an analysis or turn it into a save", () => {
  for (const mode of ["performance_review", "adapt_session", "plan_cardio", "nutrition_review", "program_review", "weekly_plan", "weekly_review", "running_coaching", "consistency_review", "decision_history"]) {
    const v = U.validateToolCall("beyondrep_coach_analyze", {...blank, mode});
    assert.equal(v.ok, true, `${mode}: ${v.error}`); assert.equal(v.call.decision, undefined); assert.equal(v.call.availableMinutes, undefined);
  }
  assert.equal(U.cleanAnalyzeArgs({...blank, availableMinutes:5}).availableMinutes, undefined, "a field of another mode is ignored");
});
test("real values still count, and a real out-of-range value is still refused", () => {
  assert.equal(U.validateToolCall("coach_analyze", {mode:"adapt_session", availableMinutes:25}).call.availableMinutes, 25);
  assert.equal(U.validateToolCall("coach_analyze", {mode:"adapt_session", availableMinutes:500}).ok, false);
  assert.equal(U.validateToolCall("coach_analyze", {mode:"decision_history", decision:{topic:"Bench", recommendation:"Add 5 lb"}}).call.decision.topic, "Bench");
});
test("the page returns to its end only when it is past it", () => {
  assert.equal(settledTop({top:718, height:1084, viewport:626}), 458);
  assert.equal(settledTop({top:458, offset:260, height:1084, viewport:626}), 458);
  assert.equal(settledTop({top:300, height:1084, viewport:626}), null);
  assert.equal(settledTop({top:260, height:500, viewport:626}), 0);
});
test("cleanup waits for the keyboard and never runs while typing or zoomed", () => {
  const moves = [], page = {scrollHeight:1084}, on = {};
  const win = {innerHeight:626, innerWidth:890, scrollY:718, setTimeout:() => 0, clearTimeout() {}, addEventListener() {}, scrollTo:(_x, y) => moves.push(y),
    visualViewport:{height:626, scale:1, offsetTop:0, addEventListener:(n, f) => { on[n] = f; }}, document:{activeElement:null, scrollingElement:page, addEventListener() {}}};
  const s = install(win); assert.equal(typeof on.resize, "function");
  win.document.activeElement = {tagName:"TEXTAREA"}; s.settle(); assert.deepEqual(moves, []);
  win.document.activeElement = null; win.visualViewport.height = 366; s.settle(); assert.deepEqual(moves, [], "keyboard still up");
  win.visualViewport.height = 626; win.visualViewport.scale = 2; s.settle(); assert.deepEqual(moves, []);
  win.visualViewport.scale = 1; s.settle(); assert.deepEqual(moves, [457, 458]);
});
