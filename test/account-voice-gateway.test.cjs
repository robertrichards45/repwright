'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createAccountVoiceGateway}=require('../account-voice-gateway');
const {openRealtimeMeterStore}=require('../realtime-meter-store');
const {createGovernedVoiceTurn}=require('../governed-voice-turn');
const at=Date.parse('2026-12-07T16:00:00Z');
const baseline={
  verifySession:async token=>token==='session-good'?{verified:true,subject:'account-example@private.invalid',expiresAt:at+5000}:null,
  readVoiceEntitlement:async()=>({allowed:true,dailyMicros:1800000,monthlyMicros:3600000,style:'calm',voice:'marin'}),
  now:()=>at,pseudonymKey:Buffer.alloc(32,5),globalDaily:2500000,globalMonthly:5000000,rateCardAccepted:true,
};
test('the account adapter never takes customer limits, identity, audio or voice preset from the caller',async()=>{
  const seen=[];
  const gate=createAccountVoiceGateway({...baseline,createTurn:options=>({run:async input=>{seen.push({options,input});return {ok:true};}})});
  assert.equal((await gate.turn({sessionCredential:'made-up',verifiedActor:'fake',text:'hello'})).reason,'account-required');
  assert.equal(seen.length,0);
  assert.equal((await gate.turn({sessionCredential:'session-good',text:'Synthetic question',actor:'someone-else',userDaily:9e6,
    style:'extreme',audio:'not allowed',adult:true,context:'private'})).ok,true);
  assert.deepEqual(seen[0].options.policy,{globalDaily:2500000,globalMonthly:5000000,userDaily:1800000,userMonthly:3600000});
  assert.equal(seen[0].options.timeoutMs,5000);
  assert.equal(seen[0].input.trustedEndsBy,at+5000);
  assert.equal(seen[0].input.style,'calm');
  assert.equal(seen[0].input.adult,false);
  assert.equal(seen[0].input.context,undefined);
  assert.match(seen[0].input.verifiedActor,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(seen),/account-example|session-good|someone-else|not allowed/);
});
test('missing or expired membership never reaches the provider even after an entitlement delay',async()=>{
  let now=at,called=0;
  const g=createAccountVoiceGateway({...baseline,now:()=>now,
    readVoiceEntitlement:async()=>{now=at+5001;return {allowed:true,dailyMicros:1800000,monthlyMicros:3600000};},
    createTurn:()=>{called++;throw Error();}});
  assert.equal((await g.turn({sessionCredential:'session-good',text:'hello'})).reason,'account-required');
  const missing=createAccountVoiceGateway({...baseline,readVoiceEntitlement:async()=>null,createTurn:()=>{called++;throw Error();}});
  assert.equal((await missing.turn({sessionCredential:'session-good',text:'hello'})).reason,'account-budget-unavailable');
  assert.equal(called,0);
});
test('a durable active hold blocks overlapping turns for the same account and shared global cap before opening a socket',
 {skip:Number(process.versions.node.split('.')[0])<22},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'br-account-voice-')),store=openRealtimeMeterStore(dir);
  t.after(async()=>{await store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const aController=new AbortController(), bController=new AbortController(), sockets=[];
  const gate=createAccountVoiceGateway({...baseline,store,globalDaily:3000000,
    provider:{name:'openai',key:'fixture-do-not-print'},
    verifySession:async credential=>({verified:true,subject:'private-account-'+credential[0],expiresAt:at+10000}),
    createTurn:args=>createGovernedVoiceTurn({...args,connect:()=>{
      const s={events:{},sent:[],addEventListener(k,cb){this.events[k]=cb;},
        send(raw){this.sent.push(JSON.parse(raw));},close(){}};sockets.push(s);return s;
    }})});
  const first=gate.turn({sessionCredential:'A-1',text:'Synthetic question'},{signal:aController.signal});
  for(let i=0;i<10&&sockets.length===0;i++)await new Promise(r=>setImmediate(r));
  assert.equal(sockets.length,1);
  // $1.29 twice would fit global $3, but it cannot fit account A's $1.80.
  assert.equal((await gate.turn({sessionCredential:'A-2',text:'Another turn'})).reason,'limit');
  assert.equal(sockets.length,1);
  const second=gate.turn({sessionCredential:'B-1',text:'Other account turn'},{signal:bController.signal});
  for(let i=0;i<10&&sockets.length<2;i++)await new Promise(r=>setImmediate(r));
  assert.equal(sockets.length,2);
  // Account C has no held usage but there is no global headroom for a third active turn.
  assert.equal((await gate.turn({sessionCredential:'C-1',text:'Third account turn'})).reason,'limit');
  assert.equal(sockets.length,2);
  sockets[0].events.open();
  sockets[0].events.message({data:JSON.stringify({type:'session.updated',session:{model:'gpt-realtime-2.1-mini',
    max_output_tokens:500,tools:[],audio:{input:{turn_detection:null,transcription:null}}}})});
  assert.equal(sockets[0].sent.at(-1).type,'response.create');
  aController.abort();bController.abort();
  assert.equal((await first).usageHeld,true);
  assert.equal((await second).usageHeld,false);
  assert.equal((await gate.turn({sessionCredential:'A-3',text:'Retry after interruption'})).reason,'limit');
  assert.equal(sockets.length,2);
  const snap=await store.snapshot({from:at,through:at});
  assert.equal(snap.sessions.length,2);
  assert.notEqual(snap.sessions[0].actor,snap.sessions[1].actor);
  assert.doesNotMatch(JSON.stringify(snap),/private-account|A-1|fixture-do-not-print/);
});
