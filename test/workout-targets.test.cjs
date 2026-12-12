const test=require('node:test'),assert=require('node:assert/strict'),G=require('../public/workout-targets');
const at=(m,d,h=12)=>new Date(2026,m-1,d,h);
const session=(id,m,d,h=10,completionOnly=false)=>({id,start:+at(m,d,h),completionOnly});
const raw={id:"goal-a",name:" Build consistency ",start:"2026-12-07",end:"2026-12-14",count:2};
test('workout targets keep a prior-seven-day baseline and count distinct logged workouts only',()=>{
 const now=at(12,7),sessions=[session('old',11,29),session('baseline',11,30),session('baseline2',12,6),
  session('baseline-only',12,6,9,true),session('done',12,7),session('done',12,7),session('marked',12,7,9,true),session('future',12,7,13)];
 const original=structuredClone(sessions);
 const data=G.add(null,raw,sessions,now),[goal]=G.list(data);
 assert.equal(goal.name,'Build consistency');
 assert.equal(goal.baseline,2);
 assert.equal(goal.baselineThrough,'2026-12-06');
 assert.equal(G.progress(goal,sessions,now).logged,1);
 assert.equal(G.progress(goal,sessions,now).status,'In progress');
 assert.equal(G.progress(goal,sessions,at(12,7,14)).status,'Met');
 assert.equal(G.progress(goal,sessions,at(12,6)).status,'Scheduled');
 assert.equal(G.progress(goal,sessions.filter(s=>s.id!=='future'),at(12,15)).status,'Deadline passed');
 assert.deepEqual(sessions,original);
 assert.deepEqual(G.remove(data,goal.id),{targets:[]});
});
test('targets validate dates, counts, range, and corrupted local records',()=>{
 for(const patch of [{start:"2026-02-30"},{end:"2026-12-06"},{end:"2028-01-01"},{count:0},{count:2.5},{count:400},{name:"  "}, {id:"<bad>"}])
   assert.throws(()=>G.add(null,{...raw,...patch},[],at(12,7)));
 const data=G.add(null,raw,[],at(12,7));
 assert.throws(()=>G.add(data,raw,[],at(12,7)),/already exists/);
 assert.equal(G.list({targets:[{id:"bad"},{...data.targets[0]},{...data.targets[0]}]}).length,1);
 let cap=null; for(let i=1;i<=8;i++) cap=G.add(cap,{...raw,id:'target-'+i},[],at(12,7));
 assert.throws(()=>G.add(cap,{...raw,id:'target-9'},[],at(12,7)),/Remove a target/);
});

test('Coach reads exact names and counts without changing targets or guessing a match',()=>{
 const now=at(12,7),sessions=[session('actual',12,7),session('only',12,7,9,true)];
 const state=G.add(null,raw,sessions,now),before=structuredClone(state);
 assert.match(G.readback("What are my workout targets?",state,sessions,now),/Build consistency: 1 of 2/);
 assert.match(G.readback("How many workouts are left for Build consistency?",state,sessions,now),/1 workout left/);
 assert.match(G.readback("How many workouts are left for Wrong title?",state,sessions,now),/exact name/);
 assert.match(G.readback("How many workouts are left for Build consistency?",G.add(state,{...raw,id:'goal-b'},sessions,now),sessions,now),/More than one/);
 assert.match(G.readback("How many workouts are left for Build consistency?",state,sessions,at(12,15)),/ended.*2026-12-14/);
 assert.equal(G.readback("How do I set more ambitious workout targets?",state,sessions,now),null);
 assert.deepEqual(state,before);
});

