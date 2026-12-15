const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const RWGuided = require("../public/guided-coach.js");
const {recurringCueSpec} = require("../coach-voice.js");

async function setReceipt({cached=false,device=false,rest=false,storageFailure=false,offline=false,revoked=false,panelOpen=false}={}) {
  const requests=[],native=[],phone=[],controls=new Map();
  const set={id:"1",t:"n",done:false,w:""}, e={uid:"e1",name:"My private lift name",kind:"strength",sets:[set]};
  const ACTIVE={id:"workout",exercises:[e]}, S={voiceStyle:"calm",voiceEngine:"coral",settings:{
    units:"lb",aiPass:"fixture",aiConsent:true,aiConsentProvider:"openai",deviceRoutineReadback:device}};
  const window={RWGuided,RW_NATIVE:{guidedCoach:true},addEventListener(){},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{getVoices:()=>[{lang:"en-US",localService:true}],speak(u){phone.push(u.text);u.onend();}}};
  const document={hidden:false,addEventListener(){},querySelector:()=>null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
    window,document,navigator:{language:"en-US"},RWGuided,AbortController,AbortSignal,
    setTimeout:(fn,wait)=>setTimeout(fn,wait===4000?0:wait),clearTimeout,
    fetch:async(url,init)=>{
      assert.equal(url,"/api/guided-voice");
      const body=JSON.parse(init.body);requests.push(body);
      if(body.cacheOnly){
        if(!cached||body.text!=="Set logged.")return {ok:false,status:404};
        return {ok:true,blob:async()=>({size:10,type:"audio/mpeg",fixture:"selected-normal-receipt"})};
      }
      return {ok:true,blob:async()=>({size:10,type:"audio/mpeg",fixture:"unexpected-dynamic-receipt"})};
    },
  });
  let restEnd=0,writes=0,online=true;
  const guide=window.RWGuidedSession.install({
    state:()=>({S,ACTIVE,SERVER:{online,ai:true,provider:"openai",guidedCueLookup:true},restEnd}),
    currentSet:()=>({e,si:0}),previousLoad:()=>null,workoutTarget:()=>ACTIVE.id,actionTarget:()=>set.id,setNumber:()=>1,
    sheet:()=>({querySelector(selector){if(!controls.has(selector))controls.set(selector,{checked:selector==="#guideSpoken"});return controls.get(selector);}}),
    closeSheet(){},render(){},saveState(){},toast(){},esc:x=>x,native:m=>native.push(m),
    playWorkoutPrompt:async()=>true,blobToB64:async blob=>blob.fixture,
    dispatchAction:async a=>{
      assert.equal(a.type,"log_set");assert.equal(a.values.r,"6");assert.equal(a.values.w,"135");
      assert.equal(a.setEffort,undefined);writes++;
      if(storageFailure)return {ok:false,reason:"storage"};
      if(rest)restEnd=Date.now()+90000;
      return {ok:true};
    },
  });
  try{
    guide.open();await controls.get("#guideStart").onclick();
    for(let tries=0;tries<50&&!requests.some(r=>r.cacheOnly&&r.text==="The next set or rest timer changed. Check in again.");tries++)
      await new Promise(resolve=>setTimeout(resolve,5));
    const panel=panelOpen?guide.holdConversation():null;
    const submit=text=>panel?panel.command(text,new AbortController().signal,{installedVoicePrivateReadback:true}):guide.submit(text);
    await submit("I did six at 135 pounds");
    if(offline)online=false;
    if(revoked)S.settings.aiConsent=false;
    phone.length=0;native.length=0;
    const before=requests.length;
    const reply=await submit("confirm");
    panel?.();
    return {writes,phone,clips:native.filter(m=>m.type==="guidedCue").map(m=>m.audio),
      preloaded:requests.find(r=>r.cacheOnly&&r.text==="Set logged."),
      postConfirm:requests.slice(before),status:guide.controls(),reply};
  }finally{guide.stop();}
}

test("normal Guided set confirmation uses the selected cache without a new provider request", async()=>{
  const result=await setReceipt({cached:true});
  assert.equal(result.writes,1);
  assert.equal(result.preloaded?.voice,"coral");
  assert.match(result.status,/Set saved\./);
  assert.deepEqual(result.postConfirm,[]);
  assert.deepEqual(result.clips,["selected-normal-receipt"]);
  assert.deepEqual(result.phone,[]);
  assert.equal(recurringCueSpec({text:"Set logged.",voice:"coral",style:"calm"}).voice,"coral");
  assert.equal(recurringCueSpec({text:"Set logged. My private lift name",voice:"coral",style:"calm"}),null);
});

