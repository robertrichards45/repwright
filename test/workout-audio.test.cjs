const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const app=readFileSync(require.resolve('../public/app.js'),'utf8');
const sourceText=app.slice(app.indexOf('async function playWorkoutPrompt('),app.indexOf('function timerSignal('));

function fixture({neverResume=false,neverEnd=false}={}){
  const timers=new Map();let id=0;
  const track={starts:0,stops:0,disconnects:0};
  const source={connect(){},start(){track.starts++;if(!neverEnd)queueMicrotask(()=>this.onended?.());},stop(){track.stops++;},disconnect(){track.disconnects++;}};
  const actx={resume:()=>neverResume?new Promise(()=>{}):Promise.resolve(),decodeAudioData:()=>Promise.resolve({duration:2}),
    createBufferSource:()=>source,destination:{}};
  const context={actx,setTimeout(fn,ms){timers.set(++id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}};
  const play=runInNewContext(sourceText+'\nplayWorkoutPrompt',context);
  return {play,track,timers,expire(ms){for(const t of [...timers.values()])if(t.ms===ms)t.fn();}};
}
const clip={arrayBuffer:async()=>new ArrayBuffer(8)};
test('a valid clip finishes without residual timers; its length is not capped by a startup deadline',async()=>{
  const f=fixture();
  assert.equal(await f.play(clip,new AbortController().signal),true);
  assert.deepEqual(f.track,{starts:1,stops:0,disconnects:1});
  assert.equal(f.timers.size,0);
});
test('stalled audio startup falls back without playing, even if resume has not resolved',async()=>{
  const f=fixture({neverResume:true});
  const play=f.play(clip,new AbortController().signal);
  f.expire(3500);
  assert.equal(await play,false);
  assert.equal(f.track.starts,0);
  assert.equal(f.timers.size,0);
});
test('cancelling or losing completion ends exactly once rather than leaving the prompt hanging',async()=>{
  for(const mode of ['abort','stalled']){
    const f=fixture({neverEnd:true}), controller=new AbortController();
    const play=f.play(clip,controller.signal);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(f.track.starts,1);
    if(mode==='abort')controller.abort();
    else f.expire(4500);
    assert.equal(await play,false);
    assert.deepEqual(f.track,{starts:1,stops:1,disconnects:1});
    assert.equal(f.timers.size,0);
  }
});
const mediaSource=app.slice(app.indexOf('function protectWorkoutMusicFromTimerMedia('),app.indexOf('let timerAudioVisit='));
function mediaFixture({ios=false,playing=false,stale=false}={}){
  const players=[], refreshes=[];
  const document=Object.assign(new EventTarget(),{hidden:false});
  const Audio=class extends EventTarget {
    constructor(url){super();this.src=url;players.push(this);}
    play(){return new Promise(resolve=>{this.started=resolve;});}
    pause(){this.paused=true;}
  };
  const play=runInNewContext(mediaSource+'\nplayTimerMedia', {
    document,window:{Audio,...(ios?{RW_NATIVE:{platform:"ios"}}:{})},
    premiumBridge:{workoutMusicObservedPlaying:()=>playing,staleAppleTimerObservation:()=>stale,
      protectAppleMusicAtTimerFallback:()=>new Promise(resolve=>refreshes.push(resolve))},
    S:{settings:{sound:true}},localTimerWave:()=>null,
    URL:{createObjectURL:()=>'blob:test',revokeObjectURL(){}},setTimeout:()=>1,clearTimeout(){},
  });
  return {play,players,refreshes};
}
test('a timer-check chime never replaces an actual workout alarm, but an alarm can replace the check', async()=>{
  const f=mediaFixture();
  const alarm=f.play(880,new AbortController().signal);
  const diagnostic=new AbortController();
  const check=f.play(660,diagnostic.signal,true);
  assert.equal(f.players.length,1,"no diagnostic player while a known workout alarm is pending");
  assert.equal(f.players[0].paused,undefined);
  assert.equal(await check,"busy");
  f.players[0].started();
  assert.equal(await alarm,true);
  f.players[0].dispatchEvent(new Event('ended'));
  const testRun=f.play(660,diagnostic.signal,true);
  assert.equal(f.players.length,2);
  const realRun=f.play(880);
  assert.equal(f.players.length,3);
  assert.equal(f.players[1].paused,true);
  assert.equal(await testRun,"busy");
  f.players[2].started();
  assert.equal(await realRun,true);
});

test('verified foreground iPhone music prevents an exclusive fallback without creating or pausing a player',async()=>{
  const protectedIOS=mediaFixture({ios:true,playing:true});
  assert.equal(await protectedIOS.play(880),"musicProtected");
  assert.equal(protectedIOS.players.length,0);
  const notPlaying=mediaFixture({ios:true,playing:false});
  const alarm=notPlaying.play(880);
  assert.equal(notPlaying.players.length,1);
  notPlaying.players[0].started();
  assert.equal(await alarm,true);
});

test("aged Apple Music never restarts a superseded timer or delays a short tick",async()=>{
  const f=mediaFixture({ios:true,stale:true});
  assert.equal(await f.play(660,undefined,false,undefined,true),"musicProtected");
  assert.equal(f.refreshes.length,0);
  let current=true;
  const previous=f.play(880,undefined,false,()=>current);
  assert.equal(f.refreshes.length,1);
  assert.equal(f.players.length,0);
  current=false;
  f.refreshes[0](false);
  assert.equal(await previous,false);
  assert.equal(f.players.length,0);
  const valid=f.play(880);
  f.refreshes[1](false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.refreshes.length,2,"one playback refresh per alarm");
  assert.equal(f.players.length,1);
  f.players[0].started();
  assert.equal(await valid,true);
});

const alarmSource=app.slice(app.indexOf("function protectWorkoutMusicFromTimerMedia("),app.indexOf("function restBelongsToSet("));
const peerPolicySource=app.slice(app.indexOf("let peerWorkoutChimeMuted="),app.indexOf("let cardioChime = null;"));
function restAlarmFixture(mode){
  const tracks={oscillators:0,players:[],notifications:0};
  const document=Object.assign(new EventTarget(),{hidden:mode==="notification"});
  const Audio=class extends EventTarget{
    constructor(src){super();this.src=src;tracks.players.push(this);}
    play(){return new Promise(resolve=>{this.didPlay=resolve;});}
    pause(){this.paused=true;}
  };
  const actx=mode==="oscillator"?{state:"suspended"}:null;
  let resume, ready;
  const arm=()=>new Promise(resolve=>{resume=()=>{actx.state="running";resolve(actx);};});
  const navigator={serviceWorker:{ready:new Promise(resolve=>{ready=()=>resolve({showNotification(){tracks.notifications++;}});})}};
  let peerSound=true;
  const fixture=runInNewContext(peerPolicySource+alarmSource+
    "\n({end(inApp){restEnd=0;restDone(inApp);}, replace(next){ACTIVE=next;restoreSavedRestClock(ACTIVE);}, probe:refreshWorkoutChimePolicyFromPeer})",{
    cardioChime:null,phaseAlarm:null,RWDB:{get:async()=>({settings:{sound:peerSound}})},
    ACTIVE:{id:"workout-1"},restEnd:0,restFor:"",restCompletion:null,$:()=>null,S:{settings:{sound:true,notify:true}},
    document,window:{Audio,Notification:{}},Notification:{permission:"granted"},navigator,
    actx,armWorkoutAudio:arm,localTimerWave:()=>null,URL:{createObjectURL:()=>"blob:test",revokeObjectURL(){}},
    setTimeout:()=>1,clearTimeout(){},AbortController,performance:{now:()=>0},
    playLocalTimerTone(ctx,frequency,volume,duration,signal){
      if(ctx?.state!=="running"||signal?.aborted)return false;
      tracks.oscillators++;return true;
    },guide:{enabled:()=>false}
  });
  return {fixture,tracks,resume:()=>resume(),ready:()=>ready(),
    peerSound(value){peerSound=value;fixture.probe();}};
}
const flushAlarm=()=>new Promise(resolve=>setImmediate(resolve));
test("rearming or leaving a workout invalidates its old pending oscillator",async()=>{
  const f=restAlarmFixture("oscillator");
  f.fixture.end();
  f.fixture.replace({id:"workout-1",restEnd:Date.now()+60000});
  f.resume();await flushAlarm();
  assert.equal(f.tracks.oscillators,0);
  f.fixture.end();await flushAlarm();
  assert.equal(f.tracks.oscillators,1,"a later valid alarm still plays");
});
test("a saved peer opt-out stops the queued rest chime and peer opt-in cannot start another",async()=>{
  const f=restAlarmFixture("oscillator");
  f.fixture.end();
  f.peerSound(false);
  await flushAlarm();
  f.resume();await flushAlarm();
  assert.equal(f.tracks.oscillators,0);
  f.peerSound(true);
  await flushAlarm();
  f.fixture.end();await flushAlarm();
  assert.equal(f.tracks.oscillators,0);
});
test("a pending backup media player is stopped when a new rest takes over",async()=>{
  const f=restAlarmFixture("media");
  f.fixture.end();
  assert.equal(f.tracks.players.length,1);
  const previous=f.tracks.players[0];
  f.fixture.replace({id:"workout-1",restEnd:Date.now()+60000});
  assert.equal(previous.paused,true);
  previous.didPlay();await flushAlarm();
  assert.equal(previous.src,"");
  f.fixture.end();
  assert.equal(f.tracks.players.length,2,"a later valid alarm still gets a backup player");
});
test("a deferred browser rest notification cannot outlive the expired workout",async()=>{
  const f=restAlarmFixture("notification");
  f.fixture.end(false);
  f.fixture.replace({id:"workout-2",restEnd:Date.now()+60000});
  f.ready();await flushAlarm();
  assert.equal(f.tracks.notifications,0);
  f.fixture.end(false);await flushAlarm();
  assert.equal(f.tracks.notifications,1,"a still-current completion may notify");
});

const launch=readFileSync(require.resolve('../public/forged-launch.js'),'utf8');
function launchFixture({stored=null,preview=false,ambient=true,audioType=null,audioState="inactive",hash="",hidden=false,reduced=false}={}){
  const nodes=[],listeners={},track={starts:0,closes:0,samples:null,gain:null},timers=[];
  function el(tag){
    return {tag,children:[],attrs:{},style:{},dataset:{},classList:{add(){},contains(){return false;}},prepend(x){this.children.unshift(x);},replaceWith(){},append(...items){this.children.push(...items);},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this[k]=fn;},remove(){this.removed=true;},contains(){return false;}};
  }
  const body=el('body'),head=el('head'),replay=el('button');
  body.hasAttribute=()=>preview;
  const doc={body,head,hidden,createElement:el,createElementNS:(_,tag)=>el(tag),getElementById:()=>replay,addEventListener(k,fn){listeners[k]=fn;}};
  class AudioContext{
    constructor(){this.state='running';this.sampleRate=24000;this.currentTime=0;}
    close(){track.closes++;return Promise.resolve();}
    createBuffer(_,n){track.samples=new Float32Array(n);return {getChannelData:()=>track.samples};}
    createBufferSource(){return {connect(){},start(at){track.starts++;track.at=at;}};}
    createGain(){return {gain:{set value(v){track.gain=v;}},connect(){}};}
    decodeAudioData(bytes,ok){track.decoded=bytes.byteLength;const b={duration:3.155};if(ok)ok(b);return Promise.resolve(b);}
  }
  const window={AudioContext,addEventListener(){}};
  const ctx={document:doc,window,location:{hash},navigator:{audioSession:{type:audioType || (ambient?'ambient':'playback'),state:audioState}},performance:{getEntriesByType:()=>[],now:()=>0},
    sessionStorage:{getItem:()=>null,setItem(){}},localStorage:{getItem:()=>stored},matchMedia:()=>({matches:reduced}),Image:function(){return Object.assign(el('img'),{complete:true,naturalWidth:1,decode:()=>Promise.resolve()});},
    atob, setTimeout(fn,ms){timers.push({fn,ms});return timers.length;},clearTimeout(){},requestAnimationFrame(fn){fn();},
    fetch:async url=>{track.fetched=url;return {ok:true,arrayBuffer:async()=>new ArrayBuffer(36972)};}};
  runInNewContext(launch,ctx);
  return {body,replay,track,timers,listeners,window};
}
const settle=()=>new Promise(r=>setImmediate(r));
async function started(opts){                    // start the sequence (art wait elapsed) and let the sound decode
  const f=launchFixture(opts), wait=f.timers.find(t=>t.ms===1800||t.ms===700);
  if(wait) wait.fn();
  for(let i=0;i<6;i++) await settle();
  return f;
}
test('intro contains only Skip, keeps the four-second timeline and uses the pre-rendered concrete fracture',async()=>{
  const f=await started({stored:'0'}),overlay=f.body.children[0];
  const controls=overlay.children.find(c=>c.className==='br-launch-controls');
  assert.equal(controls.children.length,1);
  assert.equal(controls.children[0].textContent,'Skip');
  assert.ok(f.timers.some(t=>t.ms===400),'impact marker at 0.40 s');
  assert.ok(f.timers.some(t=>t.ms===3280),'hand-over check at 3.28 s');
  assert.ok(launch.includes('const IMPACT_MS = 400, LAUNCH_MS = 4000'));
  assert.match(launch,/CRACK_SRC = "brand\/fp\/impact-concrete.webp"/);
  assert.match(launch,/@keyframes brHeavyStrike\{0%,6\.2%\{opacity:0/,'dark surface first, then the emblem accelerates');
  assert.match(launch,/10%\{opacity:1;transform:scale\(\.9\)/,'emblem lands at 10% of 4 s (0.40 s)');
  assert.doesNotMatch(launch,/createOscillator|createBuffer\(|Math\.random/,'nothing is synthesised or randomised at launch');
  assert.equal(f.track.starts,0);
  assert.equal(f.track.fetched,undefined,'sound off: the sound file is not even fetched');
  assert.doesNotMatch(app,/launchSoundSetting|br-forged-launch-sound-v1/);
});
test('intro is silent in all audio modes and ignores old sound preferences',async()=>{
  for(const options of [{stored:'1'},{stored:'0'},{audioType:'auto'},{audioType:'play-and-record'},{audioType:'ambient',audioState:'active'},{audioType:'ambient',audioState:'interrupted'},{reduced:true}]){
    const f=await started(options);
    assert.equal(f.track.starts,0);
    assert.equal(f.track.fetched,undefined);
  }
  assert.equal(launchFixture({hash:'#train'}).body.children.length,0);
  const f=launchFixture({stored:'1',preview:true});
  f.replay.click();
  for(let i=0;i<6;i++)await settle();
  assert.equal(f.track.starts,0);
  assert.equal(f.track.fetched,undefined);
  assert.doesNotMatch(launch,/AudioContext|audioSession|thunder-impact|fetch\(/);
  assert.match(app,/appLoaded && !window\.__brIntroPending && !browserMusicPriority\(\) && coachWakeSupported\(\)/);
});

test('boot guard and launch are preloaded and start before the ordered deferred app modules',()=>{
  const html=readFileSync(require.resolve('../public/index.html'),'utf8');
  assert.ok(html.indexOf('<script src="boot-guard.js"></script>') < html.indexOf('<script src="forged-launch.js"></script>'));
  assert.ok(html.indexOf('<script src="forged-launch.js"></script>') < html.indexOf('<script src="db.js" defer></script>'));
  assert.ok(html.includes('<link rel="preload" href="forged-launch.js" as="script">'));
  for (const asset of ['shield-216.webp','wordmark-900.webp','impact-concrete.webp']) assert.ok(html.includes(`<link rel="preload" href="brand/fp/${asset}" as="image" fetchpriority="high">`),asset);
  assert.doesNotMatch(html,/thunder-impact\.m4a/);
  assert.ok(html.includes('<script src="app.js" defer></script>'));
  assert.equal((html.match(/<script src="forged-launch.js"/g)||[]).length,1);
});

test('Apple Music bridge correlates results, cleans up, and declines unavailable builds',async()=>{
  const premium=readFileSync(require.resolve('../public/premium.js'),'utf8');
  const code=premium.slice(premium.indexOf('    let appleMusicSequence='),premium.indexOf('    async function musicCommand('));
  const messages=[],protection=[],listeners=new Map(),persistent=new Map(),documentListeners=new Map(),timers=new Map();
  let sequence=0,source='auto';
  const window={RW_NATIVE:{appleMusic:true},ReactNativeWebView:{postMessage:data=>messages.push(JSON.parse(data))},
    dispatchEvent:e=>protection.push(e.detail),
    addEventListener:(k,fn)=>(k==="rw-apple-music"?listeners:persistent).set(k,fn),
    removeEventListener:(k,fn)=>{if(listeners.get(k)===fn)listeners.delete(k);}};
  const document={hidden:false,addEventListener:(k,fn)=>documentListeners.set(k,fn)};
  const h=runInNewContext('let musicEpoch=0;'+code+';({request:requestAppleMusic,message:appleMusicMessage,confirmed:appleWorkoutPlaybackConfirmed,fileChanged:()=>{musicEpoch++;}})',{
    window,document,CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail;}},route:()=> "train",defaultMusicSource:()=>source,musicSourceKey:"music-source-fixture",
    state:()=>({ACTIVE:{id:"fixture",start:1000,guidanceOff:true}}),
    setTimeout:(fn)=>{timers.set(++sequence,fn);return sequence;},clearTimeout:id=>timers.delete(id)
  });
  const pending=h.request('search',{kind:'playlist',term:'Workout'});
  assert.equal(protection.at(-1).state,'starting');
  assert.equal(messages[0].type,'guidedReady');
  const msg=messages[1];assert.equal(msg.type,'appleMusic');assert.equal(msg.kind,'playlist');assert.equal(msg.term,'Workout');
  listeners.get('rw-apple-music')({detail:{id:'stale',ok:true}});
  assert.equal(listeners.size,1);
  listeners.get('rw-apple-music')({detail:{id:msg.id,ok:true,state:'starting'}});
  assert.equal(h.message(await pending,'search'),'Apple Music playback requested.');
  assert.equal(h.confirmed(),false);
  assert.equal(listeners.size,0);assert.equal(timers.size,1);
  const controller=new AbortController(),next=h.request('status',{},controller.signal);
  assert.equal(timers.size,1,'explicit newer request cancels the deferred check');
  controller.abort();assert.equal((await next).reason,'cancelled');assert.equal(timers.size,0);
  const timeout=h.request('pause');for(const fn of [...timers.values()])fn();
  assert.equal((await timeout).reason,'timeout');assert.equal(listeners.size,0);
  window.RW_NATIVE.appleMusic=false;assert.equal((await h.request('play')).ok,false);
  assert.deepEqual(messages.map(x=>x.type),['guidedReady','appleMusic','guidedReady','appleMusic','guidedReady','appleMusic']);
  window.RW_NATIVE.appleMusic=true;
  assert.deepEqual([...persistent.keys()],["hashchange","pagehide","storage"]);
  assert.deepEqual([...documentListeners.keys()],["visibilitychange"]);
  const response=()=>listeners.get("rw-apple-music")({detail:{id:messages.at(-1).id,ok:true,state:"playing"}});
  const older=h.request("resume");
  h.fileChanged();
  response();
  assert.equal((await older).reason,"changed");
  assert.equal(h.confirmed(),false);
  assert.equal(timers.size,0);
  let check=h.request("status");
  response();await check;
  assert.equal(h.confirmed(),true);
  source="files";
  persistent.get("storage")({key:"music-source-fixture"});
  assert.equal(h.confirmed(),false);
  source="auto";
  assert.equal(h.confirmed(),false);
  check=h.request("status");
  document.hidden=true;documentListeners.get("visibilitychange")();
  document.hidden=false;documentListeners.get("visibilitychange")();
  response();await check;
  assert.equal(h.confirmed(),false);
  check=h.request("status");
  response();await check;
  assert.equal(h.confirmed(),true);
  check=h.request("pause");
  assert.equal(h.confirmed(),false);
  response();await check;
  assert.equal(h.confirmed(),false);
  assert.equal(listeners.size,0);assert.equal(timers.size,0);
  let start=h.request("resume");
  listeners.get("rw-apple-music")({detail:{id:messages.at(-1).id,ok:true,state:"paused"}});
  await start;
  assert.equal(timers.size,1);
  persistent.get("pagehide")();
  assert.equal(timers.size,0);
  start=h.request("search",{kind:"playlist",term:"Workout"});
  listeners.get("rw-apple-music")({detail:{id:messages.at(-1).id,ok:true,state:"starting"}});
  await start;
  assert.equal(h.confirmed(),false);
  for(const fn of [...timers.values()])fn();
  assert.equal(messages.at(-1).action,"status");
  assert.equal(messages.at(-1).term,"");
  response();
  await settle();
  assert.equal(h.confirmed(),true);
  assert.equal(listeners.size,0);assert.equal(timers.size,0);
});

test('startup marks audio ownership until intro is dismissed',async()=>{
  const f=await started({audioType:'auto'});
  assert.equal(f.window.__brIntroPending,true);
  const overlay=f.body.children[0];
  const controls=overlay.children.find(c=>c.className==='br-launch-controls');
  controls.children[0].click();
  assert.equal(f.window.__brIntroPending,false);
  assert.equal(f.track.starts,0);
});

test('Coach routes explicit named music requests without misreading workout commands',()=>{
  const source=app.slice(app.indexOf('function coachMusicTurn(words,signal)'),app.indexOf('function legacyCoachVoice()'));
  const commands=[];
  const parse=runInNewContext(source+';coachMusicTurn',{
    RWCoachActions:require('../public/coach-actions.js'),
    premiumBridge:{musicCommand:(action,signal,options)=>{commands.push({action,options});return action;}}
  });
  assert.equal(parse('Play music by Metallica'),'apple');
  assert.equal(commands.at(-1).options.kind,'artist');
  assert.equal(commands.at(-1).options.term,'Metallica');
  assert.equal(parse('Play my playlist Gym Mix on Apple Music'),'apple');
  assert.equal(commands.at(-1).options.kind,'playlist');
  assert.equal(commands.at(-1).options.term,'Gym Mix');
  assert.equal(parse('Play Enter Sandman on Apple Music'),'apple');
  assert.equal(commands.at(-1).options.term,'Enter Sandman');
  assert.equal(parse('Play some music'),'play');
  assert.equal(parse('Play me some music'),'play');
  assert.equal(parse('Pause Apple Music'),'apple');
  assert.equal(commands.at(-1).options.action,'pause');
  assert.equal(parse('Skip this song'),'next');
  assert.equal(parse('Previous track'),'previous');
  assert.equal(parse('Is my workout music playing?'),'status');
  for(const words of ['Play a workout video','Start my workout','Play song X and then log 8 reps','Play song X?','Change bench press to 95 pounds'])assert.equal(parse(words),null,words);
});


test('Help listening stops a pending diagnostic timer and tone without touching workout audio', async () => {
  const code=app.slice(app.indexOf('let deviceWakeCheck=null'),app.indexOf('VIEWS.help ='));
  const elements=new Map(), messages=[], signalRequests=[];
  const find=key=>{
    if(!elements.has(key))elements.set(key,{textContent:'',isConnected:true,disabled:false,hidden:false});
    return elements.get(key);
  };
  let time=1000, closeCount=0, unlockTone, nowTone=null;
  class DiagnosticTone {
    resume(){return new Promise(resolve=>{unlockTone=resolve;});}
    close(){closeCount++;return Promise.resolve();}
    createOscillator(){nowTone='started';throw Error('cancelled tone should never start');}
  }
  let resolveAlarm;
  const state={settings:{coachMicMuted:false}};
  const h=runInNewContext(code+`;({
      startTimer:startDeviceTimerCheck, tick:tickDeviceTimerCheck, tone:playDeviceToneCheck,
      voice:startDeviceMicCheck, stopVoice:stopDeviceMicCheck,
      snapshot:()=>({timer:deviceTimerEnd, voice:!!deviceMicCheck})
    })`,{
    window:{RW_NATIVE:{platform:'ios',guidedCoach:true},AudioContext:DiagnosticTone,addEventListener(){}},
    document:{hidden:false,addEventListener(){}},route:()=>'help',S:state,ACTIVE:null,AbortController,
    Date:{now:()=>time},setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},
    $:find,$$:()=>[],runClock:String,esc:String,
    native:x=>{messages.push({...x});return true;},
    timerSignal:(frequency,signal)=>{
      signalRequests.push(signal);
      return new Promise(resolve=>{resolveAlarm=resolve;});
    }
  });
  const tone = h.tone();
  h.startTimer(); time+=10000;h.tick();
  assert.equal(signalRequests.length,1);
  h.voice(true);
  assert.equal(signalRequests[0].aborted,true);
  assert.equal(closeCount,1);
  assert.equal(messages.length,1);
  assert.equal(messages[0].type,'guidedListen');
  assert.equal(messages[0].source,'wake');
  assert.match(find('#deviceTimerStatus').textContent,/cancelled so it won’t play/);
  unlockTone();resolveAlarm('started');await tone;
  assert.equal(nowTone,null);
  assert.match(find('#deviceTimerStatus').textContent,/cancelled so it won’t play/);
  await h.tone();h.startTimer();
  assert.equal(h.snapshot().timer,0);
  assert.equal(find('[data-act="deviceToneCheck"]').disabled,true);
  h.stopVoice('',false);
  assert.equal(find('[data-act="deviceToneCheck"]').disabled,false);
  h.startTimer();
  assert.equal(h.snapshot().timer,time+10000);
});

test('opening and leaving the exercise guide do not arm workout audio',()=>{
  const source=app.slice(app.indexOf('const armAudioOnInteraction='),app.indexOf('document.addEventListener("click",armAudioOnInteraction'));
  let count=0;
  const route=runInNewContext(source+'\narmAudioOnInteraction',{armWorkoutAudio(){count++;}});
  const interaction=(selector=null,panelClass=null,isTrusted=true)=>route({isTrusted,target:{
    closest(s){if(s==='#sheet')return panelClass?{querySelector:q=>q===panelClass?{}:null}:null;
      return s===selector?{}:null;}
  }});
  interaction('[data-act="exMenu"]');
  interaction('[data-act="exDetail"]');
  interaction(null,'.exercise-guide-sheet');
  assert.equal(count,0);
  interaction(null,null,false);
  assert.equal(count,0);
  interaction();
  assert.equal(count,1);
});

test('opening, accepting and leaving the paired-round review do not arm workout audio',()=>{
  const source=app.slice(app.indexOf('const armAudioOnInteraction='),app.indexOf('document.addEventListener("click",armAudioOnInteraction'));
  let count=0,open=false;
  const route=runInNewContext(source+'\narmAudioOnInteraction',{
    ACTIVE:{exercises:[{group:"A"},{}]},
    $:selector=>open&&selector==="#sheet .superset-round-sheet"?{}:null,
    armWorkoutAudio(){count++;}
  });
  const target=(index,panel)=>({closest(s){
    if(s==="#sheet"&&panel)return {querySelector:q=>q===".superset-round-sheet"?{}:null};
    if(s==='[data-act="addSet"]'&&Number.isInteger(index))return {dataset:{ei:String(index)}};
    return null;
  }});
  route({isTrusted:true,target:target(0,false)});
  route({isTrusted:true,target:target(null,true)});
  open=true;route({isTrusted:true,key:"Escape",target:target(null,false)});
  assert.equal(count,0);
  route({isTrusted:true,target:target(1,false)});
  assert.equal(count,1,"ordinary Add set retains its prior gesture behavior");
});

test('logging a set does not acquire workout audio over observed iPhone music',()=>{
  const source=app.slice(app.indexOf('const armAudioOnInteraction='),app.indexOf('document.addEventListener("click",armAudioOnInteraction'));
  let count=0,playing=true,aged=false;
  const route=runInNewContext(source+'\narmAudioOnInteraction',{
    armWorkoutAudio(){count++;},
    protectWorkoutMusicFromTimerMedia(){return playing;},
    staleWorkoutAppleMusic(){return aged;},quietManualFinalSet(){return false;}
  });
  const interaction=()=>route({isTrusted:true,target:{closest:s=>s==='[data-act="doneSet"]'?{}:null}});
  interaction();
  assert.equal(count,0,'do not acquire audio over verified playback');
  playing=false;aged=true;
  interaction();
  assert.equal(count,0,'do not acquire audio over an expired playback observation');
  aged=false;
  interaction();
  assert.equal(count,1,'without observed music, prepare the existing audio path');
});

test('silent manual final-set exception is limited to installed iOS, Coach off, and no planned rest',()=>{
  const source=app.slice(app.indexOf('function quietManualFinalSet('),app.indexOf('// A zero-rest final lifting set'));
  const first={t:'n',done:true}, last={t:'n',done:false};
  const exercise={kind:'strength',sets:[first,last],target:{rest:0}};
  const workout={guidanceOff:true,exercises:[exercise]};
  const window={RW_NATIVE:{platform:'ios'}};
  const quiet=runInNewContext(source+'\nquietManualFinalSet',{window,ACTIVE:workout,S:{settings:{restDefault:90}}});
  assert.equal(quiet(0,1),true);
  exercise.target.rest=90; assert.equal(quiet(0,1),false);
  exercise.target.rest=0; workout.guidanceOff=false; assert.equal(quiet(0,1),false);
  workout.guidanceOff=true; first.done=false; assert.equal(quiet(0,1),false);
  first.done=true; window.RW_NATIVE=null; assert.equal(quiet(0,1),false);
});

// Execute the TypeScript in App.tsx rather than a duplicate timer algorithm.
const {stripTypeScriptTypes}=require('node:module');
const nativeApp=readFileSync(require('node:path').join(__dirname,'../mobile/App.tsx'),'utf8');
function nativeRestFixture(options={}){
  let now=100000, nextId=0;
  const pending=new Map(), events=[], schedules=[], cancellations=[], permissions=[], voices=[], voiceNames=[], voiceBudgets=[], receipts=[];
  function deferred(list){return new Promise((resolve,reject)=>list.push({resolve,reject}));}
  const Notifications={
    SchedulableTriggerInputTypes:{TIME_INTERVAL:'interval'},
    getPermissionsAsync:()=>options.deferPermission?deferred(permissions):Promise.resolve({granted:true,canAskAgain:false}),
    requestPermissionsAsync:()=>Promise.resolve({granted:true}),
    async scheduleNotificationAsync(spec){
      const id='rest-'+(++nextId);
      schedules.push({id,spec,at:now});
      if(options.deferSchedule)await deferred(events);
      pending.set(id,spec);return id;
    },
    async cancelScheduledNotificationAsync(id){
      cancellations.push(id);
      if(options.failCancel)throw Error('cancel failed');
      pending.delete(id);
    }
  };
  const schedule=nativeApp.slice(nativeApp.indexOf('function restLine('),nativeApp.indexOf('// Workout reminders as phone notifications'));
  const cancel=nativeApp.slice(nativeApp.indexOf('async function cancelRest('),nativeApp.indexOf('\n}',nativeApp.indexOf('async function cancelRest('))+2);
  const bridge=nativeApp.slice(nativeApp.indexOf("case 'restStart':"),nativeApp.indexOf("case 'workoutReminders':"));
  const functions=runInNewContext(stripTypeScriptTypes(schedule+'\n'+cancel+'\nasync function dispatch(m){switch(m.type){'+bridge+'}}')+'\n({scheduleRest,cancelRest,dispatch})',{
    Date:{now:()=>now},Notifications,ready:{current:true},emitGuided:(name,value)=>receipts.push({name,value}),
    renderCoachSound:(_text,name,budget)=>{voiceNames.push(name);voiceBudgets.push(budget);return options.deferVoice?deferred(voices):Promise.resolve('/Sounds/coach-test.caf');},
  });
  return {...functions,pending,events,schedules,cancellations,permissions,voices,voiceNames,voiceBudgets,receipts,advance(ms){now+=ms;},now:()=>now};
}
const drainNative=()=>new Promise(resolve=>setImmediate(resolve));
test('native rest cancellation while notification permission is unresolved cannot resurrect the rest',async()=>{
  const f=nativeRestFixture({deferPermission:true});
  const first=f.scheduleRest(60,'first',false);
  await drainNative();
  assert.equal(f.permissions.length,1);
  await f.cancelRest();
  f.permissions[0].resolve({granted:true});
  assert.equal(await first,null);
  assert.equal(f.pending.size,0);
});
test('a later rest owns the only notification even when the earlier voice render finishes last',async()=>{
  const f=nativeRestFixture({deferVoice:true});
  const first=f.scheduleRest(60,'first',true);
  await drainNative();
  assert.equal(f.voices.length,1);
  const second=f.scheduleRest(90,'second',true);
  await drainNative();
  assert.equal(f.voices.length,2);
  f.voices[1].resolve('/Sounds/second.caf');
  assert.ok(await second);
  f.voices[0].resolve('/Sounds/first.caf');
  assert.equal(await first,null);
  assert.equal(f.pending.size,1);
  assert.equal([...f.pending.values()][0].content.body,'Next set: second');
});
test('cancel during native scheduling removes the late notification, not just its cached id',async()=>{
  const f=nativeRestFixture({deferSchedule:true});
  const first=f.scheduleRest(60,'first',false);
  await drainNative();
  assert.equal(f.events.length,1);
  const cancel=f.cancelRest();
  f.events[0].resolve();
  await cancel;
  assert.equal(await first,null);
  assert.equal(f.pending.size,0);
});
test('permission and voice preparation do not extend the rest deadline or notify after expiry',async()=>{
  const f=nativeRestFixture({deferPermission:true,deferVoice:true});
  const first=f.scheduleRest(10,'first',true);
  await drainNative();f.advance(3000);f.permissions[0].resolve({granted:true});
  await drainNative();f.advance(2000);f.voices[0].resolve('/Sounds/first.caf');
  const receipt=await first;
  assert.equal(receipt.at,110000);
  assert.equal(f.schedules[0].spec.trigger.seconds,5);
  const second=f.scheduleRest(10,'second',true);
  await drainNative();f.advance(11000);f.permissions[1].resolve({granted:true});
  await drainNative();
  if(f.voices.length>1)f.voices[1].resolve('/Sounds/second.caf');
  assert.equal(await second,null);
  assert.equal(f.pending.size,0);
});
test('a failed native cancellation blocks a competing rest and retains the original id for retry',async()=>{
  const opts={};
  const f=nativeRestFixture(opts);
  assert.ok(await f.scheduleRest(60,'first',false));
  opts.failCancel=true;
  assert.equal(await f.scheduleRest(90,'second',false),null);
  assert.equal(f.pending.size,1);
  opts.failCancel=false;
  await f.cancelRest();
  assert.equal(f.pending.size,0);
  assert.equal(f.cancellations.length,2);
});


test('the native bridge never reports an older rest as voiced after a same-deadline replacement',async()=>{
  const f=nativeRestFixture({deferVoice:true});
  const first=f.dispatch({type:'restStart',seconds:60,title:'first',voice:true});
  await drainNative();
  const second=f.dispatch({type:'restStart',seconds:60,title:'second',voice:true});
  await drainNative();
  assert.equal(new Set(f.voiceNames).size,2,'same deadline must use distinct rendered audio files');
  f.voices[1].resolve('/Sounds/second.caf');
  await second;
  f.voices[0].resolve('/Sounds/first.caf');
  await first;
  assert.equal(f.receipts.length,1);
  assert.equal(f.receipts[0].name,'rw-rest-voice');
  assert.equal(f.receipts[0].value.voice,true);
  assert.equal(f.pending.size,1);
  assert.equal([...f.pending.values()][0].content.sound,'second.caf');
});
test('100 rapid starts and cancels leave no obsolete native notification or voiced receipt',async()=>{
  const f=nativeRestFixture({deferVoice:true});
  const work=[];
  for(let i=0;i<100;i++){
    work.push(f.dispatch({type:'restStart',seconds:60,title:'set '+i,voice:true}));
    await drainNative();
    await f.dispatch({type:'restCancel'});
  }
  assert.equal(f.voices.length,100);
  for(const [i,voice] of [...f.voices.entries()].reverse())voice.resolve('/Sounds/set-'+i+'.caf');
  await Promise.all(work);
  assert.equal(f.receipts.length,0);
  assert.equal(f.pending.size,0);
  assert.equal(f.schedules.length,0);
});


test('a nearly elapsed short rest schedules an ordinary alert without waiting for speech',async()=>{
  const f=nativeRestFixture({deferPermission:true,deferVoice:true});
  const first=f.scheduleRest(3,'Short',true);
  await drainNative();
  f.advance(1600);
  f.permissions[0].resolve({granted:true});
  const result=await first;
  assert.equal(result.at,103000);
  assert.equal(result.voice,false);
  assert.equal(f.voices.length,0);
  assert.equal(f.schedules[0].spec.content.sound,true);
});

test('voice rendering is bounded by the remaining rest time',async()=>{
  const f=nativeRestFixture({deferVoice:true});
  const first=f.scheduleRest(3,'Short',true);
  await drainNative();
  assert.equal(f.voiceBudgets[0],1500);
  f.advance(1500);f.voices[0].resolve(null);
  assert.equal((await first).voice,false);
  assert.equal(f.schedules.length,1);
});
