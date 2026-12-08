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
