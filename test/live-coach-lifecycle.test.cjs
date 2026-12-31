// RW-34.02: Live Coach lifecycle — provider-side closure, dropped connection (offline), service error,
// microphone refusal and a double tap all release the microphone, clear timers and allow a clean restart.
const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";

function harness({micDenied = false, captureMissing = false, initiallyOffline = false, changeTurn, setCapture, onUnifiedTool, getReviewId, pendingCommand} = {}) {
  const nodes = new Map(), timers = new Map(), durations = new Map(), peers = [], tracks = [], endings = [], transcripts = [];
  let nextTimer = 0, fetches = 0, lastBody = null;
  const dialog = {isConnected:true, querySelector(sel) {
    if (!nodes.has(sel)) nodes.set(sel, {value:"marin", pause() {}, async play() {}, setAttribute() {}});
    return nodes.get(sel);
  }};
  class Peer {
    constructor() { this.channel = {sent:[], send(data) { this.sent.push(JSON.parse(data)); }, close() { this.closed = true; }}; peers.push(this); }
    createDataChannel() { return this.channel; }
    addTrack() {}
    async createOffer() { return {sdp:offer}; }
    async setLocalDescription(l) { this.localDescription = l; }
    async setRemoteDescription() { this.channel.onopen(); }
    close() { this.closed = true; }
  }
  const window = Object.assign(new EventTarget(), {RTCPeerConnection:Peer,RWCoachVoiceGuard:require("../public/coach-voice-guard.js")});
  const navigator = {onLine:!initiallyOffline};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"), "utf8"), {
    window, document:{body:{}, hidden:false, addEventListener() {}}, RTCPeerConnection:Peer, AbortController,
    setTimeout:(cb, ms) => { const id = ++nextTimer; durations.set(id, ms); timers.set(id, cb); return id; },
    clearTimeout:id => { durations.delete(id); timers.delete(id); },
    MutationObserver:class { observe() {} },
    navigator:Object.assign(navigator,{mediaDevices:{getUserMedia:async () => {
      if (micDenied) throw Object.assign(new Error("denied"), {name:"NotAllowedError"});
      if (captureMissing) return {getAudioTracks:() => [],getTracks:() => []};
      const track = new EventTarget();
      Object.assign(track,{enabled:true,readyState:"live",
        stop() { this.readyState = "ended"; this.stopped = true; },
        deviceEnded() { this.readyState = "ended"; this.dispatchEvent(new Event("ended")); },
      });
      tracks.push(track);
      return {getAudioTracks:() => [track], getTracks:() => [track]};
    }}}),
    fetch:async (url, req) => { fetches++; lastBody = JSON.parse(req.body); return new Response(answer); },
  });
  const openArgs = {sheet:() => dialog, passcode:"p", voice:"marin", context:() => "ctx",onEnd:event=>endings.push(event.reason),onTranscript:turn=>transcripts.push(turn),changeTurn,setCapture,onUnifiedTool,getReviewId,pendingCommand};
  window.RWLiveCoach.open(openArgs);
  return {reopen:() => window.RWLiveCoach.open(openArgs), forget:() => window.RWLiveCoach.forgetRecent(), nodes, timers, durations, peers, tracks, endings, transcripts, start:() => nodes.get("#liveCoachStart").onclick(),
    status:() => nodes.get("#liveCoachStatus").textContent, fetches:() => fetches, lastBody:() => lastBody, network(online) {
      navigator.onLine = online; window.dispatchEvent(new Event(online ? "online" : "offline"));
    }};
}
const released = h => { const p = h.peers.at(-1), t = h.tracks.at(-1); return p.closed && p.channel.closed && t.stopped && h.timers.size === 0; };

test("provider-side closure releases everything with a plain message, and a new call works", async () => {
  const h = harness();
  await h.start();
  h.peers[0].channel.onclose();
  assert.ok(released(h)); assert.match(h.status(), /connection closed/);
  await h.start();
  assert.strictEqual(h.peers.length, 2); assert.strictEqual(h.tracks.at(-1).stopped, undefined);
  assert.match(h.status(), /Connected/);
});

test("a dropped connection (offline) and a service error both release the microphone", async () => {
  const h = harness();
  await h.start();
  h.peers[0].connectionState = "failed"; h.peers[0].onconnectionstatechange();
  assert.ok(released(h)); assert.match(h.status(), /dropped/);
  await h.start();
  h.peers[1].channel.onmessage({data:JSON.stringify({type:"error", error:{message:"internal"}})});
  assert.ok(released(h)); assert.match(h.status(), /ended the conversation/); assert.doesNotMatch(h.status(), /internal/);
  // Late events from an old call are ignored.
  h.peers[0].channel.onmessage({data:JSON.stringify({type:"output_audio_buffer.started"})});
  assert.match(h.status(), /ended the conversation/);
});

