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
