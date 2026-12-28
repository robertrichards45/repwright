"use strict";
// Cardio as a station in a circuit (owner, 2026-12-28).
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../public/coach-actions.js"), G = require("../public/guided-coach.js"), T = require("../public/coach-unified-tools.js");
const LIB = [["jump-rope","Jump rope","cardio"],["push-up","Push-up","hpush"],["goblet-squat","Goblet squat","squat"],["spin-bike-steady","Spin bike — steady","cardio"]].map(([id, n, p]) => ({id, n, p, m:"x", s:"", e:""}));
const plan = () => ({id:"p", weeksTotal:4, blocks:[{name:"Base", weeks:[1,2,3,4], days:[{dow:1, name:"Full", items:[{exId:"goblet-squat", ex:"Goblet squat", kind:"main", sets:3, reps:"8", load:"50 lb", rest:120}]}]}]});
const edit = (items, extra = {}) => C.planEdit(plan(), {scope:"program", days:[{day:"saturday", items, ...extra}]}, {currentWeek:1, todayDow:3}, LIB);
const sat = r => r.next.blocks[0].days.find(d => d.dow === 6).items;
const ROPE = {exercise:"Jump rope", minutes:1, sets:4, group:"A"}, PUSH = {exercise:"Push-up", sets:4, reps:"15", group:"A"}, SQUAT = {exercise:"Goblet squat", sets:4, reps:"12", group:"A", rest:60};
test("a minute of jump rope is a station: one per round, rest once after the last exercise", () => {
  const r = edit([ROPE, PUSH, SQUAT]); assert.equal(r.invalid, undefined, r.invalid);
  assert.deepEqual(sat(r).map(i => [i.exId, i.kind, i.sets, i.reps, i.rest, i.group]), [["jump-rope","cardio",4,"1 min",0,"A"],["push-up","acc",4,"15",0,"A"],["goblet-squat","acc",4,"12",60,"A"]]);
  assert.match(r.rows[0].after, /\[A\] Jump rope 4×1 min/);
});
test("seconds, distance, last place and unstated rounds all work; the rest after a cardio station isn't interval recovery", () => {
  const r = edit([PUSH, SQUAT, {exercise:"Jump rope", workSeconds:45, group:"A", rest:90}]); assert.equal(r.invalid, undefined, r.invalid);
  const rope = sat(r)[2]; assert.deepEqual([rope.sets, rope.reps, rope.rest], [4, "45 s", 90]); assert.equal(C.cardioInterval(rope), null);
  assert.equal(sat(edit([PUSH, {exercise:"Jump rope", reps:"200 m", group:"A"}]))[1].reps, "200 meters");
  assert.deepEqual(C.cardioInterval({reps:"30 s hard", rest:60}), {work:30, recovery:60}, "ordinary intervals are unchanged");
});
test("impossible circuits say why", () => {
  assert.match(edit([{...ROPE, sets:3}, PUSH]).invalid, /same number of sets/);
  assert.match(edit([ROPE, {exercise:"Spin bike — steady", minutes:1, sets:4, group:"A"}]).invalid, /all cardio/);
  assert.equal(T.validateToolCall("beyondrep_plan_edit", {scope:"program", days:[{day:"saturday", items:[ROPE, PUSH, SQUAT]}]}).ok, true);
});
test("the workout walks the round in order, cardio included", () => {
  const ex = (uid, kind) => ({uid, kind, group:"A", sets:[1, 2].map(n => ({id:uid + n, t:"n", done:false}))}), list = [ex("rope", "cardio"), ex("push", "strength")];
  const next = () => { const n = G.resolvePairedGuidedSet(list, 0); return n && [list[n.ei].uid, n.si]; }; let at = 1;
  const seen = []; while (next()) { const [u, i] = next(); seen.push(u + i); Object.assign(list.find(e => e.uid === u).sets[i], {done:true, at:at++}); }
  assert.deepEqual(seen, ["rope0", "push0", "rope1", "push1"]);
});
test("a brand-new plan can have the same circuit", () => {
  const r = C.planCreate({name:"Engine", weeks:4, days:[{day:"saturday", name:"Circuit", items:[{...ROPE, sets:undefined}, PUSH, SQUAT]}]}, LIB);
  assert.equal(r.invalid, undefined, r.invalid);
  assert.deepEqual((r.program || r.next).blocks[0].days[0].items.map(i => [i.sets, i.reps, i.group]), [[4,"1 min","A"],[4,"15","A"],[4,"12","A"]]);
});