test("brief connection interruptions recover; persistent ones release the mic without another provider request", async () => {
  const h = harness();
  await h.start();
  const peer = h.peers[0];
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  peer.onconnectionstatechange();
  assert.match(h.status(), /trying to recover/i);
  assert.equal([...h.durations.values()].filter(ms=>ms===8000).length, 1);
  assert.equal(h.tracks[0].stopped, undefined);
  peer.connectionState = "connected";
  peer.onconnectionstatechange();
  assert.match(h.status(), /connection restored/i);
  assert.ok(![...h.durations.values()].includes(8000));
  assert.equal(h.fetches(), 1);
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  const id = [...h.durations.entries()].find(([,ms])=>ms===8000)[0];
  h.timers.get(id)();
  assert.ok(released(h));
  assert.match(h.status(), /tap start to reconnect/i);
  assert.equal(h.fetches(),1);
});

test("a refused microphone leaves no connection behind", async () => {
  const h = harness({micDenied:true});
  await h.start();
  assert.strictEqual(h.peers.length, 0); assert.strictEqual(h.fetches(), 0); assert.strictEqual(h.timers.size, 0);
  assert.match(h.status(), /microphone|Microphone|allow/i);
});

test("a double tap on Start opens one call", async () => {
  const h = harness();
  await Promise.all([h.start(), h.start()]);
  assert.strictEqual(h.fetches(), 1);
  assert.strictEqual(h.tracks.filter(t => !t.stopped).length, 1);
});

// RW-35.03: measured heart rate is labelled by its actual source, typed or spoken values as entered.
test("heart-rate source is shown wherever heart rate is shared", () => {
  const src = readFileSync(require.resolve("../public/app.js"), "utf8");
  assert.match(src, /row\.hrSource="health"/);
  assert.match(src, /set\.hrSource === "health" \? " \(Apple Health\)" : set\.hrSource === "watch" \? " \(Apple Watch\)" : " \(entered\)"/);
  assert.match(src, /z\.hr && z\.hrSource === "watch" \? " · from Apple Watch"/);
  assert.match(src, /dataset\.in === "hr"\) \{[^}]*delete z\.hrSource/);
});

// RW-09.02: after a drop, the next call sends what the coach already said and skips the greeting.
test("a reconnect keeps the conversation and does not greet again", async () => {
  const h = harness();
  await h.start();
  h.peers[0].channel.onmessage({data:JSON.stringify({type:"response.output_audio_transcript.done", transcript:"Rest two minutes, then go again."})});
  h.peers[0].channel.onclose();
  assert.match(h.status(), /reconnect/);
  await h.start();
  assert.strictEqual(h.peers.length, 2);
  assert.deepStrictEqual(h.lastBody().recent, [{role:"assistant", content:"Rest two minutes, then go again."}]);
  assert.strictEqual(h.lastBody().greet, false);
});

test("an ended capture releases the call even when the connection is still up", async () => {
  const h = harness();
  await h.start();
  const first = h.tracks[0];
  h.peers[0].connectionState = "connected";
  first.deviceEnded();
  assert.ok(released(h));
  assert.deepEqual(h.endings,["microphone-ended"]);
  assert.match(h.status(),/microphone stopped.*use text/i);
  assert.equal(h.fetches(),1,"never redial automatically");
  await h.start();
  first.deviceEnded();
  assert.match(h.status(),/Connected/);
  assert.equal(h.fetches(),2,"a deliberate restart can open new capture");
  h.nodes.get("#liveCoachEnd").onclick();
  assert.deepEqual(h.endings,["microphone-ended","user-end"]);
});

test("capture with no audio track cannot open a billable connection", async () => {
  const h = harness({captureMissing:true});
  await h.start();
  assert.equal(h.fetches(),0);
  assert.equal(h.peers.length,0);
  assert.equal(h.timers.size,0);
  assert.deepEqual(h.endings,["microphone-ended"]);
  assert.match(h.status(),/microphone stopped/i);
});

test("a browser offline event pauses Live Coach until networking and its peer have recovered", async () => {
  const h = harness();
  await h.start();
  const peer=h.peers[0], track=h.tracks[0], mute=h.nodes.get("#liveCoachMute");
  peer.connectionState="connected";
  h.network(false);
  assert.match(h.status(), /mic is paused/i);
  assert.equal(track.enabled,false);
  peer.connectionState="disconnected"; peer.onconnectionstatechange();
  assert.equal([...h.durations.values()].filter(ms=>ms===8000).length,1,"one grace period spans both signals");
  h.network(true);
  assert.equal(track.enabled,false,"coming online cannot resume a disconnected peer");
  mute.onclick();
  assert.equal(track.enabled,false,"a mute choice during recovery never turns capture back on");
  peer.connectionState="connected"; peer.onconnectionstatechange();
  assert.match(h.status(), /connection restored/i);
  assert.equal(track.enabled,false,"explicit mute stays set");
  assert.equal(mute.textContent,"Unmute mic");
  mute.onclick();
  assert.equal(track.enabled,true);
  h.network(false);
  peer.onconnectionstatechange();
  assert.equal(track.enabled,false,"peer reconnection alone cannot resume while offline");
  const timeout=[...h.durations.entries()].find(([,ms])=>ms===8000)[0];
  h.timers.get(timeout)();
  assert.ok(released(h));
  assert.deepEqual(h.endings,["peer-failed"]);
  assert.equal(h.fetches(),1,"never automatically redial");
  h.network(true);
  assert.equal(h.fetches(),1);
});

