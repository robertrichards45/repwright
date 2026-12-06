const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const RWGuided = require('../public/guided-coach');

function logger({fetch} = {}) {
  let now = 1_000_000;
  const saved = new Map();
  const nodes = new Map();
  const clickHandlers = new Map();
  const prompts = [], completed = [];
  let sheet;
  const context = vm.createContext({
    Date: class extends Date { static now() { return now; } },
    window:{addEventListener() {}, scrollTo() {}},
    document:{
      hidden:false, addEventListener:(event, fn) => clickHandlers.set(event, fn),
      querySelectorAll:() => [],
      createElement:() => ({setAttribute() {}, addEventListener() {}, querySelector(selector) { return selector === "button" ? {} : null; },
        remove() { if (sheet === this) sheet = null; }}),
      body:{appendChild(node) { if (node.id === 'sheet') sheet = node; }},
      querySelector(selector) {
        if (selector === "#sheet") return sheet;
        if (!nodes.has(selector)) nodes.set(selector, {});
        return nodes.get(selector);
      },
    },
    setTimeout() {}, clearTimeout() {}, fetch, AbortSignal, RWGuided,
    location:{hash:'#train'}, navigator:{onLine:true},
    RW:{EX_RAW:[], ROBERT_PROFILE:{}, GUIDES:{}},
    RWDB:{
      async put(store, key, value) { saved.set(`${store}/${key}`, structuredClone(value)); },
      async get(store, key) { return structuredClone(saved.get(`${store}/${key}`)); },
      async all(store) { return [...saved].filter(([key]) => key.startsWith(`${store}/`)).map(([key, value]) => [key.slice(store.length+1), structuredClone(value)]); },
      async del(store, key) { saved.delete(`${store}/${key}`); },
    },
    RWGuidedSession:{install:() => ({controls:() => '', enabled:() => false, cardioTick() {}, stop() {}, afterSet:(set, exercise) => completed.push({set, exercise}),
      askHeartRate:(_exercise, set, valid) => prompts.push({set, valid}),
    })},
    RWPremium:{install() {}},
  });
  const app = fs.readFileSync(require.resolve('../public/app.js'), 'utf8').split('/* ================= boot ================= */')[0];
  vm.runInContext(`${app}\nwindow.test = {load, tickFn, render, cardioInterval, plannedCardio, resumeWorkoutReviews, sessionText, planText, shareHtml,
  shareData(plan, session) { PROGS = { [plan.id]:plan }; S.activeProgramId = plan.id; SESS = [session]; },
  heartRate(bpm, si = 0) { ACTIVE.exercises[0].sets[si].hr = bpm; },
  steady() {
    ACTIVE.exercises[0] = {uid:'elliptical', exId:'elliptical', name:'Elliptical', kind:'cardio',
      target:{sets:1,reps:'20 min',rest:0}, sets:[{id:'steady', t:'n'}]};
    render();
  },
  feedback(note) { return saveExerciseFeedback(ACTIVE,ACTIVE.exercises[0],null,note); },
  note(note) { ACTIVE.workoutNote = note; },
  applyPrior(workout, prior) { SESS = prior; applyExerciseFeedback(workout,'lb'); },
  ai({online = true, consent = true} = {}) {
    SERVER = {online, ai:online, checked:true, provider:online ? 'openai' : null};
    S.settings.aiConsent = consent;
    S.settings.aiConsentProvider = consent ? 'openai' : null;
  },
  setup() {
    ACTIVE = {id:'workout', name:'Cardio', start:Date.now(), swaps:[], exercises:[{uid:'bike', exId:'spin-bike-intervals', name:'Spin bike — intervals', kind:'cardio',
      target:{sets:2, reps:'30 s hard', rest:60}, sets:[{id:'first', t:'n'}, {id:'second', t:'n'}]}]};
    S.settings.sound = false;
    render();
  }};\n}`, context);
  const appTest = context.window.test;
  // The timer runs through the same delegated click handler and renderer as a normal workout.
  return {
    ...appTest, prompts, completed,
    advance(seconds) { now += seconds * 1000; appTest.tickFn(); },
    view:() => nodes.get('#view').innerHTML,
    sheet:() => sheet?.innerHTML,
    session:() => saved.get('sessions/workout'),
    viewSession() { context.location.hash = '#session/workout'; appTest.render(); },
    elapsed:() => nodes.get('#elapsed')?.textContent,
    sets:() => saved.get('kv/active').exercises[0].sets,
    click(action, data = {}) {
      const button = {dataset:{act:action, ei:'0', ...data}};
      return clickHandlers.get('click')({target:{closest:() => button}});
    },
  };
}

