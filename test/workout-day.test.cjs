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

test("Coach parses natural rollover requests and only supported settings",()=>{
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const source=app.slice(app.indexOf("function parseCoachSettingRequest("),app.indexOf("function coachSettingValue("));
  const parse=new Function(source+";return parseCoachSettingRequest;")();
  for(const [words,value] of [
    ["I wanna change my new workout day to begin at 4 AM","04:00"],
    ["Change my workout day to 3 AM","03:00"],
    ["Set my workout day start time to 04:30","04:30"],
    ["Start my workout day at four am","04:00"],
    ["my training day starts at midnight","00:00"],
    ["set my workout day to noon","12:00"],
    ["set my workout day to 12 AM","00:00"],
    ["set my workout day to 12 PM","12:00"],
    ["set my workout day to 23:15","23:15"]
  ]) assert.deepEqual(parse(words),{key:"workoutDayStart",value},words);
  for(const words of ["set my workout day to 4","set my workout day to 25:00","set my workout day to 3:60 AM","change my workout day to 3 AM and delete my program"])
    assert.deepEqual(parse(words),{invalid:true},words);
  assert.deepEqual(parse("What time does my workout day start?"),{key:"workoutDayStart",read:true});
  assert.deepEqual(parse("turn off timer chimes"),{key:"sound",value:false});
  assert.deepEqual(parse("turn cardio interval countdown on"),{key:"intervalCountdown",value:true});
  assert.deepEqual(parse("enable record announcements"),{key:"announceRecords",value:true});
  assert.deepEqual(parse("change your voice to gym bro"),{manual:true});
  for(const words of ["disable AI consent","turn on paid subscriptions","change my password","make my workout harder"])
    assert.equal(parse(words),null);
  assert.match(app,/writeCoachSetting\("workoutDayStart",coachSettingValue\("workoutDayStart"\),t.value\)/);
  assert.match(app,/parseCoachSettingRequest\(words\)/);
  assert.match(app,/if\(settingsPending\?\.coachSetting\)/);
});
test("4 AM boundary respects local calendar day and preserves actual timestamp",()=>{
  const t=new Date(2026,11,10,3,59,59),original=+t;
  assert.equal(key(D.workoutDate(t,state("04:00"))),"2026-12-9");
  assert.equal(+t,original);
  assert.equal(key(D.workoutDate(new Date(2026,11,10,4),state("04:00"))),"2026-12-10");
});
test("setting write checks persisted value and never replaces other settings or health data",async()=>{
  const src=fs.readFileSync(require.resolve("../public/db.js"),"utf8");
  let disk={settings:{workoutDayStart:"03:00",aiConsent:false,appearance:"dark"},profile:{limitNotes:"no heavy lifting"},body:[{id:"measurement"}],activeProgramId:"p"};
  let writes=0;
  const request=value=>{const r={result:value};queueMicrotask(()=>r.onsuccess?.());return r;};
  const store={get:key=>{assert.equal(key,"state");return request(structuredClone(disk));},
    put:(value,key)=>{assert.equal(key,"state");writes++;disk=structuredClone(value);return request(key);},
    transaction:{abort(){throw Error("unexpected abort");}}};
  const tx=(table,mode,callback)=>{assert.equal(table,"kv");assert.equal(mode,"readwrite");return callback(store);};
  const fragment=src.slice(src.indexOf("    compareAndPutCoachSetting:"),src.indexOf("    compareAndPutGymProfiles:"));
  const write=new Function("tx","workoutDayStart","return ({"+fragment+"}).compareAndPutCoachSetting;")(tx,D.workoutDayStart);
  assert.equal((await write("workoutDayStart","00:00","04:00")).saved,false);
  assert.equal((await write("workoutDayStart","03:00","25:00")).saved,false);
  assert.equal((await write("aiConsent",false,true)).saved,false);
  assert.equal(writes,0);
  assert.equal((await write("workoutDayStart","03:00","04:00")).saved,true);
  assert.equal(disk.settings.workoutDayStart,"04:00");
  assert.equal(disk.settings.aiConsent,false);assert.equal(disk.settings.appearance,"dark");
  assert.equal(disk.profile.limitNotes,"no heavy lifting");assert.deepEqual(disk.body,[{id:"measurement"}]);
  assert.equal(disk.activeProgramId,"p");
  assert.equal((await write("sound",true,false)).saved,true);
  assert.equal(disk.settings.sound,false);
  assert.equal((await write("sound",true,false)).saved,false);
  assert.equal(writes,2);
});
