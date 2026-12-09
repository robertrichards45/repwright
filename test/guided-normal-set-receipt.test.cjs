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
  assert.match(result.status,/Logged/);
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
  assert.match(result.reply.text,/Logged/);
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
    speechSynthesis:{speak(u){u.onend();},cancel(){}},
  };
  const document={hidden:false,addEventListener(){},querySelector:()=>null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
    window,document,RWGuided,AbortController,AbortSignal,setTimeout,clearTimeout,navigator:{language:"en-US"},
    fetch:async(url)=>{requests.push(url);throw new Error("No provider route allowed");},
  });
  const guide=window.RWGuidedSession.install({
    state:()=>({S,ACTIVE,SERVER:{online:false},restEnd:Date.now()+60000}),
    currentSet:()=>({e:exercise,si:1}),lastLoggedSet:()=>({exercise,set:first}),setNumber:()=>1,
    sheet:()=>({querySelector(id){if(!settings.has(id))settings.set(id,{checked:["#guideSpoken","#guideEffort"].includes(id)});return settings.get(id);}}),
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
