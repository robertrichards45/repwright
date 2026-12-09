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

test("constant background noise can't hold a call open past the 12-minute cap", async () => {
  const h = harness();
  await h.start();
  const noise = () => h.channel.onmessage({data:JSON.stringify({type:"input_audio_buffer.speech_started"})});
  // Gym noise: the provider hears "speech" every 20 seconds, which keeps resetting the idle minute.
  let elapsed = 0;
  while (!h.hungUp() && elapsed < 20 * 60000) {
    h.advance(20000); elapsed += 20000;
    if (!h.hungUp()) noise();
  }
  assert.ok(h.hungUp(), "call ended");
  assert.ok(elapsed >= 11 * 60000 && elapsed <= 12 * 60000, `ended at ${elapsed / 60000} min`);
  assert.match(h.nodes.get("#liveCoachStatus").textContent, /conversation limit/);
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