test("a cold selected clip stays text-only; phone speech is an explicit choice and rest still shows", async()=>{
  const cold=await setReceipt({rest:true});
  assert.match(cold.status,/Take 90 seconds/);
  assert.deepEqual(cold.postConfirm,[]);
  assert.deepEqual(cold.clips,[]);
  assert.deepEqual(cold.phone,[]);
  const optedIn=await setReceipt({cached:true,device:true,rest:true});
  assert.match(optedIn.status,/Take 90 seconds/);
  assert.deepEqual(optedIn.postConfirm,[]);
  assert.deepEqual(optedIn.clips,[]);
  assert.deepEqual(optedIn.phone,["Set logged."]);
});

test("a failed write never plays a success receipt", async()=>{
  const failed=await setReceipt({cached:true,storageFailure:true});
  assert.equal(failed.writes,1);
  assert.match(failed.status,/couldn’t be saved/);
  assert.ok(!failed.clips.includes("selected-normal-receipt"));
  assert.ok(!failed.phone.includes("Set logged."));
});

test("the downloaded voice works through a drop but not after AI consent is withdrawn", async()=>{
  const offline=await setReceipt({cached:true,offline:true});
  assert.deepEqual(offline.postConfirm,[]);
  assert.deepEqual(offline.clips,["selected-normal-receipt"]);
  assert.deepEqual(offline.phone,[]);
  const revoked=await setReceipt({cached:true,offline:true,revoked:true});
  assert.deepEqual(revoked.postConfirm,[]);
  assert.deepEqual(revoked.clips,[]);
  assert.deepEqual(revoked.phone,[]);
});

test("a conversation panel cannot synthesize the detailed receipt through its general reply path", async()=>{
  const result=await setReceipt({cached:true,panelOpen:true});
  assert.equal(result.writes,1);
  assert.equal(result.reply.quiet,true);
  assert.match(result.reply.text,/^Set saved\./);
  assert.deepEqual(result.postConfirm,[]);
  assert.deepEqual(result.clips,[]);
});

test("automatic Guided effort ignores unrelated words and leaves the exact prompt for an explicit answer",async()=>{
  const settings=new Map(),listeners=new Map(),native=[],saved=[],incidents=[],requests=[];
  const first={id:"one",done:true,at:Date.now()},next={id:"two",done:false,t:"n"};
  const exercise={uid:"bench",name:"Bench",kind:"strength",sets:[first,next]}, ACTIVE={id:"a",exercises:[exercise]};
  const S={settings:{}};
  const window={
    RWCoachActions:require("../public/coach-actions.js"),RW_NATIVE:{guidedCoach:true},
    addEventListener:(key,cb)=>listeners.set(key,cb),
    SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{getVoices:()=>[{lang:"en-US",localService:true}],speak(u){u.onend();},cancel(){}},
  };
  const document={hidden:false,addEventListener(){},querySelector:()=>null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
    window,document,RWGuided,AbortController,AbortSignal,setTimeout,clearTimeout,navigator:{language:"en-US"},
    fetch:async(url)=>{requests.push(url);throw new Error("No provider route allowed");},
  });
  const guide=window.RWGuidedSession.install({
    state:()=>({S,ACTIVE,SERVER:{online:false},restEnd:Date.now()+60000}),
    currentSet:()=>({e:exercise,si:1}),lastLoggedSet:()=>({exercise,set:first}),setNumber:()=>1,
    sheet:()=>({querySelector(id){if(!settings.has(id))settings.set(id,{checked:["#guideSpoken","#guideEffort","#guideEachSetFeedback"].includes(id)});return settings.get(id);}}),
    native:event=>native.push(event),closeSheet(){},render(){},saveState(){},toast(){},esc:x=>x,
    savePromptAnswer:async(target,text)=>{saved.push([target.set,text]);return {ok:true};},
    noteReportedCoachCutoff:async()=>{incidents.push("voice");return true;},
  });
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const receive=text=>listeners.get("rw-guided-result")({detail:{id:native.findLast(x=>x.type==="guidedListen").id,text}});
  try{
    guide.open();await settings.get("#guideStart").onclick();
    guide.afterSet(first,exercise);await flush();
    receive("I need to buy groceries. Your voice just cut out.");
    await flush();
    assert.match(guide.controls(),/Mic off.*Nothing was saved/);
    assert.equal(native.at(-1).type,"guidedStop");
    assert.deepEqual(saved,[]);
    assert.deepEqual(incidents,[]);
    assert.deepEqual(requests,[]);
    guide.listen(); // This tap, unlike the preceding prompt, explicitly opens free-form dictation.
    receive("My shoe strap came loose and I had to adjust it.");
    await flush();
    assert.deepEqual(saved,[[first,"My shoe strap came loose and I had to adjust it."]]);
    guide.afterSet(first,exercise);await flush();
    receive("Too hard after the sixth rep.");
    assert.deepEqual(saved[1],[first,"Too hard after the sixth rep."]);
    await flush();
    guide.afterSet(first,exercise);await flush();
    receive("Skip.");
    assert.equal(saved.length,2);
    assert.match(guide.controls(),/Feedback skipped/);
    guide.afterSet(first,exercise);await flush();
    receive(["Too hard"]);
    assert.match(guide.controls(),/Mic off.*Nothing was saved/);
    assert.equal(saved.length,2);
    guide.afterSet(first,exercise);await flush();
    receive("I told my kid to stop listening.");
    assert.equal(!!S.settings.coachMicMuted,false);
    guide.afterSet(first,exercise);await flush();
    receive("Mute my microphone.");
    assert.equal(S.settings.coachMicMuted,true);
    assert.equal(saved.length,2);
    assert.deepEqual(incidents,[]);
    assert.deepEqual(requests,[]);
    const panel=guide.holdConversation();
    assert.equal(panel.feedback().key.set,first);
    panel();

  }finally{guide.stop();}
});

