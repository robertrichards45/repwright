const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const {startCoachCall} = require("../live-coach");

const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";

test("Live Coach uses the existing server key and enables conversational audio and interruption", async () => {
  const reply = await startCoachCall({name:"openai", key:"fixture"},
    {sdp:offer, context:"Current workout: two sets left.", style:"gymBro", voice:"cedar"},
    async (url, req) => {
      assert.equal(url, "https://api.openai.com/v1/realtime/calls");
      assert.equal(req.headers.Authorization, "Bearer fixture");
      assert.equal(req.body.get("sdp"), offer);
      const session = JSON.parse(req.body.get("session"));
      assert.deepEqual(session.output_modalities, ["audio"]);
      assert.equal(session.audio.output.voice, "cedar");
      assert.equal(session.audio.input.turn_detection.interrupt_response, true);
      assert.equal(session.audio.input.turn_detection.create_response, true);
      assert.match(session.instructions, /two sets left/);
      assert.equal(session.tools, undefined);
      return new Response(answer);
    });
  assert.equal(reply, answer);
});

test("Live Coach rejects non-audio offers and reports unavailable OpenAI quota", async () => {
  const provider = {name:"openai", key:"fixture"};
  await assert.rejects(startCoachCall(provider, {sdp:"v=0\r\nm=video 9 ..."},
    () => assert.fail("Invalid offer should never reach OpenAI")), {status:400});
  await assert.rejects(startCoachCall(provider, {sdp:offer}, async () => new Response(null, {status:429})), {status:429});
});

test("Live Coach closes capture on background, idle and session limits, and refreshes workout context on restart", async () => {
  const nodes = new Map();
  const listeners = new Map();
  const timers = new Map();
  const requests = [];
  let time = 0, nextTimer = 0, workout = "Two sets left.";
  const schedule = (callback, delay) => {
    const id = ++nextTimer;
    timers.set(id, {callback, deadline:time + delay});
    return id;
  };
  function advance(ms) {
    const until = time + ms;
    for (let next; (next = [...timers].sort((a,b) => a[1].deadline - b[1].deadline)[0]) && next[1].deadline <= until;) {
      const [id, timer] = next;
      timers.delete(id);
      time = timer.deadline;
      timer.callback();
    }
    time = until;
  }
  const track = {enabled:true, stop() { this.stopped = true; }};
  const stream = {getAudioTracks:() => [track], getTracks:() => [track]};
  const signal = {};
  const dialog = {isConnected:true, querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {
      value:"marin", pause() {}, async play() {}, setAttribute() {},
    });
    return nodes.get(selector);
  }};
  const sent = [];
  const channel = {send(data) { sent.push(JSON.parse(data)); }, close() { this.closed = true; }};
  class Peer {
    createDataChannel() { return channel; }
    addTrack(input, origin) { assert.equal(input, track); assert.equal(origin, stream); }
    async createOffer() { return {sdp:offer}; }
    async setLocalDescription(local) { this.localDescription = local; }
    async setRemoteDescription(remote) { assert.equal(remote.sdp, answer); channel.onopen(); }
    close() { signal.peerClosed = true; }
  }
  const document = {body:{}, hidden:false, addEventListener:(event, handler) => listeners.set(event, handler)};
  const window = {RTCPeerConnection:Peer, addEventListener() {}};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"), "utf8"), {
    window, document, RTCPeerConnection:Peer, AbortController, setTimeout:schedule, clearTimeout:id=>timers.delete(id),
    MutationObserver:class { observe() {} },
    navigator:{mediaDevices:{getUserMedia:async () => stream}},
    fetch:async (url, req) => {
      assert.equal(url, "/api/live-coach");
      assert.equal(req.headers["x-rw-pass"], "app-pass");
      requests.push(JSON.parse(req.body));
      assert.equal(requests.at(-1).voice, "cedar");
      return new Response(answer);
    },
  });
  window.RWLiveCoach.open({sheet:() => dialog, passcode:"app-pass", voice:"cedar", context:()=>workout});
  assert.equal(track.stopped, undefined);
  await nodes.get("#liveCoachStart").onclick();
  assert.equal(sent.length, 0, "opening a call must not request a billable greeting");
  channel.onmessage({data:JSON.stringify({type:"input_audio_buffer.speech_started"})});
  assert.match(nodes.get("#liveCoachStatus").textContent, /Listening/);
  channel.onmessage({data:JSON.stringify({type:"output_audio_buffer.started"})});
  assert.equal(sent.length, 0, "the actual turn comes from provider voice detection");
  nodes.get("#liveCoachMute").onclick();
  assert.equal(track.enabled, false);
  nodes.get("#liveCoachMute").onclick();
  assert.equal(track.enabled, true);
  document.hidden = true;
  listeners.get("visibilitychange")();
  assert.equal(track.stopped, true);
  assert.equal(signal.peerClosed, true);
  assert.equal(channel.closed, true);
  assert.equal(timers.size, 0);

  document.hidden = false;
  workout = "One set left.";
  delete track.stopped;
  await nodes.get("#liveCoachStart").onclick();
  assert.deepEqual(requests.map(({context,greet})=>({context,greet})), [
    {context:"Two sets left.",greet:true}, {context:"One set left.",greet:false},
  ]);
  assert.equal(sent.length, 0);
  advance(55000);
  channel.onmessage({data:JSON.stringify({type:"input_audio_buffer.speech_stopped"})});
  advance(55000);
  assert.equal(track.stopped, undefined);
  channel.onmessage({data:JSON.stringify({type:"session.updated"})});
  advance(5000);
  assert.equal(track.stopped, true);
  assert.match(nodes.get("#liveCoachStatus").textContent, /minute without conversation/);
  assert.equal(timers.size, 0);

  delete track.stopped;
  await nodes.get("#liveCoachStart").onclick();
  for (let minute = 0; minute < 24; minute++) {
    channel.onmessage({data:JSON.stringify({type:"output_audio_buffer.stopped"})});
    advance(30000);
  }
  assert.equal(track.stopped, true);
  assert.match(nodes.get("#liveCoachStatus").textContent, /conversation limit/);
  assert.equal(timers.size, 0);
});