test("starting offline never requests a microphone or starts a provider session", async () => {
  const h=harness({initiallyOffline:true});
  await h.start();
  assert.match(h.status(),/offline/i);
  assert.equal(h.tracks.length,0);
  assert.equal(h.fetches(),0);
  h.network(true);
  assert.equal(h.fetches(),0,"getting online does not restart a previously blocked call");
  await h.start();
  assert.equal(h.fetches(),1);
});

test("Live Coach keeps an exact pending review and fences interrupted provider commands", async () => {
  let localSaves=0, unrelatedAction=0;
  const h=harness({
    setCapture:{review:words=>({text:"Set ready for review",summary:words,
      commit:async()=>{localSaves++;return {text:"Set logged"};}})},
    changeTurn:async()=>{unrelatedAction++;return {text:"Changed",saved:true};},
  });
  await h.start();
  const peer=h.peers[0];
  peer.connectionState="connected";
  const event=(type, fields={})=>peer.channel.onmessage({data:JSON.stringify({type,...fields})});
  const tool=(call_id,name,args,response_id)=>event("response.function_call_arguments.done",{call_id,name,response_id,arguments:JSON.stringify(args)});
  // What the athlete said arrives as a transcript; a set is only reviewed with those numbers.
  event("conversation.item.input_audio_transcription.completed",{item_id:"u-set",transcript:"8 reps at 135 pounds"});
  tool("set-1","beyondrep_review_set",{request:"8 reps at 135 lb"});
  await new Promise(r=>setTimeout(r,0));
  assert.equal(h.nodes.get("#liveCoachSetSummary").textContent,"8 reps at 135 lb");
  h.network(false);
  tool("stale-1","beyondrep_review_set",{request:"5 reps at 150 lb"});
  tool("stale-2","beyondrep_confirm",{heard:"yes"});
  await new Promise(r=>setTimeout(r,0));
  event("output_audio_buffer.started");
  assert.match(h.status(), /mic is paused/i,"late audio does not hide the outage");
  assert.equal(h.nodes.get("#liveCoachSetSummary").textContent,"8 reps at 135 lb");
  assert.equal(unrelatedAction,0);
  await h.nodes.get("#liveCoachSetSave").onclick();
  assert.equal(localSaves,1,"the member can confirm the already reviewed set offline");
  h.network(true);
  tool("late-1","beyondrep_confirm",{heard:"yes"});
  assert.equal(unrelatedAction,0);
  event("input_audio_buffer.speech_started",{item_id:"repeat"});
  tool("late-2","beyondrep_confirm",{heard:"yes"});
  assert.equal(unrelatedAction,0,"fresh speech must finish before new commands can run");
  event("input_audio_buffer.speech_stopped",{item_id:"repeat"});
  tool("stale-2","beyondrep_confirm",{heard:"yes"});
  assert.equal(unrelatedAction,0,"a replay of an observed stale event still cannot run");
  tool("unbound","beyondrep_confirm",{heard:"yes"},"old-reply");
  assert.equal(unrelatedAction,0,"unbound provider command cannot run after VAD");
  event("input_audio_buffer.committed",{item_id:"repeat"});
  event("response.created",{response:{id:"new-reply"}});
  tool("fresh-1","beyondrep_confirm",{heard:"yes"},"new-reply");
  assert.equal(unrelatedAction,1);
  assert.equal(h.fetches(),1);
});

