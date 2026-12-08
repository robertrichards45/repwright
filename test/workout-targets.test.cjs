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
