// BR3-26: a live voice call must hang up (mic released, peer and data channel closed, no timers left)
// on every way of leaving it, so an unattended call can't keep billing.
const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");

const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";
const source = readFileSync(require.resolve("../public/live-coach.js"), "utf8");

function harness({feedback = null, native = () => {}, setCapture = null} = {}) {
  const nodes = new Map(), winListeners = new Map(), docListeners = new Map(), timers = new Map();
  let time = 0, nextTimer = 0, sheetClosed = 0, disposed = 0, audioReleased = 0, disposal;
  const schedule = (callback, delay) => { const id = ++nextTimer; timers.set(id, {callback, deadline:time + delay}); return id; };
  const advance = ms => {
    const until = time + ms;
    for (let next; (next = [...timers].sort((a, b) => a[1].deadline - b[1].deadline)[0]) && next[1].deadline <= until;) {
      timers.delete(next[0]); time = next[1].deadline; next[1].callback();
    }
    time = until;
  };
  const track = {enabled:true, stop() { this.stopped = true; }};
  const stream = {getAudioTracks:() => [track], getTracks:() => [track]};
  const channel = {messages:[],send(raw) {this.messages.push(JSON.parse(raw));}, close() { this.closed = true; }};
  const peer = {};
  class Peer {
    constructor(){peer.connection=this;}
    createDataChannel() { return channel; }
    addTrack() {}
    async createOffer() { return {sdp:offer}; }
    async setLocalDescription(local) { this.localDescription = local; }
    async setRemoteDescription() { channel.onopen(); }
    close() { peer.closed = true; }
  }
  const dialog = {isConnected:true, querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {value:"marin", loads:0,pause() {},async play() {},load(){this.loads++;},setAttribute() {}});
    return nodes.get(selector);
  }};
  const document = {body:{}, hidden:false,
    addEventListener:(e, h) => docListeners.set(e, h), removeEventListener:e => docListeners.delete(e)};
  const window = {RTCPeerConnection:Peer,
    addEventListener:(e, h) => winListeners.set(e, h), removeEventListener:e => winListeners.delete(e)};
  runInNewContext(source, {
    window, document, RTCPeerConnection:Peer, AbortController, setTimeout:schedule, clearTimeout:id => timers.delete(id),
    Date:class extends Date { static now() { return time; } },
    MutationObserver:class { observe() {} disconnect() {} },
    navigator:{mediaDevices:{getUserMedia:async () => stream}},
    fetch:async () => new Response(answer),
  });
  window.RWLiveCoach.open({feedback, native, setCapture, onDeviceCheckIn:!!feedback, sheet:() => dialog, passcode:"p", voice:"cedar", context:() => "",
    closeSheet:() => { sheetClosed++; dialog.isConnected = false; }, onDispose:options => { disposed++; disposal = options; },onAudioReleased:()=>{audioReleased++;} });
  const start = () => nodes.get("#liveCoachStart").onclick();
  const hungUp = () => track.stopped === true && peer.closed === true && channel.closed === true && timers.size === 0;
  return {nodes, winListeners, docListeners, advance, track, start, hungUp, channel,peer,
    setHidden:value=>{document.hidden=value;docListeners.get("visibilitychange")?.();},
    get audioReleased() {return audioReleased;},
    get disposal() { return disposal; }, get sheetClosed() { return sheetClosed; }, get disposed() { return disposed; }};
}

test("navigating away mid-call hangs up and stops listening for page events", async () => {
  const h = harness();
  await h.start();
  assert.equal(h.hungUp(), false, "call is live");
  h.winListeners.get("hashchange")();
  assert.ok(h.hungUp(), "mic, peer, channel and timers all released");
  assert.equal(h.sheetClosed, 1);
  assert.equal(h.disposed, 1);
  assert.equal(h.disposal?.quietHandoff,true);
  assert.equal(h.winListeners.size, 0, "no hashchange/pagehide listeners left behind");
  assert.equal(h.docListeners.size, 0, "no visibilitychange listener left behind");
});

test("closing or unloading the page mid-call hangs up", async () => {
  const h = harness();
  await h.start();
  h.winListeners.get("pagehide")();
  assert.ok(h.hungUp());
  assert.equal(h.disposed, 1);
});