function recurringPreloadFixture() {
  let now=1700000000000,held,cacheStatus=404;
  class Clock extends Date { static now(){return now;} }
  const timers=[],requests=[],controls=new Map();
  const set={id:"1",t:"n",done:true,at:now},next={id:"2",t:"n",done:false}, exercise={uid:"a",name:"Bench",kind:"strength",sets:[set,next]};
  const ACTIVE={id:"w",exercises:[exercise]},SERVER={online:true,ai:true,provider:"openai",guidedCueLookup:true};
  const S={voiceStyle:"calm",voiceEngine:"coral",settings:{guideEffort:true,guideSpoken:true,aiConsent:true,aiConsentProvider:"openai"}};
  const window={RWGuided,RW_NATIVE:{guidedCoach:true},addEventListener(){}};
  const document={hidden:false,addEventListener(){},querySelector:()=>null}, navigator={language:"en-US",onLine:true,connection:{saveData:false}};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
    window,document,navigator,RWGuided,AbortController,AbortSignal,Date:Clock,
    setTimeout:(cb,ms)=>{if(ms===4000)timers.push(cb);return timers.length;},clearTimeout(){},
    fetch:async(url,init)=>{
      assert.equal(url,"/api/guided-voice");
      const b=JSON.parse(init.body);requests.push(b);
      if(held?.matches(b)&&!held.waiting)await new Promise(resolve=>{held.waiting=true;held.resolve=resolve;});
      return b.cacheOnly ? {ok:false,status:cacheStatus} : {ok:true,blob:async()=>({size:10,type:"audio/mpeg"})};
    },
  });
  const guide=window.RWGuidedSession.install({
    state:()=>({S,ACTIVE,SERVER,restEnd:now+60000}),
    currentSet:()=>({e:exercise,si:1}),lastLoggedSet:()=>({exercise,set}),setNumber:()=>1,
    sheet:()=>({querySelector(sel){if(!controls.has(sel))controls.set(sel,{checked:["#guideSpoken","#guideEffort","#guideEachSetFeedback"].includes(sel)});return controls.get(sel);}}),
    closeSheet(){},render(){},saveState(){},toast(){},esc:x=>x,native(){},playWorkoutPrompt:async()=>true,
  });
  return {guide,S,SERVER,navigator,document,requests,set,exercise,
    async open(){guide.open();await controls.get("#guideStart").onclick();},
    run(){while(timers.length)timers.shift()();return new Promise(r=>setImmediate(r));},
    advance(ms){now+=ms;},setCacheStatus(code){cacheStatus=code;},hold(matches){held={matches};},release(){held.resolve();held=null;},
  };
}

