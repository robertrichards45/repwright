// RW-P50.04: one coach identity across guided, live, voice-command and camera phone-voice fallback.
const test = require("node:test"), assert = require("node:assert");
const fs = require("fs"), path = require("path");
const P = require("../public/coach-personalities.js");

test("phone-voice fallback picks the same system voice every time", () => {
  const voices = [{name:"Fr", lang:"fr-FR", default:true}, {name:"Alex", lang:"en-US", localService:true}, {name:"Sam", lang:"en-GB", default:true}];
  assert.strictEqual(P.pickDeviceVoice(voices, "en-US").name, "Sam");
  assert.strictEqual(P.pickDeviceVoice(voices.slice(0,2), "en-US").name, "Alex");
  assert.strictEqual(P.pickDeviceVoice([], "en-US"), null);
  assert.strictEqual(P.pickDeviceVoice(voices, "de-DE").name, "Fr");
});

test("deviceCue applies the personality rate for the chosen intensity and the stable voice", () => {
  class U { constructor(t) { this.text = t; } }
  const env = {SpeechSynthesisUtterance:U, navigator:{language:"en-US"},
    speechSynthesis:{getVoices:() => [{name:"Alex", lang:"en-US", localService:true}]}};
  for (const id of P.ids) for (const intensity of ["low", "normal", "high"]) {
    const cue = P.deviceCue("Next set", id, intensity, env);
    assert.strictEqual(cue.rate, P.deviceRateFor(id, intensity));
    assert.strictEqual(cue.voice.name, "Alex");
  }
  assert.strictEqual(P.deviceCue("x", "calm", "normal", {}), null);
});

test("no screen builds its own phone-voice utterance", () => {
  const dir = path.join(__dirname, "..", "public");
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".js") && f !== "coach-personalities.js")) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/new\s+(?:window\.)?SpeechSynthesisUtterance\(/g)) {
      const line = src.slice(src.lastIndexOf("\n", m.index) + 1, src.indexOf("\n", m.index));
      assert.match(line, /deviceCue\(/, `${f} creates an utterance outside deviceCue: ${line.trim()}`);
    }
  }
});


// The native wake gate is independent of paid services and workout commands.
const W = require('../mobile/coach-wake.ts');
test('wake phrase follows configured identity and requires the full phrase', () => {
  for(const name of ['Coach','Steve','Jerome','Jaquan']){
    assert.strictEqual(W.matchesCoachWake(name,'Hey '+name,0.95,true),true);
    assert.strictEqual(W.matchesCoachWake(name,('HEY '+name+'!').toUpperCase(),0.95,true),true);
    assert.strictEqual(W.matchesCoachWake(name,name,0.95,true),false);
    assert.strictEqual(W.matchesCoachWake(name,'I said hey '+name,0.95,true),false);
    assert.strictEqual(W.matchesCoachWake(name,'Hey '+name+' do this',0.95,true),false);
  }
  assert.strictEqual(W.matchesCoachWake('Steve','Hey Coach',0.99,true),false);
  assert.strictEqual(W.matchesCoachWake('Steve','Hey Steven',0.99,true),false);
  assert.strictEqual(W.matchesCoachWake('','Hey Coach',0.9,true),true);
  assert.strictEqual(W.matchesCoachWake('<script>','Hey script',0.99,true),false);
});
test('wake detector rejects low, missing or invalid confidence and interim transcripts', () => {
  for(const confidence of [0.84,-1,NaN,Infinity,1.1,undefined,null,'0.99'])
    assert.strictEqual(W.matchesCoachWake('Steve','Hey Steve',confidence,true),false);
  assert.strictEqual(W.matchesCoachWake('Steve','Hey Steve',0.99,false),false);
  assert.strictEqual(W.matchesCoachWake('Steve','Hey Steve',0.85,true),true);
});

