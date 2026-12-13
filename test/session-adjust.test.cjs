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

test('combined hours and minutes, quarters and sleep durations are read as the right training time', () => {
  const cases = {'an hour and 15 minutes':75, '1 hour 30 minutes':90, 'one hour and twenty minutes':80, 'quarter of an hour':15,
    'three quarters of an hour':45, 'an hour and a half':90, 'two and a half hours':150, '1.5 hours':90, 'half an hour':30,
    'I have 2 hours':120, 'an hour':60, '45 min':45, 'twenty five minutes':25, '90 mins':90};
  for (const [t, want] of Object.entries(cases)) assert.equal(A.minutesFrom(t), want, t);
  // Sleep is never training time, but the time stated alongside it still counts.
  assert.equal(A.parseCheckIn('I slept 8 hours and have 30 minutes').minutes, 30);
  assert.equal(A.parseCheckIn('6 hours of sleep, got an hour').minutes, 60);
  assert.equal(A.parseCheckIn('I slept 8 hours and have 30 minutes').sleep, 'good');
  assert.equal(A.parseCheckIn('slept five hours').minutes, null);
  // Nothing is guessed from a bare number.
  assert.equal(A.minutesFrom('leave in 20'), null);
});

test('spoken negations are not read as the opposite signal', () => {
  const p = A.parseCheckIn;
  // Energy: a denied symptom is not low energy, and nothing better is guessed.
  for (const t of ["I'm not tired", 'not exhausted, slept 8 hours', 'I am not feeling tired']) assert.equal(p(t).energy, null, t);
  assert.equal(p("I don't feel great").energy, null);
  assert.equal(p('no energy today').energy, 'low');
  assert.equal(p('tired, not motivated').energy, 'low');
  // Soreness: denials are none, softened denials are some, and only an affirmed intensifier is high.
  for (const t of ['I am not sore', 'not sore at all', 'not really sore', "legs aren't sore"]) assert.equal(p(t).soreness, 'none', t);
  assert.equal(p('not very sore').soreness, 'some');
  assert.equal(p('not stiff but my quads are sore').soreness, 'some');
  assert.equal(p('really sore').soreness, 'high');
  // Pain: a direct denial clears it; any affirmed mention still reports it, in its own clause's area.
  for (const t of ['my knee does not hurt today', "knee doesn't hurt anymore", 'not in pain', 'no pain', 'pain-free', 'no injury'])
    assert.equal(p(t).pain, null, t);
  assert.deepEqual(p('no pain but my shoulder is tweaked').pain, {reported:true, area:'shoulder'});
  assert.deepEqual(p("my knee doesn't hurt but my shoulder aches").pain, {reported:true, area:'shoulder'});
  assert.deepEqual(p("my knee won't stop hurting").pain, {reported:true, area:'knee'});
  assert.deepEqual(p('it hurts, not badly').pain, {reported:true, area:''});
  // Safety signals are never negated away.
  assert.equal(p('not dizzy but my chest pain is back').urgent, true);
  // The readiness proposal follows the corrected answers.
  assert.equal(A.proposeReadiness(workout(), p("I'm not tired and I'm not sore, slept great")).level, 'keep');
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
  // The equipment name excludes trailing time/place words and any later clause; broken kit is unavailable.
  const eq = (t, type, equipment) => assert.deepEqual(A.parseEquipment(t), {type, equipment}, t);
  eq('no barbell today', 'equipment_missing', 'barbell');
  eq('no cables but dumbbells are fine', 'equipment_missing', 'cables');
  eq('Hey Coach, there are no dumbbells at this gym', 'equipment_missing', 'dumbbells');
  eq("I don't have any kettlebells", 'equipment_missing', 'kettlebells');
  eq('the cable machine is broken', 'equipment_missing', 'cable machine');
  eq("leg press is out of order", 'equipment_missing', 'leg press');
  eq('the squat racks are taken right now', 'equipment_busy', 'squat racks');
  eq('the bench is free now', 'equipment_free', 'bench');
  assert.equal(A.parseEquipment('the squat rack is not taken'), null);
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


test('readiness reductions cannot increase light nonstandard loads or alter completed sets',()=>{
  for(const unit of ['lb','kg']) for(const weight of [1,2,3,4,6,7,8,11,12,17,100]) {
    const e=ex('Light resistance',{sets:3,done:1,w:String(weight)});
    e.sets.forEach(s=>s.u=unit);
    const w={exercises:[e]};
    const {workout:next}=A.applyChanges(w,[{type:'load',uid:e.uid,factor:.9}]);
    assert.equal(next.exercises[0].sets[0].w,String(weight));
    for(const s of next.exercises[0].sets) assert.ok(Number(s.w)<=weight);
    assert.ok(w.exercises[0].sets.every(s=>s.w===String(weight)));
  }
});
test('readiness never reduces assistance or applies malformed load increases',()=>{
  const e={...ex('Assisted pull-up'),assisted:true};
  const w={exercises:[e]};
  const proposal=A.proposeReadiness(w,{sleep:'poor',energy:'low'});
  assert.ok(!proposal.changes.some(c=>c.type==='load'));
  assert.equal(A.applyChanges(w,[{type:'load',uid:e.uid,factor:.9}]).workout.exercises[0].sets[0].w,'100');
  const normal=ex('Press');
  for(const factor of [1.2,-1,NaN,Infinity]) {
    assert.equal(A.applyChanges({exercises:[normal]},[{type:'load',uid:normal.uid,factor}]).workout.exercises[0].sets[0].w,'100');
  }
});