test('Coach reads targets from natural phrasings and leaves unrelated count questions to the Coach',()=>{
 const now=at(12,7),sessions=[session('actual',12,7)];
 const state=G.add(null,raw,sessions,now),before=structuredClone(state);
 for(const q of ["Show me my workout targets","Coach, what're my current workout targets?","What workout targets do I have?","How am I doing on my workout targets?","How are my workout targets going","Can you list my workout targets, please?","Do I have any workout targets?"])
  assert.match(G.readback(q,state,sessions,now),/Build consistency: 1 of 2/,q);
 for(const q of ["How many more workouts do I need for Build consistency?","How many workouts left for my Build consistency target?","How many workouts to hit \"Build consistency\"?".replace("workouts to","workouts do I need to"),"How am I doing on my Build consistency workout target?","How am I doing on workout target build consistency","How many workouts remain for the Build consistency target?"])
  assert.match(G.readback(q,state,sessions,now),/Build consistency has 1 workout left/,q);
 assert.match(G.readback("How many workouts do I need for my Wrong title target?",state,sessions,now),/exact name/);
 for(const q of ["How many workouts do I need to hit a 300 lb deadlift?","How many workouts do I need for visible abs?","Show my targets","How am I doing on my bench target?","What are my goals?"])
  assert.equal(G.readback(q,state,sessions,now),null,q);
 assert.equal(G.readback("How many workouts do I need for visible abs?",null,sessions,now),null);
 assert.match(G.readback("Show me my workout targets",null,sessions,now),/No workout targets/);
 assert.deepEqual(state,before);
});

test('target backup merge retains local conflicts, bounds capacity and rejects malformed payloads',()=>{
 const now=at(12,7),local=G.add(null,raw,[],now);
 const other=G.add(null,{...raw,id:'goal-other',name:'An added target'},[],now);
 const before=structuredClone(local);
 const merge=G.mergeBackup(local,{targets:[{...local.targets[0],count:10},...other.targets]});
 assert.deepEqual({added:merge.added,kept:merge.kept,full:merge.full},{added:1,kept:1,full:0});
 assert.deepEqual(merge.next.targets,[...local.targets,...other.targets]);
 assert.deepEqual(local,before);
 let full=local;for(let i=1;i<8;i++)full=G.add(full,{...raw,id:'local-'+i},[],now);
 assert.equal(G.mergeBackup(full,other).full,1);
 assert.throws(()=>G.mergeBackup(local,{targets:[{...other.targets[0],count:-5}]}),/Invalid workout targets/);
 assert.throws(()=>G.mergeBackup(local,null),/Invalid workout targets/);
});

test('backup restore never silently drops malformed or duplicate local workout targets',()=>{
 const now=at(12,7), valid=G.add(null,raw,[],now), entry=valid.targets[0];
 const incoming=G.add(null,{...raw,id:'new-target'},[],now);
 for(const local of [{targets:[entry,{id:'broken'}]},{targets:[entry,entry]},{targets:[entry,...Array.from({length:8},(_,i)=>({...entry,id:'more-'+i}))]},{}]){
   const before=JSON.stringify(local);
   assert.throws(()=>G.mergeBackup(local,incoming),/Existing workout targets need review/);
   assert.equal(JSON.stringify(local),before);
 }
 assert.equal(G.mergeBackup(null,incoming).added,1);
 assert.equal(G.mergeBackup({targets:[]},incoming).added,1);
});

test('adding or removing workout targets never silently drops damaged existing records',()=>{
 const now=at(12,7), valid=G.add(null,raw,[],now), entry=valid.targets[0];
 for(const local of [{targets:[entry,{id:'broken'}]},{targets:[entry,entry]},
   {targets:[entry,...Array.from({length:8},(_,i)=>({...entry,id:'more-'+i}))]},{}]){
   const before=JSON.stringify(local);
   assert.throws(()=>G.add(local,{...raw,id:'new-target'},[],now),/Existing workout targets need review/);
   assert.throws(()=>G.remove(local,entry.id),/Existing workout targets need review/);
   assert.equal(JSON.stringify(local),before);
 }
 assert.equal(G.add({targets:[]},raw,[],now).targets.length,1);
 assert.deepEqual(G.remove(valid,entry.id),{targets:[]});
});


test('invalid device dates cannot report a workout target as met or in progress',()=>{
 const now=at(12,7), [goal]=G.add(null,raw,[],now).targets;
 for(const invalid of [new Date(NaN),new Date(1999,11,31),new Date(2100,0,1)]){
   assert.throws(()=>G.progress(goal,[session('done',12,7)],invalid),/device date is not valid/);
 }
 assert.equal(G.progress(goal,[],now).status,'In progress');
});
