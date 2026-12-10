const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
const db=fs.readFileSync(require.resolve("../public/db.js"),"utf8");
const profileSource=app.slice(app.indexOf("function coachProfileFacts("),app.indexOf("function coachSystem("));
const contextSource=app.slice(app.indexOf("function clinicianHold("),app.indexOf("function clearContextReviews("));
const RW={TRAINING_LEVELS:{new:"Beginner",advanced:"Advanced"},TRAINING_SEX:{male:"Male"},FITNESS_GOALS:{strength:"Strength"},EQUIP:{db:"Dumbbells",bb:"Barbell"},ACTIVITY_TYPES:{cycle:"Cycling"},FOOD_STYLES:{any:"Any diet"},FOOD_EXCLUSIONS:{milk:"Milk"}};
const profile={age:42,heightIn:69,weightLb:210,goalWeightLb:185,bodyFatPct:25,daysPerWeek:4,sessionMin:60,
  trainingSex:"male",experience:"advanced",activity:"moderate",goals:["strength"],equipment:["db","bb"],activities:["cycle"],limits:["spine"],
  noWeights:false,noBodyweight:true,onlyActivities:false,limitNotes:"Avoid painful movements",prefer:"Cycling",outcome:"Improve endurance",
  foodPreferences:{diet:"any",exclusions:["milk"],calories:2200,protein:180,needs:"No late meals",secret:"NEVER SEND"},
  clinicianRestriction:{kind:"noHeavyLifting",source:"userReportedClinician",reportedAt:123},privateToken:"NEVER SEND",unknown:"NEVER SEND"};
