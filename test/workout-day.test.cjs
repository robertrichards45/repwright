const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const window={};new Function("window","BroadcastChannel",fs.readFileSync(require.resolve("../public/db.js"),"utf8"))(window,undefined);
const D=window.RWDB;
const state=value=>({settings:{workoutDayStart:value}});
const key=d=>[d.getFullYear(),d.getMonth()+1,d.getDate()].join("-");
test("midnight default and a 3 AM workout day roll over in local time",()=>{
  const t=new Date(2026,11,10,0,1);
  assert.equal(D.workoutDayStart({}),"00:00");
  assert.equal(D.workoutDayStart(state("25:00")),"00:00");
  assert.equal(key(D.workoutDate(t,{})),"2026-12-10");
  assert.equal(key(D.workoutDate(t,state("03:00"))),"2026-12-9");
  assert.equal(key(D.workoutDate(new Date(2026,11,10,2,59,59),state("03:00"))),"2026-12-9");
  assert.equal(key(D.workoutDate(new Date(2026,11,10,3,0),state("03:00"))),"2026-12-10");
  assert.equal(key(D.workoutDate(new Date(2026,11,10,18),state("03:00"))),"2026-12-10");
});
test("workout day rollover crosses week/year boundaries and invalidates stale schedule reviews",()=>{
  const monday=new Date(2026,11,14,1);
  assert.equal(key(D.workoutDate(monday,state("03:00"))),"2026-12-13");
  assert.equal(key(D.workoutDate(new Date(2027,0,1,1),state("03:00"))),"2026-12-31");
  const day=D.workoutDate(monday,state("03:00"));
  assert.equal(+D.workoutBoundary(day,state("03:00"),1),+new Date(2026,11,14,3));
  assert.notEqual(D.scheduleStamp(state("00:00")),D.scheduleStamp(state("03:00")));
  assert.equal(D.scheduleStamp({}),D.scheduleStamp(state("00:00")));
});