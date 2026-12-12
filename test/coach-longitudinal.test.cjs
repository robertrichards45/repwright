const {test}=require("node:test");
const assert=require("node:assert/strict");
const C=require("../public/coach-longitudinal.js");
const now=Date.UTC(2026,11,10),day=86400000;
const rows=Array.from({length:4},(_,i)=>({id:String(i),at:now-day,completed:true,exerciseId:"bench",load:165,unit:"lb",reps:8}));
const options={exerciseId:"bench",reps:4,sets:3,unit:"lb",increment:5,now};
test("returning athlete receives conservative baseline",()=>{const x=C.strength(rows,options);assert.ok(x.load>=140&&x.load<=185);assert.equal(x.requiresCalibration,true);assert.equal(x.evidenceIds.length,4);});
test("restrictions, equipment caps, stale and planned records",()=>{assert.equal(C.strength(rows,{...options,restricted:true}),null);assert.ok(C.strength(rows,{...options,maximum:100}).load<=100);assert.equal(C.strength(rows,{...options,exerciseId:"squat"}),null);assert.equal(C.strength(rows,{...options,now:now+100*day}),null);assert.equal(C.strength(rows.map(r=>({...r,completed:false})),options),null);});
test("units and duplicate evidence",()=>{const x=C.strength([...rows,...rows],{...options,unit:"kg",increment:2.5});assert.ok(x.load>=60&&x.load<=85);assert.equal(x.evidenceIds.length,4);});
test("cardio modality and incomplete sessions",()=>{const r={id:"bike",at:now-day,completed:true,modality:"bike",minutes:45};assert.equal(C.cardio([r],{modality:"bike",now}).minutes,38);assert.equal(C.cardio([r],{modality:"run",now}),null);assert.equal(C.cardio([{...r,stoppedEarly:true}],{modality:"bike",now}),null);});
test("nutrition is observed intake, not a prescription",()=>{const r=Array.from({length:7},(_,i)=>({id:String(i),day:new Date(now-i*day).toISOString().slice(0,10),at:now-i*day,completed:true,fullDay:true,calories:2200}));assert.equal(C.nutrition(r,{now}).observedAverageCalories,2200);assert.equal(C.nutrition(r,{now}).isPrescription,false);assert.equal(C.nutrition(r.slice(0,6),{now}),null);assert.equal(C.nutrition(r.map(x=>({...x,fullDay:false})),{now}),null);});

