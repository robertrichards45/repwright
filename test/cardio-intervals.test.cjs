const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const RWGuided = require('../public/guided-coach');
const RWWorkoutScreenshot = require('../public/workout-screenshot');

function logger({fetch, tiles = 3, visualHash} = {}) {
  let now = 1_000_000, failNextActiveWrite = false;
  const saved = new Map();
  const nodes = new Map();
  const clickHandlers = new Map();
  const prompts = [], completed = [];
  let sheet;
  const context = vm.createContext({
    Date: class extends Date { static now() { return now; } },
    window:{addEventListener() {}, scrollTo() {}, RWWorkoutScreenshot:{...RWWorkoutScreenshot,
      crops:async () => Object.assign(Array.from({length:tiles}, (_,i) => ({section:i+1, encoded:'AA=='})),{visualHash})}},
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
    setTimeout() {}, clearTimeout() {}, fetch, AbortController, AbortSignal, RWGuided,
    RWCoachActions:require('../public/coach-actions.js'),
    // This harness stubs the network; the page must not probe the server on its own (BR-QA-006 check).
    __rwNoServerCheck: true,
    location:{hash:'#train'}, navigator:{onLine:true},
    RW:{EX_RAW:[], ROBERT_PROFILE:{}, GUIDES:{}},
    RWDB:{
      async put(store, key, value) {
        if (store === "kv" && key === "active" && failNextActiveWrite) {
          failNextActiveWrite = false;
          throw new Error("storage unavailable");
        }
        saved.set(`${store}/${key}`, structuredClone(value));
      },
      async putStatePreservingBody(next, {profileWeightEdited=false}={}) {
        const latest=saved.get("kv/state"), updated=structuredClone(next);
        if(latest && Array.isArray(latest.body)) {
          const stale=JSON.stringify(next.body||[])!==JSON.stringify(latest.body);
          updated.body=structuredClone(latest.body);
          updated.settings={...updated.settings};
          for(const key of ["bodyWeightUnit","bodyLengthUnit"]) if(Object.hasOwn(latest.settings||{},key)) updated.settings[key]=latest.settings[key];
          if(stale&&!profileWeightEdited&&Object.hasOwn(latest.profile||{},"weightLb")) updated.profile={...updated.profile,weightLb:latest.profile.weightLb};
        }
        saved.set("kv/state",structuredClone(updated));
        return updated;
      },
      async commitFinishedWorkout(expected,next) {
        if (failNextActiveWrite) { failNextActiveWrite = false; throw new Error("storage unavailable"); }
        if (JSON.stringify(saved.get("kv/active")) !== expected) return false;
        saved.set("sessions/" + next.id,structuredClone(next));
        saved.delete("kv/active");
        return true;
      },
      async compareAndPutActive(expected, next) {
        if (failNextActiveWrite) { failNextActiveWrite = false; throw new Error("storage unavailable"); }
        if (JSON.stringify(saved.get("kv/active")) !== expected) return false;
        saved.set("kv/active",structuredClone(next));
        return true;
      },
      async compareAndPutFeedbackTarget(expected,next,acceptsHistory) {
        if (JSON.stringify(saved.get("kv/active")) !== expected) return {saved:false};
        const sessions = [...saved].filter(([key]) => key.startsWith("sessions/"))
          .map(([,session]) => structuredClone(session)).sort((a,b) => b.start - a.start);
        if (!acceptsHistory(sessions)) return {saved:false,sessions};
        saved.set("kv/active",structuredClone(next));
        return {saved:true};
      },
      async get(store, key) { return structuredClone(saved.get(`${store}/${key}`)); },
      async readActiveAndSessions() {
        return [structuredClone(saved.get("kv/active")),
          [...saved].filter(([key])=>key.startsWith("sessions/")).map(([,session])=>structuredClone(session))];
      },
      async saveWorkoutReview(id, expected, review, {provider,pass,lease}={}) {
        const key = "sessions/" + id;
        const latest = saved.get(key), settings=saved.get("kv/state")?.settings;
        if (!latest || JSON.stringify(latest) !== expected || !["openai","anthropic"].includes(provider) ||
          settings?.aiConsent!==true || settings.aiConsentProvider!==provider || (settings.aiPass||"")!==(pass||"") ||
          typeof lease!=="function" || !lease()) return {saved:false,latest:structuredClone(latest)};
        saved.set(key,structuredClone({...latest, coachReview:review}));
        return {saved:true};
      },
      async all(store) { return [...saved].filter(([key]) => key.startsWith(`${store}/`)).map(([key, value]) => [key.slice(store.length+1), structuredClone(value)]); },
      async del(store, key) { saved.delete(`${store}/${key}`); },
    },
    RWGuidedSession:{install:() => ({controls:() => '', enabled:() => false, cardioTick() {}, stop() {}, afterSet:(set, exercise) => completed.push({set, exercise}),
      askHeartRate:(_exercise, set, valid) => prompts.push({set, valid}),
    })},
    RWPremium:{install() {}},
  });
  // Use the real date helpers in the logger's controlled local clock.
  // Keep the existing in-memory storage mock for all persistence tests.
  vm.runInContext(fs.readFileSync(require.resolve('../public/db.js'), 'utf8'),context);
  for(const key of ['workoutDayStart','workoutDate','workoutBoundary','scheduleStamp'])
    context.RWDB[key]=context.window.RWDB[key];
  const app = fs.readFileSync(require.resolve('../public/app.js'), 'utf8').split('/* ================= boot ================= */')[0];
  vm.runInContext(`${app}\nwindow.test = {sessionMinutes, newMachineDistanceUnit, estMinutes, proposeShort, setRestEnd(ms) { restEnd = ms; }, setActive(a) { ACTIVE = a; }, load, tickFn, async waitInterval() { await pendingIntervalSave?.promise; }, render, cardioInterval, plannedCardio, resumeWorkoutReviews, sessionText, planText, shareHtml, exportSetsCsv, workoutReviewData, workoutLogRecap, weekData, readPastWorkouts, buildPastSession, samePastWorkout, cardioDistance, dispatchGuidedAction,
  actionTarget() { return guidedSetKey(ACTIVE,nextOpenSet()); },
  addLibraryExercise(exercise) { registerEx(exercise); },
  workoutTarget() { return guidedWorkoutKey(ACTIVE); },
  async persist() { await saveActive(); },
  async persistSettings() { await RWDB.put("kv","state",S); },
  editDraft() { ACTIVE.exercises[0].sets[0].min = "3"; },
  active() { return ACTIVE; },
  screenshot(file) { return readWorkoutScreenshot(file); },
  screenshotBatch:readScreenshotBatch,
  remember(sessions) { SESS = sessions; },
  saveHistory(session) { return RWDB.put("sessions",session.id,session); },
  schedule(plan, sessions, startDate) { PROGS = {[plan.id]:plan}; S.activeProgramId = plan.id; S.startDate = startDate; SESS = sessions; },
  shareData(plan, session) { PROGS = { [plan.id]:plan }; S.activeProgramId = plan.id; SESS = [session]; },
  heartRate(bpm, si = 0) { ACTIVE.exercises[0].sets[si].hr = bpm; },
  steady() {
    ACTIVE.exercises[0] = {uid:'elliptical', exId:'elliptical', name:'Elliptical', kind:'cardio',
      target:{sets:1,reps:'20 min',rest:0}, sets:[{id:'steady', t:'n'}]};
    render();
  },
  feedback(note) { return saveGuidedPromptAnswer({workout:ACTIVE,exercise:ACTIVE.exercises[0],type:"effort",manual:true,valid:()=>true},note); },
  promptAnswer(type,value) {
    const exercise = ACTIVE.exercises[0];
    return saveGuidedPromptAnswer({workout:ACTIVE,exercise,set:type==="heartRate" ? exercise.sets[0] : undefined,type,valid:()=>true},value);
  },
  note(note) { ACTIVE.workoutNote = note; },
  suggestFrom(workout, exercise, prior) { SESS = prior; return feedbackProposal(workout,exercise); },
  ai({online = true, consent = true, automaticReviews} = {}) {
    SERVER = {online, ai:online, checked:true, provider:online ? 'openai' : null};
    S.settings.aiConsent = consent;
    S.settings.aiConsentProvider = consent ? 'openai' : null;
    if(automaticReviews!==undefined)S.settings.automaticWorkoutReviews=automaticReviews;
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
    otherTab(workout) { saved.set("kv/active",structuredClone(workout)); },
    otherTabHistory(session) { saved.set("sessions/" + session.id,structuredClone(session)); },
    otherTabSession(session) {
      if (session) saved.set("sessions/workout",structuredClone(session));
      else saved.delete("sessions/workout");
    },
    failSave() { failNextActiveWrite = true; },
    advance(seconds) { now += seconds * 1000; appTest.tickFn(); return appTest.waitInterval(); },
    view:() => nodes.get('#view').innerHTML,
    sheet:() => sheet?.innerHTML,
    session:() => saved.get('sessions/workout'),
    viewSession() { context.location.hash = '#session/workout'; appTest.render(); },
    elapsed:() => nodes.get('#elapsed')?.textContent,
    sets:() => saved.get('kv/active').exercises[0].sets,
    click(action, data = {}) {
      const active=appTest.active();
      const button = {dataset:{act:action, ei:'0', ...(action==='startIntervals'&&active?{workout:active.id,start:String(active.start),exercise:active.exercises[Number(data.ei??0)]?.uid}:{}), ...data}};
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
  await app.persist();
  await app.click('startIntervals');
  assert.match(app.view(), /Go hard · Round 1 of 2/);
  assert.match(app.view(), /0:30/);
  await app.advance(30);
  assert.match(app.view(), /Recover · Round 1 of 2/);
  assert.match(app.view(), /1:00/);
  assert.equal(app.prompts[0].set.id, "first");
  assert.ok(app.prompts[0].valid());
  assert.ok(!app.sets()[0].done);
  await app.load();
  app.render();
  assert.match(app.view(), /Recover · Round 1 of 2/);
  await app.advance(60);
  assert.equal(app.elapsed(), "1:30");
  assert.ok(!app.prompts[0].valid());
  assert.match(app.view(), /Go hard · Round 2 of 2/);
  assert.equal(app.sets()[0].min, '1.50');
  assert.deepEqual(app.sets()[0].interval, {work:30, recovery:60});
  await app.advance(89);
  assert.match(app.view(), /Recover · Round 2 of 2/);
  assert.match(app.view(), /0:01/);
  assert.ok(!app.sets()[1].done);
  await app.advance(1);
  assert.doesNotMatch(app.view(), /id="intervalTimer"/);
  assert.ok(app.sets().every(set => set.done && set.min === '1.50'));
});

test('stopping preserves completed rounds and a restart runs only the remaining rounds', async () => {
  const app = logger();
  app.setup();
  await app.persist();
  await app.click('startIntervals');
  await app.advance(100);
  await app.click('stopIntervals');
  assert.doesNotMatch(app.view(), /id="intervalTimer"/);
  assert.ok(app.sets()[0].done);
  assert.ok(!app.sets()[1].done);
  await app.persist();
  await app.click('startIntervals');
  assert.match(app.view(), /Go hard · Round 1 of 1/);
  await app.advance(90);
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
  await app.persist();
  await app.click('startIntervals');
  await app.advance(180);
  await Promise.all([app.click('finishW', {confirmed:'1'}), app.click('finishW', {confirmed:'1'})]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.match(requests[0].prompt, /"durationSeconds":180/);
  assert.match(requests[0].prompt, /Kept an even rhythm/);
  assert.match(requests[0].prompt, /"workoutCountsNewestWeekFirst":\[1,0,0,0\]/);
  assert.match(requests[0].prompt, /"intervalSeconds":\{"work":30,"recovery":60\}/);
  assert.match(requests[0].prompt, /"timedRounds":2,"workSeconds":60,"recoverySeconds":120/);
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
  await app.persist();
  await app.click('startIntervals');
  await app.advance(180);
  await app.click('finishW', {confirmed:'1'});
  assert.equal(app.session().coachReview.status, 'pending');
  assert.equal(requests, 0);
  assert.match(app.sheet(), /1:00 work \+ 2:00 recovery across 2 timed rounds/);
  assert.match(app.sheet(), /review will run when AI is available/);
  app.ai({consent:false});
  app.resumeWorkoutReviews();
  assert.equal(requests, 0);
  app.ai();
  app.resumeWorkoutReviews();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 1);
  assert.equal(app.session().coachReview.status, 'ready');
});

test('manual-only opt-out preserves the local workout recap and does not request AI on finish or reconnect',async()=>{
  let requests=0;
  const app=logger({fetch:async()=>{requests++;throw Error('unexpected provider request');}});
  app.setup();
  app.ai({automaticReviews:false});
  await app.persist();
  await app.click('startIntervals');
  await app.advance(180);
  await app.click('finishW', {confirmed:'1'});
  assert.match(app.sheet(),/1:00 work \+ 2:00 recovery across 2 timed rounds/);
  assert.equal(app.session().coachReview,undefined);
  app.resumeWorkoutReviews();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,0);
  app.viewSession();
  assert.match(app.view(),/Analyze workout/);
});

test('review retry uses the revised notes instead of writing the delayed answer', async () => {
  let release;
  const requests = [];
  const response = summary => ({ok:true,json:async () => ({json:{summary}})});
  const app = logger({fetch:async (_, options) => {
    requests.push(JSON.parse(options.body).prompt);
    if (requests.length === 1) return new Promise(resolve => { release = resolve; });
    return response("Review of the revised notes.");
  }});
  app.setup();
  app.ai();
  await app.persist();
  await app.click('startIntervals');
  await app.advance(180);
  await app.click('finishW', {confirmed:'1'});
  await new Promise(resolve => setImmediate(resolve));
  app.otherTabSession({...app.session(),workoutNote:"Edited in another tab."});
  release(response("Review of the old notes."));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length,2);
  assert.match(requests[1],/Edited in another tab/);
  assert.equal(app.session().workoutNote,"Edited in another tab.");
  assert.equal(app.session().coachReview.summary,"Review of the revised notes.");
});

test('a late review failure cannot recreate a workout deleted during review', async () => {
  let rejectReview;
  let requests = 0;
  const app = logger({fetch:async () => {
    requests++;
    return new Promise((_,reject) => { rejectReview = reject; });
  }});
  app.setup();
  app.ai();
  await app.persist();
  await app.click('startIntervals');
  await app.advance(180);
  await app.click('finishW', {confirmed:'1'});
  await new Promise(resolve => setImmediate(resolve));
  app.otherTabSession(null);
  rejectReview(new Error("provider unavailable"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.session(),undefined);
  assert.equal(requests,1);
});

test('stopping in recovery shares timed work and heart rate without guessing effort', async () => {
  const app = logger();
  app.setup();
  await app.persist();
  await app.click('startIntervals');
  await app.advance(42);
  app.heartRate('148');
  await app.persist();
  await app.click('stopIntervals');
  await app.click('finishW', {confirmed:'1'});
  const session = app.session();
  assert.deepEqual(session.exercises[0].sets[0].interval, {work:30, recovery:12});
  assert.match(app.sessionText(session), /Round 1: Work 0:30 · Recovery 0:12 · Round time 0:42 · Avg\. heart rate 148 bpm/);
  assert.doesNotMatch(app.sessionText(session), /\(hard\)/);
  assert.equal(session.exercises[0].sets.length, 1);
});

test('finishing retains entered cardio data without inventing measurements for empty sets', async () => {
  const app = logger();
  app.setup();
  app.heartRate('152');
  await app.persist();
  await app.click('finishW', {confirmed:'1'});
  const session = app.session();
  assert.equal(session.exercises[0].sets.length, 1);
  assert.match(app.sessionText(session), /Set 1: Avg\. heart rate 152 bpm/);
  assert.doesNotMatch(app.sessionText(session), /1:30|Set 2/);
});

test('completed-workout shares include actual lifting and cardio data while plan shares omit weight', () => {
  const app = logger();
  const day = {dow:1, name:'Mixed training', items:[
    {ex:'Warm-up', sets:1, reps:'5 min', kind:'warmup'},
    {ex:'Bench press', sets:3, reps:'8 at 225 lbs', rest:90, load:'225 lb'},
    {ex:'Bike intervals', kind:'cardio', sets:6, reps:'30 seconds hard', rest:60, note:'My weight was 215 lb'},
  ]};
  const plan = {id:'mixed', name:'Mixed training', desc:'My last lift was 205 lb', weeksTotal:1, blocks:[{name:'Base', weeks:[1], days:[day]}]};
  const start = new Date(2026, 11, 6, 10).getTime();
  const session = {name:'Mixed training', start, end:start + 20 * 60000, exercises:[
    {name:'Bench press', kind:'strength', sets:[{done:true, t:'n', w:'102.25', u:'kg', r:'8'}]},
    {name:'Bike intervals', kind:'cardio', sets:[{done:true, t:'n', interval:{work:30, recovery:60, effort:'hard'}, min:'1.50', dist:'0.40 mi', hr:'148'}]},
    {name:'Bike cooldown', kind:'cardio', sets:[{done:true, min:'0.50', hr:'118'}]},
  ]};
  app.shareData(plan, session);
  for (const text of [app.sessionText(session), app.shareHtml({logs:true, from:'2026-12-06', to:'2026-12-06'})]) {
    assert.match(text, /102\.25 kg × 8/);
    assert.match(text, /Work 0:30 \(hard\) · Recovery 1:00 · Round time 1:30 · Cumulative distance at this round 0\.40 mi · Avg\. heart rate 148 bpm/);
    assert.match(text, /Duration 0:30 · Avg\. heart rate 118 bpm/);
  }
  for (const text of [app.planText(plan), app.shareHtml({prog:true, from:'2026-12-06', to:'2026-12-06'})]) {
    assert.doesNotMatch(text, /102\.25|225|215|205|148 bpm/);
    assert.match(text, /3 × 8 · Rest 1:30/);
    assert.match(text, /6 rounds · Work 0:30 \(hard\) · Recovery 1:00/);
    assert.match(text, /Warm-up/);
  }
});

test('explicitly unmarking a cardio set keeps it out of the finished workout', async () => {
  const app = logger();
  app.setup();
  app.heartRate('146');
  await app.persist();
  await app.click('doneSet', {si:'0'});
  await app.click('doneSet', {si:'0'});
  app.heartRate('153', 1);
  await app.persist();
  await app.click('finishW', {confirmed:'1'});
  const text = app.sessionText(app.session());
  assert.match(text, /Avg\. heart rate 153 bpm/);
  assert.doesNotMatch(text, /Avg\. heart rate 146 bpm/);
});

test('steady cardio records actual time and offers a shorter target for review', async () => {
  const app = logger();
  app.setup();
  app.steady();
  assert.match(app.view(), /Start cardio/);
  await app.persist();
  await app.click('startIntervals');
  app.advance(16 * 60);
  await app.click('stopIntervals');
  assert.equal(app.completed[0].exercise.name, 'Elliptical');
  assert.equal(app.completed[0].set.min, '16.00');
  assert.ok((await app.feedback('I stopped four minutes early because it felt too hard.')).ok);
  await app.click('finishW', {confirmed:'1'});
  assert.equal(app.session().exercises[0].feedback.effort, 'hard');
  assert.equal(app.session().exercises[0].sets[0].min, '16');
  assert.match(app.sheet(), /Elliptical: 16:00 logged against a 20:00 target \(4:00 short\)/);
  assert.match(app.sheet(), /consider starting with the 16:00 you completed today/);
  const exercise = {exId:'elliptical', kind:'cardio', target:{sets:1,reps:'20 min',rest:0}, sets:[{w:''}]};
  const proposal = app.suggestFrom({start:app.session().start + 864e5,exercises:[exercise]},exercise,[app.session()]);
  assert.equal(proposal.value, '16 min');
  assert.equal(exercise.target.reps, '20 min');
});

test("guided heart rate keeps a newer reading and acknowledges only a saved retry", async () => {
  const app = logger();
  app.setup();
  app.steady();
  await app.persist();
  const newer = JSON.parse(app.workoutTarget());
  newer.exercises[0].sets[0].hr = "160";
  app.otherTab(newer);
  assert.equal((await app.promptAnswer("heartRate","148")).reason,"changed");
  assert.equal(app.active().exercises[0].sets[0].hr,undefined);
  assert.equal(app.sets()[0].hr,"160");
  await app.load();
  assert.equal((await app.promptAnswer("heartRate","148")).reason,"changed");
  app.steady();
  await app.persist();
  app.failSave();
  assert.equal((await app.promptAnswer("heartRate","148")).reason,"storage");
  assert.equal(app.active().exercises[0].sets[0].hr,undefined);
  assert.equal((await app.promptAnswer("heartRate","148")).ok,true);
  assert.equal(app.sets()[0].hr,"148");
});

test("guided effort saves an adjusted duration and feedback together or neither", async () => {
  const app = logger();
  app.setup();
  app.steady();
  await app.persist();
  const note = "I stopped four minutes early because it felt too hard.";
  app.failSave();
  assert.equal((await app.promptAnswer("effort",note)).reason,"storage");
  assert.equal(app.active().exercises[0].feedback,undefined);
  assert.equal(app.sets()[0].min,undefined);
  assert.equal((await app.promptAnswer("effort",note)).ok,true);
  assert.equal(app.active().exercises[0].feedback.effort,"hard");
  assert.equal(app.sets()[0].min,"16");
});

test("the local recap distinguishes pain, short logged sets, and the dates workouts were actually recorded", () => {
  const app = logger();
  const today = +new Date(2026,11,6,12);
  const session = {id:"today",name:"Training",start:today,end:today + 1800000,
    unloggedExercises:["Row machine"],exercises:[
      {name:"Bench press",kind:"strength",target:{sets:3,reps:"8–12"},sets:[
        {done:true,t:"w",r:"4"},{done:true,t:"n",r:"6"},{done:true,t:"n",r:""},
      ]},
      {name:"Elliptical",kind:"cardio",target:{sets:1,reps:"20 min",rest:0},feedback:{stoppedEarly:true,effort:"pain"},
        sets:[{done:true,t:"n",min:16}]},
    ]};
  const entry = (id, start) => ({id,start,exercises:[]});
  app.remember([session,entry("morning",+new Date(2026,11,6,8)),entry("monday",+new Date(2026,10,30,8)),
    entry("outside",+new Date(2026,10,29,23)),entry("later",+new Date(2026,11,6,16))]);
  const recap = app.workoutLogRecap(session);
  assert.match(recap,/Elliptical: you reported pain/);
  assert.doesNotMatch(recap,/consider starting/);
  assert.match(recap,/Bench press: 1 set below the 8-rep target minimum/);
  assert.match(recap,/2 of 3 planned sets logged/);
  assert.match(recap,/No work logged for Row machine/);
  assert.match(recap,/3 workouts across 2 training days/);
});

test("a post-workout review prefers a comparable entry from the same plan", () => {
  const app = logger();
  const lift = weight => ({exId:"bench",name:"Bench press",kind:"strength",sets:[{t:"n",done:true,w:weight,u:"lb",r:8}]});
  const ride = {exId:"bike",name:"Bike",kind:"cardio",sets:[{t:"n",done:true,min:20}]};
  const completed = (id, day, programId, exercises) =>
    ({id,name:"Training",start:+new Date(2026,11,day,12),programId,exercises});
  const current = completed("current",6,"plan-a",[lift(140)]);
  const unrelated = completed("unrelated",5,"plan-a",[ride]);
  const differentPlan = completed("different-plan",4,"plan-b",[lift(200)]);
  const comparable = completed("comparable",3,"plan-a",[lift(135)]);
  app.remember([current,unrelated,differentPlan,comparable]);
  const evidence = app.workoutReviewData(current).exercises[0];
  assert.equal(evidence.previousSessionDate,"2026-12-03");
  assert.equal(evidence.previousSameProgram,true);
  assert.equal(evidence.previousSets[0].w,135);
});

test('lifting adjustments require repeat evidence for an increase and respect pain feedback', () => {
  const app = logger();
  const now = +new Date(2026,11,6);
  const bench = () => ({exId:'bench', kind:'strength', target:{sets:2,reps:'8'}, sets:[{t:'n', w:''},{t:'n',w:''}]});
  const past = (effort, days = 2) => ({start:now - days * 864e5,exercises:[
    {...bench(),feedback:{effort},sets:[{t:'n',done:true,w:'135',u:'lb',r:'8'},{t:'n',done:true,w:'135',u:'lb',r:'8'}]},
  ]});
  const exercise = bench(), workout = {start:now,exercises:[exercise]};
  const suggest = (...prior) => app.suggestFrom(workout,exercise,prior);
  assert.equal(suggest(past("easy")),null);
  assert.equal(suggest(past("easy"),past("right",5)).value,"140");
  assert.equal(suggest(past("easy"),past("right")),null);
  assert.equal(suggest(past("easy"),past("right",35)),null);
  assert.equal(suggest(past("easy"),past(undefined,5)),null);
  assert.equal(suggest(past("pain"),past("easy",5)),null);
  assert.equal(suggest(past("hard")).value,"130");
  assert.equal(exercise.sets[0].w,"");
});

test("a suggested target saves only on approval, can be undone, and rejects a stale tab", async () => {
  const app = logger();
  app.setup();
  app.steady();
  const workout = app.active(), exercise = workout.exercises[0];
  const prior = {id:"prior",start:workout.start - 864e5,exercises:[{...exercise,feedback:{stoppedEarly:true},
    sets:[{t:"n",done:true,min:"16"}]}]};
  app.otherTabHistory(prior);
  const proposal = app.suggestFrom(workout,exercise,[prior]);
  assert.equal(proposal.value,"16 min");
  await app.persist();
  const choose = () => app.dispatchGuidedAction({type:"apply_feedback_adjustment",target:app.workoutTarget(),
    exercise:exercise.uid,proposal,decision:"apply"});
  app.otherTab({...JSON.parse(app.workoutTarget()),workoutNote:"Edited in another tab"});
  assert.equal((await choose()).ok,false);
  assert.equal(exercise.target.reps,"20 min");
  await app.persist();
  app.otherTabHistory({...prior,coachReview:{status:"ready",summary:"A separate review finished."}});
  assert.equal((await choose()).ok,true);
  assert.equal(exercise.target.reps,"16 min");
  await app.load();
  assert.equal(app.active().exercises[0].target.reps,"16 min");
  assert.equal((await app.dispatchGuidedAction({type:"undo_feedback_adjustment",target:app.workoutTarget(),exercise:exercise.uid})).ok,true);
  assert.equal(app.active().exercises[0].target.reps,"20 min");
});

test("pain recorded in another tab invalidates an open feedback target suggestion", async () => {
  const app = logger();
  app.setup();
  app.steady();
  await app.persist();
  const workout = app.active(), exercise = workout.exercises[0];
  const prior = {id:"prior",start:workout.start - 864e5,exercises:[{
    ...exercise,feedback:{stoppedEarly:true},sets:[{t:"n",done:true,min:"16"}],
  }]};
  const proposal = app.suggestFrom(workout,exercise,[prior]);
  assert.equal(proposal.value,"16 min");
  app.otherTabHistory({...prior,exercises:[{...prior.exercises[0],feedback:{stoppedEarly:true,effort:"pain"}}]});
  const result = await app.dispatchGuidedAction({type:"apply_feedback_adjustment",target:app.workoutTarget(),
    exercise:exercise.uid,proposal,decision:"apply"});
  assert.equal(result.reason,"history");
  assert.equal(app.active().exercises[0].target.reps,"20 min");
  assert.doesNotMatch(app.view(),/Review target/);
});

test('weekly check-in credits Saturday cardio and dates imported workouts independently', () => {
  const app = logger();
  const plan = {id:'cardio-plan', weeksTotal:2, blocks:[{weeks:[1,2],days:[
    // Each planned day has real work: a day with no working exercise is a rest day (RWCoachActions.dayHasWork).
    {dow:3,name:'Cardio',items:[{exId:'elliptical-steady',ex:'Elliptical — steady',kind:'cardio',sets:1,reps:'20 min',rest:0}]},
    {dow:6,name:'Cardio',items:[{exId:'elliptical-steady',ex:'Elliptical — steady',kind:'cardio',sets:1,reps:'20 min',rest:0}]},
  ]}]};
  const saturday = {id:'sat', start:+new Date(2026,11,6,11), name:'Cardio', programId:plan.id, wk:1, dow:6, exercises:[]};
  const otherPlan = {...saturday,id:'other',programId:'different-plan',dow:3};
  app.schedule(plan,[saturday,otherPlan],'2026-11-30');
  const wk = app.weekData(0,new Date(2026,11,6));
  assert.equal(wk.rows[0].s,undefined);
  assert.equal(wk.rows[1].s.id,'sat');
  assert.equal(wk.extra[0].id,'other');
  const drafts = app.readPastWorkouts(JSON.stringify({workouts:[
    {name:'Cardio',date:'2026-12-02',durationSeconds:1200,exercises:[{name:'Elliptical',kind:'cardio',sets:[{hr:146,min:20}]}]},
    {name:'Powerlifting',date:'2026-12-04',exercises:[{name:'Bench press',sets:[{w:225,r:8}]}]},
  ]}),'history.json');
  drafts[0].dow = '3';
  const [one,two] = drafts.map(app.buildPastSession);
  app.schedule(plan,[saturday,one,two,otherPlan],'2026-11-30');
  const imported = app.weekData(0,new Date(2026,11,6));
  assert.equal(imported.rows[0].s.id,one.id);
  assert.equal(imported.rows[1].s.id,'sat');
  assert.equal(imported.extra.some(s=>s.id === two.id),true);
  assert.equal(new Date(two.start).getDate(),4);
  assert.equal(two.volumeLb,1800);
  assert.equal(one.end-one.start,1200000);
  assert.equal(one.exercises[0].sets[0].hr,146);
  assert.equal(app.samePastWorkout(one,app.buildPastSession(drafts[0])),true);
});

test('past workout parsers preserve separate days, dates, actual units, and missing facts', () => {
  const app = logger();
  const csv = ['Date,Workout Name,Exercise Name,Weight kg,Reps,Duration,Heart Rate',
    '2026-12-01 10:00:00,Strength,Bench Press,80,8,42m,','2026-12-04 11:00:00,Ride,Spin Bike,,,20m,150'].join('\n');
  const [lift,ride] = app.readPastWorkouts(csv,'workouts.csv');
  assert.equal(lift.date,'2026-12-01');
  assert.equal(lift.exercises[0].sets[0].u,'kg');
  assert.equal(lift.durationSeconds,2520);
  assert.equal(ride.date,'2026-12-04');
  assert.equal(ride.exercises[0].sets[0].hr,150);
  const [template] = app.readPastWorkouts('Starter split\nSaturday · Leg day\n• Squat — 3 × 8');
  assert.equal(template.date,'');
  assert.equal(template.exercises[0].sets.length,0);
  template.date = '2026-12-05';
  assert.equal(app.buildPastSession(template).completionOnly,true);
  const [manual] = app.readPastWorkouts('Evening ride\nBike — 20 minutes');
  assert.equal(manual.exercises[0].sets[0].min,20);
});

test("sets CSV keeps date-only workouts, separate exercise entries, and interval work and recovery", () => {
  const app = logger();
  const start = +new Date(2026,11,5,12);
  const source = {id:"original",name:"Mixed workout",start,end:start + 15 * 60000,dateOnly:true,exercises:[
    {exId:"bike",name:"Spin bike",kind:"cardio",distanceMode:"cumulative",distanceUnit:"mi",sets:[
      {done:true,t:"n",min:"1.50",dist:"0.30",hr:"143",interval:{work:30,recovery:60,effort:"brisk"}},
      {done:true,t:"n",min:"0.50",dist:"0.40",hr:"150",interval:{work:30,recovery:0,effort:""}},
    ]},
    {exId:"bike",name:"Spin bike",kind:"cardio",distanceMode:"round",distanceUnit:"km",sets:[
      {done:true,t:"n",min:"2",dist:"1.4"},
    ]},
    {exId:"bench",name:"Bench press",kind:"strength",sets:[
      {done:true,t:"n",w:"80",u:"kg",r:"8"},
      {done:true,t:"n",w:"90",u:"",r:"4"},
      {done:false,t:"n",w:"100",u:"kg",r:"6"},
    ]},
  ]};
  app.remember([source]);
  const csv = app.exportSetsCsv();
  assert.match(csv,/workout_duration_seconds,interval_work_seconds,interval_recovery_seconds,interval_effort,completed/);
  const [draft] = app.readPastWorkouts(csv,"repwright-sets.csv");
  assert.equal(draft.date,"2026-12-05");
  assert.equal(draft.time,"");
  assert.equal(draft.durationSeconds,900);
  assert.equal(draft.inputId,source.id);
  const [rounds,cooldown,bench] = draft.exercises;
  assert.equal(rounds.distanceMode,"cumulative");
  assert.equal(rounds.distanceUnit,"mi");
  assert.equal(rounds.sets[0].interval.effort,"brisk");
  assert.equal(rounds.sets[0].interval.recovery,60);
  assert.equal(rounds.sets[1].interval.recovery,0);
  assert.equal(rounds.sets[1].interval.effort,"");
  assert.equal(rounds.sets[1].hr,150);
  assert.equal(cooldown.distanceMode,"round");
  assert.equal(cooldown.distanceUnit,"km");
  assert.equal(bench.sets.length,2);
  assert.equal(bench.sets[0].u,"kg");
  assert.equal(bench.sets[1].u,"");
  assert.equal(app.samePastWorkout(source,app.buildPastSession(draft)),true);
  const share = app.sessionText(source);
  assert.doesNotMatch(share,/at 12:00|100 kg/);
  assert.match(share,/90 \(unit unrecorded\) × 4 reps/);
  assert.match(share,/Work 0:30 · Recovery 0:00/);
  const [fromText] = app.readPastWorkouts(share);
  assert.equal(fromText.date,"2026-12-05");
  assert.equal(fromText.time,"");
  assert.equal(fromText.exercises[0].sets[1].interval.recovery,0);
  assert.equal(fromText.exercises[2].sets[1].w,90);
  assert.equal(fromText.exercises[2].sets[1].u,"");
});

test('cardio shares name the exercise and label cumulative readings without summing them', () => {
  const app = logger();
  const exercise = {name:'Spin bike sprints',kind:'cardio',distanceUnit:'mi',
    sets:[0.3,0.6,1.2].map((dist,i) => ({t:'n',done:true,dist,hr:140+i,min:1.5,interval:{work:30,recovery:60}}))};
  const session = {name:'Cardio',start:+new Date(2026,11,5,10),end:+new Date(2026,11,5,10,30),exercises:[exercise]};
  const text = app.sessionText(session);
  assert.match(text,/Spin bike sprints\nRound 1: Work 0:30/);
  assert.match(text,/Cumulative distance at this round 0\.3 mi · Avg\. heart rate 140 bpm/);
  assert.match(text,/Final logged cumulative distance: 1\.2 mi/);
  assert.doesNotMatch(text,/2\.1 mi/);
  const evidence = app.workoutReviewData(session).exercises[0];
  assert.equal(evidence.machineDistance.lastReading,'1.2 mi');
  assert.equal(evidence.sets[1].distance.mode,'cumulative');
  assert.equal(evidence.sets[1].distance.value,'0.6 mi');
  const [restored] = app.readPastWorkouts(text);
  assert.equal(restored.exercises[0].distanceMode,'cumulative');
  assert.equal(restored.exercises[0].sets[1].hr,141);
  exercise.distanceMode = 'round';
  assert.doesNotMatch(app.sessionText(session),/Final logged cumulative/);
  assert.match(app.sessionText(session),/Distance for this effort 0\.3 mi/);
});

test('a tall screenshot scans the entire height at readable scale with overlap', () => {
  const width = 1200, height = 5400;
  const tiles = RWWorkoutScreenshot.regions(width,height);
  assert.equal(tiles[0].y,0);
  assert.equal(tiles.at(-1).y + tiles.at(-1).height,height);
  assert.ok(tiles.length > 3);
  for (let i = 1; i < tiles.length; i++) {
    assert.ok(tiles[i].y < tiles[i-1].y + tiles[i-1].height);
    assert.ok(tiles[i].y > tiles[i-1].y);
  }
});

test('one uploaded screenshot merges repeating rows and reads three workouts from top to bottom', async () => {
  let request, calls = 0;
  const requests = [];
  const ride = {name:'Ride',date:'2026-12-01',durationSeconds:540,exercises:[{
    name:'Spin bike',kind:'cardio',distanceMode:'cumulative',sets:[{label:'1',min:1.5,dist:'0.3 mi',hr:143,interval:{work:30,recovery:60}}]}]};
  const app = logger({fetch:async (_url, options)=>{
    calls++;
    request = JSON.parse(options.body);
    requests.push(request);
    if (request.images.length === 3) return {ok:true,json:async()=>({json:{sections:[
      {section:1,workouts:[ride]},
      {section:2,workouts:[
        {continuesPrevious:true,exercises:[{name:'Spin bike',sets:[{label:'1',hr:143},{label:'2',min:1.5,dist:'0.6 mi',hr:149}]}]},
        {name:'Upper body',date:'2026-12-03',exercises:[{name:'Bench Press',completedSetCount:2,sets:[{label:'1',w:185,r:6,u:'lb'}]}]},
      ]},
    ]}})};
    return {ok:true,json:async()=>({json:{sections:[{section:3,workouts:[
      {name:'Elliptical',date:null,dateLabel:'Saturday, Dec 5',durationSeconds:960,exercises:[{name:'Elliptical',kind:'cardio',sets:[{min:16}]}]},
    ]}]}})};
  }});
  app.ai();
  const file = new Blob(['sample long screenshot']);
  const scan = await app.screenshot(file);
  const drafts = scan.workouts;
  assert.deepEqual(Array.from(drafts,d=>d.date),['2026-12-01','2026-12-03','']);
  assert.equal(drafts[2].dateLabel,'Saturday, Dec 5');
  assert.equal(drafts[0].exercises[0].sets[0].hr,143);
  assert.equal(drafts[0].exercises[0].sets.length,2);
  assert.equal(drafts[0].exercises[0].sets[1].hr,149);
  assert.equal(drafts[1].exercises[0].sets.length,2);
  assert.equal(drafts[1].exercises[0].sets[1].w,'');
  assert.equal(drafts[1].exercises[0].sets[0].w,185);
  assert.throws(()=>app.buildPastSession(drafts[2]),/Choose the actual workout date/);
  drafts[2].date='2026-12-05';
  const sessions = drafts.map(app.buildPastSession);
  assert.equal(sessions[2].exercises[0].sets[0].min,16);
  assert.equal(request.images[0],'AA==');
  assert.equal(requests[0].imageDetail,'high');
  assert.equal(calls,2);
  assert.match(request.prompt,/section.*3/);
  app.remember([sessions[0]]);
  const partial = await app.screenshot(new Blob(['sample long screenshot']));
  assert.equal(partial.alreadySaved,1);
  assert.equal(partial.workouts[0].include,false);
  assert.equal(partial.workouts[1].include,true);
  assert.equal(app.samePastWorkout(sessions[0],app.buildPastSession(partial.workouts[0])),true);
  app.remember(sessions);
  const duplicate = await app.screenshot(new Blob(['sample long screenshot']));
  assert.equal(duplicate.alreadySaved,3);
  assert.equal(duplicate.workouts.length,0);
  assert.equal(calls,4);
});

test('a missed screenshot section stays marked after a retry', async () => {
  const tiles = Array.from({length:3}, (_,i) => ({section:i+1}));
  const request = async (batch) => ({sections:batch.filter(t=>t.section !== 2).map(t=>({section:t.section,workouts:[]}))});
  const scan = await RWWorkoutScreenshot.extract(tiles, request);
  assert.deepEqual(scan.unreadable,[2]);
  assert.equal(scan.total,3);
});

test('guided set rejects a stale proposal, an unsupported action, and an invalid metric', async () => {
  const app = logger();
  app.setup();
  const original = app.actionTarget();
  app.editDraft();
  const values = {min:"4"};
  const result = await app.dispatchGuidedAction({type:"log_set",target:original,values});
  assert.equal(result.reason,"changed");
  assert.equal(app.active().exercises[0].sets[0].min,"3");
  const target = app.actionTarget();
  assert.equal((await app.dispatchGuidedAction({type:"finish_workout",target,values})).ok,false);
  assert.equal((await app.dispatchGuidedAction({type:"log_set",target,values:{min:"999999"}})).reason,"invalid");
  assert.equal(app.completed.length,0);
});

test('guided set restores an active workout on failed storage and commits only once on retry', async () => {
  const app = logger();
  app.setup();
  await app.persist();
  const target = app.actionTarget();
  const action = {type:"log_set",target,values:{min:"4"}};
  app.failSave();
  assert.equal((await app.dispatchGuidedAction(action)).reason,"storage");
  assert.equal(app.actionTarget(),target);
  assert.equal(app.active().restEnd,undefined);
  assert.equal(app.active().exercises[0].sets[0].min,undefined);
  assert.equal(app.completed.length,0);
  const [first, duplicate] = await Promise.all([app.dispatchGuidedAction(action),app.dispatchGuidedAction(action)]);
  assert.equal(first.ok,true);
  assert.equal(duplicate.ok,false);
  await app.load();
  assert.equal(app.active().exercises[0].sets[0].done,true);
  assert.equal(app.active().exercises[0].sets[0].min,"4");
  assert.equal(app.completed.length,1);
});

test("rest changes and extra sets survive reload and reject stale writes from a different tab", async () => {
  const app = logger();
  app.setup();
  await app.persist();
  const draft = app.active();
  const start = {type:"start_rest_timer",target:app.workoutTarget(),seconds:30};
  assert.equal((await app.dispatchGuidedAction(start)).seconds,30);
  app.advance(10);
  const extend = {type:"extend_rest_timer",target:app.workoutTarget(),seconds:20};
  app.failSave();
  assert.equal((await app.dispatchGuidedAction(extend)).reason,"storage");
  assert.equal((await app.dispatchGuidedAction(extend)).seconds,40);
  assert.equal((await app.dispatchGuidedAction(extend)).ok,false);
  const add = {type:"add_set",target:app.workoutTarget(),exercise:"bike",set:"first"};
  app.otherTab({...draft,workoutNote:"Other tab's edit"});
  assert.equal((await app.dispatchGuidedAction(add)).reason,"changed");
  await app.load();
  assert.equal(app.active().workoutNote,"Other tab's edit");
  assert.equal(app.active().restEnd,1_050_000);
  assert.equal((await app.dispatchGuidedAction({...add,target:app.workoutTarget()})).ok,true);
  await app.load();
  assert.equal(app.active().exercises[0].sets.length,3);
});

test("skipping an exercise retains earlier sets and history queries use recorded working sets", async () => {
  const app = logger();
  app.setup();
  const ex = app.active().exercises[0];
  ex.sets[0].done = true;
  ex.sets[0].min = "2";
  await app.persist();
  await app.saveHistory({id:"prior-bike",start:app.active().start-60000,exercises:[{exId:ex.exId,name:ex.name,kind:ex.kind,sets:[
    {done:true,t:"w",min:"1"},{done:true,t:"n",min:"4",hr:"142"}
  ]}]});
  const history = await app.dispatchGuidedAction({type:"get_exercise_history"});
  assert.equal(history.min,"4");
  assert.equal(history.hr,"142");
  const skipped = await app.dispatchGuidedAction({type:"skip_exercise",target:app.workoutTarget(),exercise:"bike",set:"second"});
  assert.equal(skipped.ok,true);
  await app.load();
  assert.equal(app.active().exercises[0].skipped,"busy");
  assert.equal(app.active().exercises[0].sets[0].min,"2");
  assert.equal(app.active().exercises[0].sets[0].done,true);
});

test("guided undo and finish are guarded and recoverable after a failed write", async () => {
  const app = logger();
  app.setup();
  await app.persist();
  const log = () => app.dispatchGuidedAction({type:"log_set",target:app.actionTarget(),values:{min:"3"}});
  assert.equal((await log()).ok,true);
  const last = await app.dispatchGuidedAction({type:"get_last_logged_set"});
  assert.equal(last.set,"first");
  const undo = {type:"undo_last_set",target:app.workoutTarget(),exercise:last.exerciseId,set:last.set};
  assert.equal((await app.dispatchGuidedAction(undo)).ok,true);
  assert.equal(app.active().restEnd,0);
  assert.equal(app.active().exercises[0].sets[0].excludeFromWorkout,true);
  const empty = {type:"finish_workout",target:app.workoutTarget()};
  assert.equal((await app.dispatchGuidedAction(empty)).ok,false);
  assert.equal((await log()).ok,true);
  const finish = {type:"finish_workout",target:app.workoutTarget()};
  app.failSave();
  assert.equal((await app.dispatchGuidedAction(finish)).reason,"storage");
  assert.equal(app.session(),undefined);
  assert.equal((await app.dispatchGuidedAction(finish)).ok,true);
  assert.equal((await app.dispatchGuidedAction(finish)).ok,false);
  await app.load();
  assert.equal(app.active(),null);
  assert.equal(app.session().exercises[0].sets.length,1);
});

test("cumulative distance reports only contiguous supported deltas and flags a machine reset", () => {
  const app = logger();
  const sets = [".3","0.6","","0.9","0.2","0.4","2 km"].map(dist => ({
    t:"n", done:true, interval:{work:30,recovery:60}, dist
  }));
  const exercise = {name:"Bike intervals",kind:"cardio",distanceMode:"cumulative",distanceUnit:"mi",sets};
  const session = {name:"Bike",start:1,end:1000,exercises:[exercise]};
  const result = app.sessionText(session);
  assert.match(result,/Round 2:.*Since previous round \(work \+ recovery\) 0\.3 mi/);
  assert.doesNotMatch(result,/Round [1457]:.*Since previous round/);
  assert.match(result,/Round 6:.*Since previous round \(work \+ recovery\) 0\.2 mi/);
  assert.match(result,/Last machine reading: 2 km .*combined total unavailable/);
  assert.doesNotMatch(result,/Final logged cumulative distance:/);
  assert.equal(app.workoutReviewData(session).exercises[0].machineDistance.combinedTotalUnavailable,true);
});

test("batch screenshot import skips exact copies and flags same-day visual matches for review", async () => {
  let calls = 0;
  const app = logger({tiles:1,visualHash:"f0f0f0f0f0f0f0f0",fetch:async () => {
    const date = ++calls <= 2 ? "2026-12-03" : "2026-12-04";
    return {ok:true,json:async () => ({json:{sections:[{section:1,workouts:[{
      name:"Cardio",date,exercises:[{name:"Bike",kind:"cardio",sets:[{label:"1",min:20}]}]
    }]}]}})};
  }});
  app.ai();
  const files = ["original","original","re-encoded","different date"].map(value=>new Blob([value]));
  const scan = await app.screenshotBatch(files);
  assert.equal(calls,3);
  assert.equal(scan.repeated,1);
  assert.deepEqual(Array.from(scan.workouts,entry=>entry.include),[true,false,true]);
  assert.equal(scan.workouts[1].possibleDuplicate,true);
  const keep = scan.workouts[2];
  assert.equal(app.buildPastSession(keep).screenshotVisualHash,"f0f0f0f0f0f0f0f0");
  assert.equal(RWWorkoutScreenshot.looksSimilar("f000000000000000","0000000000000000"),true);
  assert.equal(RWWorkoutScreenshot.looksSimilar("f100000000000000","0000000000000000"),false);
});

test("an edited crop can match saved workout details without a similar image", async () => {
  const workout = {name:"Morning ride",date:"2026-12-03",time:"08:00",exercises:[
    {name:"Bike",kind:"cardio",distanceMode:"cumulative",distanceUnit:"mi",sets:[{min:1.5,hr:130,dist:0.3},{min:1.5,hr:140,dist:0.6}]},
  ]};
  const records = [
    {...workout,time:null},
    {...workout,time:"17:00"},
    {...workout,date:"2026-12-04"},
  ];
  const app = logger({tiles:1,visualHash:"ffffffffffffffff",fetch:async () => ({
    ok:true,json:async () => ({json:{sections:[{section:1,workouts:records}]}}),
  })});
  app.ai();
  const saved = app.buildPastSession({...workout,screenshotHash:"original",screenshotVisualHash:"0000000000000000",
    dow:"",durationSeconds:"",workoutNote:"",inputId:"original-1"});
  app.remember([saved]);
  const result = await app.screenshotBatch([new Blob(["cropped and re-encoded"])]);
  const [overlap,later,differentDay] = result.workouts;
  assert.equal(result.overlaps,1);
  assert.equal(overlap.possibleDuplicate,true);
  assert.equal(overlap.include,false);
  assert.equal(later.include,true);
  assert.equal(differentDay.include,true);
  const corrected = app.buildPastSession({...overlap,time:"08:00"});
  assert.equal(app.samePastWorkout(saved,corrected),false);
  assert.equal(corrected.exercises[0].distanceMode,"cumulative");
  assert.equal(corrected.exercises[0].distanceUnit,"mi");
  assert.deepEqual(Array.from(corrected.exercises[0].sets,set=>set.dist),["0.3","0.6"]);
});

test("screenshot weights with an unreadable unit need a choice in review", async () => {
  const app = logger({tiles:1,fetch:async () => ({
    ok:true,json:async () => ({json:{sections:[{section:1,workouts:[{
      name:"Strength",date:"2026-12-03",exercises:[{name:"Bench press",kind:"strength",sets:[{w:50,r:8}]}],
    }]}]}}),
  })});
  app.ai();
  const [draft] = (await app.screenshot(new Blob(["strength screenshot"]))).workouts;
  assert.equal(draft.exercises[0].sets[0].u,"");
  assert.throws(() => app.buildPastSession(draft), /Choose lb or kg/);
  draft.exercises[0].sets[0].u = "kg";
  const saved = app.buildPastSession(draft);
  assert.equal(saved.exercises[0].sets[0].u,"kg");
  assert.equal(saved.exercises[0].sets[0].w,50);
});

test("validated cardio edits save the latest completed set without replacing interval timing", async () => {
  const app = logger();
  app.setup();
  await app.persist();
  assert.equal((await app.dispatchGuidedAction({type:"log_set",target:app.actionTarget(),values:{min:"3"}})).ok,true);
  const detail = () => ({target:app.workoutTarget(),exercise:"bike",set:"first"});
  const record = (type,fields) => app.dispatchGuidedAction({type,...detail(),...fields});
  assert.equal((await record("record_heart_rate",{value:"149"})).ok,true);
  assert.equal((await record("record_distance",{value:"1.2",unit:"mi",mode:"cumulative"})).ok,true);
  assert.equal((await record("record_effort",{value:"hard"})).ok,true);
  assert.equal((await record("record_duration",{value:"4"})).ok,true);
  app.active().exercises[0].sets[0].interval = {work:30,recovery:60};
  await app.persist();
  assert.equal((await record("record_duration",{value:"5"})).ok,false);
  await app.load();
  const set = app.active().exercises[0].sets[0];
  assert.equal(set.min,"4");
  assert.equal(set.hr,"149");
  assert.equal(set.dist,"1.2 mi");
  assert.equal(set.feedback.effort,"hard");
});

test("guided substitution preserves completed sets and blocks a proposal after reported pain", async () => {
  const app = logger();
  app.setup();
  app.addLibraryExercise({id:"spin-bike-intervals",n:"Spin bike intervals",p:"cardio",m:"cardio",e:"",r:0,f:""});
  app.addLibraryExercise({id:"test-bike",n:"Recumbent bike",p:"cardio",m:"cardio",e:"",r:0,f:""});
  const original = app.active().exercises[0];
  original.sets[0].done = true;
  original.sets[0].min = "3";
  await app.persist();
  await app.persistSettings();
  const suggested = await app.dispatchGuidedAction({type:"suggest_exercise_substitution"});
  assert.equal(suggested.replacement,"test-bike");
  const beforeReview=app.workoutTarget();
  const unreviewed={type:"apply_exercise_substitution",target:beforeReview,exercise:"bike",replacement:"test-bike"};
  assert.equal((await app.dispatchGuidedAction(unreviewed)).ok,false,"a bare swap without its review must not write");
  assert.equal(app.workoutTarget(),beforeReview);
  original.feedback = {effort:"pain"};
  await app.persist();
  const request = {type:"apply_exercise_substitution",target:app.workoutTarget(),exercise:"bike",replacement:"test-bike",reviewId:suggested.reviewId};
  assert.equal((await app.dispatchGuidedAction(request)).ok,false);
  delete original.feedback;
  await app.persist();
  const fresh = await app.dispatchGuidedAction({type:"suggest_exercise_substitution"});
  assert.ok(fresh.reviewId && fresh.reviewId !== suggested.reviewId);
  assert.equal((await app.dispatchGuidedAction({...request,target:app.workoutTarget(),reviewId:fresh.reviewId})).ok,true);
  await app.load();
  const [first,second] = app.active().exercises;
  assert.equal(first.sets[0].min,"3");
  assert.equal(first.sets[0].done,true);
  assert.equal(second.name,"Recumbent bike");
  assert.equal(second.sets.length,1);
});


// RW-P48.02 / RW-P48.06: realistic remaining time, with exact examples.
test("remaining time counts work, rest between sets only, setup, timed sets, pairs and running rest", () => {
  const app = logger();
  const set = (o = {}) => ({id:Math.random().toString(36).slice(2), t:"n", w:"", u:"lb", r:"", done:false, ...o});
  const lift = (n, rest = 90, sets) => ({uid:"u" + n + rest, exId:"ex" + n, name:"Ex", kind:"strength", target:{rest}, sets:sets || [set(), set(), set()]});
  const api = app;
  // Fresh 3-set exercise with 90 s rest: setup 1.5 + 3 x 0.75 work + 2 rests x 1.5 = 6.75 → 6.8
  assert.equal(api.sessionMinutes([lift(1)]), 6.8);
  // Two exercises: rest after every set (including before moving on) except the very last one overall:
  // (1.5 + 2.25 + 4.5) x 2 - 1.5 = 15
  assert.equal(api.sessionMinutes([lift(1), lift(2)]), 15);
  // A started exercise has no setup: 1 set done, 2 open: 2 x 0.75 + 2 x 1.5 - 1.5 = 3
  assert.equal(api.sessionMinutes([lift(1, 90, [set({done:true, w:"100", r:"8"}), set(), set()])]), 3);
  // Timed sets use their seconds: setup 1.5 + 2 x 45 s + 1 rest of 60 s = 1.5 + 1.5 + 1 = 4
  assert.equal(api.sessionMinutes([{...lift(3, 60, [set({sec:"45"}), set({sec:"45"})]), timed:true}]), 4);
  // Left/right pair = two working rows, one rest: setup 1.5 + 2 pairs x (2 x 0.6) + 2 rests - last = 1.5 + 2.4 + 1.5 = 5.4
  assert.equal(api.sessionMinutes([{...lift(4, 90, [set({side:"L"}), set({side:"R"}), set({side:"L"}), set({side:"R"})]), sides:true}]), 5.4);
  // Skipped and finished exercises add nothing.
  assert.equal(api.sessionMinutes([{...lift(5), skipped:"time"}, lift(6, 90, [set({done:true, w:"1", r:"1"})])]), 0);
  // Rest already running counts; finished rest does not.
  api.setActive({id:"w", exercises:[lift(7)]}); api.setRestEnd(1_000_000 + 120000);
  assert.equal(api.sessionMinutes([lift(7)]), 8.8);
  assert.equal(api.sessionMinutes([lift(7)], {live:false}), 6.8);
  api.setRestEnd(0); api.setActive(null);
  // A planned day estimate: warm-up 10 + two 3-set lifts at 90 s rest = 10 + 2 x (1.5 + 3 x 2.25) - 1.5 = 25
  assert.equal(api.estMinutes({items:[{kind:"warmup"}, {ex:"A", sets:3, rest:90}, {ex:"B", sets:3, rest:90}]}), 25);
});
test("time budget proposals keep main lifts and completed work and fit the limit when possible", () => {
  const app = logger();
  const set = (o = {}) => ({id:Math.random().toString(36).slice(2), t:"n", w:"", u:"lb", r:"", done:false, ...o});
  const ex = (uid, role, done = 0) => ({uid, exId:uid, name:uid, kind:"strength", role, target:{rest:90, sets:3}, sets:Array.from({length:3}, (_, i) => set(i < done ? {done:true, w:"100", r:"8"} : {}))});
  app.setActive({id:"w", exercises:[ex("squat","main",1), ex("curl",""), ex("raise","")]});
  const full = app.sessionMinutes(app.active().exercises);
  const p = app.proposeShort(12);
  const left = app.sessionMinutes(p.after);
  assert.ok(left <= 12 && left < full, `left ${left} of ${full}`);
  const squat = p.after.find(e => e.uid === "squat");
  assert.equal(squat.skipped, undefined, "main lift kept");
  assert.equal(squat.sets.filter(z => z.done).length, 1, "completed set preserved");
  assert.equal(app.active().exercises[1].skipped, undefined, "nothing changes before the athlete accepts");
  app.setActive(null);
});


test("manual cardio distance default applies to known machines only and validates the unit",()=>{
  const {newMachineDistanceUnit}=logger();
  assert.equal(newMachineDistanceUnit({e:"tm"},"km"),"km");
  assert.equal(newMachineDistanceUnit({e:"rw"},"m"),"m");
  assert.equal(newMachineDistanceUnit({e:"elliptical"},"mi"),"");
  assert.equal(newMachineDistanceUnit({e:"bw"},"km"),"");
  assert.equal(newMachineDistanceUnit({e:"el"},"kg"),"");
  assert.equal(newMachineDistanceUnit({e:"el"},""),"");
});

test("an explicitly entered odometer start separates covered distance from a machine counter", () => {
  const app=logger();
  const sets=["0.16","0.59","1.01","1.42","1.74","2.12"].map(dist=>({t:"n",done:true,dist,min:1.5,interval:{work:30,recovery:60}}));
  const e={name:"Spin bike",kind:"cardio",distanceMode:"cumulative",distanceUnit:"mi",sets};
  const s={name:"Bike",start:new Date(2026,11,5,10,5).getTime(),exercises:[e]};
  const get=()=>app.workoutReviewData(s).exercises[0].machineDistance;
  assert.equal(get().distanceCovered,undefined);
  assert.equal(get().combinedTotalUnavailable,true);
  assert.match(app.sessionText(s),/2\.12 mi \(starting reading unknown\)/);
  e.odometerStart="0 mi";
  assert.equal(get().distanceCovered,"2.12 mi");
  assert.equal(get().combinedTotalUnavailable,false);
  assert.doesNotMatch(app.sessionText(s),/7\.04/);
  e.odometerStart="0.1 mi";
  assert.equal(get().distanceCovered,"2.02 mi");
  const share=app.sessionText(s);
  assert.match(share,/Starting machine reading: 0\.1 mi/);
  assert.match(share,/Distance covered from starting reading: 2\.02 mi/);
  const draft=app.readPastWorkouts(share)[0];
  assert.equal(draft.exercises.length,1);
  assert.equal(draft.exercises[0].odometerStart,"0.1 mi");
  assert.deepEqual(Array.from(draft.exercises[0].sets,x=>x.dist),sets.map(x=>x.dist+" mi"));
  e.odometerStart="0";
  assert.equal(get().distanceCovered,undefined);
  e.odometerStart="0.2 mi";
  assert.equal(get().distanceCovered,undefined);
  e.odometerStart="0.1 mi";
  sets[2].dist="";
  assert.equal(get().distanceCovered,undefined);
  sets[2].dist="1.01 km";
  assert.equal(get().distanceCovered,undefined);
  sets[2].dist="0.4";
  assert.equal(get().distanceCovered,undefined);
  sets[2].dist="1.01";
  sets[5].dist="";
  assert.equal(get().distanceCovered,undefined);
});

test("a failed interval save pauses the phase and keeps measured progress for an explicit retry", async () => {
  const app=logger();
  app.setup();
  await app.persist();
  await app.click("startIntervals");
  assert.equal(app.sets()[0].done,undefined);
  await app.advance(30);
  await app.persist();
  app.failSave();
  await app.advance(60);
  assert.notEqual(app.sets()[0].done,true,"fault fixture committed unexpectedly");
  assert.match(app.view(),/aria-label="Complete set 1"/,"view marked an uncommitted round as done");
  assert.match(app.view(),/Retry saving cardio/);
  await app.advance(90);
  assert.equal(app.sets()[1].done,undefined);
  await app.click("stopIntervals");
  assert.equal(app.sets()[0].done,true);
  assert.deepEqual(app.sets()[0].interval,{work:30,recovery:60});
  assert.equal(app.sets()[1].done,undefined);
  assert.match(app.view(),/Go hard · Round 2 of 2/);
  assert.match(app.view(),/0:30/);
  await app.advance(90);
  assert.ok(app.sets().every(set=>set.done));

});

test("interval transitions reject edits from another tab without replacing them", async () => {
  const app=logger();
  app.setup();
  await app.persist();
  await app.click("startIntervals");
  await app.advance(30);
  const newer=structuredClone(app.active());
  newer.exercises[0].sets[0].hr="147";
  app.otherTab(newer);
  await app.advance(60);
  assert.equal(app.sets()[0].hr,"147");
  assert.equal(app.sets()[0].done,undefined);
  assert.match(app.view(),/aria-label="Complete set 1"/);
  assert.doesNotMatch(app.view(),/Go hard · Round 2/);
});

test("manual Finish is atomic and a failed history write leaves the workout active", async () => {
  const app=logger();
  app.setup();
  app.heartRate("152");
  app.note("Preserve this work");
  await app.persist();
  app.failSave();
  await app.click("finishW", {confirmed:'1'});
  assert.equal(app.session(),undefined);
  assert.equal(app.active().workoutNote,"Preserve this work");
  assert.equal(app.sets()[0].hr,"152");
  await app.click("finishW", {confirmed:'1'});
  assert.equal(app.session().workoutNote,"Preserve this work");
  assert.equal(app.session().exercises[0].sets[0].hr,"152");
  assert.equal(app.active(),null);
});

test('Finish preserves sparse cardio round labels without inferring an intervening distance', async () => {
  const app=logger();
  app.setup();
  const exercise=app.active().exercises[0];
  Object.assign(exercise,{distanceMode:'cumulative',distanceUnit:'mi',odometerStart:'0.10 mi',
    sets:[
      {id:'first-kept',t:'n',done:true,at:900000,dist:'0.4',hr:'150',interval:{work:30,recovery:60}},
      {id:'unlogged-middle',t:'n',done:false,dist:''},
      {id:'third-kept',t:'n',done:true,at:965000,dist:'1',hr:'160',interval:{work:30,recovery:60}}]});
  await app.persist();
  await app.click('finishW', {confirmed:'1'});
  const session=app.session();
  assert.equal(session.setCount,2);
  assert.deepEqual(Array.from(session.exercises[0].sets,row=>row.id),['first-kept','third-kept']);
  const text=app.sessionText(session);
  assert.match(text,/Round 1:.*150 bpm/);
  assert.match(text,/Round 3:.*160 bpm/);
  assert.doesNotMatch(text,/Round 2:|Since previous round|Distance covered from starting reading/);
  assert.match(text,/Last machine reading: 1 mi \(incomplete readings; combined total unavailable\)/);
  const review=app.workoutReviewData(session).exercises[0];
  assert.equal(review.machineDistance.combinedTotalUnavailable,true);
  assert.deepEqual(Array.from(review.sets,row=>row.recordedLabel),['Round 1','Round 3']);
  const csv=app.exportSetsCsv().split('\n').slice(1).map(line=>line.split(',')[5]);
  assert.deepEqual(csv,['1','3']);
});

test('screenshot empty retry preserves partial workouts and unreadable warning',async()=>{
  const partial={section:1,unreadable:true,workouts:[{name:'Strength',date:'2026-12-01',exercises:[{name:'Bench press',sets:[{w:100,r:8,u:'lb'}]}]}]};
  for(const empty of [{section:1,workouts:[]},{section:1,unreadable:true,workouts:[]}]){
    let calls=0;
    const result=await RWWorkoutScreenshot.extract([{section:1}],async()=>({sections:[++calls===1?partial:empty]}));
    assert.equal(calls,2);
    assert.deepEqual(result.unreadable,[1]);
    assert.equal(result.workouts[0].exercises[0].sets[0].w,100);
  }
  let calls=0;
  const result=await RWWorkoutScreenshot.extract([{section:1}],async()=>({sections:[++calls===1?partial:{...partial,unreadable:false}]}));
  assert.deepEqual(result.unreadable,[]);
  assert.equal(result.workouts.length,1);
});
test('screenshot crops release image canvas and object URL on success and failed context',async()=>{
  const source=fs.readFileSync(require.resolve('../public/workout-screenshot.js'),'utf8');
  for(const fail of [false,true]){
    const revoked=[],canvas={getContext:()=>fail?null:{fillRect(){},drawImage(){},getImageData:()=>({data:new Uint8Array(9*8*4)})},
      toDataURL:()=> 'data:image/jpeg;base64,AA=='};
    const module={exports:{}};
    const Image=class {constructor(){this.naturalWidth=100;this.naturalHeight=200;}set src(value){this.onload();}};
    vm.runInNewContext(source,{module,Image,URL:{createObjectURL:()=> 'blob:synthetic',revokeObjectURL:v=>revoked.push(v)},document:{createElement:()=>canvas}});
    if(fail)await assert.rejects(module.exports.crops({}),/could not prepare/);
    else assert.ok((await module.exports.crops({})).length>0);
    assert.equal(canvas.width,0);
    assert.equal(canvas.height,0);
    assert.deepEqual(revoked,['blob:synthetic']);
  }
});


test("manual interval start is durable, refuses a stale workout, and cannot claim a failed save", async()=>{
  const app=logger();
  app.setup();await app.persist();
  await app.click("startIntervals",{exercise:"wrong-exercise"});
  assert.equal(app.active().interval,undefined);
  app.failSave();await app.click("startIntervals");
  assert.equal(app.active().interval,undefined);
  assert.doesNotMatch(app.view(),/id="intervalTimer"/);
  const replacement=structuredClone(app.active());replacement.id="other-workout";
  app.otherTab(replacement);await app.click("startIntervals");
  assert.equal(app.active().interval,undefined);
  assert.doesNotMatch(app.view(),/id="intervalTimer"/);
  await app.load();app.render();
  await Promise.all([app.click("startIntervals"),app.click("startIntervals")]);
  assert.equal(app.active().id,"other-workout");
  assert.match(app.view(),/Next: 1:00 recovery/);
  await app.advance(30);assert.match(app.view(),/Next: 0:30 effort · Round 2/);
  await app.advance(60);await app.advance(30);
  assert.match(app.view(),/Final recovery · block ends automatically/);
  await app.advance(60);
  const exact=structuredClone(app.sets());assert.ok(exact.every(row=>row.done));
  await app.advance(180);assert.deepEqual(app.sets(),exact);
});
