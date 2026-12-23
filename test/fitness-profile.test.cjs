const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function app({aiCall,mode=''} = {}) {
  const listeners = [], elements = new Map(), selected = new Map();
  let markup = '';
  const RW = {}, VIEWS = {};
  const window = {RW, addEventListener() {}};
  const document = {
    addEventListener(type, fn) { if (type === 'click') listeners.push(fn); },
    getElementById(id) { return elements.get(`#${id}`) || null; },
  };
  const context = vm.createContext({RW, VIEWS, window, document, FormData, navigator:{onLine:true},
    RWCoachActions:require('../public/coach-actions.js'), RWGuidedSession:{install() {}}, RWPremium:{install() {}},
  });
  for (const name of ['data.js','program.js','program-evidence.js']) vm.runInContext(readFileSync(require.resolve(`../public/${name}`),'utf8'), context);
  const logger = readFileSync(require.resolve('../public/app.js'),'utf8').split('/* ================= boot ================= */')[0];
  vm.runInContext(`${logger}\nwindow.test = {profileFromForm, profileEntryUnits, fitnessProfileContext, targets, EX, exOf, allowed, trainingProfile, estMinutes, state:() => S};\n}`, context);
  vm.runInContext(readFileSync(require.resolve('../public/premium.js'),'utf8'), context);
  const {EX,exOf,allowed,trainingProfile,estMinutes,fitnessProfileContext} = window.test;
  window.RWPremium.install({VIEWS, EX, exOf, allowed, trainingProfile, estMinutes, fitnessProfileContext, aiCall, uid:()=>'draft', fmtDate:()=>'Dec 6',
    render() { markup = VIEWS.build(); }, $$:selector => selected.get(selector) || [], state:() => ({S:window.test.state()}), route:() => 'build', routeArg:() => mode, prog:()=>null,
    esc:String, parseYmd:value=>new Date(value+'T00:00:00Z'), ymd:date=>date ? date.toISOString().slice(0,10) : '2026-12-06', aiReady:() => Boolean(aiCall), $:selector => {
      if (!elements.has(selector)) elements.set(selector, {});
      return elements.get(selector);
    },
    sheet(html) { markup = html; return {addEventListener() {}}; },
    toast(message) { throw new Error(message); },
  });
  async function action(type, data={}) {
    await listeners.at(-1)({target:{closest:() => ({dataset:{premium:type,...data}})}});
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
  assert.match(meals,/value="musclegain" selected/);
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
  assert.match(await harness.action('buildAI'),/outside the program limits/);
});

test('AI drafts display verified programming facts without model citations or claims', async () => {
  const madeUp='Fabricated Training Institute, PMID 999999999';
  let request;
  const harness=app({aiCall:async body=>{
    request=body;
    return {
      json:{blocks:[{name:madeUp,note:madeUp,days:[{name:madeUp,items:[
        {id:'barbell-bench-press',sets:2,repsMin:6,repsMax:8,restSeconds:120,rir:3},
      ]}]}],rationale:madeUp,benchmark:madeUp,research:{sources:[{id:'999999999',title:madeUp}]}},
      research:{status:'baseline',sources:[{id:'41843416',title:'ACSM position stand'}]}
    };
  }});
  harness.VIEWS.build();
  harness.form(enjoymentForm('',{rwBuildGoal:'strength',rwBuildDays:'1',rwBuildWeeks:'4',rwBuildMinutes:'45'}),
    {'data-rw-weekday':['1'],'data-rw-gear':['bb','db','bn','rk']});
  const preview=await harness.action('buildAI');
  assert.doesNotMatch(preview,/Fabricated Training Institute|999999999/);
  assert.match(preview,/Barbell bench press/);
  assert.match(preview,/2 × 6–8/);
  assert.match(preview,/Scientific foundation/);
  assert.match(preview,/PMC12965823/);
  assert.doesNotMatch(request.prompt,/rationale,benchmark/);
});

