const test=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
const {createRequestGate}=require('../ai-request-limits');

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

const source=`
const http=require('node:http');
const listen=http.Server.prototype.listen;
http.Server.prototype.listen=function(...args){ this.once('listening',()=>console.log('TEST_PORT='+this.address().port));return listen.apply(this,args); };
global.fetch=async url=>{
 if (String(url).startsWith('https://api.openai.com/')){
  console.log('MOCK_PROVIDER_CALL');
  if (String(url).endsWith('/v1/realtime/calls') && process.env.FIXTURE_REALTIME_LIMIT)
    return Response.json({error:{type:'insufficient_quota',code:process.env.FIXTURE_REALTIME_LIMIT,message:'not for display'}},{status:429});
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Fixture reply'}]}]});
 }
 return new Response('',{status:404});
};
require('./server');
`;
async function launch(t,config){
  const child=spawn(process.execPath,['-e',source],{cwd:path.join(__dirname,'..'),env:{PATH:process.env.PATH,PORT:'0',OPENAI_API_KEY:'fixture-not-live',APP_PASSCODE:'fixture-pass',...config},stdio:['ignore','pipe','pipe']});
  t.after(()=>{child.kill();});
  let output='';
  const port=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Fixture server did not start')),5000);
    child.stdout.on('data',x=>{output+=x;const found=/TEST_PORT=(\d+)/.exec(output);if(found){clearTimeout(timer);resolve(Number(found[1]));}});
    child.on('error',e=>{clearTimeout(timer);reject(e);});
    child.on('exit',()=>{clearTimeout(timer);reject(new Error('Fixture server exited'));});
  });
  return {base:'http://127.0.0.1:'+port,count:()=>output.split('MOCK_PROVIDER_CALL').length-1};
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
  assert.equal(count(),0);
});
test('authenticated admitted requests count once; subsequent AI work is blocked at the daily cap',async t=>{
  const {base,count}=await launch(t,{RW_AI_DAILY_REQUEST_LIMIT:'1'});
  assert.equal((await post(base,'wrong')).status,401);
  assert.equal((await post(base)).status,200);
  const denied=await post(base);
  assert.equal(denied.status,429);
  assert.equal((await denied.json()).reason,'server_daily_limit');
  assert.ok(Number(denied.headers.get('retry-after'))>0);
  assert.equal(count(),1);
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
  assert.equal(count(),1);
});