test("a pending Live Coach review pauses later changes but confirmation is admitted ahead of them", async () => {
  const calls = [];
  const h = harness({
    changeTurn: async (words, options) => {
      calls.push({words, confirm: options.confirm});
      return options.confirm ? {text:"Change saved", saved:true} : {text:"Review this change", pending:true};
    },
  });
  await h.start();
  const peer = h.peers[0];
  peer.connectionState = "connected";
  const event = (type, fields = {}) => peer.channel.onmessage({data:JSON.stringify({type, ...fields})});
  const tool = (call_id, name, args, response_id) => event("response.function_call_arguments.done", {
    call_id, name, response_id, arguments:JSON.stringify(args),
  });

  tool("change-1", "beyondrep_change", {request:"add two sets"}, "reply-1");
  await new Promise(resolve => setTimeout(resolve, 0));
  tool("change-2", "beyondrep_change", {request:"increase the weight"}, "reply-2");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [{words:"add two sets", confirm:false}], "the second mutation waits at the review boundary");

  event("input_audio_buffer.speech_started",{item_id:"approval"});
  event("input_audio_buffer.speech_stopped",{item_id:"approval"});
  event("conversation.item.input_audio_transcription.completed",{item_id:"approval",transcript:"yes"});
  tool("confirm-1", "beyondrep_confirm", {heard:"yes"}, "reply-3");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [
    {words:"add two sets", confirm:false},
    {words:"yes", confirm:true},
    {words:"increase the weight", confirm:false},
  ]);
});

test("an interrupted in-flight tool cannot trigger a late provider response", async () => {
  let finish;
  const h=harness({changeTurn:()=>new Promise(resolve=>{finish=resolve;})});
  await h.start();
  const peer=h.peers[0],audio=h.nodes.get("#liveCoachAudio");
  peer.connectionState="connected";
  const event=(type, fields={})=>peer.channel.onmessage({data:JSON.stringify({type,...fields})});
  event("response.function_call_arguments.done",{call_id:"in-flight",name:"beyondrep_change",arguments:JSON.stringify({request:"please make a change"})});
  assert.equal(typeof finish,"function");
  h.network(false);
  assert.equal(audio.muted,true);
  h.network(true);
  assert.equal(audio.muted,true,"stale output cannot play as soon as networking returns");
  event("input_audio_buffer.speech_started",{item_id:"repeat"});
  event("input_audio_buffer.committed",{item_id:"repeat"});
  event("response.created",{response:{id:"before-end"}});
  event("input_audio_buffer.speech_stopped",{item_id:"repeat"});
  event("output_audio_buffer.started",{response_id:"before-end"});
  assert.equal(audio.muted,true,"early commit alone or a reply that predates the end of speech cannot reopen the speaker");
  event("response.created",{response:{id:"after-end"}});
  event("output_audio_buffer.started",{response_id:"after-end"});
  assert.equal(audio.muted,false,"the matching commit can precede the speech end if the new response does not");
  finish({text:"Old response",saved:false});
  await Promise.resolve();
  assert.deepEqual(peer.channel.sent,[],"no stale result or paid response.create after a disconnect");
});

// Owner report 2026-12-18: Talk to Coach forgot what was just said. Both sides are carried, in order, across a
// restarted call and a reopened voice sheet, and "New chat" clears them.
test("a restarted or reopened live call carries both sides of the recent conversation in order", async () => {
  const h = harness();
  await h.start();
  const say = data => h.peers.at(-1).channel.onmessage({data:JSON.stringify(data)});
  say({type:"input_audio_buffer.committed", item_id:"u1"});
  say({type:"response.output_audio_transcript.done", transcript:"Sure, three sets of eight on rows."});
  say({type:"conversation.item.input_audio_transcription.completed", item_id:"u1", transcript:"Can I do rows instead of pulldowns?"});
  assert.equal(JSON.stringify(h.transcripts), JSON.stringify([
    {role:"assistant", content:"Sure, three sets of eight on rows.", id:undefined},
    {role:"user", content:"Can I do rows instead of pulldowns?", id:"u1"}]));
  say({type:"input_audio_buffer.committed", item_id:"u2"}); // speech with no transcript yet is not sent
  h.peers.at(-1).channel.onclose();
  await h.start();
  assert.deepStrictEqual(h.lastBody().recent, [
    {role:"user", content:"Can I do rows instead of pulldowns?"},
    {role:"assistant", content:"Sure, three sets of eight on rows."}]);
  assert.strictEqual(h.lastBody().greet, false);
  h.peers.at(-1).channel.onclose();
  h.reopen();
  await h.start();
  assert.strictEqual(h.lastBody().recent.length, 2, "a reopened voice sheet continues the conversation");
  h.peers.at(-1).channel.onclose();
  h.forget(); h.reopen();
  await h.start();
  assert.strictEqual(h.lastBody().recent, undefined, "New chat clears the carried voice conversation");
});

test("Live Coach serializes multiple tool calls and requests one combined reply", async () => {
  const started=[];
  let finish;
  const h=harness({changeTurn:words=>{
    started.push(words);
    return words==="first"?new Promise(r=>{finish=r;}):Promise.resolve({text:"Second"});
  }});
  await h.start();
  const channel=h.peers[0].channel;
  const tool=(id,request)=>channel.onmessage({data:JSON.stringify({type:"response.function_call_arguments.done",
    response_id:"same",call_id:id,name:"beyondrep_change",arguments:JSON.stringify({request})})});
  tool("a","first");tool("b","second");tool("b","duplicate");
  assert.deepEqual(started,["first"]);assert.equal(channel.sent.length,0);
  finish({text:"First",saved:true});
  await new Promise(setImmediate);
  assert.deepEqual(started,["first","second"]);
  assert.deepEqual(channel.sent.map(message=>message.type),["conversation.item.create","conversation.item.create","response.create"]);
});

