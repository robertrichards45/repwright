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

test("settings control is prominent and spoken approval requires independent evidence",()=>{
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const source=app.slice(app.indexOf("function parseCoachSettingRequest("),app.indexOf("function coachSettingValue("));
  const approve=new Function(source+";return settingsApproval;")();
  assert.equal(approve("Yes please."),"confirm");assert.equal(approve("cancel"),"cancel");
  assert.equal(approve("yes, change my password too"),null);assert.equal(approve("no, I meant 4 AM"),null);
  const view=app.slice(app.indexOf("VIEWS.settings ="),app.indexOf("VIEWS.settings =")+6000);
  assert.ok(view.indexOf('id="workoutDayStartSetting"')>0);
  assert.ok(view.indexOf('id="workoutDayStartSetting"')<view.indexOf("Units & equipment"));
  assert.match(app,/requestedSetting&&!options\?\.confirm/);
  assert.match(app,/options\.voiceSettingReview!==settingPending\.id/);
  assert.match(app,/settingsApproval\(answer\)/);
  assert.equal(approve("Yes, go ahead."),"confirm");
  assert.equal(approve("No, thanks."),"cancel");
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

test("live settings tool requires a new matching review and independently verified spoken reply",async()=>{
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const start=app.indexOf("      const requestedSetting=parseCoachSettingRequest(words);",app.indexOf("changeTurn:previewOnly"));
  const end=app.indexOf("      if(isExactSidedHistoryLead(words))",start);
  const parser=app.slice(app.indexOf("function parseCoachSettingRequest("),app.indexOf("function coachSettingValue("));
  let pending=null,saves=0,cancels=0,sequence=0;
  const run=new Function("pendingCoachChange","coachVoiceChange","confirmCoachChange","cancelCoachChange",parser+
    "\nreturn async(words,options)=>{"+app.slice(start,end)+";return null;};")(
    ()=>pending,
    async(words)=>{if(words.startsWith("Change"))pending={id:"review"+(++sequence),coachSetting:true,title:"Start each workout day at 4 AM"};return {text:"Should I save that setting?",pending:!!pending};},
    async(id)=>{assert.equal(id,pending.id);pending=null;saves++;return {ok:true,message:"Saved 4 AM."};},
    async(id)=>{assert.equal(id,pending.id);pending=null;cancels++;});
  const staged=await run("Change my workout day to start at 4 AM",{confirm:false});
  assert.equal(staged.voiceSettingReview,"review1");
  assert.equal((await run("When does my workout day start?",{confirm:false})).voiceSettingReview,undefined,"reads cannot arm old reviews");
  assert.equal((await run("yes",{confirm:true})).saved,false,"the model's own yes is not evidence");
  assert.equal((await run("yes",{confirm:true,voiceSettingReview:"wrong",voiceSettingTranscript:"yes"})).saved,false);
  assert.equal((await run("yes",{confirm:true,voiceSettingReview:"review1",voiceSettingTranscript:"yes, change my password too"})).saved,false);
  assert.equal(saves,0);
  assert.equal((await run("yes",{confirm:true,voiceSettingReview:"review1",voiceSettingTranscript:"No, thanks."})).saved,false);
  assert.equal(cancels,1,"actual spoken no wins over the model's yes");
  await run("Change my workout day to start at 4 AM",{confirm:false});
  const result=await run("yes",{confirm:true,voiceSettingReview:"review2",voiceSettingTranscript:"Yes, go ahead."});
  assert.deepEqual(result,{text:"Saved 4 AM.",saved:true});
  assert.equal(saves,1);
  assert.equal(await run("yes",{confirm:true,voiceSettingReview:"review2",voiceSettingTranscript:"yes"}),null);
  assert.equal(saves,1);
});

test("voice setting evidence is limited to the immediately following completed audio item",async()=>{
  const source=fs.readFileSync(require.resolve("../public/live-coach.js"),"utf8");
  const start=source.indexOf("    function settingTranscription("),end=source.indexOf("    async function runChangeTool(",start);
  const sent=[],timers=new Map();let now=1000,seq=0;
  const current={interruption:0,lastInputItem:"request",events:{send:data=>sent.push(JSON.parse(data))}};
  const doc={hidden:false};
  const api=new Function("call","document","Date","setTimeout","clearTimeout",source.slice(start,end)+
    ";return {armVoiceSettingReview,observeVoiceSettingReview,verifiedSettingAnswer,clearVoiceSettingReview};")(
      current,doc,{now:()=>now},(cb)=>{timers.set(++seq,cb);return seq;},id=>timers.delete(id));
  const event=(type,fields={})=>{api.observeVoiceSettingReview(current,{type,...fields});if(type==="input_audio_buffer.speech_started")current.lastInputItem=fields.item_id;};
  const stage=()=>{current.lastInputItem="request";assert.ok(api.armVoiceSettingReview(current,"r1","Confirm 4 AM?","origin"));};
  const prompt=()=>{event("session.updated",{session:{audio:{input:{transcription:{model:"gpt-live-transcribe"}}}}});
    event("response.created",{response:{id:"review-audio"}});
    event("output_audio_buffer.started",{response_id:"review-audio"});
    event("output_audio_buffer.stopped",{response_id:"review-audio"});};
  const speech=(item="reply")=>{event("input_audio_buffer.speech_started",{item_id:item});event("input_audio_buffer.speech_stopped",{item_id:item});event("input_audio_buffer.committed",{item_id:item});};
  stage();assert.equal(await api.verifiedSettingAnswer(current),null,"no spoken answer");
  prompt();speech();event("conversation.item.input_audio_transcription.completed",{item_id:"reply",transcript:"Yes, please."});
  assert.deepEqual(await api.verifiedSettingAnswer(current),{voiceSettingReview:"r1",voiceSettingTranscript:"Yes, please."});
  assert.equal(await api.verifiedSettingAnswer(current),null,"proof is one-use");
  assert.equal(sent.at(-1).session.audio.input.transcription,null,"extra transcription ends after answer");
  stage();prompt();speech();
  const waiting=api.verifiedSettingAnswer(current);
  event("conversation.item.input_audio_transcription.completed",{item_id:"wrong-item",transcript:"yes"});
  event("conversation.item.input_audio_transcription.completed",{item_id:"reply",transcript:"no"});
  assert.deepEqual(await waiting,{voiceSettingReview:"r1",voiceSettingTranscript:"no"},"late transcript is matched to the actual user item");
  stage();prompt();speech();event("conversation.item.input_audio_transcription.completed",{item_id:"reply",transcript:"yes"});
  current.muted=true;assert.equal(await api.verifiedSettingAnswer(current),null,"muting invalidates proof");current.muted=false;api.clearVoiceSettingReview(current);
  stage();prompt();speech();event("conversation.item.input_audio_transcription.completed",{item_id:"reply",transcript:"yes"});
  doc.hidden=true;assert.equal(await api.verifiedSettingAnswer(current),null,"background cannot approve a setting");doc.hidden=false;api.clearVoiceSettingReview(current);
  stage();prompt();speech("request");assert.equal(await api.verifiedSettingAnswer(current),null,"old utterance rejected");
  stage();speech();assert.equal(await api.verifiedSettingAnswer(current),null,"early interruption rejected");
  stage();prompt();speech();event("conversation.item.input_audio_transcription.completed",{item_id:"reply",transcript:"yes"});
  speech("different");assert.equal(await api.verifiedSettingAnswer(current),null,"second turn cannot reuse review");
  stage();prompt();speech();event("conversation.item.input_audio_transcription.completed",{item_id:"reply",transcript:"yes"});
  current.interruption++;assert.equal(await api.verifiedSettingAnswer(current),null,"connection recovery invalidates approval");
  api.clearVoiceSettingReview(current);
  stage();prompt();speech();event("conversation.item.input_audio_transcription.completed",{item_id:"reply",transcript:"yes"});
  now+=46000;assert.equal(await api.verifiedSettingAnswer(current),null,"expired review cannot save");
  api.clearVoiceSettingReview(current);
});
