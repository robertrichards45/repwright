"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../public/my-workouts.js");
const known = id => ["barbell-bench-press", "back-squat", "plank"].includes(id);
const bench = {exId:"barbell-bench-press", rest:120, rows:[{t:"w", w:"135", r:"10"}, {t:"n", w:"185", r:"8"}]};

test("save a new workout, then edit it in place", () => {
  let r = M.save(null, {name:"  Push   Day ", exercises:[bench]}, {now:1000, known});
  assert.ok(r.ok); assert.equal(r.value.list[0].name, "Push Day");
  assert.deepEqual(r.value.list[0].exercises[0].rows, bench.rows);
  const id = r.id;
  r = M.save(r.value, {id, name:"Push A", exercises:[bench, {exId:"back-squat", rows:[{w:"225", r:"5"}]}]}, {now:2000, known});
  assert.ok(r.ok); assert.equal(r.value.list.length, 1);
  assert.equal(r.value.list[0].name, "Push A"); assert.equal(r.value.list[0].created, 1000); assert.equal(r.value.list[0].updated, 2000);
  assert.equal(r.value.list[0].exercises[1].rest, 90);
});

test("names are required and unique; empty workouts and unknown exercises are refused", () => {
  assert.equal(M.save(null, {name:" ", exercises:[bench]}, {known}).reason, "name");
  assert.equal(M.save(null, {name:"Legs", exercises:[]}, {known}).reason, "empty");
  assert.equal(M.save(null, {name:"Legs", exercises:[{exId:"made-up", rows:[{}]}]}, {known}).reason, "empty");
  const a = M.save(null, {name:"Legs", exercises:[bench]}, {now:1, known});
  assert.equal(M.save(a.value, {name:"legs", exercises:[bench]}, {now:2, known}).reason, "duplicate");
});

test("numbers are cleaned: no negatives, junk or absurd loads; at least one set per exercise", () => {
  const r = M.save(null, {name:"X", exercises:[{exId:"plank", rows:[{w:"-5", r:"abc"}, {w:"99999", r:"12.5"}]}, {exId:"back-squat"}]}, {known});
  assert.deepEqual(r.value.list[0].exercises[0].rows, [{t:"n", w:"", r:""}, {t:"n", w:"", r:"12.5"}]);
  assert.deepEqual(r.value.list[0].exercises[1].rows, [{t:"n", w:"", r:""}]);
});

test("duplicate, remove, mark used and order by most recently used", () => {
  let v = M.save(null, {name:"A", exercises:[bench]}, {now:1, known}).value;
  v = M.save(v, {name:"B", exercises:[bench]}, {now:2, known}).value;
  const a = v.list.find(w => w.name === "A").id;
  const d = M.duplicate(v, a, {now:3});
  assert.ok(d.ok); assert.equal(d.value.list.find(w => w.id === d.id).name, "A (copy)");
  const d2 = M.duplicate(d.value, a, {now:4});
  assert.equal(d2.value.list.find(w => w.id === d2.id).name, "A (copy 2)");
  v = M.markUsed(d2.value, a, 50);
  assert.equal(M.ordered(v)[0].name, "A");
  const gone = M.remove(v, a);
  assert.ok(gone.ok); assert.ok(!gone.value.list.some(w => w.id === a));
  assert.equal(M.remove(gone.value, a).ok, false);
});

test("a finished session becomes a workout with the sets as logged", () => {
  const s = {name:"Leg day", exercises:[
    {exId:"back-squat", kind:"strength", target:{rest:180}, sets:[{t:"w", w:"135", r:"8", done:true}, {t:"n", w:"225", r:"5", done:true}, {t:"n", w:"", r:"", done:false}, {t:"d", w:"185", r:"8", done:true}]},
    {exId:"plank", kind:"strength", skipped:true, sets:[{done:true}]},
    {exId:"bike", kind:"cardio", sets:[{min:"20", done:true}]}]};
  const w = M.fromSession(s);
  assert.equal(w.name, "Leg day");
  assert.deepEqual(w.exercises.map(e => e.exId), ["back-squat", "bike"]);
  assert.deepEqual(w.exercises[0].rows, [{t:"w", w:"135", r:"8"}, {t:"n", w:"225", r:"5"}]);
  assert.equal(w.exercises[0].rest, 180);
  assert.deepEqual(w.exercises[1].rows, [{t:"n", w:"", r:"20"}], "cardio keeps its minutes (Codex P2 on #1301)");
});

test("stored junk is dropped and limits hold", () => {
  const v = M.cleanList({list:[{id:"ok12", name:"Fine", exercises:[bench]}, {id:"ok12", name:"Dup"}, {id:"x", name:"short id"}, {name:"no id"}, null]});
  assert.deepEqual(v.list.map(w => w.name), ["Fine"]);
  assert.equal(M.summary(v.list[0]), "1 exercise · 1 set");
});
