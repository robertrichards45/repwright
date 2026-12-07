const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../public/session-adjust');

let n = 0;
const ex = (name, {sets=3, done=0, rest=90, role='', kind='strength', w='100', reps='8-10'} = {}) => ({uid:'u'+(++n), name, kind, role,
  target:{rest, reps}, sets:Array.from({length:sets}, (_,i) => ({id:'s'+n+i, w, u:'lb', r:'', done:i < done}))});
const workout = () => ({id:'w1', exercises:[ex('Leg press',{role:'main',sets:4,rest:150}), ex('Chest press',{role:'main',sets:4,rest:120}),
  ex('Lat pulldown'), ex('Cable row'), ex('Leg curl'), ex('Bike',{kind:'cardio',sets:1,reps:'10 min',w:''})]});

test('minutes are read from digits, words and hours', () => {
  assert.equal(A.minutesFrom("I've only got 25 minutes today"), 25);
  assert.equal(A.minutesFrom('I need to leave in ten minutes'), 10);
  assert.equal(A.minutesFrom('twenty-five minutes'), 25);
  assert.equal(A.minutesFrom('about half an hour'), 30);
  assert.equal(A.minutesFrom('an hour'), 60);
  assert.equal(A.minutesFrom('no time info'), null);
});

test('check-in text maps to answers without guessing missing fields', () => {
  const a = A.parseCheckIn("Slept badly, legs are really sore and I only have 40 minutes");
  assert.deepEqual([a.sleep, a.soreness, a.minutes, a.energy, a.pain, a.urgent], ['poor','high',40,null,null,false]);
  assert.equal(A.parseCheckIn('5 hours of sleep').sleep, 'poor');
  assert.deepEqual(A.parseCheckIn('my lower back hurts a bit').pain, {reported:true, area:'lower back'});
  assert.equal(A.parseCheckIn('no pain, feel great').pain, null);
  assert.equal(A.parseCheckIn('feel great').energy, 'high');
  assert.equal(A.parseCheckIn('numbness down my leg').urgent, true);
  assert.equal(A.parseCheckIn('bit dizzy').urgent, true);
  assert.deepEqual(A.parseCheckIn(''), {sleep:null, energy:null, soreness:null, pain:null, minutes:null, motivation:null, urgent:false});
});

test('readiness never increases work and reduces it only with clear signals', () => {
  const w = workout();
  const none = A.proposeReadiness(w, {});
  assert.equal(none.level, 'keep'); assert.deepEqual(none.changes, []);
  const one = A.proposeReadiness(w, {sleep:'poor'});
  assert.equal(one.level, 'steady'); assert.ok(one.changes.every(c => c.type === 'rest' && c.to === c.from + 30));
  const low = A.proposeReadiness(w, {sleep:'poor', energy:'low'});
  assert.equal(low.level, 'ease');
  assert.ok(low.changes.some(c => c.type === 'load' && c.factor < 1));
  assert.ok(!low.changes.some(c => c.type === 'sets' && ['Leg press','Chest press'].includes(c.name)));
  const {workout:applied} = A.applyChanges(w, low.changes);
  for (const e of applied.exercises) {
    const before = w.exercises.find(x => x.uid === e.uid);
    assert.ok(e.sets.length <= before.sets.length);
    e.sets.forEach(s => assert.ok(!(Number(s.w) > Number(before.sets[0].w))));
  }
  assert.equal(applied.exercises[0].sets[0].w, '90');
  assert.equal(applied.exercises[0].plannedValues.loads[0], '100');
  const hard = A.proposeReadiness(w, {energy:'low'}, {hardLastSession:true});
  assert.equal(hard.level, 'ease');
});

test('pain overrides with calm advice and urgent symptoms block training', () => {
  const pain = A.proposeReadiness(workout(), {pain:{reported:true, area:'lower back'}});
  assert.equal(pain.level, 'caution');
  assert.match(pain.advice, /lower back pain/); assert.match(pain.advice, /can’t clear you/);
  assert.equal(pain.startAllowed, true);
  const urgent = A.proposeReadiness(workout(), {urgent:true, energy:'high'});
  assert.equal(urgent.level, 'urgent'); assert.equal(urgent.startAllowed, false); assert.deepEqual(urgent.changes, []);
  assert.match(urgent.advice, /medical help/);
});