test('saved restrictions constrain manual and automatic builder candidates', async () => {
  const restricted = 'barbell-bent-over-row';
  let prompt;
  const harness = app({aiCall:async body=>{
    prompt=body.prompt;
    return {json:{blocks:[{days:[{name:'Pull',items:[{id:restricted,sets:3,repsMin:6,repsMax:8,restSeconds:120,rir:3}]}]}]}};
  }});
  const restrictions={limitNotes:'Lower back restrictions',avoid:'barbell bench press'};
  const form=enjoymentForm('',{rwBuildExperience:'intermediate',rwBuildDays:'1',rwBuildMinutes:'45',rwBuildWeeks:'4'});
  const gear={'data-rw-weekday':['1'],'data-rw-gear':['bb','db','rk','bn']};
  harness.state().profile={...harness.state().profile,...restrictions};
  harness.VIEWS.build();
  harness.form(form,gear);
  assert.match(await harness.action('buildAI'),/outside the selected equipment or exclusions/);
  assert.doesNotMatch(prompt,/barbell-bent-over-row|barbell-bench-press/);
  assert.doesNotMatch(await harness.action('buildRules'),/Barbell bent-over row|Barbell bench press/);
  const manual=app({mode:'manual'});
  manual.state().profile={...manual.state().profile,...restrictions};
  manual.VIEWS.build();
  manual.form(form,gear);
  await manual.action('manualDraft');
  const editor=await manual.action('manualAdd',{day:'0'});
  assert.match(editor,/Choose your exercises/);
  assert.doesNotMatch(editor,/value="(?:barbell-bent-over-row|barbell-bench-press)"/);
});