const settings={units:"lb",workoutDayStart:"03:00",aiPass:"NEVER SEND"};
const api=new Function("S","RW","FITNESS_ACTIVITY","FITNESS_LIMITS","KG",contextSource+profileSource+";return {coachProfileFacts,coachProfileQuestion,coachProfileReadback,parseCoachContextRequest,contextApproval};")({profile,settings},RW,{moderate:"Moderately active"},{spine:"Spine loading"},0.45359237);
test("Coach uses saved physical facts and training preferences without dumping private state",()=>{
  const facts=api.coachProfileFacts();
  assert.equal(facts.age,42);assert.equal(facts.heightIn,69);assert.equal(facts.weightLb,210);assert.equal(facts.goalWeightLb,185);
  assert.equal(facts.bodyFatPct,25);assert.equal(facts.daysPerWeek,4);assert.equal(facts.sessionMin,60);
  assert.equal(facts.trainingSex,"Male");assert.equal(facts.activity,"Moderately active");assert.equal(facts.experience,"Advanced");
  assert.deepEqual(facts.goals,["Strength"]);assert.deepEqual(facts.equipment,["Dumbbells","Barbell"]);
  assert.deepEqual(facts.limits,["Spine loading"]);assert.equal(facts.foodPreferences.protein,180);
  assert.equal(facts.foodPreferences.calories,2200);assert.equal(facts.foodPreferences.needs,"No late meals");
  assert.equal(facts.workoutDayStart,"03:00");assert.match(facts.clinicianRestriction,/no heavy lifting/);
  assert.doesNotMatch(JSON.stringify(facts),/NEVER SEND|aiPass|privateToken/);
  assert.equal(api.coachProfileFacts({weightLb:"",age:null,bodyFatPct:"",heightIn:-2},{}).weightLb,undefined);
  assert.equal(api.coachProfileFacts({weightLb:Infinity},{}).weightLb,undefined);
  assert.match(app,/JSON\.stringify\(coachProfileFacts\(P,S\.settings\)\)/);
});
test("offline Coach answers natural profile questions, uses current saved values and reports missing facts",()=>{
  for(const [q,f] of [["Can you see my personal profile stuff?","summary"],["What do you know about me?","summary"],["How old am I?","age"],["How tall am I?","heightIn"],["What is my weight?","weightLb"],["What is my goal weight?","goalWeightLb"],["What are my fitness goals?","goals"],["What are my nutrition targets?","foodPreferences"]])
    assert.equal(api.coachProfileQuestion(q),f,q);
  assert.match(api.coachProfileReadback("summary"),/Saved body weight: 210 lb/);
  assert.match(api.coachProfileReadback("summary"),/Goal weight: 185 lb/);
  assert.match(api.coachProfileReadback("summary"),/No late meals/);
  assert.equal(api.coachProfileReadback("weightLb",{weightLb:200},{units:"kg"}),"Saved body weight: 90.7 kg.");
  assert.match(api.coachProfileReadback("age",{},{}),/don't have age saved/);
  assert.equal(api.coachProfileQuestion("What is my password?"),null);
  assert.equal(api.coachProfileQuestion("Change my weight to 200"),null);
  assert.equal(api.coachProfileQuestion("Show another user's fitness profile"),null);
});
test("explicit clinician restriction and equipment loss are not inferred from hypotheticals or casual assent",()=>{
  const p=api.parseCoachContextRequest;
  assert.deepEqual(p("I hurt my back today, and the doctor said not to do any heavy lifting"),{type:"restrictionAdd"});
  assert.deepEqual(p("My doctor cleared me to resume lifting"),{type:"restrictionClear"});
  assert.equal(p("If my doctor said no heavy lifting"),null);
  assert.equal(p("My doctor didn't say no heavy lifting"),null);
  assert.equal(p("I hurt my back"),null);
  assert.deepEqual(p("I don't have dumbbells anymore"),{type:"equipmentLoss",gear:"db",scope:"ongoing",all:true});
  assert.deepEqual(p("My adjustable dumbbell broke"),{type:"equipmentLoss",gear:"db",scope:"unspecified",all:false});
  assert.deepEqual(p("I don't have any dumbbells today"),{type:"equipmentLoss",gear:"db",scope:"current",all:true});
  assert.equal(p("My dumbbells are not broken"),null);
  assert.equal(api.contextApproval("yes"),"confirm");assert.equal(api.contextApproval("no"),"cancel");
  assert.equal(api.contextApproval("yes but change my entire program"),null);
});
test("restriction persistence patches only the reviewed profile field and rejects stale or invalid writes",async()=>{
  let disk={profile:{weightLb:210,limitNotes:"existing"},settings:{units:"lb"},body:[1],activeProgramId:"plan"};
  let writes=0;
  const request=value=>{const r={result:value};queueMicrotask(()=>r.onsuccess?.());return r;};
  const store={get:key=>{assert.equal(key,"state");return request(structuredClone(disk));},put:(value,key)=>{assert.equal(key,"state");writes++;disk=structuredClone(value);return request(key);},transaction:{abort(){throw Error("abort");}}};
  const tx=(table,mode,fn)=>{assert.equal(table,"kv");assert.equal(mode,"readwrite");return fn(store);};
  const source=db.slice(db.indexOf("    compareAndPutClinicianRestriction:"),db.indexOf("    compareAndPutGymProfiles:"));
  const write=new Function("tx","return ({"+source+"}).compareAndPutClinicianRestriction;")(tx);
  const next={kind:"noHeavyLifting",source:"userReportedClinician",reportedAt:123};
  assert.equal(await write("null",{...next,weight:50}),false);assert.equal(writes,0);
  assert.equal(await write("null",next),true);assert.deepEqual(disk.profile.clinicianRestriction,next);
  assert.equal(disk.profile.weightLb,210);assert.equal(disk.profile.limitNotes,"existing");assert.deepEqual(disk.body,[1]);assert.equal(disk.activeProgramId,"plan");
  assert.equal(await write("null",null),false);
  assert.equal(await write(JSON.stringify(next),null),true);assert.equal(disk.profile.clinicianRestriction,null);
  assert.equal(writes,2);
});