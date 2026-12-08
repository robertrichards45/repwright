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

const launch=readFileSync(require.resolve('../public/forged-launch.js'),'utf8');
function launchFixture({stored=null,preview=false,ambient=true,hash="",hidden=false,reduced=false}={}){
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
  const ctx={document:doc,window,location:{hash},navigator:{audioSession:{type:ambient?'ambient':'playback'}},performance:{getEntriesByType:()=>[],now:()=>0},
    sessionStorage:{getItem:()=>null,setItem(){}},localStorage:{getItem:()=>stored},matchMedia:()=>({matches:reduced}),Image:function(){return el('img');},
    setTimeout(fn,ms){timers.push({fn,ms});return timers.length;},clearTimeout(){}};
  runInNewContext(launch,ctx);
  return {body,replay,track,timers,listeners};
}
test('intro contains only Skip, retains four-second timing and has layered fine fractures',()=>{
  const f=launchFixture({stored:'0'}),overlay=f.body.children[0];
  assert.equal(overlay.children[1].children.length,1);
  assert.equal(overlay.children[1].children[0].textContent,'Skip');
  assert.equal(f.timers[0].ms,4000);
  const fractures=overlay.children[0].children[0].children;
  assert.equal(fractures.length,24);
  assert.equal(fractures.filter(p=>p.attrs.class==='br-crack-hairline').length,8);
  assert.equal(f.track.starts,0);
  assert.match(app,/id="launchSoundSetting"/);
  assert.match(app,/localStorage.setItem\("br-forged-launch-sound-v1", e.target.checked \? "1" : "0"\)/);
});
test('new local impact has bounded samples, strong attack and decaying tail; no unsafe automatic audio',()=>{
  const f=launchFixture({stored:'1'});
  assert.equal(f.track.starts,1);
  const samples=f.track.samples;
  assert.ok(samples.length>=44000);
  let peak=0,energy=0,tail=0;
  for(let i=0;i<samples.length;i++){assert.ok(Number.isFinite(samples[i]));peak=Math.max(peak,Math.abs(samples[i]));if(i<2400)energy+=samples[i]**2;if(i>=samples.length-2400)tail+=samples[i]**2;}
  assert.ok(peak>.8&&peak<.83);
  assert.ok(energy>tail*100);
  assert.ok(peak*f.track.gain<.75);
  assert.equal(launchFixture({ambient:false}).track.starts,0);
  assert.equal(launchFixture({hash:'#train'}).body.children.length,0);
  assert.equal(launchFixture({reduced:true}).track.starts,0);
  const muted=launchFixture({stored:'0',preview:true});
  muted.replay.click();assert.equal(muted.track.starts,0);
});