test("a muted mic does not keep the call open: it ends after the idle minute", async () => {
  const h = harness();
  await h.start();
  h.nodes.get("#liveCoachMute").onclick();
  assert.equal(h.track.enabled, false);
  h.advance(59000);
  assert.equal(h.hungUp(), false);
  h.advance(1000);
  assert.ok(h.hungUp());
  assert.match(h.nodes.get("#liveCoachStatus").textContent, /minute without conversation/);
});

const liveEvent = (h,type) => h.channel.onmessage({data:JSON.stringify({type})});
const speechStarts = h => liveEvent(h,"input_audio_buffer.speech_started");
const speechStops = h => liveEvent(h,"input_audio_buffer.speech_stopped");
const coachStarts = h => liveEvent(h,"output_audio_buffer.started");
const coachStops = h => liveEvent(h,"output_audio_buffer.stopped");

test("unanswered VAD bursts do not refresh the idle deadline or repeat its grace", async () => {
  const h = harness();
  await h.start();
  // VAD reports only probable speech; these bursts have no Coach output.
  for (let n=0;n<2;n++) { h.advance(20000); speechStarts(h); speechStops(h); }
  h.advance(19000); speechStarts(h);
  h.advance(1000);
  assert.equal(h.hungUp(),false,"one short grace protects speech in progress");
  h.advance(10000); speechStops(h); speechStarts(h);
  h.advance(1999);
  assert.equal(h.hungUp(),false);
  h.advance(1);
  assert.ok(h.hungUp(),"raw VAD cannot extend the first grace");
  assert.match(h.nodes.get("#liveCoachStatus").textContent,/minute without conversation/);
});

test("recent completed user speech gets brief response grace and Coach output renews idle", async () => {
  const h = harness();
  await h.start();
  h.advance(51000); speechStarts(h);
  h.advance(7000); speechStops(h);
  h.advance(10000);
  assert.equal(h.hungUp(),false);
  coachStarts(h);
  h.advance(8000); coachStops(h);
  h.advance(59000);
  assert.equal(h.hungUp(),false);
  h.advance(1000);
  assert.ok(h.hungUp());
});

test("muted, orphaned or stale VAD cannot create input grace", async () => {
  const h = harness();
  await h.start();
  h.advance(55000); speechStarts(h);
  h.nodes.get("#liveCoachMute").onclick();
  h.advance(3000); speechStarts(h); speechStops(h);
  h.nodes.get("#liveCoachMute").onclick();
  speechStops(h);
  h.advance(2000);
  assert.ok(h.hungUp(),"muting cleared prior input and an orphaned stop cannot create it");
});

test("a delivered local tool result renews idle, but a replay or unknown invocation does not", async () => {
  const h = harness({setCapture:{latest:async () => ({text:"A confirmed set is available."})}});
  const tool = (name,id) => h.channel.onmessage({data:JSON.stringify({
    type:"response.function_call_arguments.done", name, call_id:id, arguments:"{}"
  })});
  await h.start();
  h.advance(50000);
  tool("beyondrep_latest_set","valid");
  await new Promise(setImmediate);
  assert.equal(h.channel.messages[0]?.item?.type,"function_call_output");
  h.advance(59000);
  assert.equal(h.hungUp(),false);
  tool("beyondrep_latest_set","valid");
  tool("unknown","new");
  await new Promise(setImmediate);
  h.advance(1000);
  assert.ok(h.hungUp());
});

test("a stalled output starts one grace without renewing on duplicate start markers", async () => {
  const h = harness();
  await h.start();
  coachStarts(h);
  h.advance(60000);
  assert.equal(h.hungUp(),false);
  h.advance(11999); coachStarts(h);
  h.advance(1);
  assert.ok(h.hungUp());
});

test("even continuously productive voice cannot exceed the twelve-minute hard cap", async () => {
  const h = harness();
  await h.start();
  for (let n=0;n<35;n++) {
    h.advance(19000); coachStarts(h);
    h.advance(1000); coachStops(h);
    assert.equal(h.hungUp(),false);
  }
  h.advance(19000); coachStarts(h);
  h.advance(1000);
  assert.ok(h.hungUp());
  assert.match(h.nodes.get("#liveCoachStatus").textContent,/conversation limit/);
});