test("Live Coach pairs automatic presets with different delivery directions and keeps them for the greeting", async () => {
  const samples = {};
  for (const style of ['intense','gymBro','calm','motivational']) {
    await startCoachCall({name:'openai',key:'fixture'},{sdp:offer,style,voice:'auto'},async (_,request)=>{
      samples[style] = JSON.parse(request.body.get('session'));
      return new Response(answer);
    });
  }
  assert.equal(samples.intense.audio.output.voice,'cedar');
  assert.equal(samples.gymBro.audio.output.voice,'verse');
  assert.equal(samples.calm.audio.output.voice,'sage');
  assert.equal(samples.motivational.audio.output.voice,'marin');
  assert.match(samples.intense.instructions,/project hard and loud.*punchy rhythm/);
  assert.match(samples.gymBro.instructions,/audible grin.*brighter bounce/);
  assert.match(samples.intense.instructions,/On the first reply, answer/);
  await startCoachCall({name:"openai",key:"fixture"},{sdp:offer,greet:false},async (_,request)=>{
    const session = JSON.parse(request.body.get("session"));
    assert.match(session.instructions,/Skip the introduction and greeting/);
    assert.doesNotMatch(session.instructions,/On the first reply, answer/);
    return new Response(answer);
  });
});

test("tap to speak opens one native listening window and voices only the matching answer", async () => {
  const nodes = new Map(), listeners = new Map(), native = [], spoken = [];
  const dialog = {isConnected:true, querySelector(id) {
    if (!nodes.has(id)) nodes.set(id,{pause(){},setAttribute(){}});
    return nodes.get(id);
  }};
  const window = {addEventListener:(event,handler)=>listeners.set(event,handler),
    SpeechSynthesisUtterance:class {constructor(text){this.text=text;}},
    speechSynthesis:{speak(cue){spoken.push(cue.text);},cancel(){}},
  };
  const document = {body:{},hidden:false,addEventListener:(event,handler)=>listeners.set(event,handler)};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"),"utf8"),{
    window,document,
    navigator:{},AbortController,setTimeout,clearTimeout,MutationObserver:class{observe(){}},
  });
  window.RWLiveCoach.open({sheet:()=>dialog,voice:'cedar',style:'intense',previewAvailable:false,
    native:message=>native.push(message),speechTurn:async messages=>{
      assert.equal(messages.at(-1).content,'What should I work on today?');
      return 'Start with your planned bench sets.';
    }});
  const talk = nodes.get('#liveCoachTurn');
  assert.equal(talk.hidden,false);
  assert.equal(native.length,0);
  talk.onclick();
  assert.equal(native.at(-1).type,'guidedListen');
  const result = listeners.get('rw-guided-result');
  await result({detail:{id:'unrelated',text:'Ignore it.'}});
  assert.equal(spoken.length,0);
  await result({detail:{id:native.at(-1).id,text:'What should I work on today?'}});
  assert.deepEqual(spoken,['Start with your planned bench sets.']);
  assert.equal(talk.disabled,false);
  talk.onclick();
  document.hidden = true;
  listeners.get('visibilitychange')();
  assert.equal(native.at(-1).type,'guidedStop');
});

