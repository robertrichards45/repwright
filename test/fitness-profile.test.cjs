const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function app({aiCall} = {}) {
  const listeners = [], elements = new Map(), selected = new Map();
  let markup = '';
  const RW = {}, VIEWS = {};
  const window = {RW, addEventListener() {}};
  const document = {addEventListener(type, fn) { if (type === 'click') listeners.push(fn); }};
  const context = vm.createContext({RW, VIEWS, window, document, FormData, navigator:{onLine:true},
    RWGuidedSession:{install() {}}, RWPremium:{install() {}},
  });
  for (const name of ['data.js','program.js']) vm.runInContext(readFileSync(require.resolve(`../public/${name}`),'utf8'), context);
  const logger = readFileSync(require.resolve('../public/app.js'),'utf8').split('/* ================= boot ================= */')[0];
  vm.runInContext(`${logger}\nwindow.test = {profileFromForm, fitnessProfileContext, targets, EX, exOf, allowed, estMinutes, state:() => S};\n}`, context);
  vm.runInContext(readFileSync(require.resolve('../public/premium.js'),'utf8'), context);
  const {EX,exOf,allowed,estMinutes,fitnessProfileContext} = window.test;
  window.RWPremium.install({VIEWS, EX, exOf, allowed, estMinutes, fitnessProfileContext, aiCall, uid:()=>'draft', fmtDate:()=>'Dec 6',
    render() { markup = VIEWS.build(); }, $$:selector => selected.get(selector) || [], state:() => ({S:window.test.state()}), route:() => 'build', routeArg:() => '',
    esc:String, parseYmd:value=>new Date(value+'T00:00:00Z'), ymd:date=>date ? date.toISOString().slice(0,10) : '2026-12-06', aiReady:() => Boolean(aiCall), $:selector => {
      if (!elements.has(selector)) elements.set(selector, {});
      return elements.get(selector);
    },
    sheet(html) { markup = html; return {}; },
    toast(message) { throw new Error(message); },
  });
  async function action(type) {
    await listeners.at(-1)({target:{closest:() => ({dataset:{premium:type}})}});
    return markup;
  }
  return {RW, ...window.test, VIEWS, action, mealPlanner:() => action('mealPlanner'), form(values, checks) {
    for (const [id,value] of Object.entries(values)) elements.set(`#${id}`,{value,checked:false});
    for (const [attr,values] of Object.entries(checks)) selected.set(`[${attr}]:checked`,values.map(value=>({value})));
  }};
}

test('fitness profile stores canonical measurements and only shares allowlisted measurements with planners', () => {
  const {profileFromForm, fitnessProfileContext, RW} = app();
  const form = new FormData();
  Object.entries({goal:'powerlifting',age:'42',weightLb:'95',heightIn:'175',bodyFatPct:'22.4',goalWeightLb:'90',
    experience:'experienced',diet:'vegetarian',activity:'light',calories:'2200',protein:'150',outcome:'Improve my bench'}).forEach(([key,value]) => form.set(key,value));
  form.append('otherGoals','muscle');
  form.append('otherGoals','powerlifting');
  form.append('equipment','bb');
  form.append('exclusions','milk');
  form.append('exclusions','invalid');
  const saved = profileFromForm(form,true,{...RW.DEFAULT_PROFILE,name:'Private'});
  assert.equal(saved.goals.join(','),'powerlifting,muscle');
  assert.ok(Math.abs(saved.weightLb * .45359237 - 95) < .001);
  assert.ok(Math.abs(saved.heightIn * 2.54 - 175) < .01);
  assert.equal(saved.foodPreferences.exclusions.join(','),'milk');
  assert.equal(saved.foodPreferences.diet,'vegetarian');
  assert.equal(saved.foodPreferences.protein,150);
  const context = fitnessProfileContext(saved);
  assert.equal(context.age,42);
  assert.equal(context.bodyFatPct,22.4);
  assert.equal(context.dailyActivity,'light');
  assert.equal(context.name,undefined);
  assert.equal(context.foodPreferences,undefined);
});

