const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function app() {
  const listeners = [], elements = new Map();
  let markup = '';
  const RW = {}, VIEWS = {};
  const window = {RW, addEventListener() {}};
  const document = {addEventListener(type, fn) { if (type === 'click') listeners.push(fn); }};
  const context = vm.createContext({RW, VIEWS, window, document, FormData, navigator:{onLine:true},
    RWGuidedSession:{install() {}}, RWPremium:{install() {}},
  });
  for (const name of ['data.js','program.js']) vm.runInContext(readFileSync(require.resolve(`../public/${name}`),'utf8'), context);
  const logger = readFileSync(require.resolve('../public/app.js'),'utf8').split('/* ================= boot ================= */')[0];
  vm.runInContext(`${logger}\nwindow.test = {profileFromForm, fitnessProfileContext, targets, state:() => S};\n}`, context);
  vm.runInContext(readFileSync(require.resolve('../public/premium.js'),'utf8'), context);
  window.RWPremium.install({VIEWS, state:() => ({S:window.test.state()}), route:() => 'build', routeArg:() => '',
    esc:String, ymd:() => '2026-12-06', aiReady:() => false, $:selector => {
      if (!elements.has(selector)) elements.set(selector, {});
      return elements.get(selector);
    },
    sheet(html) { markup = html; return {}; },
    toast(message) { throw new Error(message); },
  });
  return {RW, ...window.test, VIEWS, async mealPlanner() {
    await listeners.at(-1)({target:{closest:() => ({dataset:{premium:'mealPlanner'}})}});
    return markup;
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
