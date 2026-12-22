const test=require("node:test"),assert=require("node:assert/strict");
const U=require("../public/app-update");
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),m};};
const safe={activeWorkout:false,sheetOpen:false,coachBusy:false,voiceCapture:false,speaking:false,mediaPlaying:false,foodDraft:false,unsavedInput:false,cameraOpen:false};
const A="aaaaaaaaaaaaaaaa",B="bbbbbbbbbbbbbbbb";

test("checks on open always, foreground at most once a minute, periodic every 30 minutes",()=>{
  assert.equal(U.shouldCheck("open",Date.now(),Date.now()),true);
  assert.equal(U.shouldCheck("foreground",1000,1000+59e3),false);
  assert.equal(U.shouldCheck("foreground",1000,1000+60e3),true);
  assert.equal(U.shouldCheck("periodic",1000,1000+29*60e3),false);
  assert.equal(U.shouldCheck("periodic",1000,1000+30*60e3),true);
});
test("every protected activity blocks activation, and nothing else does",()=>{
  assert.equal(U.blockedBy(safe),null);
  for(const k of Object.keys(safe))assert.ok(U.blockedBy({...safe,[k]:true}),k);
  assert.equal(U.blockedBy({...safe,activeWorkout:true,sheetOpen:true}),"workout");
  assert.equal(U.blockedBy(null),"unknown");
});
test("moment: never in the first seconds, at once when hidden or just foregrounded, otherwise after a quiet stretch",()=>{
  assert.equal(U.moment({visible:false,justForegrounded:false,idleMs:0,sinceBootMs:2000}),false);
  assert.equal(U.moment({visible:false,justForegrounded:false,idleMs:0,sinceBootMs:9000}),true);
  assert.equal(U.moment({visible:true,justForegrounded:true,idleMs:0,sinceBootMs:9000}),true);
  assert.equal(U.moment({visible:true,justForegrounded:false,idleMs:10e3,sinceBootMs:9e5}),false);
  assert.equal(U.moment({visible:true,justForegrounded:false,idleMs:46e3,sinceBootMs:9e5}),true);
});
test("loop guard: two attempts per build, spaced, then six hours of rest",()=>{
  const t=1e12;
  assert.deepEqual(U.attemptAllowed(null,A,t),{ok:true});
  let r=U.nextRecord(null,A,t);assert.deepEqual(r,{target:A,attempts:1,at:t});
  assert.equal(U.attemptAllowed(r,A,t+60e3).ok,false);
  assert.equal(U.attemptAllowed(r,A,t+3*60e3).ok,true);
  r=U.nextRecord(r,A,t+3*60e3);assert.equal(r.attempts,2);
  assert.equal(U.attemptAllowed(r,A,t+3600e3).reason,"gave-up");
  const later=U.attemptAllowed(r,A,t+7*3600e3);assert.equal(later.ok,true);assert.equal(later.reset,true);
  assert.equal(U.nextRecord(r,A,t+7*3600e3,true).attempts,1);
  assert.equal(U.attemptAllowed(r,B,t).ok,true,"a newer build is a fresh start");
});
test("iPhone app versions compare numerically; unknown or malformed never asks for an update",()=>{
  assert.equal(U.nativeBehind("1.5.1","1.6"),true);
  assert.equal(U.nativeBehind("1.10.0","1.9.9"),false);
  assert.equal(U.nativeBehind("1.6","1.6.0"),false);
  assert.equal(U.nativeBehind(null,"1.6"),false);
  assert.equal(U.nativeBehind("1.5",null),false);
  assert.equal(U.nativeBehind("beta","1.6"),false);
});

function harness({probes=safe,visible=true,health={web:A},fetchOk=true}={}){
  let now=1e12;const calls={reload:0,fetch:[]},local=memory(),session=memory(),events=[];
  const state={probes,visible,health};
  const c=U.create({now:()=>now,localStorage:local,sessionStorage:session,log:(n,x)=>events.push([n,x]),
    fetchHealth:async()=>state.health,fetch:async(url)=>{calls.fetch.push(url);return {ok:fetchOk};},
    registration:async()=>null,online:()=>true,visible:()=>state.visible,probes:()=>state.probes,
    hash:()=>"#fuel",scrollY:()=>120,reload:()=>{calls.reload++;},nativeVersion:()=>null});
  return {c,calls,local,session,events,state,advance:ms=>{now+=ms;},get now(){return now;}};
}

