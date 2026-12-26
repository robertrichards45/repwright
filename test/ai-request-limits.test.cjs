const test=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
const {createRequestGate,createRouteWindow}=require('../ai-request-limits');

test('configured limits use one lease per admitted request and roll over at UTC midnight',()=>{
  let now=Date.parse('2026-12-07T23:59:59Z');
  const gate=createRequestGate({RW_AI_MAX_CONCURRENT:'1',RW_AI_DAILY_REQUEST_LIMIT:'2'},{clock:()=>now});
  const one=gate.acquire();
  assert.equal(one.ok,true);
  assert.equal(gate.acquire().code,'busy');
  one.release();one.release();
  const two=gate.acquire();
  assert.equal(two.ok,true);
  two.release();
  assert.deepEqual(gate.acquire(),{ok:false,code:'daily',retryAfter:1});
  now+=1000;
  assert.equal(gate.acquire().ok,true);
  now-=1000;
  assert.equal(gate.acquire().code,'busy','a backwards clock cannot reset a new bucket');
});
test('limits are opt-in, invalid explicit settings pause AI, and zero disables a cap',()=>{
  assert.equal(createRequestGate({}).paused,false);
  assert.equal(createRequestGate({RW_AI_MAX_CONCURRENT:'0'}).acquire().ok,true);
  assert.equal(createRequestGate({RW_AI_PAUSED:'true'}).acquire().code,'paused');
  assert.deepEqual(createRequestGate({RW_AI_DAILY_REQUEST_LIMIT:'-1',RW_AI_MAX_CONCURRENT:'many',RW_AI_PAUSED:'typo'}).invalid,
    ['RW_AI_MAX_CONCURRENT','RW_AI_DAILY_REQUEST_LIMIT','RW_AI_PAUSED']);
});

test('route windows cap retained clients, reclaim expired buckets and keep rejected calls out',()=>{
  let now=0;
  const allow=createRouteWindow({requests:2, windowMs:100, maxClients:2, clock:()=>now});
  assert.equal(allow('client-a'),true);
  now=25;
  assert.equal(allow('client-a'),true);
  assert.equal(allow('client-b'),true);
  now=99;
  assert.equal(allow('client-a'),false);
  assert.equal(allow('client-c'),false);
  now=100;
  assert.equal(allow('client-a'),true,'first admitted request ages out at the boundary');
  now=125;
  assert.equal(allow('client-c'),true,'idle client releases its capacity');
  now=1;
  assert.equal(allow('client-d'),false,'a backwards sample must not let capacity reset');
  assert.equal(allow('x'.repeat(257)),false);
});

const source=`
const http=require('node:http');
const listen=http.Server.prototype.listen;
http.Server.prototype.listen=function(...args){ this.once('listening',()=>console.log('TEST_PORT='+this.address().port));return listen.apply(this,args); };
let providerCalls=0;
process.on('message',message=>{if(message==='provider-call-count')process.send(providerCalls);});
global.fetch=async url=>{
 if (String(url).startsWith('https://api.openai.com/')){
  providerCalls++;
  if (String(url).endsWith('/v1/realtime/calls') && process.env.FIXTURE_REALTIME_LIMIT)
    return Response.json({error:{type:'insufficient_quota',code:process.env.FIXTURE_REALTIME_LIMIT,message:'not for display'}},{status:429});
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Fixture reply'}]}]});
 }
 return new Response('',{status:404});
};
require('./server');
`;
async function launch(t,config){
  const child=spawn(process.execPath,['-e',source],{cwd:path.join(__dirname,'..'),env:{PATH:process.env.PATH,PORT:'0',OPENAI_API_KEY:'fixture-not-live',APP_PASSCODE:'fixture-pass',...config},stdio:['ignore','pipe','pipe','ipc']});
  t.after(()=>{child.kill();});
  let output='';
  const port=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Fixture server did not start')),5000);
    child.stdout.on('data',x=>{output+=x;const found=/TEST_PORT=(\d+)/.exec(output);if(found){clearTimeout(timer);resolve(Number(found[1]));}});
    child.on('error',e=>{clearTimeout(timer);reject(e);});
    child.on('exit',()=>{clearTimeout(timer);reject(new Error('Fixture server exited'));});
  });
  // The response socket and child stdout are independent streams. Ask
  // the mock process for its actual count after the HTTP assertions.
  const count=()=>new Promise((resolve,reject)=>{
    const finish=(count,error)=>{
      clearTimeout(timer);
      child.off('message',onMessage);
      if(error)reject(error);else resolve(count);
    };
    const onMessage=count=>Number.isSafeInteger(count)?finish(count):finish(null,new Error('Bad fixture count'));
    const timer=setTimeout(()=>finish(null,new Error('Fixture count did not arrive')),5000);
    child.once('message',onMessage);
    child.send('provider-call-count',error=>{if(error)finish(null,error);});
  });
  return {base:'http://127.0.0.1:'+port,count};
}
const post=(base,pass='fixture-pass')=>fetch(base+'/api/ai',{method:'POST',headers:{'x-rw-provider':'openai','x-rw-pass':pass,'content-type':'application/json'},
 body:JSON.stringify({task:'coach',messages:[{role:'user',content:'Fixture only.'}]})});