test("a new utterance does not discard an already accepted Live Coach action", async () => {
  const started=[];
  let finish;
  const h=harness({changeTurn:words=>{started.push(words);return new Promise(r=>{finish=r;});}});
  await h.start();
  const channel=h.peers[0].channel;
  const event=(type,payload)=>channel.onmessage({data:JSON.stringify({type,...payload})});
  event("input_audio_buffer.speech_started",{item_id:"old"});event("input_audio_buffer.speech_stopped",{item_id:"old"});
  for(const request of ["first","must not run"])event("response.function_call_arguments.done",{response_id:"old-reply",
    call_id:request,name:"beyondrep_change",arguments:JSON.stringify({request})});
  event("input_audio_buffer.speech_started",{item_id:"new"});
  finish({text:"Stale reply"});
  await new Promise(setImmediate);
  assert.deepEqual(started,["first"]);
  assert.equal(channel.sent.filter(m=>m.type==="conversation.item.create").length,1);
});

test("the model cannot approve a review from the same spoken turn that proposed it",async()=>{
  const commands=[];
  const h=harness({changeTurn:async(words,{confirm})=>{
    commands.push([words,confirm]);return {text:"Review",pending:!confirm,saved:confirm};
  }});
  await h.start();
  const channel=h.peers[0].channel;
  const event=(type,data)=>channel.onmessage({data:JSON.stringify({type,...data})});
  const utterance=item_id=>{event("input_audio_buffer.speech_started",{item_id});event("input_audio_buffer.speech_stopped",{item_id});};
  const tool=(name,call_id,args)=>event("response.function_call_arguments.done",{name,call_id,arguments:JSON.stringify(args)});
  utterance("review");tool("beyondrep_change","a",{request:"change my plan"});
  tool("beyondrep_confirm","b",{heard:"yes"});await new Promise(setImmediate);
  assert.deepEqual(commands,[["change my plan",false]]);
  const sameTurnReply=channel.sent.find(message=>message.type==="conversation.item.create"&&message.item?.call_id==="b");
  assert.ok(sameTurnReply,"same-turn confirmation must receive an explicit refusal");
  assert.equal(JSON.parse(sameTurnReply.item.output).saved,false);
  utterance("fresh-answer");event("conversation.item.input_audio_transcription.completed",{item_id:"fresh-answer",transcript:"yes"});tool("beyondrep_confirm","c",{heard:"yes"});await new Promise(setImmediate);
  assert.deepEqual(commands,[["change my plan",false],["yes",true]]);
});

test("barge-in resumes only the next reply and restores ducked music while the athlete speaks",async()=>{
  const h=harness();await h.start();
  const channel=h.peers[0].channel,audio=h.nodes.get("#liveCoachAudio");
  channel.readyState="open";audio.srcObject={};
  let pauses=0,plays=0;audio.pause=()=>pauses++;audio.play=async()=>{plays++;};
  const emit=(type,fields)=>channel.onmessage({data:JSON.stringify({type,...fields})});
  emit("response.created",{response:{id:"old"}});
  emit("output_audio_buffer.started",{response_id:"old"});
  emit("input_audio_buffer.speech_started",{item_id:"new"});
  assert.equal(pauses,0,"acoustic VAD alone must not cut off Coach");
  assert.equal(channel.sent.some(m=>m.type==="response.cancel"),false);
  emit("input_audio_buffer.speech_stopped",{item_id:"new"});
  emit("conversation.item.input_audio_transcription.completed",{item_id:"new",transcript:"actually switch exercises"});
  assert.equal(pauses,1);assert.ok(channel.sent.some(m=>m.type==="response.cancel"));
  emit("output_audio_buffer.started",{response_id:"old"});
  assert.equal(plays,0);
  emit("output_audio_buffer.started",{response_id:"new-reply"});
  assert.equal(plays,1);
});

