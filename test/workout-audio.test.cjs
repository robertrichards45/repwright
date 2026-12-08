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
const mediaSource=app.slice(app.indexOf('let timerMedia='),app.indexOf('let timerAudioVisit='));
function mediaFixture(){
  const players=[];
  const document=Object.assign(new EventTarget(),{hidden:false});
  const Audio=class extends EventTarget {
    constructor(url){super();this.src=url;players.push(this);}
    play(){return new Promise(resolve=>{this.started=resolve;});}
    pause(){this.paused=true;}
  };
  const play=runInNewContext(mediaSource+'\nplayTimerMedia', {
    document,window:{Audio},S:{settings:{sound:true}},localTimerWave:()=>null,
    URL:{createObjectURL:()=>'blob:test',revokeObjectURL(){}},setTimeout:()=>1,clearTimeout(){},
  });
  return {play,players};
}
test('a timer-check chime never replaces an actual workout alarm, but an alarm can replace the check', async()=>{
  const f=mediaFixture();
  const alarm=f.play(880);
  const diagnostic=new AbortController();
  const check=f.play(660,diagnostic.signal);
  assert.equal(f.players.length,1,"no diagnostic player while a known workout alarm is pending");
  assert.equal(f.players[0].paused,undefined);
  assert.equal(await check,"busy");
  f.players[0].started();
  assert.equal(await alarm,true);
  f.players[0].dispatchEvent(new Event('ended'));
  const testRun=f.play(660,diagnostic.signal);
  assert.equal(f.players.length,2);
  const realRun=f.play(880);
  assert.equal(f.players.length,3);
  assert.equal(f.players[1].paused,true);
  assert.equal(await testRun,"busy");
  f.players[2].started();
  assert.equal(await realRun,true);
});

const launch=readFileSync(require.resolve('../public/forged-launch.js'),'utf8');
function launchFixture({stored=null,preview=false,ambient=true,audioType=null,audioState="inactive",hash="",hidden=false,reduced=false}={}){
  const nodes=[],listeners={},track={starts:0,closes:0,samples:null,gain:null},timers=[];
  function el(tag){
    return {tag,children:[],attrs:{},append(...items){this.children.push(...items);},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this[k]=fn;},remove(){this.removed=true;},contains(){return false;}};
  }
  const body=el('body'),head=el('head'),replay=el('button');
  body.hasAttribute=()=>preview;
  const doc={body,head,hidden,createElement:el,createElementNS:(_,tag)=>el(tag),getElementById:()=>replay,addEventListener(k,fn){listeners[k]=fn;}};
  class AudioContext{
    constructor(){this.state='running';this.sampleRate=24000;this.currentTime=0;}
    close(){track.closes++;return Promise.resolve();}
    createBuffer(_,n){track.samples=new Float32Array(n);return {getChannelData:()=>track.samples};}
    createBufferSource(){return {connect(){},start(){track.starts++;}};}
    createGain(){return {gain:{set value(v){track.gain=v;}},connect(){}};}
  }
  const window={AudioContext,addEventListener(){}};
  const ctx={document:doc,window,location:{hash},navigator:{audioSession:{type:audioType || (ambient?'ambient':'playback'),state:audioState}},performance:{getEntriesByType:()=>[],now:()=>0},
    sessionStorage:{getItem:()=>null,setItem(){}},localStorage:{getItem:()=>stored},matchMedia:()=>({matches:reduced}),Image:function(){return el('img');},
    atob, setTimeout(fn,ms){timers.push({fn,ms});return timers.length;},clearTimeout(){}};
  runInNewContext(launch,ctx);
  return {body,replay,track,timers,listeners};
}
test('intro contains only Skip, retains four-second timing and has layered fine fractures',()=>{
  const f=launchFixture({stored:'0'}),overlay=f.body.children[0];
  assert.equal(overlay.children[1].children.length,1);
  assert.equal(overlay.children[1].children[0].textContent,'Skip');
  assert.equal(f.timers[0].ms,4000);
  const svg=overlay.children[0].children[0], fractures=svg.children.filter(p=>p.tag==='path');
  assert.equal(fractures.length,8);
  for (const klass of ['br-crack-cavity','br-crack-wall-lit','br-crack-wall-dark','br-crack-facet','br-crack-rim','br-crack-dust']) {
    const part=fractures.find(p=>p.attrs.class===klass);
    assert.ok(part && part.attrs.d.length>100 && part.attrs.d.includes('Z'),klass);
  }
  assert.ok(svg.children.some(p=>p.tag==='defs'));
  assert.ok(svg.children.some(p=>p.attrs.class==='br-impact-recess'));
  assert.equal(f.track.starts,0);
  assert.match(app,/id="launchSoundSetting"/);
  assert.match(app,/localStorage.setItem\("br-forged-launch-sound-v1", e.target.checked \? "1" : "0"\)/);
});
test('new local impact has bounded samples, strong attack and decaying tail; no unsafe automatic audio',()=>{
  const f=launchFixture({stored:'1'});
  assert.equal(f.track.starts,1);
  const samples=f.track.samples;
  assert.equal(samples.length,45600);
  let peak=0,energy=0,tail=0;
  for(let i=0;i<samples.length;i++){assert.ok(Number.isFinite(samples[i]));peak=Math.max(peak,Math.abs(samples[i]));if(i<2400)energy+=samples[i]**2;if(i>=samples.length-2400)tail+=samples[i]**2;}
  assert.ok(peak>.89&&peak<.901);
  assert.ok(energy>tail*100);
  assert.ok(peak*f.track.gain<.84);
  assert.equal(launchFixture({ambient:false}).track.starts,0);
  assert.equal(launchFixture({hash:'#train'}).body.children.length,0);
  assert.equal(launchFixture({reduced:true}).track.starts,0);
  const muted=launchFixture({stored:'0',preview:true});
  muted.replay.click();assert.equal(muted.track.starts,0);
});

test('default audio mode permits safe launch audio without changing its mode; active and interrupted sessions are protected',()=>{
  assert.equal(launchFixture({audioType:'auto'}).track.starts,1);
  assert.equal(launchFixture({audioType:'auto',audioState:'active'}).track.starts,0);
  assert.equal(launchFixture({audioType:'auto',audioState:'interrupted'}).track.starts,0);
  assert.equal(launchFixture({audioType:'play-and-record'}).track.starts,0);
  assert.equal(launchFixture({audioType:'auto',stored:'0'}).track.starts,0);
});

test('launch is preloaded and starts before the ordered deferred app modules',()=>{
  const html=readFileSync(require.resolve('../public/index.html'),'utf8');
  assert.ok(html.indexOf('<script src="forged-launch.js"></script>') < html.indexOf('<script src="db.js" defer></script>'));
  assert.ok(html.includes('<link rel="preload" href="forged-launch.js" as="script">'));
  assert.ok(html.includes('<link rel="preload" href="brand/fp/shield-216.webp" as="image">'));
  assert.ok(html.includes('<script src="app.js" defer></script>'));
  assert.equal((html.match(/<script src="forged-launch.js"/g)||[]).length,1);
  assert.ok(launch.includes('const IMPACT_MS = 280, LAUNCH_MS = 4000'));
});