test("a new web build activates by itself at a safe moment and records the attempt",async()=>{
  const h=harness();
  await h.c.check("open");assert.equal(h.c.state().baseline,A);
  h.state.health={web:B};h.advance(10*60e3);
  await h.c.check("foreground");assert.equal(h.c.state().target,B);
  h.c.noteInput();
  assert.equal(await h.c.apply("foreground"),false,"the foreground moment has passed without a fresh return");
  h.c.foreground();await new Promise(r=>setTimeout(r,5));
  assert.equal(h.calls.reload,1);
  assert.deepEqual(JSON.parse(h.local.getItem(U.keys.RECORD)).target,B);
  assert.deepEqual(JSON.parse(h.session.getItem(U.keys.SCROLL)),{hash:"#fuel",y:120});
  assert.ok(h.calls.fetch.includes("app.js"),"the new app files are fetched before reloading");
  h.c.stop();
});
test("an update waits through a workout, then applies once the workout is over",async()=>{
  const h=harness({probes:{...safe,activeWorkout:true}});
  await h.c.check("open");h.state.health={web:B};h.advance(31*60e3);await h.c.check("periodic");
  h.state.visible=false;
  assert.equal(await h.c.apply("hidden"),false);assert.equal(h.calls.reload,0);
  assert.ok(h.events.some(([n,x])=>n==="update.waiting"&&x.blocker==="workout"));
  h.state.probes=safe;
  assert.equal(await h.c.apply("hidden"),true);assert.equal(h.calls.reload,1);
  h.c.stop();
});
test("a server that no longer serves the app is not reloaded into",async()=>{
  const h=harness({fetchOk:false});
  await h.c.check("open");h.state.health={web:B};h.advance(31*60e3);await h.c.check("periodic");assert.equal(h.c.state().target,B);h.state.visible=false;
  assert.equal(await h.c.apply("hidden"),false);assert.equal(h.calls.reload,0);
  h.c.stop();
});
test("after the reload, reaching the target clears the record; missing it keeps the record counting",()=>{
  const h=harness({health:{web:B}});
  h.local.setItem(U.keys.RECORD,JSON.stringify({target:B,attempts:1,at:h.now-1000}));
  h.c.noteHealth({web:B});assert.equal(h.local.getItem(U.keys.RECORD),null);
  const g=harness();g.local.setItem(U.keys.RECORD,JSON.stringify({target:B,attempts:2,at:g.now-1000}));
  g.c.noteHealth({web:A});assert.ok(g.local.getItem(U.keys.RECORD));
  assert.ok(g.events.some(([n])=>n==="update.not-applied"));
  h.c.stop();g.c.stop();
});
test("consumeReload reports a recent automatic reload and the saved place once",()=>{
  const s=memory();s.setItem(U.keys.RELOADED,JSON.stringify(Date.now()));s.setItem(U.keys.SCROLL,JSON.stringify({hash:"#fuel",y:300}));
  assert.deepEqual(U.consumeReload(s),{recent:true,scroll:{hash:"#fuel",y:300}});
  assert.equal(U.consumeReload(s).scroll,null);
});
test("invalid fingerprints are ignored",()=>{
  const h=harness();h.c.noteHealth({web:"<script>"});assert.equal(h.c.state().baseline,null);h.c.stop();
});
test("stale cached page currentBuild detects server update immediately on first health check",async()=>{
  const local=memory(),session=memory();
  const c=U.create({now:()=>1e12,localStorage:local,sessionStorage:session,
    currentBuild:()=>A,
    fetchHealth:async()=>({web:B}),fetch:async()=>({ok:true}),
    registration:async()=>null,online:()=>true,visible:()=>true,probes:()=>safe,
    hash:()=>"#today",scrollY:()=>0,reload:()=>{}});
  await c.check("open");
  assert.equal(c.state().baseline,A);
  assert.equal(c.state().target,B);
  c.stop();
});
test("the current document fingerprint settles only a matching reload attempt",()=>{
  for(const loaded of [A,B]){
    const local=memory(), session=memory(), events=[];
    const pending=JSON.stringify({target:B,attempts:1,at:1e12-1000});
    local.setItem(U.keys.RECORD,pending);
    const c=U.create({now:()=>1e12,localStorage:local,sessionStorage:session,currentBuild:()=>loaded,log:n=>events.push(n)});
    assert.equal(local.getItem(U.keys.RECORD),loaded===B?null:pending);
    assert.deepEqual(events,[loaded===B?"update.applied":"update.not-applied"]);
    c.stop();
  }
});
