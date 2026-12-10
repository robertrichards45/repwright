const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync(require.resolve("../public/db.js"),"utf8");
const start=source.indexOf("  function workoutCutoff("),end=source.indexOf("  const scheduleStamp=",start);
const {workoutDate,workoutDayKey,workoutDayBounds,workoutCutoff}=vm.runInThisContext("(function(){"+source.slice(start,end)+";return {workoutDate,workoutDayKey,workoutDayBounds,workoutCutoff};})()");
const st={settings:{workoutDayCutoff:"3"}};
test("night shift workout day does not change at midnight",()=>{
  assert.equal(workoutDayKey(new Date(2026,11,10,0,1),st),"2026-12-09");
  assert.equal(workoutDayKey(new Date(2026,11,10,2,59,59),st),"2026-12-09");
  assert.equal(workoutDayKey(new Date(2026,11,10,3),st),"2026-12-10");
  assert.equal(workoutDayKey(new Date(2026,11,10,17),st),"2026-12-10");
  assert.equal(workoutDayKey(new Date(2026,11,10,0,1),{}),"2026-12-10");
  assert.equal(workoutCutoff({settings:{workoutDayCutoff:"99"}}),0);
});
test("workout bounds use local calendar days including week/year changes",()=>{
  const d=new Date(2027,0,1,1),b=workoutDayBounds(d,st);
  assert.equal(workoutDayKey(d,st),"2026-12-31");
  assert.equal(b.from,+new Date(2026,11,31,3));
  assert.equal(b.until,+new Date(2027,0,1,3));
  assert.equal(workoutDayKey(new Date(2026,11,7,2),st),"2026-12-06");
  assert.equal(workoutDayKey(new Date(2026,11,7,3),st),"2026-12-07");
  for(const d of [new Date(2026,2,8,1),new Date(2026,10,1,1)]){
    const b=workoutDayBounds(d,st);assert.ok(b.from<=+d&&+d<b.until);
  }
});

test("changing cutoff at Thursday 00:04 recomputes logical day without advancing clock",()=>{
  const now=new Date(2026,11,10,0,4);
  const state={settings:{workoutDayCutoff:"0"}};
  assert.equal(workoutDayKey(now,state),"2026-12-10");
  state.settings.workoutDayCutoff="4";
  assert.equal(workoutDayKey(now,state),"2026-12-09");
  assert.equal(workoutDayBounds(now,state).until,+new Date(2026,11,10,4));
  assert.equal(workoutDayKey(new Date(2026,11,10,3,59,59),state),"2026-12-09");
  assert.equal(workoutDayKey(new Date(2026,11,10,4),state),"2026-12-10");
  state.settings.workoutDayCutoff="0";
  assert.equal(workoutDayKey(now,state),"2026-12-10");
});