test('an interval runs 30 seconds hard and 60 seconds recovery, including the final round', async () => {
  const app = logger();
  app.setup();
  assert.match(app.view(), /Start intervals/);
  assert.match(app.view(), /0:30 hard \+ 1:00 recovery = 1:30 per round/);
  assert.match(app.view(), /value="1.50"[^>]*data-in="min"/);
  assert.match(app.view(), /value=""[^>]*data-in="hr"/);
  await app.click('startIntervals');
  assert.match(app.view(), /Go hard · Round 1 of 2/);
  assert.match(app.view(), /0:30/);
  app.advance(30);
  assert.match(app.view(), /Recover · Round 1 of 2/);
  assert.match(app.view(), /1:00/);
  assert.equal(app.prompts[0].set.id, "first");
  assert.ok(app.prompts[0].valid());
  assert.ok(!app.sets()[0].done);
  await app.load();
  app.render();
  assert.match(app.view(), /Recover · Round 1 of 2/);
  app.advance(60);
  assert.equal(app.elapsed(), "1:30");
  assert.ok(!app.prompts[0].valid());
  assert.match(app.view(), /Go hard · Round 2 of 2/);
  assert.equal(app.sets()[0].min, '1.50');
  assert.deepEqual(app.sets()[0].interval, {work:30, recovery:60});
  app.advance(89);
  assert.match(app.view(), /Recover · Round 2 of 2/);
  assert.match(app.view(), /0:01/);
  assert.ok(!app.sets()[1].done);
  app.advance(1);
  assert.doesNotMatch(app.view(), /id="intervalTimer"/);
  assert.ok(app.sets().every(set => set.done && set.min === '1.50'));
});

test('stopping preserves completed rounds and a restart runs only the remaining rounds', async () => {
  const app = logger();
  app.setup();
  await app.click('startIntervals');
  app.advance(100);
  await app.click('stopIntervals');
  assert.doesNotMatch(app.view(), /id="intervalTimer"/);
  assert.ok(app.sets()[0].done);
  assert.ok(!app.sets()[1].done);
  await app.click('startIntervals');
  assert.match(app.view(), /Go hard · Round 1 of 1/);
  app.advance(90);
  assert.ok(app.sets()[1].done);
});

test('the timer uses the written duration and the program recovery', () => {
  const {cardioInterval} = logger();
  for (const reps of ['30-second interval', '0:30 hard', '0.5 min']) {
    assert.equal(cardioInterval({reps, rest:45}).work, 30);
    assert.equal(cardioInterval({reps, rest:45}).recovery, 45);
  }
  assert.equal(cardioInterval({reps:'20 min', rest:0}), null);
  assert.equal(cardioInterval({reps:'10 reps', rest:60}), null);
  const {plannedCardio} = logger();
  assert.equal(plannedCardio({target:{reps:'20 min', rest:0}}).min, "20.00");
  assert.equal(plannedCardio({target:{reps:'2 miles', rest:0}}).dist, "2 miles");
});

test('finishing automatically analyzes the saved log once and shows the review in history', async () => {
  const requests = [];
  const app = logger({fetch:async (_, options) => {
    requests.push(JSON.parse(options.body));
    assert.equal(app.session().setCount, 2);
    return {ok:true, json:async () => ({json:{summary:'You completed both rounds.', highlights:['Three minutes total.'], nextTime:['Repeat the same interval.']}})};
  }});
  app.setup();
  app.ai();
  app.note('Kept an even rhythm.');
  await app.click('startIntervals');
  app.advance(180);
  await Promise.all([app.click('finishW'), app.click('finishW')]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.match(requests[0].prompt, /"durationSeconds":180/);
  assert.match(requests[0].prompt, /Kept an even rhythm/);
  assert.match(requests[0].prompt, /"workoutCountsNewestWeekFirst":\[1,0,0,0\]/);
  assert.match(requests[0].prompt, /"intervalSeconds":\{"work":30,"recovery":60\}/);
  assert.match(app.sheet(), /Coach review/);
  assert.equal(app.session().coachReview.status, 'ready');
  await app.load();
  app.viewSession();
  assert.match(app.view(), /You completed both rounds/);
  assert.match(app.view(), /Repeat the same interval/);
});

test('an offline finish saves a pending review and sends it when the approved provider returns', async () => {
  let requests = 0;
  const app = logger({fetch:async () => {
    requests++;
    return {ok:true, json:async () => ({json:{summary:'Both rounds logged.'}})};
  }});
  app.setup();
  app.ai({online:false});
  await app.click('startIntervals');
  app.advance(180);
  await app.click('finishW');
  assert.equal(app.session().coachReview.status, 'pending');
  assert.equal(requests, 0);
  app.ai({consent:false});
  app.resumeWorkoutReviews();
  assert.equal(requests, 0);
  app.ai();
  app.resumeWorkoutReviews();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 1);
  assert.equal(app.session().coachReview.status, 'ready');
});

test('stopping in recovery saves the hard effort and the heart rate for sharing', async () => {
  const app = logger();
  app.setup();
  await app.click('startIntervals');
  app.advance(42);
  app.heartRate('148');
  await app.click('stopIntervals');
  await app.click('finishW');
  const session = app.session();
  assert.deepEqual(session.exercises[0].sets[0].interval, {work:30, recovery:12});
  assert.match(app.sessionText(session), /Set 1: 0:30 hard \+ 0:12 recovery · 0:42 total · 148 bpm avg/);
  assert.equal(session.exercises[0].sets.length, 1);
});

