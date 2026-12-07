'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {openRealtimeMeterStore}=require('../realtime-meter-store');
async function freePort(){
  const s=net.createServer();
  await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});
  const port=s.address().port;
  await new Promise(r=>s.close(r));
  return port;
}
async function start(t,vars,socketFixture=""){
  const port=await freePort();
  // Isolated environment. Any attempted outbound fetch fails in the subprocess.
  const child=spawn(process.execPath,['--eval',socketFixture+";global.fetch=async()=>{throw Error('outbound disabled in fixture')};require('./server');"],{
    cwd:path.resolve(__dirname,'..'),env:{PATH:process.env.PATH,PORT:String(port),...vars},stdio:['ignore','pipe','pipe']});
  t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,'exit').catch(()=>{});}});
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('Server test did not start')),4000);
    child.once('error',e=>{clearTimeout(timeout);reject(e);});
    child.once('exit',()=>{clearTimeout(timeout);reject(Error('Fixture exited'));});
    child.stdout.on('data',d=>{if(String(d).includes('BeyondRep on :')){clearTimeout(timeout);resolve();}});
  });
  return 'http://127.0.0.1:'+port;
}
const token='t'.repeat(48);
test('authenticated owner HTTP data is private, bounded and never routeable through the normal AI passcode', {skip:Number(process.versions.node.split('.')[0])<22},async t=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'br-owner-'));
  const childT={after:fn=>t.after(fn)}; // server cleanup precedes directory removal below
  const now=Date.now(),date=new Date(now).toISOString().slice(0,10);
  const store=openRealtimeMeterStore(d);
  try{
    await store.begin({session:'owner-private-synthetic-session',model:'gpt-realtime-1.5',at:now-1});
    await store.record({session:'owner-private-synthetic-session',response:'response',model:'gpt-realtime-1.5',status:'completed',
      usage:{input:{text:1,audio:0,image:0},cached:{text:0,audio:0,image:0},output:{text:0,audio:0,image:0}}},now);
  }finally{await store.close();}
  const url=await start(childT,{APP_PASSCODE:'legacy',OPENAI_API_KEY:'fixture-only',RW_REALTIME_OBSERVATION:'observe',
    RW_REALTIME_METER_DIRECTORY:d,RW_REALTIME_OWNER_REPORT_TOKEN:token});
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const read=(headers,body={from:date,through:date})=>fetch(url+'/api/owner/voice-cost',{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  for(const h of [{},{'X-RW-Pass':'legacy'},{Authorization:'Bearer legacy'}]){
    const result=await read(h);
    assert.equal(result.status,403);
    assert.equal(result.headers.get('Cache-Control'),'no-store');
    assert.doesNotMatch(await result.text(),/owner-private/);
  }
  const valid=await read({Authorization:'Bearer '+token});
  assert.equal(valid.status,200);
  const report=await valid.json();
  assert.equal(report.total.responses,1);
  assert.equal(report.budgetEnforced,false);
  assert.equal(report.receiptCoverage.invoiceVerified,false);
  assert.equal((await read({Authorization:'Bearer '+token},{from:'2020-01-01',through:date})).status,400);
  assert.equal((await fetch(url+'/api/owner/voice-cost?token='+token)).status,404);
});
test('Live Coach-only pause leaves other coaching configured; report is not publicly provisioned',async t=>{
  const url=await start(t,{APP_PASSCODE:'legacy',OPENAI_API_KEY:'fixture-only',RW_REALTIME_OBSERVATION:'blocked'});
  const status=await (await fetch(url+'/api/health')).json();
  assert.equal(status.ai,true);assert.equal(status.liveVoicePaused,true);assert.equal(status.aiPaused,false);
  const response=await fetch(url+'/api/live-coach',{method:'POST',headers:{'Content-Type':'application/json',
    'X-RW-Pass':'legacy','X-RW-Provider':'openai'},body:'{"sdp":"fixture"}'});
  assert.equal(response.status,503);
  assert.match((await response.json()).error,/Live Coach is paused/);
  assert.equal((await fetch(url+'/api/owner/voice-cost',{method:'POST'})).status,404);
});
const socketFixture=[
  "Date.now=()=>Date.parse('2026-12-07T12:00:00Z');",
  "global.WebSocket=class{",
  "constructor(url){this.handlers={};this.model=new URL(url).searchParams.get('model');queueMicrotask(()=>this.handlers.open());}",
  "addEventListener(k,f){this.handlers[k]=f;}",
  "close(){}",
  "msg(data){queueMicrotask(()=>this.handlers.message({data:JSON.stringify(data)}));}",
  "send(raw){const m=JSON.parse(raw);",
  "if(m.type==='session.update')this.msg({type:'session.updated',session:{...m.session,model:this.model}});",
  "else if(m.type==='response.create'){this.msg({type:'response.created',response:{id:'r-fixture'}});",
  "this.msg({type:'response.output_audio.delta',response_id:'r-fixture',delta:'AAABAA=='});",
  "this.msg({type:'response.done',response:{id:'r-fixture',status:'completed',usage:{input_tokens:10,",
  "output_tokens:6,input_token_details:{text_tokens:10,cached_tokens:0},output_token_details:{audio_tokens:6}}}});}}",
  "};"
].join('\n');
test('owner-only isolated HTTP benchmark blocks legacy live voice and persists the benchmark pause',
 {skip:Number(process.versions.node.split('.')[0])<22},async t=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'br-owner-stage-')),spendToken='v'.repeat(48);
  const vars={APP_PASSCODE:'legacy',OPENAI_API_KEY:'fixture-no-live',RW_REALTIME_OBSERVATION:'staging',
    RW_REALTIME_METER_DIRECTORY:d,RW_REALTIME_OWNER_REPORT_TOKEN:token,
    RW_GOVERNED_VOICE_STAGING:'on',RW_GOVERNED_VOICE_TEST_TOKEN:spendToken,RW_GOVERNED_VOICE_TEST_CAP_MICROS:'2000000',
    RW_GOVERNED_VOICE_TEST_RATE_DATE:'2026-12-07'};
  const url=await start(t,vars,socketFixture);
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const attemptId='00000000-0000-4000-8000-000000000001';
  const call=(route,key,body={lane:'candidate',text:'Fixture: what is next?',attemptId})=>fetch(url+'/api/owner/voice-cost/'+route,{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await call('test-turn',token)).status,403);
  assert.equal((await call('test-turn','legacy')).status,403);
  assert.equal((await call('test-turn',spendToken,{lane:'not-allowlisted',text:'hi',attemptId})).status,400);
  assert.equal((await call('test-turn',spendToken,{lane:'candidate',text:'hi'})).status,400);
  const ok=await call('test-turn',spendToken);
  assert.equal(ok.status,200);assert.equal(ok.headers.get('x-rw-estimated-micros'),'126');
  assert.equal(ok.headers.get('x-rw-input-mode'),'text');
  assert.equal(Buffer.from(await ok.arrayBuffer()).toString('ascii',0,4),'RIFF');
  const repeat=await call('test-turn',spendToken,{lane:'reference',text:'Different text with a reused ID',attemptId});
  assert.equal(repeat.status,409);
  assert.equal((await repeat.json()).reason,'duplicate');
  const audioId='00000000-0000-4000-8000-000000000002';
  assert.equal((await call('test-turn',spendToken,{lane:'candidate',audioFixture:'rest-question',audioBase64:'AAAA',attemptId:audioId})).status,400);
  assert.equal((await call('test-turn',spendToken,{lane:'candidate',audioFixture:'../unlisted',attemptId:audioId})).status,400);
  assert.equal((await call('test-turn',spendToken,{lane:'candidate',audioFixture:'rest-question',text:'mixed inputs',attemptId:audioId})).status,400);
  const audio=await call('test-turn',spendToken,{lane:'candidate',audioFixture:'rest-question',attemptId:audioId});
  assert.equal(audio.status,200);
  assert.equal(audio.headers.get('x-rw-input-mode'),'synthetic-audio');
  assert.equal(Buffer.from(await audio.arrayBuffer()).toString('ascii',0,4),'RIFF');

  const report=await fetch(url+'/api/owner/voice-cost',{method:'POST',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:'{"from":"2026-12-07","through":"2026-12-07"}'});
  assert.equal(report.status,200);
  const totals=await report.json();
  assert.equal(totals.total.responses,2);
  assert.equal(totals.total.estimatedUsd,.000252);
  assert.equal(totals.dimensions.customer[0].id,'benchmark-operator');
  assert.equal(totals.dimensions.feature[0].id,'isolated-benchmark-voice');
  assert.equal(totals.benchmarkBudget.limits.daily.observedMicros,252);
  assert.equal(totals.benchmarkBudget.limits.monthly.capMicros,2000000);
  assert.deepEqual(totals.benchmarkBudget.campaign.admissions,{used:2,limit:12});
  assert.equal(totals.benchmarkBudget.campaign.observedMicros,252);
  assert.equal(totals.benchmarkBudget.campaign.capMicros,2000000);
  assert.equal(totals.budgetEnforced,false);
  assert.ok(!JSON.stringify(totals).includes(attemptId));
  assert.equal((await call('test-pause',spendToken)).status,200);
  assert.equal((await call('test-turn',spendToken,{lane:'candidate',text:'A new attempt',attemptId:'00000000-0000-4000-8000-000000000003'})).status,429);
  const health=await(await fetch(url+'/api/health')).json();
  assert.equal(health.liveVoicePaused,true);
  assert.equal(health.ai,false);
  assert.equal(health.aiPaused,true);
  for(const route of ['live-coach','voice','guided-voice','ai']){
    const rejected=await fetch(url+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',
      'X-RW-Pass':'legacy','X-RW-Provider':'openai'},body:'{"sdp":"fixture"}'});
    assert.equal(rejected.status,503);
    assert.match((await rejected.json()).error,/isolated benchmark environment/);
  }
});