test('arbitrary names are not restricted to examples or filtered for profanity', () => {
  for (const [name, spoken] of [
    ['Hercules', 'Hey Hercules'], ['Jarvis', 'Hey Jarvis'],
    ['Asshole', 'Hey asshole'], ['Big Mike', 'Hey Big Mike'],
    ['Maverick', 'Hey Maverick'], ['Zorvani', 'Hey Zorvani'],
    ['Jean-Luc', 'Hey Jean-Luc'], ['O’Malley', "Hey O'Malley"],
    ['José', 'Hey José'], ['नमस्ते', 'Hey नमस्ते']
  ]) {
    assert.strictEqual(W.matchesCoachWake(name, spoken, 0.97, true), true, name);
    assert.strictEqual(W.matchesCoachWake(name, name, 0.97, true), false, name);
    assert.strictEqual(W.matchesCoachWake(name, 'Hey Coach', 0.97, true), false, name);
  }
});
test('unusable placeholder names do not silently arm a wake phrase', () => {
  for (const name of ['XXX', 'xxx', 'ZZZZ', '123', '🤖', '!!!', '<script>', 'a'.repeat(25)]) {
    assert.strictEqual(W.coachWakePhrase(name), null, name);
    assert.strictEqual(W.matchesCoachWake(name, 'Hey Coach', 0.99, true), false, name);
  }
});

test('settings and native wake matching agree, including the explicit fallback', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const helper = src.match(/function coachWakeName\(name=cnameOf\(\)\)\{[\s\S]*?\n\}/);
  assert.ok(helper, 'wake name helper exists');
  const pick = require('node:vm').runInNewContext(helper[0]+';coachWakeName');
  for (const name of ['Coach','Asshole','Big Mike','Zorvani','O’Malley','José','नमस्ते','XXX','123','🤖','!!!','<script>','']) {
    const expected = W.coachWakePhrase(name) || 'hey coach';
    assert.strictEqual(W.coachWakePhrase(pick(name)), expected, name);
    assert.strictEqual(W.matchesCoachWake(pick(name), expected, 0.97, true), true, name);
  }
  assert.match(src, /Hands-free wake phrase: “Hey \$\{esc\(coachWakeName\(\)\)\}”/);
  assert.match(src, /const name=coachWakeName\(\);\s*if\(coachWakeArmed!==name\)/);
});