test('server rejects AI during pause and still serves health and the manual app',async t=>{
  const {base,count}=await launch(t,{RW_AI_PAUSED:'1'});
  const health=await (await fetch(base+'/api/health')).json();
  assert.equal(health.ai,false);assert.equal(health.aiPaused,true);
  const denied=await post(base);
  assert.equal(denied.status,503);
  assert.match((await denied.json()).error,/Manual workouts/);
  assert.equal((await fetch(base+'/')).status,200);
  assert.equal(await count(),0);
});
test('the feedback limit remains 20 admissions and leaves AI and health independent',async t=>{
  const {base,count}=await launch(t,{});
  for(let i=0;i<20;i++){
    const response=await fetch(base+'/api/feedback',{method:'POST'});
    assert.equal(response.status,503);
    await response.json();
  }
  const limited=await fetch(base+'/api/feedback',{method:'POST'});
  assert.equal(limited.status,429);
  assert.match((await limited.json()).error,/Too many reports/);
  const health=await (await fetch(base+'/api/health')).json();
  assert.equal(health.limits.perMinute,20);
  const reply=await post(base);
  assert.equal(reply.status,200);
  await reply.json();
  assert.equal(await count(),1);
});

test('authenticated admitted requests count once; subsequent AI work is blocked at the daily cap',async t=>{
  const {base,count}=await launch(t,{RW_AI_DAILY_REQUEST_LIMIT:'1'});
  assert.equal((await post(base,'wrong')).status,401);
  assert.equal((await post(base)).status,200);
  const denied=await post(base);
  assert.equal(denied.status,429);
  assert.equal((await denied.json()).reason,'server_daily_limit');
  assert.ok(Number(denied.headers.get('retry-after'))>0);
  assert.equal(await count(),1);
});

test('server forwards the safe upstream Realtime reason and never retries quota errors',async t=>{
  const {base,count}=await launch(t,{FIXTURE_REALTIME_LIMIT:'project_spend_limit_exceeded'});
  const denied=await fetch(base+'/api/live-coach',{method:'POST',
    headers:{'x-rw-provider':'openai','x-rw-pass':'fixture-pass','content-type':'application/json'},
    body:JSON.stringify({sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'})
  });
  assert.equal(denied.status,429);
  const message=await denied.json();
  assert.equal(message.reason,'openai_realtime_quota');
  assert.match(message.error,/project spending limit/);
  assert.doesNotMatch(JSON.stringify(message),/not for display/);
  assert.equal(await count(),1);
});


test("read-only request status tracks the admission bucket without resetting it",()=>{
  let now=Date.parse("2026-12-07T23:59:59Z");
  const gate=createRequestGate({RW_AI_DAILY_REQUEST_LIMIT:"2"},{clock:()=>now});
  assert.equal(gate.status().dailyRequests,0);
  gate.acquire().release();
  assert.equal(gate.status().dailyRequests,1);
  now+=1000;
  assert.equal(gate.status().dailyRequests,0);
  now-=1000;
  assert.equal(gate.status().dailyRequests,1,"reading a future bucket cannot reset the live gate");
  assert.equal(createRequestGate({}).status().dailyRequests,null);
});

test('corrupt budget storage refuses every AI request without calling the provider, then recovers without leaking the lease',async t=>{
  const fs=require('node:fs'),os=require('node:os');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rw-budget-http-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const ledger=path.join(dir,'ai-budget-ledger.json'),broken='{"version":1,"periods":';
  fs.writeFileSync(ledger,broken);
  const {base,count}=await launch(t,{RW_DIAGNOSTICS_DIR:dir,RW_OWNER_KEY:'fixture-owner-budget-key',RW_AI_MAX_CONCURRENT:'1',
    RW_AI_GLOBAL_BUDGET_USD:'0.025',RW_AI_ACCOUNT_BUDGET_USD:'0.025'});
  for(let i=0;i<2;i++){
    const denied=await post(base);
    assert.equal(denied.status,503);
    const error=await denied.json();
    assert.equal(error.reason,'budget_storage_unavailable');
    assert.match(error.error,/Manual workouts and logging still work/);
  }
  assert.equal(await count(),0);
  assert.equal(fs.readFileSync(ledger,'utf8'),broken);
  assert.equal((await fetch(base+'/api/health')).status,200);
  const owner=async()=>{const r=await fetch(base+'/api/owner/diagnostics',{headers:{'x-owner-key':'fixture-owner-budget-key'}});assert.equal(r.status,200);return r.json();};
  const failedOwner=await owner();
  assert.equal(failedOwner.budget.storageAvailable,false);
  assert(failedOwner.opsStatus.alerts.some(a=>a.id==='budget_storage_unavailable'&&a.severity==='critical'));
  // A verified operator recovery in this temporary fixture, not an automatic budget reset.
  fs.writeFileSync(ledger,JSON.stringify({version:1,periods:{}}));
  assert.equal((await post(base)).status,200);
  const capped=await post(base);
  assert.equal(capped.status,429);
  assert.equal((await capped.json()).reason,'global_limit');
  assert.equal(await count(),1);
  const restored=await owner();
  assert.equal(restored.budget.storageAvailable,true);
  assert(!restored.opsStatus.alerts.some(a=>a.id==='budget_storage_unavailable'));
});