test("recurring preload dedupes same-selection misses across workout re-entry and retries after expiry",async()=>{
  const h=recurringPreloadFixture();
  try{
    assert.deepEqual(h.requests,[]);
    await h.open();assert.deepEqual(h.requests,[],"no request before the deferred preload");
    await h.run();
    assert.equal(h.requests.length,RWGuided.recurringCues.length);
    assert.ok(h.requests.every(r=>r.cacheOnly&&r.voice==="coral"));
    h.guide.stop();
    await h.open();await h.run();
    assert.equal(h.requests.length,RWGuided.recurringCues.length,"cold 404s should not all repeat on rapid re-entry");
    h.guide.stop();
    h.S.settings.coachIntensity="high";
    await h.open();await h.run();
    assert.equal(h.requests.length,2*RWGuided.recurringCues.length,"a new delivery has its own lookup slots");
    h.guide.stop();
    h.S.settings.coachIntensity="normal";
    h.advance(121000);
    await h.open();await h.run();
    assert.equal(h.requests.length,3*RWGuided.recurringCues.length,"old misses become eligible again");
  }finally{h.guide.stop();}
});

test("overlapping background preload and foreground cue never block playback or duplicate a background lookup",async()=>{
  const h=recurringPreloadFixture();
  const line=RWGuided.recurringCues[0];
  try{
    h.hold(r=>r.cacheOnly&&r.text===line);
    await h.open();await h.run();
    h.guide.stop();
    await h.open();await h.run();
    assert.equal(h.requests.filter(r=>r.cacheOnly&&r.text===line).length,1);
    h.guide.afterSet(h.set,h.exercise);
    await h.run();
    assert.equal(h.requests.filter(r=>!r.cacheOnly&&r.text===line).length,1,"ordinary playback never waits on a cache-only lookup");
    h.release();await h.run();
    h.guide.stop();
    h.advance(121000);
    await h.open();await h.run();
    assert.equal(h.requests.filter(r=>r.cacheOnly&&r.text===line).length,1,"late 404 does not undo a generated positive clip");
  }finally{h.guide.stop();}
});

test("preload yields to an already generating cue and never keeps a transient error as a miss",async()=>{
  const h=recurringPreloadFixture();
  const line=RWGuided.recurringCues[0];
  try{
    h.hold(r=>!r.cacheOnly&&r.text===line);
    h.setCacheStatus(503);
    await h.open();
    h.guide.afterSet(h.set,h.exercise);
    await h.run();
    assert.equal(h.requests.filter(r=>r.text===line).length,1);
    const transient=h.requests.find(r=>r.cacheOnly);
    assert.ok(transient && transient.text!==line);
    h.release();await h.run();
    h.guide.stop();
    h.setCacheStatus(404);
    await h.open();await h.run();
    assert.equal(h.requests.filter(r=>r.cacheOnly&&r.text===transient.text).length,2);
  }finally{h.guide.stop();}
});

test("deferred preload rechecks consent, offline state, and metered-data preference",async()=>{
  const h=recurringPreloadFixture();
  try{
    await h.open();
    h.S.settings.aiConsent=false;await h.run();
    assert.deepEqual(h.requests,[]);
    h.guide.stop();
    h.S.settings.aiConsent=true;
    await h.open();h.navigator.onLine=false;await h.run();
    assert.deepEqual(h.requests,[]);
    h.guide.stop();
    h.navigator.onLine=true;
    await h.open();h.navigator.connection.saveData=true;await h.run();
    assert.deepEqual(h.requests,[]);
    h.guide.stop();
    h.navigator.connection.saveData=false;
    await h.open();await h.run();
    assert.equal(h.requests.length,RWGuided.recurringCues.length);
  }finally{h.guide.stop();}
});

test("trusted timer confirm releases only its matching confirmation capture",()=>{
  const source=readFileSync(require.resolve("../public/guided-session.js"),"utf8");
  const start=source.indexOf("    function confirmFromButton(trusted)");
  const code=source.slice(start,source.indexOf("    return {showPhaseNote:",start));
  assert.ok(start>=0&&code.includes("timerConfirmation"));
  for(const mode of ["exact","other-capture","other-prompt","expired","synthetic"]){
    const pending={command:{type:"pause_rest_timer"},timerReviewVisible:()=>mode!=="expired"};
    const unrelated={type:"effort"}, prompt={type:"confirmation",timerConfirmation:mode==="other-prompt"?{}:pending};
    const session={pending,listening:{prompt:mode==="other-capture"?unrelated:prompt}};
    const calls=[];
    const run=runInNewContext(code+"\nconfirmFromButton",{
      session,prompted:prompt,timerEdit:type=>type==="pause_rest_timer",currentPrompt:value=>value===prompt,
      clearPrompt:()=>calls.push("release"),submit:words=>calls.push(words),
    });
    run(mode!=="synthetic");
    assert.deepEqual(calls,mode==="exact"?["release","confirm"]:mode==="synthetic"?[]:["confirm"],mode);
  }
});