test("completed responses with queued audio do not cancel; cancellation races preserve the live call", async()=>{
  const h=harness(); await h.start();
  const channel=h.peers[0].channel;
  channel.readyState="open";
  const emit=(type, fields={})=>channel.onmessage({data:JSON.stringify({type,...fields})});
  emit("response.created",{response:{id:"old"}});
  emit("output_audio_buffer.started",{response_id:"old"});
  emit("response.done",{response:{id:"old"}});
  emit("input_audio_buffer.speech_started",{item_id:"next"});
  assert.equal(channel.sent.filter(m=>m.type==="response.cancel").length,0);
  emit("error",{error:{code:"response_cancel_not_active"}});
  assert.equal(h.peers[0].closed,undefined);
  assert.equal(h.tracks[0].stopped,undefined);
  emit("input_audio_buffer.speech_stopped",{item_id:"next"});
  emit("conversation.item.input_audio_transcription.completed",{item_id:"next",transcript:"change the rest time"});
  emit("response.created",{response:{id:"new"}});
  emit("output_audio_buffer.started",{response_id:"new"});
  emit("input_audio_buffer.speech_started",{item_id:"third"});
  emit("input_audio_buffer.speech_stopped",{item_id:"third"});
  emit("conversation.item.input_audio_transcription.completed",{item_id:"third",transcript:"stop that response"});
  assert.equal(channel.sent.filter(m=>m.type==="response.cancel").length,1);
  assert.equal(channel.sent.find(m=>m.type==="response.cancel").response_id,"new");
  emit("error",{error:{code:"response_cancel_not_active"}});
  assert.equal(h.peers[0].closed,undefined);
  emit("error",{error:{code:"server_error"}});
  assert.ok(released(h));
});

async function liveSequence(options){
  const h=harness(options);await h.start();
  const channel=h.peers[0].channel;
  channel.readyState="open";
  const emit=(type,fields)=>channel.onmessage({data:JSON.stringify({type,...fields})});
  const speech=(item_id,event)=>emit("input_audio_buffer.speech_"+event,{item_id});
  const speak=id=>{speech(id,"started");speech(id,"stopped");};
  const reply=response_id=>{emit("response.created",{response:{id:response_id}});emit("output_audio_buffer.started",{response_id});};
  const transcript=(item_id,transcript)=>emit("conversation.item.input_audio_transcription.completed",{item_id,transcript});
  const tool=async(name,call_id,response_id,args={})=>{
    emit("response.function_call_arguments.done",{name,call_id,response_id,arguments:JSON.stringify(args)});
    await new Promise(setImmediate);
  };
  const output=id=>JSON.parse(channel.sent.find(m=>m.item?.call_id===id).item.output);
  return {h,emit,speech,speak,reply,transcript,tool,output,cancels:()=>channel.sent.filter(m=>m.type==="response.cancel").map(m=>m.response_id)};
}

test("a delayed transcript cannot cut off its own reply or consume a newer interruption",async()=>{
  const {h,speak,reply,transcript,cancels,emit}=await liveSequence();
  speak("ask");reply("answer");transcript("ask","what should we do today");
  assert.deepEqual(cancels(),[]);
  assert.match(h.status(),/speaking/);
  speak("correction");
  emit("output_audio_buffer.stopped",{response_id:"answer"});
  reply("replacement");
  transcript("correction","switch the exercise");
  assert.deepEqual(cancels(),[]);
  emit("output_audio_buffer.stopped",{response_id:"answer"});
  speak("interrupt");
  transcript("old","this is late");
  assert.deepEqual(cancels(),[]);
  transcript("interrupt","wait a minute");
  assert.deepEqual(cancels(),["replacement"]);
  assert.match(h.status(),/thinking/);
});

test("stale speech end cannot end a new turn and a matching commit recovers missing speech end",async()=>{
  const {h,speech,emit}=await liveSequence();
  speech("new","started");speech("old","stopped");
  assert.match(h.status(),/Listening/);
  emit("input_audio_buffer.committed",{item_id:"new"});
  assert.match(h.status(),/thinking/);
});

for(const approved of [true,false])test("structured review blocks subsequent writes until a distinct answer, approved="+approved,async()=>{
  const calls=[];
  const {speak,tool,output,transcript}=await liveSequence({
    onUnifiedTool:async name=>{calls.push(name);return {pending:true,text:"Review this edit"};},
    changeTurn:async words=>{calls.push(words);return {saved:approved,text:approved?"Saved":"Cancelled"};}
  });
  speak("request");
  await tool("beyondrep_plan_edit","proposal","a");
  await tool("beyondrep_workout_edit","dependent","a");
  assert.deepEqual(calls,["beyondrep_plan_edit"]);
  await tool("beyondrep_confirm","premature","b",{heard:"yes"});
  assert.equal(output("premature").awaitingAnswer,true);
  assert.deepEqual(calls,["beyondrep_plan_edit"]);
  speak("answer");
  await tool("beyondrep_confirm","approval","c",{heard:"yes"});
  assert.deepEqual(calls,["beyondrep_plan_edit"],"wait for the actual reply");
  transcript("answer",approved?"yes":"no");
  await new Promise(setImmediate);
  assert.deepEqual(calls,approved?["beyondrep_plan_edit","yes","beyondrep_workout_edit"]:["beyondrep_plan_edit","no"]);
  assert.equal(output("dependent").awaitingAnswer,approved);
  if(approved){
    await tool("beyondrep_confirm","reuse","d",{heard:"yes"});
    assert.equal(output("reuse").saved,false,"one answer cannot authorize a second review");
  }
});