test('equipment and time commands are understood', () => {
  assert.deepEqual(A.parseEquipment('Hey Coach, the squat rack is taken'), {type:'equipment_busy', equipment:'squat rack'});
  assert.deepEqual(A.parseEquipment("someone's on the bench"), {type:'equipment_busy', equipment:'bench'});
  assert.deepEqual(A.parseEquipment("I don't have that machine"), {type:'equipment_missing', equipment:'that machine'});
  assert.deepEqual(A.parseEquipment('the bench is free'), {type:'equipment_free', equipment:'bench'});
  assert.deepEqual(A.parseEquipment('skip for now'), {type:'defer_exercise'});
  assert.deepEqual(A.parseEquipment('skip it for now'), {type:'defer_exercise'});
  assert.deepEqual(A.parseEquipment("I've only got 25 minutes today"), {type:'time_budget', minutes:25});
  assert.deepEqual(A.parseEquipment('I need to leave in ten minutes'), {type:'time_budget', minutes:10});
  assert.equal(A.parseEquipment('what is next'), null);
});

test('deferring moves an unstarted exercise to the end once', () => {
  const w = workout(); const uid = w.exercises[2].uid;
  const first = A.deferExercise(w, uid);
  assert.equal(first.ok, true); assert.equal(first.workout.exercises.at(-1).uid, uid);
  assert.equal(A.deferExercise(first.workout, uid).reason, 'limit');
  assert.equal(A.deferExercise(first.workout, uid, {limit:Infinity}).ok, true);
  const started = workout(); started.exercises[1].sets[0].done = true;
  assert.equal(A.deferExercise(started, started.exercises[1].uid).reason, 'started');
  assert.equal(A.deferExercise(started, started.exercises[1].uid, {allowStarted:true}).ok, true);
});

test('short time is passed on for the existing short-on-time proposal, not trimmed twice', () => {
  const r = A.proposeReadiness(workout(), {minutes:20});
  assert.equal(r.level, 'keep'); assert.equal(r.minutes, 20); assert.deepEqual(r.changes, []);
  assert.match(r.reasons.at(-1), /20 minutes/);
});

test('applied changes keep planned values and undo restores untouched exercises only', () => {
  const w = workout();
  const r = A.proposeReadiness(w, {sleep:'poor', soreness:'high'});
  const {workout:applied, undo} = A.applyChanges(w, r.changes);
  assert.ok(A.canUndo(applied, undo, r.changes));
  assert.deepEqual(A.undoChanges(applied, undo).exercises, w.exercises);
  applied.exercises[0].sets[0].done = true;
  assert.equal(A.canUndo(applied, undo, r.changes), false);
  assert.equal(A.undoChanges(applied, undo).exercises[0].sets[0].done, true);
});

test("applying changes never overwrites the app's planned exercise id", () => {
  const w = workout(); w.exercises.forEach(e => e.planned = 'planned-' + e.name);
  const {workout:applied} = A.applyChanges(w, A.proposeReadiness(w, {sleep:'poor', energy:'low'}).changes);
  applied.exercises.forEach(e => assert.equal(e.planned, 'planned-' + e.name));
  assert.ok(applied.exercises.some(e => e.plannedValues));
});

test('Coach command parser hands time and equipment requests to the shared parser', () => {
  const RWGuided = require('../public/guided-coach');
  assert.deepEqual(RWGuided.parse("Hey Coach, I've only got 25 minutes today"), {type:'time_budget', minutes:25});
  assert.deepEqual(RWGuided.parse('the squat rack is taken'), {type:'equipment_busy', equipment:'squat rack'});
  assert.equal(RWGuided.parse('skip this exercise').type, 'skip_exercise');
  assert.equal(RWGuided.parse('skip for now').type, 'defer_exercise');
  assert.equal(RWGuided.parse('how should I brace?').type, 'question');
  assert.deepEqual(RWGuided.parse('I did ten minutes'), {type:'cardio', minutes:10});
});