function nativeWakeHarness({nativeAudio=false}={}) {
  // Exercise the real native module's control flow without an iPhone or network.
  const source = require('node:module').stripTypeScriptTypes(
    fs.readFileSync(path.join(__dirname,'..','mobile','guided-native.ts'),'utf8').replace(/\r\n/g,'\n')
  ).replace(/^import .*\n/gm,'').replace(/\bexport (?=(?:async )?function)/g,'');
  const events = new Map(), timers = new Map(), starts = [];
  let now = 1000, sequence = 0, aborts = 0, granted = true, supported = true, audioMode;
  const state = {currentState:'active'};
  const recognition = {
    supportsOnDeviceRecognition:()=>supported,
    requestPermissionsAsync:async()=>({granted}),getPermissionsAsync:async()=>({granted}),
    addListener(name,callback){events.set(name,callback);return {remove(){if(events.get(name)===callback)events.delete(name);}};},
    start(options){starts.push(options);},abort(){aborts++;}
  };
  class FakeFile {constructor(){this.exists=false;this.uri='file:///fixture';}create(){this.exists=true;}async write(){}delete(){this.exists=false;}}
  const schedule = (callback,delay)=>{timers.set(++sequence,{callback,delay});return sequence;};
  const sandbox = {AppState:state,recognition,Date:{now:()=>now},setTimeout:schedule,clearTimeout:id=>timers.delete(id),
    coachWakePhrase:W.coachWakePhrase,matchesCoachWake:W.matchesCoachWake,parseCoachWake:W.parseCoachWake,WAKE_COOLDOWN_MS:W.WAKE_COOLDOWN_MS,File:FakeFile,Paths:{cache:'fixture'},
    setAudioModeAsync:()=>new Promise(resolve=>{audioMode=resolve;}),
    createAudioPlayer:()=>({addListener:()=>({remove(){}}),remove(){},play(){}}),
    // The app's one audio session (owner report 2026-12-28). Off by default: older builds use the fallback player.
    nativeAudioAvailable:nativeAudio,audioPrepare:async()=>true,audioBusy:()=>!!nativeFinish,audioStop:async()=>{nativeFinish?.(false);},
    audioPlay:(base64,duck)=>{nativeCalls.push({base64,duck});return new Promise(resolve=>{nativeFinish=ok=>{nativeFinish=undefined;resolve(ok);};});},
    audioTone:async(...args)=>{nativeCalls.push({tone:args});return true;},audioPlayFile:async()=>true,audioSpeak:async()=>true,
    // Apple Music guard around each microphone start (owner report 2026-12-29): no Apple Music in these tests.
    appleMusicState:()=>musicGate?musicGate.promise:Promise.resolve(musicState),guardAppleMusicAcrossMicStart:(before,_wanted,where)=>{musicGuards.push({before,where});}};
  let musicState=null, musicGate=null; const musicGuards=[];
  let nativeFinish; const nativeCalls=[];
  const api = require('node:vm').runInNewContext(source+';({listenForCoachWake,stopCoachWake,requestCoachWakePermission,listenOnce,playGuidedCue,stopGuidedPlayback,stopGuidedNative,resetWakeBackoff,playCoachTone})',sandbox);
  return {api,events,timers,starts,state,nativeCalls,musicGuards,setMusicState:v=>{musicState=v;},
    holdMusicState:()=>{let resolve;musicGate={promise:new Promise(r=>{resolve=r;}),release:v=>{musicGate=null;resolve(v);}};return musicGate;},finishNative:ok=>nativeFinish?.(ok),get aborts(){return aborts;},get audioModeRequested(){return !!audioMode;},advance:ms=>{now+=ms;},
    deny:()=>{granted=false;},unsupported:()=>{supported=false;},audioReady:()=>audioMode?.(),
    result:(transcript,confidence=0.98,isFinal=true)=>events.get('result')?.({results:[{transcript,confidence}],isFinal})};
}
test('native wake listener is local-only, bounded, rename-aware and ignores stale events',async()=>{
  const h=nativeWakeHarness();let hits=0;
  const listen=(name='Asshole')=>h.api.listenForCoachWake(name,()=>hits++);
  assert.equal(await h.api.requestCoachWakePermission(),true);
  await listen();await listen();
  assert.equal(h.starts.length,1);
  assert.equal(h.starts[0].requiresOnDeviceRecognition,true);
  assert.equal(h.starts[0].iosVoiceProcessingEnabled,false);
  assert.equal(h.starts[0].iosCategory.mode,'default');
  assert.ok(h.starts[0].iosCategory.categoryOptions.includes('mixWithOthers'));
  assert.ok(h.starts[0].iosCategory.categoryOptions.includes('allowBluetoothA2DP'));
  assert.ok(!h.starts[0].iosCategory.categoryOptions.includes('allowBluetooth'));
  assert.equal(h.starts[0].contextualStrings[0],'hey asshole');
  h.result('Hey asshole',0.84);h.result('Hey asshole',0.98,false);h.result('I said Hey asshole');
  assert.equal(hits,0);
  const late=h.events.get('result');
  h.result('Hey asshole');
  assert.equal(hits,1);assert.equal(h.aborts,1);assert.equal(h.timers.size,0);assert.equal(h.events.size,0);
  late({results:[{transcript:'Hey asshole',confidence:0.98}],isFinal:true});
  assert.equal(hits,1);
  await listen();assert.equal(h.starts.length,1);
  h.advance(1500);await listen('Big Mike');
  assert.equal(h.starts[1].contextualStrings[0],'hey big mike');
  h.state.currentState='background';h.result('Hey Big Mike');
  assert.equal(hits,1);assert.equal(h.events.size,0);
  await listen();assert.equal(h.starts.length,2);
  h.state.currentState='active';h.advance(2000);await listen();h.events.get('error')();
  assert.equal(h.timers.size,0);assert.equal(h.events.size,0);
  h.advance(999);await listen();assert.equal(h.starts.length,3);
  h.advance(1);h.deny();await listen();assert.equal(h.starts.length,3);
});
test('native wake retries transient failures within a cap and keeps final trailing commands',async()=>{
  const h=nativeWakeHarness(), hits=[];
  const listen=()=>h.api.listenForCoachWake('Coach',d=>hits.push(d.trailingCommand));
  for(const delay of [1000,2000,4000,8000,15000,15000]){
    await listen();
    const starts=h.starts.length;
    h.events.get('error')();
    h.advance(delay-1);await listen();assert.equal(h.starts.length,starts);
    h.advance(1);
  }
  await listen();assert.equal(h.starts.at(-1).interimResults,true);
  h.result('Hey Coach',0.96,false);
  assert.ok([...h.timers.values()].some(t=>t.delay===550));
  h.result('Hey Coach log 8 reps',0.96,false);
  assert.ok(![...h.timers.values()].some(t=>t.delay===550));
  h.result('Hey Coach log 8 reps at 185',0.91,true);
  assert.deepEqual(hits,['log 8 reps at 185']);assert.equal(h.timers.size,0);
  h.advance(1700);await listen();
  h.result('Hey Coach',-1,false);
  assert.ok(![...h.timers.values()].some(t=>t.delay===550));
  h.result('Hey Coach',0.96,false);
  [...h.timers.values()].find(t=>t.delay===550).callback();
  assert.deepEqual(hits,['log 8 reps at 185',null]);assert.equal(h.timers.size,0);
});

