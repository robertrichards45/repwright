const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm');
const app=fs.readFileSync(require('node:path').join(__dirname,'../public/app.js'),'utf8');
const start=app.indexOf('function coachPlanMovementIssue(');
assert.ok(start>=0);
const source=app.slice(start,app.indexOf('function coachCloudChange(',start));
const RW={DEFAULT_PROFILE:{equipment:['bw'],limits:[]},EQUIP:{bw:{},db:{},cable:{},machine:{},barbell:{}}};
const S={profile:{equipment:['db'],limits:[]},avoidExercises:['leg-press']};
const C=vm.createContext({S,RW,trainingProfile:(program,profile)=>({...profile,equipment:program?.preferences?.gear||profile.equipment}),
  allowed:(exercise,profile)=>profile.equipment.includes(exercise.e)&&!(profile.limits||[]).includes(exercise.r),
  riskFor:(exercise,profile)=>!((profile.limits||[]).includes(exercise.r))?"ok":"bad"});
vm.runInContext(source,C);
test('saved program replacements use program gear and explicit permanent exclusions',()=>{
  const program={preferences:{gear:['cable','machine']}};
  assert.equal(C.coachPlanMovementIssue({id:'curl',n:'Cable curl',e:'cable'},program),null);
  assert.match(C.coachPlanMovementIssue({id:'dumbbell-curl',n:'Dumbbell curl',e:'db'},program),/saved equipment/);
  assert.match(C.coachPlanMovementIssue({id:'leg-press',n:'Leg press',e:'machine'},program),/kept out/);
  assert.match(C.coachPlanMovementIssue({id:'curl',n:'Cable curl',e:'cable',r:'wrist'},program,{profile:{limits:['wrist']}}),/movement rules/);
});
test('an unset equipment profile does not block valid replacements',()=>{
  const state={profile:{equipment:[],limits:[]},avoidExercises:[]};
  assert.equal(C.coachPlanMovementIssue({id:"goblet-squat",n:"Goblet squat",e:"db",r:""},null,state),null);
  assert.match(C.coachPlanMovementIssue({id:"cable-curl",n:"Cable curl",e:"cable",r:"wrist"},null,{profile:{equipment:[],limits:["wrist"]},avoidExercises:[]}),/movement rules/);
});
test('a reviewed movement-policy snapshot changes when exclusions or rules change, not with unrelated settings',()=>{
  const p={preferences:{gear:['cable']}};
  const first=C.coachPlanMovementPolicy(p);
  assert.equal(C.coachPlanMovementPolicy(p,{...S,settings:{theme:'light'}}),first);
  assert.notEqual(C.coachPlanMovementPolicy(p,{...S,avoidExercises:[]}),first);
  assert.notEqual(C.coachPlanMovementPolicy(p,{...S,profile:{...S.profile,limits:['wrist']}}),first);
});
