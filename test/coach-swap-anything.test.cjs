// Coach can swap in any exercise (owner, 2026-12-22): one in no library is created as the person's own, equipment
// and keep-out rules become notes in the review instead of refusals, and a lift already started can still be swapped
// (its logged sets stay, the sets still to do become the new exercise). Runs the real app functions.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const RWCoachActions = require("../public/coach-actions.js");
const fn = (start, endMarker = "\n}\n") => { const a = app.indexOf(start); assert.ok(a >= 0, start); const b = app.indexOf(endMarker, a); assert.ok(b >= 0, endMarker); return app.slice(a, b + endMarker.length); };
const between = (start, end) => { const a = app.indexOf(start); assert.ok(a >= 0, start); const b = app.indexOf(end, a); assert.ok(b >= 0, end); return app.slice(a, b); };

function harness({equipmentOk = true, keepOut = []} = {}) {
  const EX = [
    {id:"back-squat", n:"Back squat", m:"quads", p:"squat", e:"barbell"},
    {id:"leg-press", n:"Leg press", m:"quads", p:"squat", e:"machine"},
    {id:"rowing-machine", n:"Rowing machine", m:"cardio", p:"cardio", e:"rower"},
  ];
  const ctx = {
    console, JSON, Math, Number, String, Array, Object, Promise, RegExp,
    RWCoachActions, EX, EXI:new Map(EX.map(x => [x.id, x])), EXN:new Map(EX.map(x => [x.n.toLowerCase(), x])),
    S:{settings:{units:"lb"}, avoidExercises:keepOut, customEx:[]}, saves:0,
    saveState(){ ctx.saves++; return Promise.resolve(); },
    uid:(() => { let i = 0; return () => "u" + ++i; })(),
    kindOf:x => x.p === "cardio" ? "cardio" : "strength",
    hasEquip:() => equipmentOk, allowed:() => true, trainingProfile:() => ({}), equipFor:() => [], workoutEquipment:() => [],
    validateSwap:(id, eq, exs, uid) => !equipmentOk ? "needs equipment you don't have here"
      : exs.some(e => e.exId === id && e.uid !== uid && !e.skipped) ? "is already in today's session" : null,
    applySwap:(e, x) => { e.exId = x.id; e.name = x.n; },
    makeExercise:it => ({uid:"new-" + it.exId, exId:it.exId, name:ctx.EXI.get(it.exId).n, kind:it.kind || "strength",
      sets:Array.from({length:it.sets}, (_, i) => ({id:"s" + i, done:false})), target:{sets:it.sets, reps:it.reps, rest:it.rest}}),
    manualRestDefault:() => 90, sessionMinutes:() => 0, proposeShort:() => ({}), ACTIVE:null, prog:() => null,
  };
  ctx.coachSwapLibrary = () => [...ctx.EX];
  vm.createContext(ctx);
  vm.runInContext([
    fn("function registerEx(x)", "\n"),
    between("function recordedSet(exercise, set)", "// A confirmed warm-up/cool-down"),
    "const started = e => e.sets.some(z => recordedSet(e,z));\nfunction cloneEx(exs) { return JSON.parse(JSON.stringify(exs)); }\n",
    between("const coachKnownExercises = () =>", "// For swaps and additions"),
    between("function coachEnsureExercise(name, spec) {", "function latestCoachChange()"),
    between("function coachTodayOpsFromAi(ops){", "let coachAskingQ=\"\";"),
    between("function buildTodayChanges(P0, changes", "async function makeGymPhotoPreview"),
  ].join("\n"), ctx);
  return ctx;
}
const workout = (done = 0) => ({exercises:[{uid:"e1", exId:"back-squat", name:"Back squat", kind:"strength", target:{sets:4, reps:"5", rest:150},
  sets:Array.from({length:4}, (_, i) => ({id:"b" + i, w:"225", u:"lb", r:i < done ? "5" : "", done:i < done}))}]});

test("an exercise in no library is created as the person's own and swapped in", () => {
  const h = harness();
  const ops = h.coachTodayOpsFromAi([{op:"swap", from:"Back squat", to:"Belt squat machine"}]);
  const P = h.buildTodayChanges(workout(), ops, "", null, "Coach’s change for today");
  assert.equal(P.rejected.length, 0, P.rejected.join("; "));
  assert.equal(P.after[0].name, "Belt squat machine");
  assert.ok(h.EXI.has("c-belt-squat-machine"), "the new exercise is in the library");
  assert.equal(h.S.customEx[0].n, "Belt squat machine");
});

test("missing equipment or the keep-out list is a note in the review, not a refusal", () => {
  for (const h of [harness({equipmentOk:false}), harness({keepOut:["leg-press"]})]) {
    const P = h.buildTodayChanges(workout(), h.coachTodayOpsFromAi([{op:"swap", from:"Back squat", to:"Leg press"}]), "", null, "t");
    assert.equal(P.rejected.length, 0, P.rejected.join("; "));
    assert.equal(P.after[0].name, "Leg press");
    assert.match(P.diff.join(" "), /\(note: Leg press (needs equipment|is on your keep-out list)/);
  }
});

test("a lift already started keeps its logged sets; the rest become the new exercise", () => {
  const h = harness();
  const P = h.buildTodayChanges(workout(2), h.coachTodayOpsFromAi([{op:"swap", from:"Back squat", to:"Leg press"}]), "", null, "t");
  assert.equal(P.rejected.length, 0, P.rejected.join("; "));
  assert.equal(P.after[0].name, "Back squat");
  assert.equal(P.after[0].sets.length, 2, "the two logged sets stay with back squat");
  assert.equal(P.after[1].name, "Leg press");
  assert.equal(P.after[1].sets.length, 2, "the two sets still to do are leg press");
  assert.match(P.diff[0], /keep the 2 logged sets; the other 2 become Leg press/);
});

test("strength to cardio without minutes gets a 10 minute default instead of a refusal", () => {
  const h = harness();
  const P = h.buildTodayChanges(workout(), h.coachTodayOpsFromAi([{op:"swap", from:"Back squat", to:"Rowing machine"}]), "", null, "t");
  assert.equal(P.rejected.length, 0, P.rejected.join("; "));
  assert.match(P.diff[0], /Back squat → Rowing machine · 10 min/);
});

test("adding an exercise in no library creates it instead of dropping the change", () => {
  const h = harness();
  const ops = h.coachTodayOpsFromAi([{op:"add", exercise:"Sled drag", sets:3, reps:"20 m"}]);
  assert.notEqual(ops[0].op, "?");
  assert.equal(ops[0].exId, "c-sled-drag");
});