test('native audio preparation reserves the microphone even before the player exists',async()=>{
  const h=nativeWakeHarness();
  const preparing=h.api.playGuidedCue('YQ==');
  await Promise.resolve();await Promise.resolve();
  h.advance(3000);
  await h.api.listenForCoachWake('Coach',()=>assert.fail('playback must own audio'));
  assert.equal(h.starts.length,0);
  h.audioReady();await preparing;
  await h.api.listenForCoachWake('Coach',()=>assert.fail('playback must own audio'));
  assert.equal(h.starts.length,0);
  h.api.stopGuidedNative();
  await h.api.listenForCoachWake('Coach',()=>{});
  assert.equal(h.starts.length,1);
  h.api.stopGuidedNative();
  assert.equal(h.events.size,0);assert.equal(h.timers.size,0);
});

test('music stays on: with the app\'s one audio session a Coach cue never switches the audio setup (owner report 2026-12-28)',async()=>{
  const h=nativeWakeHarness({nativeAudio:true});
  let hits=0;
  await h.api.listenForCoachWake('Coach',()=>hits++);
  assert.equal(h.starts.length,1);
  h.result('Hey Coach',0.96,false);
  const pending=[...h.timers.values()].find(t=>t.delay===550);
  const cue=h.api.playGuidedCue('YQ==');
  await Promise.resolve();
  assert.deepEqual(h.nativeCalls,[{base64:'YQ==',duck:false}],'speech mixes without lowering music');
  assert.equal(h.audioModeRequested,false,'the old player never reconfigures the audio');
  assert.equal(h.aborts,0,'no mic teardown during a cue');
  h.result('Hey Coach');
  assert.equal(hits,0);
  assert.equal(await h.api.playCoachTone(660,0.2,0.3),false,'no tone over Coach talking');
  h.finishNative(true);await cue;
  h.result("Hey Coach");assert.equal(hits,0,"ignore speech tail");
  assert.equal(await h.api.playCoachTone(660,0.2,0.3),true,'after the cue, timer tones play again');
  h.advance(3000);
  await h.api.listenForCoachWake('Coach',()=>{});
  assert.equal(h.starts.length,1,'the same microphone remains active');
  pending.callback();
  assert.equal(hits,0,'pre-cue interim cannot fire later');
  h.result('Hey Coach');
  assert.equal(hits,1,'a real wake works after the cue');
  h.api.stopGuidedNative();
});