test("shared Coach routes recognized native check-ins locally before considering a cloud question", async () => {
  const nodes = new Map(), listeners = new Map(), sent = [], received = [];
  const dialog = {isConnected:true, querySelector(id) {
    if (!nodes.has(id)) nodes.set(id,{pause(){},setAttribute(){},focus(){}});
    return nodes.get(id);
  }};
  const document = {body:{},hidden:false,addEventListener(){}};
  const window = {addEventListener:(name,callback)=>listeners.set(name,callback)};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"),"utf8"), {
    window, document, navigator:{}, AbortController, setTimeout, clearTimeout, MutationObserver:class {observe(){}},
  });
  window.RWLiveCoach.open({sheet:()=>dialog,previewAvailable:false,onDeviceCheckIn:true,
    native:event=>sent.push(event),commandTurn:async text=>{
      received.push(text);
      if (text === "log six") return {text:"Confirm six reps."};
      return null;
    },speechTurn:async messages=>{
      assert.deepEqual(Array.from(messages,message=>message.content),["Why rest?"]);
      return "Rest between hard sets.";
    }});
  const talk = nodes.get("#liveCoachTurn"), nativeResult = listeners.get("rw-guided-result");
  talk.onclick();
  await nativeResult({detail:{id:sent.at(-1).id,text:"log six"}});
  assert.equal(nodes.get("#liveCoachStatus").textContent,"Confirm six reps.");
  talk.onclick();
  await nativeResult({detail:{id:sent.at(-1).id,text:"Why rest?"}});
  assert.deepEqual(received,["log six","Why rest?"]);
  assert.equal(nodes.get("#liveCoachStatus").textContent,"Rest between hard sets.");
});

test("a spoken feedback answer stays on device and keeps the prompt captured at the start of dictation", async () => {
  const nodes = new Map(), listeners = new Map(), native = [], spoken = [];
  const key = {};
  let target = {key,kind:"heartRate",name:"Bike",question:"What was your average heart rate?"};
  let refresh;
  const dialog = {isConnected:true,querySelector(id) {
    if (!nodes.has(id)) nodes.set(id,{pause(){},setAttribute(){}});
    return nodes.get(id);
  }};
  const window = {addEventListener:(event,handler)=>listeners.set(event,handler),
    SpeechSynthesisUtterance:class { constructor(text) { this.text = text; } },
    speechSynthesis:{speak(cue) { spoken.push(cue.text); }, cancel() {}},
  };
  const document = {body:{},hidden:false,addEventListener(){}};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"),"utf8"),{
    window, document, navigator:{}, AbortController, setTimeout, clearTimeout, MutationObserver:class{observe(){}},
    fetch:() => assert.fail("Feedback audio must stay on device"),
  });
  window.RWLiveCoach.open({sheet:()=>dialog,onDeviceCheckIn:true,replyAudioAvailable:true,
    commandTurn:async () => assert.fail("Feedback should not run as a workout command"),
    speechTurn:async () => assert.fail("Feedback should not reach the cloud"),
    native:message=>native.push(message),feedback:{
      get:()=>target,observe:listener=>{ refresh = listener; },
      answer:async (received,text)=>{
        assert.equal(text,"151");
        return {text:received === key ? "That check-in expired." : "Wrong prompt"};
      },
    }});
  const button = nodes.get("#liveCoachFeedbackSpeak");
  button.onclick();
  target = {...target,key:{}};
  refresh();
  await listeners.get("rw-guided-result")({detail:{id:native.at(-1).id,text:"151"}});
  assert.equal(nodes.get("#liveCoachStatus").textContent,"That check-in expired.");
  assert.deepEqual(spoken,["That check-in expired."]);
});

