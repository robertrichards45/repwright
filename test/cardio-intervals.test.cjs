const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function logger({fetch} = {}) {
  let now = 1_000_000;
  const saved = new Map();
  const nodes = new Map();
  const clickHandlers = new Map();
  const prompts = [];
  let sheet;
  const context = vm.createContext({
    Date: class extends Date { static now() { return now; } },
    window:{addEventListener() {}, scrollTo() {}},
    document:{
      hidden:false, addEventListener:(event, fn) => clickHandlers.set(event, fn),
      querySelectorAll:() => [],
      createElement:() => ({setAttribute() {}, addEventListener() {}, querySelector() { return null; },
        remove() { if (sheet === this) sheet = null; }}),
      body:{appendChild(node) { if (node.id === 'sheet') sheet = node; }},
      querySelector(selector) {
        if (selector === "#sheet") return sheet;
        if (!nodes.has(selector)) nodes.set(selector, {});
        return nodes.get(selector);
      },
    },
    setTimeout() {}, clearTimeout() {}, fetch, AbortSignal,
    location:{hash:'#train'}, navigator:{onLine:true},
    RW:{EX_RAW:[], ROBERT_PROFILE:{}, GUIDES:{}},
    RWDB:{
      async put(store, key, value) { saved.set(`${store}/${key}`, structuredClone(value)); },
      async get(store, key) { return structuredClone(saved.get(`${store}/${key}`)); },
      async all(store) { return [...saved].filter(([key]) => key.startsWith(`${store}/`)).map(([key, value]) => [key.slice(store.length+1), structuredClone(value)]); },
      async del(store, key) { saved.delete(`${store}/${key}`); },
    },
    RWGuidedSession:{install:() => ({controls:() => '', enabled:() => false, cardioTick() {}, stop() {},
      askHeartRate:(_exercise, set, valid) => prompts.push({set, valid}),
    })},
    RWPremium:{install() {}},
  });
  const app = fs.readFileSync(require.resolve('../public/app.js'), 'utf8').split('/* ================= boot ================= */')[0];
  vm.runInContext(`${app}\nwindow.test = {load, tickFn, render, cardioInterval, plannedCardio, resumeWorkoutReviews,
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
    ...appTest, prompts,
    advance(seconds) { now += seconds * 1000; appTest.tickFn(); },
    view:() => nodes.get('#view').innerHTML,
    sheet:() => sheet?.innerHTML,
    session:() => saved.get('sessions/workout'),
    viewSession() { context.location.hash = '#session/workout'; appTest.render(); },
    elapsed:() => nodes.get('#elapsed')?.textContent,
    sets:() => saved.get('kv/active').exercises[0].sets,
    click(action) {
      const button = {dataset:{act:action, ei:'0'}};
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
  await app.click('startIntervals');
  app.advance(180);
  await Promise.all([app.click('finishW'), app.click('finishW')]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.match(requests[0].prompt, /"durationSeconds":180/);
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