test('browser wake bounds failures, restores audio routing and serializes handoff',()=>{
  const src=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
  const body=src.slice(src.indexOf('let coachWakeEpoch='),src.indexOf('function coachWakeAllowed(){'));
  let now=1000,seq=0,opens=0;
  const timers=new Map(), starts=[], notices=[], navigator={audioSession:{type:'playback'}};
  class Recognition{constructor(){starts.push(this)}start(){}abort(){this.aborted=true}}
  let api;
  const env={window:{SpeechRecognition:Recognition},navigator,Date:{now:()=>now},
    setTimeout:(cb,delay)=>{timers.set(++seq,{cb,delay});return seq},clearTimeout:id=>timers.delete(id),
    toast:msg=>notices.push(msg),coachWakeAllowed:()=>true,coachWakeName:()=> 'Coach',
    location:{hash:'#train'},liveCoach:()=>{opens++},stopCoachWakeBridge:()=>api.stop()};
  api=require('node:vm').runInNewContext(body+';({poll:pollBrowserWake,stop:stopBrowserWake,enable(){browserWakeReady=true;browserWakeRetryAt=0;browserWakeFailures=0},state(){return {browserWakeReady,coachWakeOpening}}})',env);
  api.enable();api.poll('Coach',0);
  assert.equal(navigator.audioSession.type,'auto');
  starts.at(-1).onerror({error:'network'});assert.equal(navigator.audioSession.type,'playback');
  now+=5000;api.poll('Coach',0);starts.at(-1).onerror({error:'network'});
  now+=10000;api.poll('Coach',0);starts.at(-1).onerror({error:'network'});
  assert.equal(api.state().browserWakeReady,false);assert.equal(notices.length,1);
  now+=60000;api.poll('Coach',0);assert.equal(starts.length,3);
  api.enable();api.poll('Coach',0);
  const recognition=starts.at(-1);
  recognition.onstart();
  recognition.onresult({resultIndex:0,results:[null]});
  recognition.onresult({resultIndex:0,results:[{isFinal:true,0:{transcript:'hey coach',confidence:0.95}}]});
  assert.equal(recognition.aborted,undefined,"do not abort in the result callback");assert.equal(opens,0);
  api.poll('Coach',0);assert.equal(starts.length,4);
  const flush=delay=>{for(const [id,t] of [...timers])if(t.delay===delay){timers.delete(id);t.cb()}};
  flush(0);assert.equal(recognition.aborted,true);assert.equal(opens,0);
  flush(800);assert.equal(opens,1);assert.equal(api.state().coachWakeOpening,false);
  flush(2000);
});