const sets=(rows)=>rows.map(([w,r,t="n",extra={}])=>({w:String(w),r:String(r),u:"lb",t,done:true,...extra}));
const saved=(id,daysAgo,exercises,extra={})=>({id,start:now-daysAgo*day,exercises,...extra});
test("saved workouts become working-set evidence without warm-ups, unfinished, timed, assisted or completion-only entries",()=>{
 const sessions=[
  saved("s1",2,[{exId:"bench",kind:"strength",sets:[...sets([[95,10,"w"],[165,8],[165,8],[165,8],[165,8]]),{w:"185",r:"3",u:"lb",t:"n",done:false}]}]),
  saved("s2",3,[{exId:"bench",kind:"strength",timed:true,sets:sets([[200,8]])},{exId:"pullup",kind:"strength",assisted:true,sets:sets([[50,8]])},{exId:"run",kind:"cardio",sets:[{min:"20",done:true}]}]),
  saved("s3",4,[{exId:"bench",kind:"strength",sets:sets([[300,5]])}],{completionOnly:true}),
  saved("s4",5,[{exId:"bench",kind:"strength",skipped:true,sets:sets([[300,5]])}]),
  saved("s5",6,[{exId:"bench",kind:"strength",sets:sets([[175,6,"n",{feedback:{effort:"pain",note:"shoulder hurt"}}],[175,"",],["",8]])}])
 ],before=structuredClone(sessions);
 const rows=C.strengthObservations(sessions);
 assert.deepEqual(rows.map(r=>[r.id,r.load,r.reps,r.pain]),[["s1:0:1",165,8,false],["s1:0:2",165,8,false],["s1:0:3",165,8,false],["s1:0:4",165,8,false],["s5:0:0",175,6,true]]);
 assert.deepEqual(sessions,before);
 const x=C.strength(rows,options);
 // 165 x 8 for four sets supports a conservative multi-set four-rep baseline, never 285 or even the illustrative 185.
 assert.ok(x.load>=140&&x.load<185,String(x.load));
 assert.deepEqual(x.evidenceIds,["s1:0:1","s1:0:2","s1:0:3","s1:0:4"]);
 assert.equal(C.strengthObservations(null).length,0);
});
test("per-hand dumbbell loads never mix with total loads",()=>{
 const sessions=[saved("d",1,[{exId:"db-press",kind:"strength",loadBasis:"each",sets:sets([[60,8],[60,8]])}]),saved("t",2,[{exId:"db-press",kind:"strength",sets:sets([[120,8]])}])];
 const rows=C.strengthObservations(sessions),base={...options,exerciseId:"db-press"};
 assert.deepEqual(C.strength(rows,{...base,loadBasis:"each"}).evidenceIds,["d:0:0","d:0:1"]);
 assert.deepEqual(C.strength(rows,base).evidenceIds,["t:0:0"]);
 assert.ok(C.strength(rows,{...base,loadBasis:"each"}).load<60);
});
test("logged RIR and early stops are carried as evidence facts",()=>{
 const rows=C.strengthObservations([saved("r",1,[{exId:"bench",kind:"strength",sets:sets([[165,8,"n",{rir:2}],[165,5,"n",{feedback:{effort:"hard",stoppedEarly:true}}]])}])]);
 assert.equal(rows[0].rir,2);assert.equal(rows[1].failed,true);
 assert.deepEqual(C.strength(rows,options).evidenceIds,["r:0:0"]);
});
test("saved cardio becomes per-workout minutes and excludes warm-ups, unfinished, skipped and painful blocks",()=>{
 const sessions=[
  saved("c1",2,[{exId:"bike",kind:"cardio",sets:[{min:5,t:"w",done:true},{min:20,done:true},{min:"15",done:true},{min:30,done:false}]}]),
  saved("c2",3,[{exId:"bike",kind:"cardio",skipped:"pain",sets:[{min:40,done:true}]},{exId:"rower",kind:"cardio",sets:[{min:10,done:true,feedback:{effort:"pain"}}]}]),
  saved("c3",4,[{exId:"bike",kind:"cardio",sets:[{min:60,done:true}]}],{completionOnly:true})
 ],before=structuredClone(sessions);
 const rows=C.cardioObservations(sessions);
 assert.deepEqual(rows.map(r=>[r.id,r.modality,r.minutes,r.pain]),[["c1:0","bike",35,false],["c2:1","rower",10,true]]);
 assert.deepEqual(sessions,before);
 assert.equal(C.cardio(rows,{modality:"bike",now}).minutes,29);
 assert.equal(C.cardio(rows,{modality:"rower",now}),null);
});
test("goal change builds a preview from saved history without inventing loads",()=>{
 const sessions=[saved("h1",3,[{exId:"bench",kind:"strength",sets:sets([[165,8],[165,8],[165,8],[165,8]])},{exId:"bike",kind:"cardio",sets:[{min:40,done:true}]}])],before=structuredClone(sessions);
 const p=C.transitionPlan(sessions,{goal:"powerlifting",unit:"lb",now,exercises:[{exerciseId:"bench",increment:5},{exerciseId:"squat",increment:5},{exerciseId:"deadlift",increment:5,restricted:true},{exerciseId:"bike",kind:"cardio"}]});
 assert.equal(p.isPreview,true);assert.equal(p.requiresConfirmation,true);
 const [bench,squat,dl,bike]=p.items;
 assert.equal(bench.status,"estimated");assert.equal(bench.sets,5);assert.equal(bench.reps,3);assert.ok(bench.load>=140&&bench.load<185,String(bench.load));
 assert.equal(bench.from,new Date(now-3*day).toISOString().slice(0,10));assert.ok(bench.notes.includes("no RIR logged"));
 assert.equal(squat.status,"calibrate");assert.equal(squat.load,null);
 assert.equal(dl.status,"restricted");assert.equal(bike.status,"estimated");assert.equal(bike.minutes,34);
 assert.deepEqual(sessions,before);
 assert.equal(C.transitionPlan(sessions,{goal:"nope",unit:"lb",now,exercises:[]}),null);
});
test("near-failure RIR and a recent painful set make the first week lighter",()=>{
 const plain=C.transitionPlan([saved("a",2,[{exId:"bench",kind:"strength",sets:sets([[165,8],[165,8],[165,8]])}])],{goal:"strength",unit:"lb",now,exercises:[{exerciseId:"bench",increment:5}]}).items[0];
 const hard=C.transitionPlan([saved("a",2,[{exId:"bench",kind:"strength",sets:sets([[165,8,"n",{rir:0}],[165,8,"n",{rir:1}],[165,8,"n",{rir:1}],[170,6,"n",{feedback:{effort:"pain"}}]])}])],{goal:"strength",unit:"lb",now,exercises:[{exerciseId:"bench",increment:5}]}).items[0];
 assert.equal(hard.load,plain.load-10);assert.equal(hard.notes.length,2);
});
test("first session feedback changes only the next load",()=>{
 const item={exerciseId:"bench",kind:"strength",status:"estimated",load:150,sets:3,reps:5},copy={...item};
 const s=(r,extra={})=>({w:"150",r:String(r),u:"lb",done:true,...extra});
 assert.deepEqual(C.firstSessionUpdate(item,[s(5,{rir:3}),s(5,{rir:3}),s(5,{rir:4})],{increment:5}),{nextLoad:155,reason:"all target reps with reps to spare"});
 assert.equal(C.firstSessionUpdate(item,[s(5),s(5),s(3)],{increment:5}).nextLoad,145);
 assert.equal(C.firstSessionUpdate(item,[s(5),s(5)],{increment:5}).nextLoad,145);
 assert.equal(C.firstSessionUpdate(item,[s(5),s(5),s(5,{feedback:{effort:"pain"}})],{increment:5}).nextLoad,150);
 assert.equal(C.firstSessionUpdate(item,[s(5,{rir:4}),s(5,{rir:4}),s(5,{rir:4})],{increment:5,maximum:150}).reason,"equipment limit");
 assert.equal(C.firstSessionUpdate(item,[s(5,{rir:2}),s(5,{rir:2}),s(5,{rir:2})],{increment:5}).nextLoad,150);
 assert.deepEqual(item,copy);assert.equal(C.firstSessionUpdate({...item,status:"calibrate"},[],{increment:5}),null);
});
