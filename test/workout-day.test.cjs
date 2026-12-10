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
  const source=app.slice(app.indexOf("function parseCoachPhysicalEdit("),app.indexOf("function coachSettingValue("));
  const parse=new Function("KG",source+";return parseCoachSettingRequest;")(.45359237);
  for(const [words,value] of [
    ["I wanna change my new workout day to begin at 4 AM","04:00"],
    ["I want my new workout day to begin at 3 AM","03:00"],
    ["Can you change when my new workout day starts to 4 AM?","04:00"],
    ["Could you set my workout day to 3 AM?","03:00"],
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

test("settings control is prominent and cloud approval cannot write a setting",()=>{
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const source=app.slice(app.indexOf("function parseCoachPhysicalEdit("),app.indexOf("function coachSettingValue("));
  const approve=new Function(source+";return settingsApproval;")();
  assert.equal(approve("Yes please."),"confirm");assert.equal(approve("cancel"),"cancel");
  assert.equal(approve("yes, change my password too"),null);assert.equal(approve("no, I meant 4 AM"),null);
  const view=app.slice(app.indexOf("VIEWS.settings ="),app.indexOf("VIEWS.settings =")+6000);
  assert.ok(view.indexOf('id="workoutDayStartSetting"')>0);
  assert.ok(view.indexOf('id="workoutDayStartSetting"')<view.indexOf("Units & equipment"));
  assert.match(app,/requestedSetting&&!options\?\.confirm/);
  assert.match(app,/End live voice and confirm the exact setting on the local review/);
});
test("3 AM and 4 AM boundaries work across US Eastern daylight saving transitions",()=>{
  const previous=process.env.TZ;process.env.TZ="America/New_York";
  try{
    for(const [year,month,day] of [[2026,2,8],[2026,10,1]]){
      const previousDay=new Date(year,month,day-1);
      for(const hour of [3,4]){
        const st=state(String(hour).padStart(2,"0")+":00"),at=new Date(year,month,day,hour),before=new Date(+at-1);
        assert.equal(key(D.workoutDate(before,st)),key(previousDay));
        assert.equal(key(D.workoutDate(at,st)),key(at));
        assert.equal(+D.workoutBoundary(previousDay,st,1),+at);
      }
    }
    const early=new Date(2026,10,1,1,15),late=new Date(+early+3600000),st=state("01:30");
    assert.equal(key(D.workoutDate(early,st)),"2026-10-31");
    assert.equal(key(D.workoutDate(late,st)),"2026-11-1");
  }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test("future phase and recurring cardio scopes use the configured training day, not calendar midnight",()=>{
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const st=state("03:00"), trainingDate=now=>D.workoutDate(now,st);
  const addDays=(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n);
  const calendarDay=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/864e5;
  const starts=new Date(2026,11,7), start="2026-12-07";
  const programWeekAt=(d)=>Math.floor((calendarDay(d)-calendarDay(starts))/7)+1;
  const mondayOrder=dow=>(dow+6)%7, request={weekday:4};
  const a=app.indexOf("const earliestDate=now=>{");
  const b=app.indexOf("const now=new Date(), firstWeek=firstFor(now);",a);
  assert.ok(a>=0&&b>a);
  const paired=new Function("trainingDate","addDays","calendarDay","starts","programWeekAt","start","mondayOrder","dow",app.slice(a,b)+";return firstFor;")(trainingDate,addDays,calendarDay,starts,programWeekAt,start,mondayOrder,4);
  const c=app.indexOf("const firstFor=now=>{\n    const day=trainingDate(now);");
  const d=app.indexOf("const now=new Date(),firstWeek=firstFor(now);",c);
  assert.ok(c>=0&&d>c);
  const single=new Function("trainingDate","programWeekAt","start","mondayOrder","request",app.slice(c,d)+";return firstFor;")(trainingDate,programWeekAt,start,mondayOrder,request);
  const e=app.indexOf("const tomorrow=addDays(trainingDate(now),1),firstDate=");
  const f=app.indexOf("const groups=",e);
  assert.ok(e>=0&&f>e);
  const cardio=new Function("trainingDate","addDays","calendarDay","starts","programWeekAt","start","dow","program","now",app.slice(e,f)+";return first;")(trainingDate,addDays,calendarDay,starts,programWeekAt,start,4,{weeksTotal:12},new Date(2026,11,10,2,59));
  assert.equal(paired(new Date(2026,11,10,2,59)),1);
  assert.equal(paired(new Date(2026,11,10,3,0)),2);
  assert.equal(single(new Date(2026,11,10,2,59)),1);
  assert.equal(single(new Date(2026,11,10,3,0)),2);
  assert.equal(cardio,1);
  assert.match(app,/const scheduleGuard=coachCardioScheduleGuard\(now\);\n  const plan=RWCoachActions\.planFuturePhaseTarget/);
});

test("an unrelated save from another tab cannot reset the configured workout-day boundary",async()=>{
  const src=fs.readFileSync(require.resolve("../public/db.js"),"utf8");
  let disk={settings:{workoutDayStart:"04:00",sound:true},profile:{age:42},body:[]};
  const request=value=>{const r={result:value};queueMicrotask(()=>r.onsuccess?.());return r;};
  const store={get:()=>request(structuredClone(disk)),put:value=>{disk=structuredClone(value);return request("state");},transaction:{abort(){throw Error("unexpected abort");}}};
  const tx=(table,mode,callback)=>callback(store);
  const fragment=src.slice(src.indexOf("    putStatePreservingBody:"),src.indexOf("    compareAndPutBody:"));
  const write=new Function("tx","workoutDayStart","return ({"+fragment+"}).putStatePreservingBody;")(tx,D.workoutDayStart);
  const saved=await write({settings:{workoutDayStart:"03:00",sound:false},profile:{age:43},body:[]});
  assert.equal(saved.settings.workoutDayStart,"04:00");
  assert.equal(disk.settings.workoutDayStart,"04:00");
  assert.equal(disk.settings.sound,false);
  assert.equal(disk.profile.age,43);
  disk=undefined;
  const initial=await write({settings:{workoutDayStart:"03:00"},body:[]});
  assert.equal(initial.settings.workoutDayStart,"03:00");
});


test("explicit physical-profile edits accept bounded measurements and require exact field and units",()=>{
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const source=app.slice(app.indexOf("function parseCoachPhysicalEdit("),app.indexOf("function coachSettingValue("));
  const parse=new Function("KG",source+";return parseCoachSettingRequest;")(.45359237);
  assert.deepEqual(parse("Change my age to 42"),{profileField:"age",value:42});
  assert.deepEqual(parse("Coach, set my height to 5 feet 9 inches"),{profileField:"heightIn",value:69});
  assert.deepEqual(parse("Set my body weight to 210 pounds"),{profileField:"weightLb",value:210});
  assert.deepEqual(parse("Can you update my goal weight to 90 kg?"),{profileField:"goalWeightLb",value:198.416});
  assert.deepEqual(parse("Update my body fat percentage to 24 percent"),{profileField:"bodyFatPct",value:24});
  for(const [q,k] of [["set my age to 17","age"],["set my height to 5 feet 12 inches","heightIn"],["set my weight to 210","weightLb"],["set my body fat to 99%","bodyFatPct"],["change my age to 42 and delete my workout","age"]])
    assert.deepEqual(parse(q),{profileField:k,invalid:true},q);
  for(const q of ["change my bench weight to 200 pounds","I did 10 reps at 210 pounds","what is my age","change my password"])
    assert.equal(parse(q),null,q);
  assert.match(app,/if\(request.profileField\)return coachPhysicalEditTurn\(q,request\)/);
  assert.match(app,/coachSetting:true\},\s*async\(\)=>\{/);
  assert.match(app,/stored\?\.profile\?\.\[key\]!==value/);
});
test("Coach physical profile field writer is atomic and preserves other records",async()=>{
  const src=fs.readFileSync(require.resolve("../public/db.js"),"utf8");
  let disk={profile:{age:41,weightLb:210,limitNotes:"no heavy lifting",profileUpdatedAt:7},settings:{workoutDayStart:"04:00",aiConsent:false},body:[{id:"measurement"}],activeProgramId:"p"};
  let writes=0;
  const request=value=>{const r={result:value};queueMicrotask(()=>r.onsuccess?.());return r;};
  const store={get:()=>request(structuredClone(disk)),put:(value,key)=>{assert.equal(key,"state");writes++;disk=structuredClone(value);return request(key);},transaction:{abort(){throw Error("unexpected abort");}}};
  const tx=(table,mode,callback)=>{assert.equal(table,"kv");assert.equal(mode,"readwrite");return callback(store);};
  const fragment=src.slice(src.indexOf("    compareAndPutCoachProfileField:"),src.indexOf("    compareAndPutGymProfiles:"));
  const write=new Function("tx","return ({"+fragment+"}).compareAndPutCoachProfileField;")(tx);
  assert.equal((await write("age",40,42)).saved,false);
  assert.equal((await write("age",41,42.5)).saved,false);
  assert.equal((await write("password",null,42)).saved,false);
  assert.equal(writes,0);
  assert.equal((await write("age",41,42)).saved,true);
  assert.equal(disk.profile.age,42);
  assert.equal(disk.profile.weightLb,210);
  assert.equal(disk.profile.limitNotes,"no heavy lifting");
  assert.equal(disk.settings.workoutDayStart,"04:00");
  assert.equal(disk.settings.aiConsent,false);
  assert.deepEqual(disk.body,[{id:"measurement"}]);
  assert.equal(disk.activeProgramId,"p");
  assert.equal((await write("age",41,43)).saved,false);
  assert.equal(writes,1);
});

test("stale ordinary state writes cannot erase newer Coach profile edits",async()=>{
  const src=fs.readFileSync(require.resolve("../public/db.js"),"utf8");
  let disk={profile:{age:42,weightLb:210,profileUpdatedAt:200},settings:{workoutDayStart:"04:00",sound:true},body:[{id:"measurement"}]};
  let writes=0;
  const request=value=>{const r={result:value};queueMicrotask(()=>r.onsuccess?.());return r;};
  const store={get:()=>request(structuredClone(disk)),put:(value,key)=>{assert.equal(key,"state");writes++;disk=structuredClone(value);return request(key);},transaction:{abort(){throw Error("unexpected abort");}}};
  const tx=(table,mode,callback)=>callback(store);
  const fragment=src.slice(src.indexOf("    putStatePreservingBody:"),src.indexOf("    compareAndPutBody:"));
  const write=new Function("tx","workoutDayStart","return ({"+fragment+"}).putStatePreservingBody;")(tx,D.workoutDayStart);
  await write({profile:{age:41,weightLb:200,profileUpdatedAt:100},settings:{workoutDayStart:"00:00",sound:false},body:[]});
  assert.equal(disk.profile.age,42);
  assert.equal(disk.profile.weightLb,210);
  assert.equal(disk.settings.workoutDayStart,"04:00");
  assert.equal(disk.settings.sound,false);
  await assert.rejects(write({...disk,profile:{...disk.profile,age:43}},{expectedProfileVersion:100}),/profile changed/);
  assert.equal(writes,1);
  const result=await write({...disk,profile:{...disk.profile,age:43}},{expectedProfileVersion:200});
  assert.equal(result.profile.age,43);
  assert.ok(result.profile.profileUpdatedAt>200);
  assert.equal(writes,2);
});