test('native rapid terminal events back off without aborting a completed audio session',async()=>{
  const h=nativeWakeHarness();
  const listen=()=>h.api.listenForCoachWake('Coach',()=>assert.fail('no wake'));
  for(const delay of [1000,2000,4000]){
    await listen();const started=h.starts.length;h.events.get('end')();
    h.advance(delay-1);await listen();assert.equal(h.starts.length,started);h.advance(1);
  }
  assert.equal(h.starts.length,3);assert.equal(h.aborts,0);
  await listen();assert.equal(h.starts.length,4);
  h.api.stopCoachWake();assert.equal(h.aborts,1);
});
test('browser restores after one unexpected shutdown with delay and stops after repeated failure',async()=>{
  const src=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
  const body=src.slice(src.indexOf('let coachWakeEpoch='),src.indexOf('function coachWakeAllowed(){'));
  const values=new Map(), sessionStorage={setItem:(k,v)=>values.set(k,v),getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k)};
  const notices=[], S={settings:{coachWakeEnabled:true}};
  let starts=0;
  class Recognition{start(){starts++}abort(){}}
  const env={window:{SpeechRecognition:Recognition},navigator:{audioSession:{type:'auto'}},sessionStorage,localStorage:{getItem:()=> 'provider'},S,
    toast:msg=>notices.push(msg),syncCoachWake:()=>{},setTimeout:()=>1,clearTimeout:()=>{},Date};
  const h=require('node:vm').runInNewContext(body+';({lease:browserWakeLease,interrupted:browserWakeWasInterrupted,restore:restoreBrowserWake,poll:pollBrowserWake,stop:stopBrowserWake,ready:()=>browserWakeReady})',env);
  h.lease(true);await h.restore();
  assert.equal(h.ready(),true);assert.equal(S.settings.coachWakeEnabled,true);assert.equal(notices.length,0);
  h.poll('Coach',0);assert.equal(starts,0,"delayed recovery");
  await h.restore();assert.equal(h.ready(),false);assert.equal(notices.length,1);
  h.lease(false);await h.restore();assert.equal(h.ready(),true);
  assert.equal(S.settings.coachWakeEnabled,true);
});

test('wake command capture keeps music mixing and ordinary tap retains existing voice processing',async()=>{
  const h=nativeWakeHarness();
  const output=[];
  await h.api.listenOnce(result=>output.push(result),true);
  assert.equal(h.starts.length,1);
  assert.equal(h.starts[0].iosVoiceProcessingEnabled,false);
  assert.equal(h.starts[0].iosCategory.mode,'default');
  assert.ok(h.starts[0].iosCategory.categoryOptions.includes('mixWithOthers'));
  assert.ok(h.starts[0].iosCategory.categoryOptions.includes('allowBluetoothA2DP'));
  assert.ok(!h.starts[0].iosCategory.categoryOptions.includes('allowBluetooth'));
  h.result('Play workout music');
  assert.equal(output[0].text,'Play workout music');
  await h.api.listenOnce(result=>output.push(result));
  assert.equal(h.starts.length,2);
  assert.equal(h.starts[1].iosVoiceProcessingEnabled,true);
  assert.ok(h.starts[1].iosCategory.categoryOptions.includes('allowBluetooth'));
  h.events.get('end')();
  assert.equal(output.length,2);
  assert.equal(h.timers.size,0);
});

test('browser music priority pauses auto wake without changing stored wake preference or native behavior',()=>{
  const src=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
  const helper=src.slice(src.indexOf('function browserMusicPriority(){'),src.indexOf('function coachWakeSupported(){'));
  const gate=src.slice(src.indexOf('function nativeWakePermissionOwnsStart(){'),src.indexOf('function stopCoachWakeBridge(){'));
  const window={},values=new Map(),S={settings:{coachWakeEnabled:true,coachMicMuted:false}};
  const document={hidden:false,activeElement:null};
  let now=0;
  const env={window,localStorage:{getItem:key=>values.get(key)??null},S,document,appLoaded:true,peerWakeMuted:false,
    nativeWakePermission:null,coachWakePermissionEpoch:2,performance:{now:()=>now},
    coachWakeSupported:()=>true,$:()=>null,nativeGuidedCaptureId:null,privateWorkoutDictation:null,
    completedRecapSpeech:null,timerMedia:null,deviceMicCheck:null,quickBodyListen:null};
  const run=require('node:vm').runInNewContext(helper+gate+';({priority:browserMusicPriority,allowed:coachWakeAllowed})',env);
  assert.equal(run.allowed(),true);
  values.set('br-browser-music-priority-v1','1');
  assert.equal(run.allowed(),false);assert.equal(S.settings.coachWakeEnabled,true);
  window.RW_NATIVE={coachWake:true};
  assert.equal(run.allowed(),true);
  env.nativeWakePermission={epoch:2,postedAt:0,granted:null};
  assert.equal(run.allowed(),false);
  now=20000;
  assert.equal(run.allowed(),true);
  env.nativeWakePermission.granted=false;
  assert.equal(run.allowed(),false);
  env.nativeWakePermission.granted=true;
  assert.equal(run.allowed(),true);
  env.nativeWakePermission={epoch:1,postedAt:null,granted:false};
  assert.equal(run.allowed(),true);
  delete window.RW_NATIVE;values.set('br-browser-music-priority-v1','0');
  assert.equal(run.allowed(),true);
  env.peerWakeMuted=true;
  assert.equal(run.allowed(),false);
  window.RW_NATIVE={coachWake:true};
  assert.equal(run.allowed(),false);
  assert.equal(S.settings.coachWakeEnabled,true);
  assert.match(src,/id="browserMusicPrioritySetting"/);
});