test("automatic feedback waits for the prompt, limits capture, and stops when the round changes", async () => {
  const nodes = new Map(), listeners = new Map(), native = [], timers = new Map(), readings = [];
  let refresh, nextTimer = 0, target = null;
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const dialog = {isConnected:true,querySelector(id) {
    if (!nodes.has(id)) nodes.set(id,{pause(){},setAttribute(){}});
    return nodes.get(id);
  }};
  const window = {addEventListener:(event,handler)=>listeners.set(event,handler)};
  const document = {body:{},hidden:false,addEventListener(){}};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"),"utf8"),{
    window, document, navigator:{}, AbortController, MutationObserver:class { observe() {} },
    setTimeout:(callback,delay)=>{ const id = ++nextTimer; timers.set(id,{callback,delay}); return id; },
    clearTimeout:id=>timers.delete(id),
    fetch:()=>assert.fail("Hands-free feedback must stay on device"),
  });
  window.RWLiveCoach.open({sheet:()=>dialog,onDeviceCheckIn:true,native:message=>native.push(message),feedback:{
    get:()=>target,observe:listener=>{ refresh = listener; },
    speak:(key,signal)=>new Promise(resolve=>readings.push({key,signal,resolve})),
    answer:()=>assert.fail("A late response reached the feedback logger"),
  }});
  async function show() {
    target = {key:{},kind:"heartRate",name:"Bike",question:"What was your average heart rate?",handsFree:true};
    refresh();
    await settle();
  }
  await show();
  assert.equal(readings.length,1);
  assert.deepEqual(native,[]);
  readings[0].resolve(true);
  await settle();
  const firstListen = native.at(-1);
  assert.equal(firstListen.type,"guidedListen");
  assert.equal([...timers.values()][0].delay,10000);

  await show();
  assert.equal(native.at(-1).type,"guidedStop");
  assert.equal(timers.size,0);
  assert.equal(readings.length,2);
  await listeners.get("rw-guided-result")({detail:{id:firstListen.id,text:"151"}});

  nodes.get("#liveCoachFeedbackStop").onclick();
  assert.equal(readings[1].signal.aborted,true);
  readings[1].resolve(true);
  await settle();
  refresh();
  await settle();
  assert.equal(readings.length,2);
  assert.equal(native.filter(message=>message.type === "guidedListen").length,1);

  await show();
  readings[2].resolve(true);
  await settle();
  [...timers.values()][0].callback();
  assert.equal(native.at(-1).type,"guidedStop");
  assert.match(nodes.get("#liveCoachStatus").textContent,/Mic off/);
  assert.equal(timers.size,0);
});

test("Live Coach applies the shared personality registry and intensity to Realtime instructions", async () => {
  const P = require("../public/coach-personalities");
  for (const [style,intensity] of [["drill","high"],["beginner","low"],["unknown",undefined]]) {
    await startCoachCall({name:"openai", key:"fixture"}, {sdp:offer, style, intensity, voice:"auto"}, async (_, req) => {
      const session = JSON.parse(req.body.get("session"));
      for (const line of P.deliveryFor(style,intensity)) assert.ok(session.instructions.includes(line), `${style}: ${line}`);
      assert.equal(session.audio.output.voice, P.get(style).autoVoice);
      assert.match(session.instructions, /never push anyone to lift through pain/);
      return new Response(answer);
    });
  }
});