test('finishing retains entered cardio data without inventing measurements for empty sets', async () => {
  const app = logger();
  app.setup();
  app.heartRate('152');
  await app.click('finishW');
  const session = app.session();
  assert.equal(session.exercises[0].sets.length, 1);
  assert.match(app.sessionText(session), /Set 1: 152 bpm avg/);
  assert.doesNotMatch(app.sessionText(session), /1:30|Set 2/);
});

test('completed-workout shares include actual lifting and cardio data while plan shares omit weight', () => {
  const app = logger();
  const day = {dow:1, name:'Mixed training', items:[
    {ex:'Warm-up', sets:1, reps:'5 min', kind:'warmup'},
    {ex:'Bench press', sets:3, reps:'8 at 225 lbs', rest:90, load:'225 lb'},
    {ex:'Bike intervals', sets:6, reps:'30 seconds hard', rest:60, note:'My weight was 215 lb'},
  ]};
  const plan = {id:'mixed', name:'Mixed training', desc:'My last lift was 205 lb', weeksTotal:1, blocks:[{name:'Base', weeks:[1], days:[day]}]};
  const start = new Date(2026, 11, 6, 10).getTime();
  const session = {name:'Mixed training', start, end:start + 20 * 60000, exercises:[
    {name:'Bench press', kind:'strength', sets:[{done:true, t:'n', w:'102.25', u:'kg', r:'8'}]},
    {name:'Bike intervals', kind:'cardio', sets:[{done:true, t:'n', interval:{work:30, recovery:60}, min:'1.50', dist:'0.40 mi', hr:'148'}]},
    {name:'Bike cooldown', kind:'cardio', sets:[{done:true, min:'0.50', hr:'118'}]},
  ]};
  app.shareData(plan, session);
  for (const text of [app.sessionText(session), app.shareHtml({logs:true, from:'2026-12-06', to:'2026-12-06'})]) {
    assert.match(text, /102\.25 kg × 8/);
    assert.match(text, /0:30 hard \+ 1:00 recovery · 1:30 total · Distance 0\.40 mi · 148 bpm avg/);
    assert.match(text, /0:30 total · 118 bpm avg/);
  }
  for (const text of [app.planText(plan), app.shareHtml({prog:true, from:'2026-12-06', to:'2026-12-06'})]) {
    assert.doesNotMatch(text, /102\.25|225|215|205|148 bpm/);
    assert.match(text, /3 × 8 · Rest 1:30/);
    assert.match(text, /6 × 30 seconds hard · Rest 1:00/);
    assert.match(text, /Warm-up/);
  }
});

test('explicitly unmarking a cardio set keeps it out of the finished workout', async () => {
  const app = logger();
  app.setup();
  app.heartRate('146');
  await app.click('doneSet', {si:'0'});
  await app.click('doneSet', {si:'0'});
  app.heartRate('153', 1);
  await app.click('finishW');
  const text = app.sessionText(app.session());
  assert.match(text, /153 bpm avg/);
  assert.doesNotMatch(text, /146 bpm avg/);
});

test('steady cardio records actual time, requests feedback, and seeds a shorter future session', async () => {
  const app = logger();
  app.setup();
  app.steady();
  assert.match(app.view(), /Start cardio/);
  await app.click('startIntervals');
  app.advance(16 * 60);
  await app.click('stopIntervals');
  assert.equal(app.completed[0].exercise.name, 'Elliptical');
  assert.equal(app.completed[0].set.min, '16.00');
  assert.ok(app.feedback('I stopped four minutes early because it felt too hard.'));
  await app.click('finishW');
  assert.equal(app.session().exercises[0].feedback.effort, 'hard');
  assert.equal(app.session().exercises[0].sets[0].min, '16');
  const exercise = {exId:'elliptical', kind:'cardio', target:{sets:1,reps:'20 min',rest:0}, sets:[{w:''}]};
  app.applyPrior({exercises:[exercise]}, [app.session()]);
  assert.equal(exercise.target.reps, '16 min');
});

test('lifting adjustments require repeat evidence for an increase and respect pain feedback', () => {
  const app = logger();
  const bench = () => ({exId:'bench', kind:'strength', target:{sets:2,reps:'8'}, sets:[{t:'n', w:''},{t:'n',w:''}]});
  const past = effort => ({exercises:[{...bench(),feedback:{effort},sets:[{t:'n', done:true, w:'135',u:'lb',r:'8'},{t:'n',done:true,w:'135',u:'lb',r:'8'}]}]});
  const one = bench(), two = bench(), pain = bench(), hard = bench();
  app.applyPrior({exercises:[one]}, [past('easy')]);
  app.applyPrior({exercises:[two]}, [past('easy'),past('right')]);
  app.applyPrior({exercises:[pain]}, [past('pain'),past('easy')]);
  app.applyPrior({exercises:[hard]}, [past('hard')]);
  assert.equal(one.sets[0].w, '');
  assert.equal(two.sets[0].w, '140');
  assert.equal(pain.sets[0].w, '');
  assert.equal(hard.sets[0].w, '130');
});
