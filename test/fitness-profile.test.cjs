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
  vm.runInContext(`${logger}\nwindow.test = {profileFromForm, profileEntryUnits, fitnessProfileContext, targets, EX, exOf, allowed, estMinutes, state:() => S};\n}`, context);
  vm.runInContext(readFileSync(require.resolve('../public/premium.js'),'utf8'), context);
  const {EX,exOf,allowed,estMinutes,fitnessProfileContext} = window.test;
  window.RWPremium.install({VIEWS, EX, exOf, allowed, estMinutes, fitnessProfileContext, aiCall, uid:()=>'draft', fmtDate:()=>'Dec 6',
    render() { markup = VIEWS.build(); }, $$:selector => selected.get(selector) || [], state:() => ({S:window.test.state()}), route:() => 'build', routeArg:() => '',
    esc:String, parseYmd:value=>new Date(value+'T00:00:00Z'), ymd:date=>date ? date.toISOString().slice(0,10) : '2026-12-06', aiReady:() => Boolean(aiCall), $:selector => {
      if (!elements.has(selector)) elements.set(selector, {});
      return elements.get(selector);
    },
    sheet(html) { markup = html; return {addEventListener() {}}; },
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

test("Coach reads only supported saved physical facts and answers ordinary age questions locally",()=>{
  const src=readFileSync(require.resolve("../public/app.js"),"utf8");
  const extract=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
  const profile={age:42,heightIn:69,weightLb:210,goalWeightLb:185,bodyFatPct:23,secret:"DO NOT SEND",foodPreferences:{private:"DO NOT SEND"}};
  const api=new Function("S","KG",extract("function fitnessProfileContext(","function profileEntryUnits(")+extract("function coachPhysicalFacts(","function coachSystem(")+";return {coachPhysicalFacts,coachPhysicalQuestion,coachPhysicalReadback};")({profile,settings:{units:"lb"}},.45359237);
  assert.deepEqual(api.coachPhysicalFacts(),{age:42,heightIn:69,weightLb:210,goalWeightLb:185,bodyFatPct:23});
  for(const question of ["How old am I?","Coach, can you tell me how old I am?","Do you know my age?","What is my saved age?"]){
    assert.equal(api.coachPhysicalQuestion(question),"age",question);
    assert.equal(api.coachPhysicalReadback("age"),"Saved age: 42 years.");
  }
  assert.equal(api.coachPhysicalQuestion("What is my goal weight?"),"goalWeightLb");
  assert.equal(api.coachPhysicalQuestion("How much do I weigh?"),"weightLb");
  assert.equal(api.coachPhysicalQuestion("Change my age to 50"),null);
  assert.equal(api.coachPhysicalQuestion("How old is my wife?"),null);
  assert.equal(api.coachPhysicalQuestion("What is my password?"),null);
  assert.equal(api.coachPhysicalReadback("age",{age:""}),"I don't have your age saved in your fitness profile.");
  assert.equal(api.coachPhysicalReadback("age",{age:true}),"I don't have your age saved in your fitness profile.");
  assert.equal(api.coachPhysicalReadback("age",{age:999}),"I don't have your age saved in your fitness profile.");
  assert.equal(api.coachPhysicalReadback("weightLb",profile,{units:"kg"}),"Saved body weight: 95.3 kg.");
  assert.equal(api.coachPhysicalReadback("heightIn",profile,{units:"kg"}),"Saved height: 175.3 cm.");
  assert.equal(api.coachPhysicalReadback("secret"),null);
  assert.match(src,/JSON\.stringify\(coachPhysicalFacts\(P\)\)/);
  assert.match(src,/const physicalField=coachPhysicalQuestion\(q\);[\s\S]{0,260}coachPost\(q,coachPhysicalReadback\(physicalField\)/);
  assert.match(src,/const physicalField=coachPhysicalQuestion\(words\);[\s\S]{0,250}coachPhysicalReadback\(physicalField\),quiet:true/);
});


test("Coach profile read and edit share persisted values, preserve unrelated facts and reject stale reviews",async()=>{
  const src=readFileSync(require.resolve("../public/app.js"),"utf8");
  const db=readFileSync(require.resolve("../public/db.js"),"utf8");
  const extract=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert.ok(i>=0&&j>i);return s.slice(i,j);};
  let disk={profile:{age:41,weightLb:210,goalWeightLb:185,profileUpdatedAt:7},settings:{units:"lb",workoutDayStart:"04:00"},body:[]};
  const clone=v=>JSON.parse(JSON.stringify(v));
  const S=clone(disk),CHAT=[],coachChangeHandlers=new Map(),posts=[];
  let review,writes=0;
  const request=value=>{const r={result:value};Promise.resolve().then(()=>r.onsuccess?.());return r;};
  const store={get:()=>request(clone(disk)),put:(value,key)=>{assert.equal(key,"state");disk=clone(value);writes++;return request(key);},transaction:{abort(){throw Error("unexpected abort");}}};
  const writer=new Function("tx","return ({"+extract(db,"    compareAndPutCoachProfileField:","    compareAndPutGymProfiles:")+"}).compareAndPutCoachProfileField;")((table,mode,callback)=>callback(store));
  const RWDB={get:async()=>clone(disk),compareAndPutCoachProfileField:writer};
  const api=new Function("S","KG","RWDB","CHAT","coachChangeHandlers","coachPost","offerCoachChange","route",
    extract(src,"function fitnessProfileContext(","function profileEntryUnits(")+
    extract(src,"function coachPhysicalFacts(","function coachSystem(")+
    extract(src,"function parseCoachPhysicalEdit(","function parseCoachSettingRequest(")+
    ";return {coachPhysicalQuestion,coachPhysicalReadback,parseCoachPhysicalEdit,coachPhysicalEditTurn};")
    (S,.45359237,RWDB,CHAT,coachChangeHandlers,async(q,message)=>posts.push(message),async(q,card,commit)=>{review={card,commit};},()=>"coach");
  assert.equal(api.coachPhysicalReadback(api.coachPhysicalQuestion("How old am I?")),"Saved age: 41 years.");
  await api.coachPhysicalEditTurn("Change my age to 42",api.parseCoachPhysicalEdit("Change my age to 42"));
  assert.equal(writes,0);
  assert.equal(api.coachPhysicalReadback("age"),"Saved age: 41 years.");
  assert.equal(review.card.rows[0].after,"42 years");
  assert.equal((await review.commit()).ok,true);
  assert.equal(writes,1);
  assert.equal(api.coachPhysicalReadback("age"),"Saved age: 42 years.");
  assert.equal(api.coachPhysicalReadback("weightLb"),"Saved body weight: 210 lb.");
  assert.equal(disk.settings.workoutDayStart,"04:00");
  await api.coachPhysicalEditTurn("Set my body weight to 205 pounds",api.parseCoachPhysicalEdit("Set my body weight to 205 pounds"));
  await writer("weightLb",210,208,S);
  assert.equal((await review.commit()).ok,false);
  assert.equal(disk.profile.weightLb,208);
  assert.equal(disk.profile.age,42);
  assert.equal(writes,2);
});