// Owner report 2026-12-29 (newest build): Apple Music stopped the instant the microphone started again (closing
// Workout music, after Coach's rest-over line, at a voice check-in). Each microphone start reads Apple Music first and
// hands that to the guard, which resumes it if iPhone paused it.
test('every microphone start passes Apple Music\'s state to the guard: the wake listener and a music-preserving check-in', async()=>{
  const h=nativeWakeHarness();h.setMusicState('playing');
  assert.equal(await h.api.requestCoachWakePermission(),true);
  await h.api.listenForCoachWake('Coach',()=>{});
  assert.equal(h.starts.length,1);
  assert.deepEqual(h.musicGuards,[{before:'playing',where:'wake'}]);
  h.api.stopCoachWake();
  const c=nativeWakeHarness();c.setMusicState('paused');
  await c.api.listenOnce(()=>{},true);
  assert.deepEqual(c.musicGuards,[{before:'paused',where:'listen'}],'the guard decides; paused music is left alone there');
  const d=nativeWakeHarness();d.setMusicState('playing');
  await d.api.listenOnce(()=>{});
  assert.deepEqual(d.musicGuards,[],'an ordinary tap-to-talk check-in (voice processing on) is unchanged');
});

test('a check-in cancelled or backgrounded while Apple Music is being read never starts the microphone (Codex P2 on #1320)', async()=>{
  for (const how of ['stop','background']) {
    const h=nativeWakeHarness();const gate=h.holdMusicState();const out=[];
    const pending=h.api.listenOnce(r=>out.push(r),true);
    await new Promise(r=>setImmediate(r));
    if(how==='stop')h.api.stopGuidedNative();else h.state.currentState='background';
    gate.release('playing');await pending;
    assert.equal(h.starts.length,0,how);
    assert.deepEqual(h.musicGuards,[],how);
  }
});

for (const interrupted of [false,true]) test('wake waits 2200ms after '+(interrupted?'cancelled':'completed')+' native speech', async()=>{
  const h=nativeWakeHarness({nativeAudio:true});
  const cue=h.api.playGuidedCue('YQ==');
  await Promise.resolve();
  if(interrupted) h.api.stopGuidedPlayback();
  else h.finishNative(true);
  await cue;
  h.advance(2199);
  await h.api.listenForCoachWake('Coach',()=>{});
  assert.equal(h.starts.length,0,'no early microphone restart');
  h.advance(1);
  await h.api.listenForCoachWake('Coach',()=>{});
  assert.equal(h.starts.length,1,'ready once the speech tail has cleared');
  h.api.stopGuidedNative();
});

test('recognition ending during the speech tail cannot shorten the restart delay',async()=>{
  const h=nativeWakeHarness({nativeAudio:true});
  const poll=()=>h.api.listenForCoachWake('Coach',()=>{});
  await poll();
  h.advance(6000);
  const cue=h.api.playGuidedCue('YQ==');
  h.finishNative(true);
  await cue;
  h.events.get('end')();
  h.advance(2199);
  await poll();
  assert.equal(h.starts.length,1);
  h.advance(1);
  await poll();
  assert.equal(h.starts.length,2);
  h.api.stopGuidedNative();
});
