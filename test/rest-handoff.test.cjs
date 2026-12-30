"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {readFileSync}=require("node:fs"), vm=require("node:vm");
const {createAudioSessionCoordinator,restBrief}=require("../public/coach-audio-session");
const make=(reps=8,rpe=7)=>({kind:"strength",name:"Bench",exId:"bench",uid:"b",target:{reps:"8"},sets:[
  {id:"1",t:"n",done:true,at:1,w:"135",u:"lb",r:"8"},
  {id:"2",t:"n",done:true,at:2,w:"135",u:"lb",r:String(reps),rpe},
  {id:"3",t:"n",done:false,w:"135",u:"lb",r:"8"}
]});
function brief(e,opts={}){return restBrief({next:{e,si:2},previous:e.sets[1],exercise:e,...opts});}
test("the next set and coaching come from the exact row and comparable work, with no changes to the log",()=>{
  const e=make(6), before=JSON.stringify(e);
  const line=brief(e);
  assert.match(line,/135 pounds/);assert.match(line,/8 reps/);assert.match(line,/2 reps/);assert.match(line,/minute/);
  assert.equal(JSON.stringify(e),before);
  e.sets[1].u="kg";assert.doesNotMatch(brief(e),/2 reps/);
  e.sets[2].w="";assert.doesNotMatch(brief(e),/135/);
  e.sets[2].w="25";e.sets[2].u="kg";e.loadBasis="each";
  assert.match(brief(e),/25 kilograms per hand/);
});
test("effort, quiet, rhythm and pain take precedence over generic encouragement",()=>{
  const e=make(8,6);
  assert.match(brief(e),/smallest|one rep/i);
  e.sets[1].rpe=10;assert.match(brief(e),/rest|minute/i);
  assert.equal(brief(e,{quiet:true}),"Rest is over.");
  e.sets[1].feedback={effort:"pain"};assert.doesNotMatch(brief(e),/135|8 reps/);assert.match(brief(e),/stop/i);
  delete e.sets[1].feedback;e.sets[1].rpe=7;
  assert.doesNotMatch(brief(e),/smallest|minute|great|nice/i);
  assert.doesNotMatch(brief(e,{overCap:true}),/135/);
  e.sets[2].u="";assert.doesNotMatch(brief(e),/135/);
});
const app=readFileSync(require.resolve("../public/app.js"),"utf8");
function rig(options={}){
  const e=make(6), workout={id:"w",exercises:[e]}, events=[],spoke=[],log=[],banner={};
  const shared=createAudioSessionCoordinator({dictatingTimeoutMs:0,speakingTimeoutMs:0});
  const window={RW_NATIVE:{platform:"ios",audioOwner:true,foregroundRest:options.modern!==false},
    RWNativeAudio:{active:true,speak:text=>new Promise(done=>spoke.push({text,done}))},
    RWCoachAudioSession:{shared,restBrief}};
  const source=app.slice(app.indexOf("function restCompletionText("),app.indexOf("function restBelongsToSet("));
  const api=vm.runInNewContext(source+';({expire:()=>restDone(true,true),clear:()=>restCompletion=null})',{
    window,ACTIVE:workout,restEnd:0,restCompletion:null,restVoiceAt:options.scheduled?Date.now():0,S:{settings:{restVoice:true}},
    $:()=>banner,document:{hidden:false},NATIVE:()=>true,guide:{enabled:()=>false},
    guidedNextOpenSet:()=>({e,si:2}),pausedLiftingRestMs:()=>false,diagRecord:(...d)=>log.push(d),
    invalidateRestCompletion(){},AbortController,timerSignal:async()=>{events.push("beep");return "started"},
    setTimeout:options.timer||setTimeout,clearTimeout,Date,RWGuided:{equipmentLoadLimit:()=>null},nativeGuidedCaptureId:null
  });
  return {window,api,events,spoke,banner,shared,log};
}
test("ten foreground rests without notifications speak once each. No beep or success before playback",async()=>{
  const r=rig();
  for(let i=0;i<10;i++){
    r.api.expire();
    assert.equal(r.spoke.length,i+1);
    assert.doesNotMatch(r.banner.textContent,/Coach told you/);
    r.spoke[i].done(i!==3);
    await new Promise(setImmediate);
    assert.match(r.banner.textContent,i===3?/couldn.t play/i:/Coach told you/);
    assert.equal(r.shared.snapshot().musicDucked,false);
  }
  assert.deepEqual(r.events,[]);assert.doesNotMatch(JSON.stringify(r.log),/Bench|135|reps|Rest is over/);
});
test("a rest cannot preempt a call or a microphone and a late reply cannot overwrite a replacement",async()=>{
  const r=rig();
  r.shared.handleInterruption("phone_call");r.api.expire();
  assert.equal(r.spoke.length,0);assert.match(r.banner.textContent,/Rest is over/);
  r.shared.recover();r.api.expire();assert.equal(r.spoke.length,1);
  r.api.clear();r.spoke[0].done(true);await new Promise(setImmediate);
  assert.doesNotMatch(r.banner.textContent,/Coach told you/);
  assert.equal(r.shared.snapshot().musicDucked,false);
  r.shared.acquire("dictation","dictating");r.api.expire();assert.equal(r.spoke.length,1);
});
test("a timed out or superseded alert never reports success or stops a newer speaker",async()=>{
  for (const replace of [false,true]) {
    let timeout,stops=0;
    const r=rig({timer:fn=>{timeout=fn;}});
    r.window.RWNativeAudio.stop=()=>{stops++};
    r.api.expire();
    if(replace)r.shared.acquire("other","dictating");
    timeout();
    r.spoke[0].done(true);
    await new Promise(setImmediate);
    assert.match(r.banner.textContent,/couldn.t play/i);
    assert.equal(stops,replace?0:1);
    assert.equal(r.shared.snapshot().owner,replace?"other":null);
    assert.equal(r.log.length,2);
    assert.equal(typeof r.log[1][1].ms,"number");
  }
});
test("older audio bridges announce a missing notification, never layer an alert or claim scheduling proves playback",()=>{
  const r=rig({modern:false,scheduled:false});
  r.api.expire();assert.equal(r.spoke.length,1);assert.deepEqual(r.events,[]);
  r.spoke[0].done(true);
  const scheduled=rig({modern:false,scheduled:true});
  scheduled.api.expire();assert.equal(scheduled.spoke.length,0);assert.match(scheduled.banner.textContent,/scheduled/i);
});
test("live listening does not duck before speech or increase a quiet track",()=>{
  let volume=0.08;
  const s=createAudioSessionCoordinator({musicAdapter:{duck:g=>volume=g,getVolume:()=>volume,setVolume:v=>volume=v}});
  s.acquire("live_voice","live_voice",{duck:false});assert.equal(s.snapshot().musicDucked,false);
  s.beginSpeaking("live_voice");assert.ok(volume<=0.08);
  s.endSpeaking("live_voice");assert.equal(volume,0.08);
});
test("a routine native clip waits for playback and cannot silence another speaker",async()=>{
  const src=readFileSync(require.resolve("../public/guided-session.js"),"utf8");
  const section=src.slice(src.indexOf("async function say("),src.indexOf("function restPhoneReadbackEnabled("));
  const audio=createAudioSessionCoordinator(), events=[],native=m=>events.push(m.type);
  let complete;
  const window={RWCoachAudioSession:{shared:audio},RWNativeAudio:{active:true,clip:()=>new Promise(resolve=>{events.push("clip");complete=resolve;})}};
  const say=vm.runInNewContext(section+";say",{window,available:()=>true,session:{spoken:true},status:()=>{},document:{hidden:false},
    audioReady:()=>true,state:()=>({S:{settings:{}}}),routeEpoch:0,silence:()=>{},request:null,AbortController,AbortSignal,
    voiceBlob:async()=>({}),canListen:()=>true,blobToB64:async()=>"",native,finishedRoutineSay:null,nativeRoutineCueUntil:0});
  audio.acquire("dictation","dictating");await say("First");assert.deepEqual(events,[]);
  audio.release("dictation");
  const p=say("Second");await new Promise(setImmediate);
  assert.equal(audio.snapshot().owner,"guided_cue");assert.deepEqual(events,["clip"]);
  complete(true);await p;assert.equal(audio.snapshot().owner,null);assert.equal(audio.snapshot().musicDucked,false);
});
test("an established rhythm drops repeated coaching and keeps only the next target",()=>{
  const e=make(8,6);
  e.sets[0].rpe=6;
  assert.doesNotMatch(brief(e),/smallest|minute/);
  assert.match(brief(e),/135 pounds for 8 reps/);
  e.sets[0].rpe=9;e.sets[1].rpe=9;
  assert.doesNotMatch(brief(e),/hard set|minute/);
  assert.match(brief(e),/135 pounds/);
  e.sets[1].r="6";assert.match(brief(e),/dropped 2/);
  e.sets[1].feedback={effort:"pain"};assert.match(brief(e),/stop/i);
});
test("minimal encouragement retains the load without extra commentary or unsupported increases",()=>{
  const e=make(8,6);
  assert.doesNotMatch(brief(e,{minimal:true}),/smallest/);
  assert.match(brief(e,{minimal:true}),/135 pounds/);
  e.sets[2].r="7";assert.doesNotMatch(brief(e),/smallest/);
});