test("26 queued voice edits each require their own answer and settle exactly once",async()=>{
  let offers=0,saves=0;
  const {speak,tool,transcript,output}=await liveSequence({
    onUnifiedTool:async()=>{offers++;return {pending:true,text:"Review"};},
    changeTurn:async words=>{assert.equal(words,"yes");saves++;return {saved:true,text:"Verified"};}
  });
  speak("workout");
  for(let i=0;i<26;i++)await tool("beyondrep_workout_edit","offer"+i,"batch");
  for(let i=0;i<26;i++){
    assert.equal(offers,i+1);
    speak("answer"+i);transcript("answer"+i,"yes");
    await tool("beyondrep_confirm","save"+i,"r"+i,{heard:"yes"});
    assert.equal(output("save"+i).saved,true);
    assert.equal(saves,i+1);
  }
  assert.equal(offers,26);
});

test("a full action queue still admits a real cancellation and reports each skipped step",async()=>{
  let offered=0;
  const {speak,tool,transcript,output}=await liveSequence({
    onUnifiedTool:async()=>{offered++;return {pending:true,text:"Review"};},
    changeTurn:async answer=>({saved:false,text:answer})
  });
  speak("batch");
  await tool("beyondrep_plan_edit","first","plan");
  for(let i=0;i<129;i++)await tool("beyondrep_workout_edit","q"+i,"plan");
  assert.equal(output("q128").saved,false);
  speak("cancel");transcript("cancel","no");
  await tool("beyondrep_confirm","reject","cancel-response",{heard:"no"});
  assert.equal(output("reject").say,"no");
  assert.equal(offered,1);
  for(let i=0;i<128;i++)assert.match(output("q"+i).say,/Skipped/);
});

test("only usable speech extends the idle timer and a duplicate transcript cannot renew it",async()=>{
  const {h,speak,emit,transcript}=await liveSequence();
  const idle=()=>[...h.durations.entries()].find(([,ms])=>ms===60000)?.[0];
  speak("valid");transcript("valid","what is my next exercise");
  const first=idle();assert.ok(first);
  speak("noise");emit("input_audio_buffer.committed",{item_id:"noise"});
  transcript("noise","[music]");assert.equal(idle(),first);
  transcript("valid","what is my next exercise");assert.equal(idle(),first);
  speak("follow");transcript("follow","how many sets remain");
  assert.ok(idle());assert.notEqual(idle(),first);
});

for(const mode of ["transcript","tap"])test("a "+mode+" cannot confirm a replacement review",async()=>{
  let pending=null,writes=0,offers=0;
  const s=await liveSequence({
    getReviewId:()=>pending,
    pendingCommand:()=>pending?"Change the next set":null,
    onUnifiedTool:async()=>{offers++;pending="original";return {pending:true,text:"Review this change"};},
    changeTurn:async()=>{writes++;return {saved:true,text:"Changed"};}
  });
  s.speak("ask");
  await s.tool("beyondrep_workout_edit","edit","reply");
  await s.tool("beyondrep_schedule","dependent","reply");
  if(mode==="transcript"){
    s.speak("answer");
    await s.tool("beyondrep_confirm","approve","response",{heard:"yes"});
    pending="replacement";
    s.transcript("answer","yes");
    await new Promise(setImmediate);
    assert.equal(s.output("approve").saved,false);
  }else{
    pending="replacement";
    await s.h.nodes.get("#liveCoachConfirm").onclick({isTrusted:true});
  }
  assert.equal(writes,0);
  assert.equal(offers,1);
  assert.equal(s.output("dependent").saved,false);
  assert.equal(pending,"replacement");
});