test('the automatic builder stops disclosed specialist needs before issuing an AI request', async () => {
  let calls=0;
  const harness=app({aiCall:async()=>{calls++;}});
  const original=harness.state().profile;
  for(const [profile,fields,expected] of [
    [{...original,age:16},{},/supports adults/],
    [{...original,age:30,limitNotes:'I’m pregnant'},{},/pregnancy or postpartum/],
    [{...original,age:30,limitNotes:'Rehabilitation after a recent injury'},{},/injury rehabilitation/],
    [{...original,age:30},{rwBuildScope:'medical'},/medically supervised training/],
    [{...original,age:30},{rwBuildSexNotes:'I’m currently pregnant and would like to stay active.'},/pregnancy or postpartum/],
    [{...original,age:30},{rwBuildHistory:'I recently had surgery and want to get back into training.'},/injury rehabilitation/],
    [{...original,age:''},{rwBuildOutcome:'I am 16 years old and want to get stronger.'},/supports adults/],
  ]){
    harness.state().profile=profile;
    harness.VIEWS.build();
    harness.form(enjoymentForm('',{rwBuildScope:'',rwBuildHistory:'',rwBuildSexNotes:'',...fields}),enjoymentGear);
    await assert.rejects(harness.action('buildAI'),expected);
    await assert.rejects(harness.action('buildRules'),expected);
  }
  assert.equal(harness.RW.automaticProgramScope({age:36,limitNotes:'Not currently pregnant'},''),'');
  assert.equal(harness.RW.automaticProgramScope({age:36},'',{history:'I’m 16 weeks out from my event, and I had surgery 9 years ago.'}),'');
  assert.equal(harness.RW.automaticProgramScope({age:36},'',{sexNotes:'I am not currently pregnant.'}),'');
  assert.equal(calls,0);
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

function enjoymentForm(note, overrides = {}) {
  return {rwBuildGoal:'fatloss',rwBuildExperience:'new',rwBuildDays:'3',rwBuildMinutes:'35',rwBuildWeeks:'6',
    rwBuildAvoid:'',rwBuildPrefer:'',rwBuildOutcome:'A routine I can keep doing',rwBuildSplit:'auto',rwBuildRecovery:'good',rwBuildSex:'',rwBuildSexNotes:'',
    rwBuildHistory:'',rwBuildRecentSets:'',rwBuildEvent:'',rwBuildActivities:note,rwNoBodyweight:'',rwOnlyActivities:'',rwNoWeights:'',...overrides};
}
const enjoymentGear = {'data-rw-weekday':['1','3','5'],'data-rw-gear':['bb','db','rk','bn','mc','bk','bd']};
const partnerNote = 'She doesn’t like lifting weights. She likes riding the bike, doing Insanity, and resistance training.';

test('a starter fat-loss plan uses cycling, original intervals and resistance without adding weightlifting', async () => {
  const harness = app();
  harness.VIEWS.build();
  harness.form(enjoymentForm(partnerNote),enjoymentGear);
  const page = await harness.action('buildRules');
  assert.match(page,/Spin bike — steady/);
  assert.match(page,/Low-impact bodyweight interval circuit/);
  assert.match(page,/Band (?:squat|seated row|chest press|hip hinge)/);
  assert.match(page,/20 s brisk/);
  assert.match(page,/Weights and strength machines are excluded/);
  assert.doesNotMatch(page,/Barbell bench press|Conventional deadlift|Dumbbell /);
  assert.doesNotMatch(page,/Powerlifting-specific progress needs/);
});

test('only weightlifting is honored and a conflicting powerlifting goal calls out missing lifts', async () => {
  const harness = app();
  harness.VIEWS.build();
  harness.form(enjoymentForm('I only like weightlifting.'),enjoymentGear);
  const lifting = await harness.action('buildRules');
  assert.match(lifting,/Activity choices: weights and strength machines/);
  assert.doesNotMatch(lifting,/Spin bike|Low-impact bodyweight interval circuit|Band seated row/);
  harness.form(enjoymentForm('I only like riding the bike.',{rwBuildGoal:'powerlifting'}),enjoymentGear);
  const conflicting = await harness.action('buildRules');
  assert.match(conflicting,/Powerlifting-specific progress needs practice/);
  assert.match(conflicting,/Spin bike — steady/);
  assert.doesNotMatch(conflicting,/Barbell bench press|Conventional deadlift/);
});

test('the AI receives the same preference and exclusion rules as the offline planner', async () => {
  let sent;
  const harness = app({aiCall:async request=>{
    sent = request;
    const day = items => ({name:'Preferred session',items});
    const rows = [day([{id:'spin-bike-steady',minutes:20}]),
      day([{id:'low-impact-bodyweight-interval-circuit',sets:4,workSeconds:20,restSeconds:60}]),
      day([{id:'band-seated-row',sets:2,repsMin:8,repsMax:10,restSeconds:60,rir:4}])];
    return {json:{blocks:[{name:'Start',days:rows},{name:'Progress',days:rows}]}};
  }});
  harness.VIEWS.build();
  harness.form(enjoymentForm(partnerNote),enjoymentGear);
  const page = await harness.action('buildAI');
  assert.match(sent.prompt,/"excludeWeights":true/);
  assert.match(sent.prompt,/low-impact-bodyweight-interval-circuit/);
  const eligible = sent.prompt.split('Allowed exercises (ID: pattern): ').at(-1).split('. Return JSON')[0];
  assert.doesNotMatch(eligible,/barbell-bench-press|:.*\/weights/);
  assert.match(page,/4 × 20 s brisk/);
});

test("mixed profile units round-trip independently and preserving displayed values does not change precision",()=>{
  const {profileEntryUnits,profileFromForm}=app();
  const form=new FormData();
  form.set("heightIn","175.26");
  form.set("weightLb","208.45");
  form.set("goalWeightLb","200");
  const before={heightIn:69,weightLb:208.453,goalWeightLb:205};
  const display=profileEntryUnits({profileHeightUnit:"cm",profileWeightUnit:"lb"},true);
  assert.equal(display.height,"cm");
  assert.equal(display.weight,"lb");
  const after=profileFromForm(form,true,before,display);
  assert.equal(after.heightIn,69);
  assert.equal(after.weightLb,208.453);
  assert.equal(after.goalWeightLb,200);
  assert.equal(profileEntryUnits({profileHeightUnit:"kg",profileWeightUnit:"cm"},false).height,"in");
});


test('program builder keeps offline limited-recovery prescriptions conservative and rejects missing AI intervals', () => {
  const source = readFileSync(require.resolve('../public/premium.js'),'utf8');
  const start = source.indexOf('    const foundational =');
  const end = source.indexOf('    function phaseWeeks',start);
  assert.ok(start >= 0 && end > start);
  const {movementFor,validatePrescription} = vm.runInNewContext(source.slice(start,end)+'\n;({movementFor,validatePrescription})');
  const cfg = {experience:'advanced',recovery:'limited',goal:'strength',minutes:60,recentSets:20};
  const lift = {n:'Bench press',id:'bench',p:'hpush'};
  const target = movementFor(lift,cfg,1);
  assert.equal(target.sets,2);
  assert.equal(target.reps,'8–12');
  assert.match(target.load,/3–4/);
  const cardio = {n:'Bike intervals',id:'bike',p:'cardio'};
  assert.throws(()=>validatePrescription(cardio,cfg,{}),/interval target/);
  assert.equal(validatePrescription(cardio,cfg,{sets:4,workSeconds:20,restSeconds:60}).sets,4);
});

test('program builder prescribes holds and carries in seconds, the unit the workout logs them in', () => {
  const source = readFileSync(require.resolve('../public/premium.js'),'utf8');
  const start = source.indexOf('    const foundational =');
  const end = source.indexOf('    function phaseWeeks',start);
  const timedNames = /plank|carry|wall sit/i;
  const {movementFor,validatePrescription} = vm.runInNewContext(source.slice(start,end)+'\n;({movementFor,validatePrescription})',
    {setModeDefaults: x => ({timed: timedNames.test(x.n)})});
  const beginner = {experience:'new',recovery:'normal',goal:'general',minutes:30};
  const plank = movementFor({n:'Front plank',id:'front-plank',p:'core'},beginner);
  assert.equal(plank.reps,'20–30 s'); assert.equal(plank.sets,2);
  const carry = movementFor({n:'Overhead carry',id:'overhead-carry',p:'carry'},{...beginner,experience:'intermediate',minutes:45});
  assert.equal(carry.reps,'30–40 s'); assert.equal(carry.sets,3);
  assert.equal(movementFor({n:'Cat-cow',id:'cat-cow',p:'mobility'},beginner).reps,'30–45 s');
  // A Coach-designed draft sets the sets and rest of a hold; its seconds target stays.
  const drafted = validatePrescription({n:'Front plank',id:'front-plank',p:'core'},beginner,{sets:3,repsMin:8,repsMax:12,restSeconds:60,rir:3});
  assert.equal(drafted.reps,'20–30 s'); assert.equal(drafted.sets,3);
  assert.equal(movementFor({n:'Push-up',id:'push-up',p:'hpush'},beginner).reps,'8–12');
});


test('phase evidence separates steady cardio, interval work and primary strength volume', () => {
  const source = readFileSync(require.resolve('../public/premium.js'),'utf8');
  const start=source.indexOf('    function phaseEvidence(');
  const end=source.indexOf('    function evidenceReview(',start);
  assert.ok(start>=0 && end>start);
  const review=vm.runInNewContext(source.slice(start,end)+'\n;phaseEvidence',{exOf:()=>({m:'chest'})});
  const block={days:[{items:[{kind:'strength',exId:'bench',sets:3},{kind:'cardio',sets:1,reps:'20 min'},{kind:'cardio',sets:6,reps:'30 s brisk',rest:60}]}]};
  const result=review(block,{goal:'conditioning'});
  assert.equal(result.steadyMinutes,20);
  assert.equal(result.intervalWorkSeconds,180);
  assert.equal(result.strengthDays,1);
  assert.equal(result.totals.get('chest'),3);
  assert.ok(result.points.some(p=>p.includes('150')));
  assert.ok(!result.points.some(p=>p.includes('Fewer than two')));
  const growth=review(block,{goal:'muscle'});
  assert.ok(growth.points.some(p=>p.includes('10 primary')));
  const later=review({days:[{items:[]}]},{goal:'conditioning'});
  assert.equal(later.steadyMinutes,0);
  assert.ok(later.points.some(p=>p.includes('No quantifiable')));
});


test('automatic programming intake and independent phase contract reject malformed drafts', () => {
  const source=readFileSync(require.resolve('../public/premium.js'),'utf8');
  const start=source.indexOf('    function auditGeneratedPlan(');
  const end=source.indexOf('    async function generatePlan(',start);
  assert.ok(start>=0 && end>start);
  const {auditGeneratedPlan:audit,checkGeneratedIntake:intake}=vm.runInNewContext(source.slice(start,end)+'\n;({auditGeneratedPlan,checkGeneratedIntake})',{estMinutes:day=>day.duration});
  const cfg={days:2,minutes:45,weeks:4,weekdays:[1,4]};
  const phases=[[1,2,3,4]];
  const catalog=[{id:'bench'},{id:'row'}];
  const make=()=>[{weeks:[1,2,3,4],days:[1,4].map(dow=>({dow,duration:35,items:[{exId:'bench',sets:3,rest:90}]}))}];
  assert.doesNotThrow(()=>intake(cfg,{age:42}));
  assert.doesNotThrow(()=>intake(cfg,{age:''}));
  assert.throws(()=>intake(cfg,{age:16}),/adults only/);
  for(const change of [{weekdays:[1,1]},{weekdays:[1,7]},{minutes:41},{weeks:500},{days:0}])
    assert.throws(()=>intake({...cfg,...change},{age:42}),/supported program/);
  assert.doesNotThrow(()=>audit(make(),cfg,catalog,phases));
  for(const mutate of [
    p=>p[0].weeks.pop(),p=>p[0].days.pop(),p=>p[0].days[1].dow=1,
    p=>p[0].days[0].items[0].exId='unavailable',p=>p[0].days[0].items[0].sets=0,
    p=>p[0].days[0].items[0].rest=-1,p=>p[0].days[0].duration=NaN,
    p=>p[0].days[0].duration=46,p=>p[0].days[0].items.push({...p[0].days[0].items[0]})
  ]) {
    const plan=make();mutate(plan);
    assert.throws(()=>audit(plan,cfg,catalog,phases),/independent schedule/);
  }
});


test('offline endurance programming prioritizes sustainable aerobic duration across experience levels', () => {
  const source=readFileSync(require.resolve('../public/premium.js'),'utf8');
  const start=source.indexOf('    const foundational =');
  const end=source.indexOf('    function phaseWeeks',start);
  assert.ok(start>=0 && end>start);
  const movement=vm.runInNewContext(source.slice(start,end)+'\n;movementFor');
  const bike={id:'bike',n:'Stationary bike',p:'cardio'};
  const base={goal:'conditioning',experience:'advanced',recovery:'good',minutes:60};
  assert.equal(movement(bike,base).reps,'36 min');
  assert.equal(movement(bike,{...base,experience:'new'}).reps,'20 min');
  assert.equal(movement(bike,{...base,recovery:'limited'}).reps,'20 min');
  assert.equal(movement(bike,{...base,goal:'strength'}).reps,'18 min');
  assert.equal(movement(bike,{...base,minutes:120}).reps,'45 min');
});


test('offline recovery phases cover every week and reduce work without replacing exercises', () => {
  const source=readFileSync(require.resolve('../public/premium.js'),'utf8');
  const start=source.indexOf('    const foundational =');
  const end=source.indexOf('    let offlineVariation',start);
  assert.ok(start>=0 && end>start);
  const {offlinePhaseSpecs:phases,recoveryPrescription:reduce}=vm.runInNewContext(source.slice(start,end)+'\n;({offlinePhaseSpecs,recoveryPrescription})');
  for(const weeks of [4,6,8,12]) for(const experience of ['new','advanced']) for(const recovery of ['good','limited']) {
    const result=phases(weeks,{experience,recovery});
    assert.equal(result.flatMap(p=>p.weeks).join(','),Array.from({length:weeks},(_,i)=>i+1).join(','));
    assert.equal(result.some(p=>p.mode==='recovery'),weeks>=8&&experience==='advanced'&&recovery==='good');
  }
  const lift={exId:'bench',kind:'strength',sets:5,reps:'8–12',rest:90};
  const easy=reduce(lift);
  assert.equal(easy.exId,lift.exId);
  assert.equal(easy.sets,3);
  assert.equal(lift.sets,5);
  assert.equal(reduce({kind:'cardio',sets:1,reps:'30 min'}).reps,'21 min');
  assert.equal(reduce({kind:'cardio',sets:6,reps:'30 s brisk'}).sets,3);
  assert.match(reduce({kind:'cardio',sets:6,reps:'30 s brisk'}).reps,/easy/);
});


test('program performance comparisons require comparable setups and identify effort uncertainty', () => {
  const source=readFileSync(require.resolve('../public/premium.js'),'utf8');
  const start=source.indexOf('    function sessionWorkingSets(');
  const end=source.indexOf('    const round = value =>',start);
  assert.ok(start>=0 && end>start);
  const compare=vm.runInNewContext(source.slice(start,end)+'\n;compareLifts',{finite:(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max});
  const session=(start,w,rpe=7)=>({start,gymProfileId:'home',equipmentToday:{available:['bb','bn']},exercises:[{exId:'bench',name:'Bench',kind:'strength',loadBasis:'total',sets:[{done:true,t:'n',r:8,w,u:'lb',rpe}]}]});
  const a=session(100,100), b=session(200,110);
  assert.equal(compare([a],[b])[0].comparableEffort,true);
  assert.equal(compare([a],[session(200,110,10)])[0].comparableEffort,false);
  assert.equal(compare([a],[{...b,gymProfileId:'other'}]).length,0);
  assert.equal(compare([a],[{...b,completionOnly:true}]).length,0);
  assert.equal(compare([a],[{...b,readiness:{applied:true,level:'ease'}}]).length,0);
  assert.equal(compare([a],[{...b,exercises:[{...b.exercises[0],feedback:{effort:'pain'}}]}]).length,0);
  assert.equal(compare([b],[a]).length,0);
});