test('workout and meal planners prefill from the current profile', async () => {
  const {VIEWS,mealPlanner,state,targets} = app();
  assert.equal(targets().cal,0);
  state().profile = {...state().profile, goals:['bodybuilding'],experience:'experienced',outcome:'Build my shoulders',
    equipment:['db'],avoid:'barbell squat',foodPreferences:{diet:'vegan',exclusions:['soy'],avoid:'peppers',needs:'Quick lunches',calories:2100,protein:115}};
  const plan = VIEWS.build();
  assert.match(plan,/value="bodybuilding" selected/);
  assert.match(plan,/value="Build my shoulders"/);
  assert.match(plan,/value="db" checked/);
  assert.match(plan,/value="barbell squat"/);
  const meals = await mealPlanner();
  assert.match(meals,/value="protein" selected/);
  assert.match(meals,/value="vegan" selected/);
  assert.match(meals,/value="soy" checked/);
  assert.match(meals,/value="peppers"/);
  assert.match(meals,/value="Quick lunches"/);
  assert.equal(targets().cal,2100);
  assert.equal(targets().protein,115);
  state().profile = {...state().profile, goals:['fatloss']};
  assert.match(VIEWS.build(), /value="fatloss" selected/);
});

test('advanced AI builder includes intake answers and shows distinct validated phases and research sources', async () => {
  const id = 'barbell-bench-press';
  let request;
  let reps = 3;
  const harness = app({aiCall:async body=>{
    request = body;
    const day = (min,sets,rir) => ({name:'Bench emphasis',items:[{id,sets,repsMin:min,repsMax:min+1,restSeconds:150,rir}]});
    return {json:{blocks:[{name:'Base',note:'Repeat with good control',days:[day(5,3,3),day(6,3,3)]},
      {name:'Strength',note:'Keep reps in reserve',days:[day(reps,4,2),day(5,4,2)]}],rationale:'Build bench specificity',benchmark:'Repeat a top set'},
    research:{status:'updated',checkedAt:'2026-12-06T00:00:00Z',sources:[{id:'41843416',title:'ACSM position stand'}]}};
  }});
  const values = {rwBuildGoal:'powerlifting',rwBuildExperience:'professional',rwBuildDays:'2',rwBuildMinutes:'60',rwBuildWeeks:'6',
    rwBuildAvoid:'',rwBuildPrefer:'bench',rwBuildOutcome:'A stronger bench',rwBuildSplit:'full',rwBuildRecovery:'good',
    rwBuildSex:'female',rwBuildSexNotes:'Symptoms can affect sleep',rwBuildHistory:'Recent bench at 100 kg',rwBuildRecentSets:'12',rwBuildEvent:'2027-02-01',rwNoBodyweight:''};
  const checks = {'data-rw-weekday':['1','4'],'data-rw-gear':['bb','rk','bn']};
  harness.VIEWS.build();
  harness.form(values,checks);
  const page = await harness.action('buildAI');
  assert.equal(request.task,'trainingPlan');
  assert.match(request.prompt,/"sex":"female".*Symptoms can affect sleep.*Recent bench at 100 kg.*2027-02-01/);
  assert.match(page,/Base · Weeks 1, 2, 3/);
  assert.match(page,/Strength · Weeks 4, 5, 6/);
  assert.match(page,/4 × 3–4/);
  assert.match(page,/PubMed last checked Dec 6/);
  assert.match(page,/pubmed.ncbi.nlm.nih.gov\/41843416/);
  harness.form({...values,rwBuildExperience:'new'},checks);
  await assert.rejects(harness.action('buildAI'),/outside the program limits/);
});

test('offline regeneration varies exercise choices with the selected split and equipment', async () => {
  const harness = app();
  harness.VIEWS.build();
  harness.form({rwBuildGoal:'bodybuilding',rwBuildExperience:'advanced',rwBuildDays:'3',rwBuildMinutes:'60',rwBuildWeeks:'8',
    rwBuildAvoid:'',rwBuildPrefer:'',rwBuildOutcome:'',rwBuildSplit:'ppl',rwBuildRecovery:'good',rwBuildSex:'',rwBuildSexNotes:'',
    rwBuildHistory:'',rwBuildRecentSets:'12',rwBuildEvent:'',rwNoBodyweight:''},
  {'data-rw-weekday':['1','3','5'],'data-rw-gear':['bb','rk','bn','db','cb']});
  const original = await harness.action('buildRules');
  const alternate = await harness.action('buildRules');
  assert.match(original,/Monday · Push/);
  assert.match(original,/Wednesday · Pull/);
  assert.match(original,/Friday · Legs/);
  assert.match(alternate,/Progression and review · Weeks 5, 6, 7, 8/);
  assert.notEqual(alternate,original);
});