test("Live Coach distinguishes known API quota and request throttling without exposing raw provider details", async () => {
  const provider={name:"openai",key:"fixture"};
  async function rejection(error,headers={}){
    try {
      await startCoachCall(provider,{sdp:offer},async()=>Response.json({error},{status:429,headers}));
      assert.fail("429 must reject");
    } catch(e){return e;}
  }
  const quota=await rejection({type:"insufficient_quota",code:"api_key_spend_limit_exceeded",message:"private project detail"},{"Retry-After":"27"});
  assert.equal(quota.status,429);
  assert.equal(quota.reason,"openai_realtime_quota");
  assert.equal(quota.retryAfter,undefined);
  assert.match(quota.message,/API key’s spending limit/);
  assert.doesNotMatch(quota.message,/private project detail/);
  const throttle=await rejection({type:"rate_limit_error",code:"slow_down",message:"private account detail"},{"Retry-After":"27"});
  assert.equal(throttle.reason,"openai_realtime_rate");
  assert.equal(throttle.retryAfter,27);
  assert.match(throttle.message,/at least 27 seconds/);
  assert.doesNotMatch(throttle.message,/private account detail/);
  const ambiguous=await rejection({message:"private detail"},{"Retry-After":"not seconds"});
  assert.equal(ambiguous.reason,"openai_realtime_limit");
  assert.match(ambiguous.message,/Check your API rate limits and billing/);
});

test("opt-in device routine readbacks use no provider when tap-to-speak resolves a local command",async()=>{
  const nodes=new Map(),events=new Map(),native=[],spoken=[],fetched=[];
  const dialog={isConnected:true,querySelector(id){
    if(!nodes.has(id))nodes.set(id,{pause(){},setAttribute(){},focus(){},play:async()=>{}});
    return nodes.get(id);
  }};
  const window={addEventListener:(k,cb)=>events.set(k,cb),
    SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{speak(c){spoken.push(c.text);c.onend();},cancel(){}},
  };
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"),"utf8"),{
    window,document:{body:{},hidden:false,addEventListener(){}},navigator:{},AbortSignal,AbortController,setTimeout,clearTimeout,
    MutationObserver:class{observe(){}},URL:{createObjectURL:()=>"blob:fixture",revokeObjectURL(){}},
    fetch:async(url)=>{fetched.push(url);return new Response('audio');},
  });
  window.RWLiveCoach.open({sheet:()=>dialog,deviceRoutineReadback:true,replyAudioAvailable:true,onDeviceCheckIn:true,
    native:event=>native.push(event),commandTurn:async text=>text==="Rest for 30 seconds"?{text:"Confirm rest for 30 seconds."}:null,
    speechTurn:async()=>"Rest lets you recover for the next set."});
  nodes.get("#liveCoachTurn").onclick();
  await events.get('rw-guided-result')({detail:{id:native.at(-1).id,text:"Rest for 30 seconds"}});
  assert.deepEqual(fetched,[]);
  assert.deepEqual(spoken,['Confirm rest for 30 seconds.']);
  nodes.get("#liveCoachTurn").onclick();
  await events.get('rw-guided-result')({detail:{id:native.at(-1).id,text:"Why do I need rest?"}});
  assert.deepEqual(fetched,['/api/guided-voice']);
});

test("automatic Realtime history retention is bounded, optional and keeps the voice direction",async()=>{
  const {realtimeTruncation}=require('../live-coach');
  for(const value of ['',null,'8000.0','20e3','-3000','999','17000'])assert.equal(realtimeTruncation(value),null);
  assert.deepEqual(realtimeTruncation('8000'),
    {type:'retention_ratio',retention_ratio:.8,token_limits:{post_instructions:8000}});
  const old=process.env.RW_REALTIME_HISTORY_LIMIT;
  process.env.RW_REALTIME_HISTORY_LIMIT='8000';
  try{
    await startCoachCall({name:'openai',key:'fixture'},{
      sdp:"v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",voice:'alloy',context:'Existing workout context from a fixture.'
    },async(_url,req)=>{
      const s=JSON.parse(req.body.get('session'));
      assert.equal(s.truncation.token_limits.post_instructions,8000);
      assert.match(s.instructions,/Existing workout context/);
      assert.equal(s.audio.output.voice,'alloy');
      assert.equal(req.redirect,'error');
      return new Response("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n");
    });
  }finally{
    if(old===undefined)delete process.env.RW_REALTIME_HISTORY_LIMIT;
    else process.env.RW_REALTIME_HISTORY_LIMIT=old;
  }
});
