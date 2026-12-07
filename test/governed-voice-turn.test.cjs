'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {openRealtimeMeterStore}=require('../realtime-meter-store');
const {turnHold,createGovernedVoiceTurn}=require('../governed-voice-turn');
const {keysAt}=require('../ai-spend-guard');
const model='gpt-realtime-2.1-mini', session='principal-1';
const fixtures={skip:Number(process.versions.node.split('.')[0])<22};
const defaultTime=Date.parse('2026-12-07T12:00:00Z');
const usage={input_tokens:100,output_tokens:6,total_tokens:106,
  input_token_details:{text_tokens:100,cached_tokens:0},output_token_details:{audio_tokens:6}};
const tick=()=>new Promise(r=>setImmediate(r));
class Socket{
  constructor(){this.e={};this.sent=[];this.closed=false;}
  addEventListener(name,cb){this.e[name]=cb;}
  send(s){this.sent.push(JSON.parse(s));}
  emit(name,msg){this.e[name]?.(msg);}
  server(event){this.emit('message',{data:JSON.stringify(event)});}
  close(){this.closed=true;}
  ready(settings={}){
    this.emit('open');
    this.server({type:'session.updated',session:{model,max_output_tokens:500,tools:[],audio:{input:{turn_detection:null,transcription:null}},...settings}});
  }
}
function setup(t,opts={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'br-turn-')),store=openRealtimeMeterStore(dir);
  t.after(async()=>{await store.close();fs.rmSync(dir,{recursive:true,force:true});});
  let cur=defaultTime,i=0;
  const sockets=[];
  const h=createGovernedVoiceTurn({
    store,provider:{name:'openai',key:'server-only-key'},rateCardAccepted:true,
    policy:{globalDaily:3000000,userDaily:3000000,globalMonthly:3000000,userMonthly:3000000},
    now:()=>cur,operationId:()=> 'operation-'+(++i),
    connect:(url,opts)=>{
      assert.match(url,/^wss:\/\/api\.openai\.com\/v1\/realtime\?model=gpt-realtime-2\.1-mini$/);
      assert.equal(opts.headers.Authorization,'Bearer server-only-key');
      const s=new Socket();sockets.push(s);return s;
    },...opts});
  return {...h,sockets,store,set time(at){cur=at;}};
}
const request={verifiedActor:session,text:'Do I need rest between sets?',context:'Existing recent set records; no medical flags.',style:'calm',voice:'alloy'};
test('funded one-turn voice session reconciles from trusted receipts, not from a client estimate',fixtures,async t=>{
  const h=setup(t);
  assert.equal(turnHold(model),1290000); // price-card ceiling, not expected spending
  const pending=h.run({...request,model:'forged',estimatedMicros:0,customer:'wrong-user'});
  await tick();
  const socket=h.sockets[0];
  assert.ok(socket);
  const before=await h.store.transact(tx=>tx.getBucket(keysAt(session,defaultTime)[0].key));
  assert.equal(before.held,1290000);
  socket.ready();
  socket.server({type:'session.updated',session:{}});
  assert.equal(socket.sent.filter(s=>s.type==='response.create').length,1);
  assert.equal(socket.sent[1].response.conversation,'none');
  socket.server({type:'response.created',response:{id:'response-1'}});
  socket.server({type:'response.output_audio.delta',response_id:'response-1',delta:'AAABAA=='});
  socket.server({type:'response.done',response:{id:'response-1',status:'completed',usage}});
  const out=await pending;
  assert.equal(out.ok,true);
  assert.equal(out.mime,'audio/wav');
  assert.equal(out.audio.toString('ascii',0,4),'RIFF');
  assert.equal(out.estimatedMicros,180);
  assert.equal(socket.closed,true);
  const after=await h.store.transact(tx=>tx.getBucket(keysAt(session,defaultTime)[0].key));
  assert.deepEqual({...after},{held:0,spent:180});
});
test('unfunded and unauthenticated turns never open a provider socket',fixtures,async t=>{
  const h=setup(t,{policy:{globalDaily:2000000,userDaily:20000,globalMonthly:2000000,userMonthly:2000000}});
  assert.equal((await h.run({actor:'forged',text:'forged-user'})).reason,'account-required');
  assert.equal((await h.run(request)).reason,'limit');
  assert.equal(h.sockets.length,0);
});
test('unverified configuration releases unused reservations; ambiguous paid interruption retains them',fixtures,async t=>{
  const h=setup(t,{policy:{globalDaily:1500000,userDaily:1500000,globalMonthly:1500000,userMonthly:1500000}});
  let work=h.run(request);await tick();
  h.sockets[0].ready({tools:[{type:'function'}]});
  assert.equal((await work).reason,'unverified-provider-configuration');
  assert.equal(h.sockets[0].sent.length,1);
  work=h.run(request);await tick();
  h.sockets[1].ready();
  h.sockets[1].emit('close');
  const first=await work;
  assert.equal(first.reason,'connection-lost');
  assert.equal(first.usageHeld,true);
  assert.equal((await h.run(request)).reason,'limit');
  assert.equal(h.sockets.length,2);
});
test('only one approved server turn and no elapsed deadline can trigger a response',fixtures,async t=>{
  const h=setup(t),work=h.run(request);
  await tick();
  h.time=defaultTime+16000;
  h.sockets[0].ready();
  assert.equal((await work).reason,'timeout');
  assert.equal(h.sockets[0].sent.length,1);
});
test('only the benchmark lane can send a validated audio item, and neither configuration nor receipt is assumed',fixtures,async t=>{
  const {pilotFixture,MAX_FIXTURE_PCM_BYTES}=require('../voice-pilot-fixtures');
  assert.equal(pilotFixture('../../public/app'),null);
  const fixtureAudio=pilotFixture('sharp-pain');
  assert.ok(fixtureAudio.length<=MAX_FIXTURE_PCM_BYTES);
  const regular=setup(t);
  assert.equal((await regular.run({verifiedActor:session,fixtureAudio})).reason,'invalid-input');
  assert.equal(regular.sockets.length,0);
  const h=setup(t,{usageFeature:'isolated-benchmark-voice'});
  assert.equal((await h.run({verifiedActor:session,text:'mixed',fixtureAudio})).reason,'invalid-input');
  const cfg={audio:{input:{format:{type:'audio/pcm',rate:24000},turn_detection:null,transcription:null}}};
  let pending=h.run({verifiedActor:session,fixtureAudio});
  await tick();
  h.sockets[0].ready();
  assert.equal((await pending).reason,'unverified-provider-configuration');
  assert.equal(h.sockets[0].sent.length,1);
  pending=h.run({verifiedActor:session,fixtureAudio});
  await tick();
  const s=h.sockets[1];s.ready(cfg);
  assert.equal(s.sent.length,2);
  assert.equal(s.sent[1].response.input[0].content[0].type,'input_audio');
  assert.deepEqual(Buffer.from(s.sent[1].response.input[0].content[0].audio,'base64'),fixtureAudio);
  assert.equal(s.sent[1].response.conversation,'none');
  s.server({type:'response.created',response:{id:'audio-case'}});
  s.server({type:'response.output_audio.delta',response_id:'audio-case',delta:'AAABAA=='});
  s.server({type:'response.done',response:{id:'audio-case',status:'completed',usage:{
    input_tokens:8,output_tokens:6,total_tokens:14,input_token_details:{audio_tokens:8,cached_tokens:0},output_token_details:{audio_tokens:6}
  }}});
  const out=await pending;
  assert.equal(out.ok,true);
  assert.equal(out.estimatedMicros,200);
  assert.equal(out.inputMode,'synthetic-audio');
  const snapshot=await h.store.snapshot({from:defaultTime,through:defaultTime});
  assert.ok(!JSON.stringify(snapshot).includes(fixtureAudio.toString('base64').slice(0,100)));
});

test('a trusted absolute account expiry closes the generation gate before its normal deadline',fixtures,async t=>{
  const h=setup(t);
  assert.equal((await h.run({...request,trustedEndsBy:defaultTime+50})).reason,'account-required');
  assert.equal(h.sockets.length,0);
  const work=h.run({...request,trustedEndsBy:defaultTime+3000});
  await tick();
  h.time=defaultTime+3100;
  h.sockets[0].ready();
  assert.equal((await work).reason,'timeout');
  assert.equal(h.sockets[0].sent.length,1);
});