for(const decision of ["confirm","cancel"])test("beyondrep_review cannot "+decision+" a replacement review and unblocks normal live decisions",async()=>{
  let pending=null,reviewCalls=0,offers=0;
  const s=await liveSequence({
    getReviewId:()=>pending,
    pendingCommand:()=>pending?"Change the next set":null,
    onUnifiedTool:async(name,args,meta)=>{
      if(name==="beyondrep_review"){reviewCalls++;return {ok:true,saved:args.decision==="confirm",pending:false,text:args.decision==="confirm"?"Saved":"Cancelled"};}
      offers++;pending="original";return {pending:true,text:"Review this change"};
    },
    changeTurn:async()=>({saved:false,text:"unused"})
  });
  s.speak("ask");
  await s.tool("beyondrep_workout_edit","edit","reply");
  await s.tool("beyondrep_schedule","dependent","reply");
  s.speak("answer");
  await s.tool("beyondrep_review","rev-stale","response",{decision,agreed:decision==="confirm"?"yes":"no"});
  pending="replacement";
  s.transcript("answer",decision==="confirm"?"yes":"no");
  await new Promise(setImmediate);
  assert.equal(s.output("rev-stale").saved,false);
  assert.match(s.output("rev-stale").say,/review changed/i);
  assert.equal(reviewCalls,0);
  assert.equal(offers,1);
  assert.equal(s.output("dependent").saved,false);
  assert.equal(pending,"replacement");

  // Happy path: beyondrep_review unblocks while pendingToolReview is true and passes live transcript + reviewId
  let seenMeta=null;
  let pending2=null,ranDependent=0;
  const s2=await liveSequence({
    getReviewId:()=>pending2,
    pendingCommand:()=>pending2?"Change the next set":null,
    onUnifiedTool:async(name,args,meta)=>{
      if(name==="beyondrep_review"){
        seenMeta=meta;
        pending2=null;
        return {ok:true,saved:args.decision==="confirm",pending:false,text:args.decision==="confirm"?"Saved":"Cancelled"};
      }
      if(name==="beyondrep_schedule"){ranDependent++;return {ok:true,saved:true,text:"Moved"};}
      pending2="card-42";return {pending:true,text:"Review this change"};
    },
    changeTurn:async()=>({saved:false,text:"unused"})
  });
  s2.speak("ask2");
  await s2.tool("beyondrep_workout_edit","edit2","reply2");
  await s2.tool("beyondrep_schedule","dep2","reply2");
  s2.speak("answer2");
  await s2.tool("beyondrep_review","rev-ok","response2",{decision,agreed:decision==="confirm"?"yes":"cancel"});
  s2.transcript("answer2",decision==="confirm"?"yes":"cancel");
  await new Promise(setImmediate);
  assert.equal(seenMeta?.reviewId,"card-42");
  assert.equal(seenMeta?.talk?.[0]?.content,decision==="confirm"?"yes":"cancel");
  assert.equal(s2.output("rev-ok").saved,decision==="confirm");
  assert.equal(ranDependent,decision==="confirm"?1:0);
  if(decision==="cancel")assert.match(s2.output("dep2").say,/Skipped/);
});

for(const mode of ["voice","tap"])test("one "+mode+" decision survives a second call ID and a simultaneous tap",async()=>{
  let pending,finish;
  const decisions=[];
  const s=await liveSequence({
    getReviewId:()=>pending,
    pendingCommand:()=>pending?"Check this edit":null,
    onUnifiedTool:async()=>{pending=decisions.length?"next":"first";return {pending:true,text:"Review this edit"};},
    changeTurn:async(words,opts)=>{
      decisions.push([words,opts.reviewId]);
      if(decisions.length===1)await new Promise(resolve=>{finish=resolve;});
      pending=null;
      return {saved:true,text:"Verified"};
    }
  });
  s.speak("request");
  await s.tool("beyondrep_workout_edit","edit","reply");
  s.speak("decision");s.transcript("decision","yes");
  const tap=()=>s.h.nodes.get("#liveCoachConfirm").onclick({isTrusted:true});
  const first=mode==="tap"?tap():s.tool("beyondrep_confirm","confirm","ack",{heard:"yes"});
  await new Promise(setImmediate);
  assert.equal(decisions.length,1);
  const second=tap();
  finish();
  await Promise.all([first,second]);
  await new Promise(setImmediate);
  await s.tool("beyondrep_confirm","retry","another-response",{heard:"yes"});
  assert.deepEqual(decisions,[["yes","first"]]);
  assert.equal(s.output("retry").saved,false);
  assert.equal(s.output("retry").awaitingAnswer,false);
  s.speak("another-request");
  await s.tool("beyondrep_workout_edit","edit-next","reply-next");
  s.speak("another-decision");s.transcript("another-decision","yes");
  await s.tool("beyondrep_confirm","save-next","ack-next",{heard:"yes"});
  assert.deepEqual(decisions,[["yes","first"],["yes","next"]]);
  assert.equal(s.output("save-next").saved,true);
});

test("an incomplete voice instruction cannot invoke a default action or override the selected tool",async()=>{
  const calls=[];
  const {emit,speak,output,tool}=await liveSequence({onUnifiedTool:async name=>{calls.push(name);return {saved:true,text:"Saved"};}});
  speak("question");
  for(const [i,raw] of ['{"kind":','null','[]','{"tool":"workout"}'].entries()){
    const id="bad"+i;
    emit("response.function_call_arguments.done",{name:"beyondrep_read",call_id:id,response_id:id,arguments:raw});
    await new Promise(setImmediate);
    assert.deepEqual(calls,[]);
    assert.equal(output(id).saved,false);
    assert.ok(output(id).say.length);
  }
  await tool("beyondrep_read","valid","valid",{kind:"history"});
  assert.deepEqual(calls,["beyondrep_read"]);
});
