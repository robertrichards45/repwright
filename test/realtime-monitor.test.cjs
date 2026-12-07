'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRealtimeMonitor}=require('../realtime-monitor');
const provider={name:'openai',key:'server-fixture-key'};
const usage={input_tokens:7,output_tokens:6,total_tokens:13,input_token_details:{audio_tokens:7,cached_tokens:0},output_token_details:{audio_tokens:6}};
class Socket {
  constructor(){this.listen={};this.closed=false;}
  addEventListener(event,fn){(this.listen[event]??=[]).push(fn);}
  emit(event,value){for(const fn of this.listen[event]??[])fn(value);}
  close(){this.closed=true;this.emit('close',{});}
}
const tick=()=>new Promise(r=>setImmediate(r));
function harness(opts={}){
  const trace=[],sockets=[],timers=new Map();
  let j=0;
  const monitor=createRealtimeMonitor({
    provider,
    store:{
      begin:entry=>{trace.push(['begin',entry]);},
      finish:entry=>{trace.push(['finish',entry]);},
      record:entry=>{trace.push(['receipt',entry]);},
    },
    create:async(p,b,_fetch,{onProviderCall})=>{
      assert.equal(p,provider);
      await onProviderCall({id:'rtc_serveronly',model:'gpt-realtime-1.5'});
      return 'v=0\r\nserver SDP';
    },
    end:async(p,call)=>{assert.equal(p,provider);trace.push(['hangup',call]);return {status:'ended'};},
    connect:(url,options)=>{
      assert.equal(url,'wss://api.openai.com/v1/realtime?call_id=rtc_serveronly');
      assert.equal(options.headers.Authorization,'Bearer server-fixture-key');
      const s=new Socket();
      sockets.push(s);
      return s;
    },
    id:()=> 'session-'+(++j),
    now:()=>Date.parse('2026-12-07T12:00:00Z'),
    timer:(fn,ms)=>{const n=++j;timers.set(n,{fn,ms});return n;},
    cancel:n=>timers.delete(n),
    ...opts,
  });
  return {monitor,trace,sockets,timers};
}
test('SDP requires an attached observer; request finish does not release the active-call slot',async()=>{
  const {monitor,trace,sockets,timers}=harness({maxSessions:1});
  let resolved=false;
  const first=monitor.start({actor:'spoofed-user',providerID:'client-id'}).then(x=>{resolved=true;return x;});
  await tick();
  assert.equal(resolved,false);
  await assert.rejects(monitor.start({}),{status:429});
  assert.equal(trace[0][1].actor,null);
  sockets[0].emit('open',{});
  assert.equal(await first,'v=0\r\nserver SDP');
  assert.equal(monitor.active(),1);
  sockets[0].emit('message',{data:JSON.stringify({type:'response.done',response:{id:'r-1',status:'completed',usage,output:['inner speech']}})});
  await tick();
  assert.equal(trace.filter(([type])=>type==='receipt').length,1);
  assert.ok(!JSON.stringify(trace).includes('inner speech'));
  [...timers.values()][0].fn();
  await tick();
  assert.equal(monitor.active(),0);
  assert.deepEqual(trace.at(-2),['hangup','rtc_serveronly']);
  assert.equal(trace.at(-1)[1].status,'provider-ended');
  assert.equal(sockets[0].closed,true);
});
test('failed observation and browser close during setup request provider hangup without exposing ID',async()=>{
  const h=harness();
  const start=h.monitor.start({});
  await tick();
  [...h.timers.values()][0].fn(); // no sideband open
  await assert.rejects(start,{status:503});
  assert.ok(h.trace.some(e=>e[0]==='hangup'));
  assert.equal(h.trace.at(-1)[1].status,'failed');
  const h2=harness();
  const client=new AbortController(), second=h2.monitor.start({},{signal:client.signal});
  await tick();
  client.abort();
  await assert.rejects(second,{status:503});
  assert.ok(h2.trace.some(e=>e[0]==='hangup'));
  assert.equal(h2.trace.at(-1)[1].status,'unconfirmed');
});
test('late provider call after cancellation is cleaned up despite no prior call ID',async()=>{
  let ready,go,ended=0;
  const gate=new Promise(r=>{go=r;});
  const started=new Promise(r=>{ready=r;});
  const h=harness({create:async(_a,_b,_f,{onProviderCall})=>{
    ready();await gate;await onProviderCall({id:'rtc_serveronly',model:'gpt-realtime-1.5'});
  },end:async()=>{ended++;return {status:'ended'};}});
  const client=new AbortController(), pending=h.monitor.start({},{signal:client.signal});
  await started;client.abort();await tick();go();
  await assert.rejects(pending,{status:503});
  assert.equal(ended,1);
  assert.equal(h.monitor.active(),0);
});
test('missing or invalid provider usage is not classified as a verified zero-cost session',async()=>{
  const h=harness(),start=h.monitor.start({});await tick();
  h.sockets[0].emit('open',{});await start;
  h.sockets[0].emit('message',{data:JSON.stringify({type:'response.done',response:{id:'r',status:'failed',usage:null}})});
  await tick();
  assert.equal(h.trace.find(t=>t[0]==='receipt')[1].estimatedNanos,null);
  h.sockets[0].emit('close',{});
  await tick();
  assert.equal(h.trace.at(-1)[1].status,'unconfirmed');
});
test('provider-side idle expiry ignores telemetry, renews on real conversation events and never moves the hard deadline',async()=>{
  const h=harness({idleMs:90,absoluteMs:4000}),start=h.monitor.start({});await tick();
  const socket=h.sockets[0];
  socket.emit('open',{});await start;
  const lookup=ms=>[...h.timers.entries()].find(([,t])=>t.ms===ms);
  const firstIdle=lookup(90)[0], hard=lookup(4000)[0];
  const event=(type,extra={})=>socket.emit('message',{data:JSON.stringify({type,...extra})});
  event('rate_limits.updated',{rate_limits:[1]});
  event('response.output_audio.delta',{delta:'not a receipt'});
  event('input_audio_buffer.speech_started');
  assert.equal(lookup(90)[0],firstIdle);
  event('input_audio_buffer.speech_started',{item_id:'provider-voice-1'});
  const speechClock=lookup(90)[0];
  assert.notEqual(speechClock,firstIdle);
  event('input_audio_buffer.speech_started',{item_id:'provider-voice-1'});
  assert.equal(lookup(90)[0],speechClock);
  const response={response:{id:'r-idle',status:'completed',usage}};
  event('response.done',response);
  const renewed=lookup(90)[0];
  event('response.done',response);
  assert.equal(lookup(90)[0],renewed);
  assert.equal(lookup(4000)[0],hard);
  lookup(90)[1].fn();
  await tick();
  assert.equal(h.monitor.active(),0);
  assert.equal(h.timers.size,0);
  assert.deepEqual(h.trace.filter(([type])=>type==='hangup'),[['hangup','rtc_serveronly']]);
});
test('a timed-out idle call without provider end confirmation does not report an ended session',async()=>{
  const h=harness({idleMs:90,end:async()=>({status:'unknown'})}),start=h.monitor.start({});await tick();
  h.sockets[0].emit('open',{});await start;
  [...h.timers.values()].find(t=>t.ms===90).fn();
  await tick();
  assert.equal(h.trace.at(-1)[1].status,'unconfirmed');
});