test("ending a call resets its own remote playback and notifies idle audio cleanup once",async()=>{
  const h=harness();
  await h.start();
  const audio=h.nodes.get("#liveCoachAudio"),remote={};
  h.peer.connection.ontrack({track:{},streams:[remote]});
  assert.equal(audio.srcObject,remote);
  h.nodes.get("#liveCoachEnd").onclick();
  assert.ok(h.hungUp());
  assert.equal(audio.srcObject,null);
  assert.equal(audio.loads,1);
  assert.equal(h.audioReleased,1);
  h.winListeners.get("pagehide")();
  assert.equal(audio.loads,1);
  assert.equal(h.audioReleased,1);
});

test("ending live voice leaves a waiting workout check-in accessible but does not restart audio", async () => {
  let current, update, reads = 0;
  const messages = [];
  const h = harness({feedback:{
    get:() => current, observe:listener => { update = listener; },
    speak:async () => { reads++; return true; }
  }, native:message => messages.push(message.type)});
  await h.start();
  current = {key:"set-1", name:"Row", question:"How did that set feel?", handsFree:true};
  update();
  assert.equal(h.nodes.get("#liveCoachFeedbackHold").hidden,false);
  assert.equal(h.nodes.get("#liveCoachFeedback").hidden,false);
  assert.equal(h.nodes.get("#liveCoachFeedbackSpeak").hidden,true,"don't start a second microphone");
  h.nodes.get("#liveCoachEnd").onclick();
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(h.hungUp());
  assert.equal(h.nodes.get("#liveCoachFeedback").hidden,false);
  assert.equal(reads,0,"ending the call must not start a spoken check-in");
  assert.deepEqual(messages,[]);
  h.nodes.get("#liveCoachFeedbackSpeak").onclick();
  assert.deepEqual(messages,["guidedListen"],"the user can still explicitly answer by voice");
  h.winListeners.get("hashchange")();
  assert.deepEqual(messages,["guidedListen","guidedStop"]);
  assert.equal(h.disposal?.quietHandoff,true,"closing after hangup must also keep the workout quiet");
});

test("a later workout check-in can still read hands-free after a conversation ends", async () => {
  let current, update;
  const reads = [];
  const h = harness({feedback:{
    get:() => current, observe:listener => { update = listener; },
    speak:async key => { reads.push(key); return false; }
  }});
  await h.start();
  current = {key:"set-1", question:"How did it feel?", handsFree:true};
  update();
  h.nodes.get("#liveCoachEnd").onclick();
  await Promise.resolve();
  await Promise.resolve();
  current = {key:"set-2", question:"How did it feel?", handsFree:true};
  update();
  await Promise.resolve();
  assert.deepEqual(reads,["set-2"]);
});

test("explicit local check-in keeps the live mic and remote audio stream intact", async () => {
  let current, update;
  const received=[];
  const h=harness({feedback:{
    get:()=>current, observe:listener=>{update=listener;},
    answer:async(key,text,signal,entry)=>{
      received.push({key,text,entry,aborted:signal.aborted});
      current=null;
      return {text:"Feedback saved."};
    }
  }});
  await h.start();
  const audio=h.nodes.get("#liveCoachAudio"), remote={};
  h.peer.connection.ontrack({track:{},streams:[remote]});
  current={key:"set-1",name:"Bench",question:"How did it feel?",handsFree:true};
  update();
  assert.equal(h.nodes.get("#liveCoachFeedbackSave").disabled,false);
  h.nodes.get("#liveCoachFeedbackText").value="Hard after six reps";
  h.nodes.get("#liveCoachFeedbackForm").onsubmit({preventDefault(){}});
  await new Promise(setImmediate);
  assert.deepEqual(received,[{key:"set-1",text:"Hard after six reps",entry:"typed",aborted:false}]);
  assert.equal(audio.srcObject,remote);
  assert.equal(h.track.stopped,undefined);
  assert.equal(h.audioReleased,0);
  assert.equal(h.nodes.get("#liveCoachStatus").textContent,"Feedback saved.");
  assert.equal(h.nodes.get("#liveCoachFeedback").hidden,true);
  h.nodes.get("#liveCoachEnd").onclick();
  assert.ok(h.hungUp());
});

test("an explicitly spoken check-in draft rejects a changed pending target", async () => {
  let current, update, saves=0;
  const h=harness({setCapture:{review:()=>null,feedback:()=>null},feedback:{
    get:()=>current, observe:listener=>{update=listener;}, answer:async()=>{saves++; return {text:"Feedback saved."};}
  }});
  await h.start();
  current={key:"set-1",kind:"effort",name:"Bench",scopeLabel:"Set 1 feedback",matches:()=>true};
  update();
  h.channel.onmessage({data:JSON.stringify({type:"response.function_call_arguments.done",
    name:"beyondrep_review_feedback",call_id:"pending",arguments:JSON.stringify({request:"Answer my workout check-in: hard after six"})})});
  await new Promise(setImmediate);
  assert.equal(saves,0);
  assert.equal(h.nodes.get("#liveCoachSetReview").hidden,false);
  assert.doesNotMatch(JSON.stringify(h.channel.messages),/hard after six/);
  current={...current,key:"set-2",scopeLabel:"Set 2 feedback"};
  update();
  await h.nodes.get("#liveCoachSetSave").onclick();
  assert.equal(saves,0);
  assert.match(h.nodes.get("#liveCoachStatus").textContent,/changed or expired/);
  assert.equal(h.hungUp(),false);
  h.nodes.get("#liveCoachEnd").onclick();
  assert.ok(h.hungUp());
});

test("an interrupted connection preserves a review, but the background does not", async () => {
 let saves=0;
 const make=()=>harness({setCapture:{review:()=>{
   return {text:"Tap Confirm set",summary:"Bench press, 8 reps",commit:async()=>{saves++;return {text:"Logged"};}};
 }}});
 async function stage(h){
   await h.start();
   h.channel.onmessage({data:JSON.stringify({type:"response.function_call_arguments.done",
     name:"beyondrep_review_set",call_id:"note",arguments:JSON.stringify({request:"First set done: 8 at 135 pounds"})})});
   await new Promise(setImmediate);
   assert.equal(h.nodes.get("#liveCoachSetReview").hidden,false);
 }
 const interrupted=make();
 await stage(interrupted);
 interrupted.peer.connection.connectionState="failed";
 interrupted.peer.connection.onconnectionstatechange();
 assert.equal(interrupted.hungUp(),true);
 assert.equal(interrupted.nodes.get("#liveCoachSetReview").hidden,false);
 assert.equal(saves,0);
 interrupted.setHidden(true);
 assert.equal(interrupted.nodes.get("#liveCoachSetReview").hidden,true);
 const deliberate=make();
 await stage(deliberate);
 deliberate.nodes.get("#liveCoachEnd").onclick();
 assert.equal(deliberate.hungUp(),true);
 assert.equal(deliberate.nodes.get("#liveCoachSetReview").hidden,true);
 assert.equal(saves,0);
});

test("a rolled-back set save keeps only its original review for a deliberate retry", async () => {
  for(const outcome of ["saved","stale","expired","closed","unverified"]){
    let commits=0,exact=true;
    const h=harness({setCapture:{review:()=>({
      text:"Tap Confirm set",summary:"Bench press, 8 reps, private effort",
      canRetry:()=>exact,
      commit:async()=>{
        commits++;
        if(outcome==="unverified")return {text:"I couldn’t verify the save."};
        return commits===1?{text:"Your review is still here. Tap Retry saving set.",retry:true}:{text:"Logged",saved:true};
      }
    })}});
    await h.start();
    h.channel.onmessage({data:JSON.stringify({type:"response.function_call_arguments.done",
      name:"beyondrep_review_set",call_id:"initial",arguments:JSON.stringify({request:"First set done: 8 at 135 pounds"})})});
    await new Promise(setImmediate);
    const get=id=>h.nodes.get("#liveCoach"+id);
    assert.equal(get("SetReview").hidden,false,outcome);
    h.advance(40000);
    await get("SetSave").onclick();
    assert.equal(commits,1);
    if(outcome==="unverified"){
      assert.equal(get("SetReview").hidden,true);
      continue;
    }
    assert.equal(get("SetReview").hidden,false,outcome);
    assert.equal(get("SetSave").textContent,"Retry saving set");
    assert.equal(get("SetSummary").textContent,"Bench press, 8 reps, private effort");
    assert.doesNotMatch(JSON.stringify(h.channel.messages),/private effort/);
    if(outcome==="stale")exact=false;
    if(outcome==="expired")h.advance(5000);
    if(outcome==="closed")h.winListeners.get("pagehide")();
    await get("SetSave").onclick();
    assert.equal(commits,outcome==="saved"?2:1,outcome);
    if(outcome!=="closed")assert.equal(get("SetReview").hidden,true,outcome);
  }
});
