const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { createLiveBudgetGuard } = require("../ai-budget-store");

test("concurrent budget reservations cannot bypass account or global caps", async () => {
  const guard = createLiveBudgetGuard({
    RW_AI_GLOBAL_BUDGET_USD: "0.10",
    RW_AI_ACCOUNT_BUDGET_USD: "0.05",
    RW_AI_ESTIMATE_USD: "0.025",
  });
  const results = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      guard.begin({ actor: "user_a", operation: `op_${i}` })
    )
  );
  const admitted = results.filter(r => r.status === "admitted");
  const rejected = results.filter(r => r.status === "account_limit");
  assert.strictEqual(admitted.length, 2, "only $0.05 / $0.025 = 2 requests may be admitted");
  assert.strictEqual(rejected.length, 3);
});

test("live /api/ai enforces budget cap while /api/health stays available", async () => {
  const port = 19650 + Math.floor(Math.random() * 300);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      OPENAI_API_KEY: "sk-test-fake-key-for-budget-gate",
      APP_PASSCODE: "test-budget-pass-1234567890",
      RW_AI_GLOBAL_BUDGET_USD: "0.01",
      RW_AI_ACCOUNT_BUDGET_USD: "0.01",
      RW_AI_ESTIMATE_USD: "0.02",
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 50 && !out.includes("BeyondRep on"); i++) {
      await new Promise(r => setTimeout(r, 100));
    }
    const base = `http://127.0.0.1:${port}`;
    const aiRes = await fetch(base + "/api/ai", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-rw-pass": "test-budget-pass-1234567890",
        "x-rw-provider": "openai",
      },
      body: JSON.stringify({ task: "text", prompt: "hello" }),
    });
    assert.strictEqual(aiRes.status, 429);
    const aiBody = await aiRes.json();
    assert.match(aiBody.error, /Manual workouts and logging still work/);
    assert.ok(["account_limit", "global_limit"].includes(aiBody.reason));

    const healthRes = await fetch(base + "/api/health");
    assert.strictEqual(healthRes.status, 200);
    await healthRes.arrayBuffer();
  } finally {
    child.kill();
  }
});

const fs=require('node:fs'),os=require('node:os'),vm=require('node:vm');
const budgetEnv={RW_AI_GLOBAL_BUDGET_USD:"0.05",RW_AI_ACCOUNT_BUDGET_USD:"0.05",RW_AI_ESTIMATE_USD:"0.025"};
const budgetDate=new Date('2026-12-26T12:00:00Z');
function durableBudgetFixture(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'rw-budget-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const filePath=path.join(directory,'ai-budget-ledger.json');
  const open=()=>createLiveBudgetGuard(budgetEnv,{filePath});
  const args=(operation,actor="account-a")=>({actor,operation,now:budgetDate});
  return {filePath,open,args};
}
test('durable AI budget never interprets a corrupt ledger after restart as a fresh allowance',async t=>{
  const f=durableBudgetFixture(t);
  assert.equal((await f.open().begin(f.args('first'))).status,'admitted');
  const corrupted='{"version":1,"periods":';
  fs.writeFileSync(f.filePath,corrupted);
  const restarted=f.open();
  await assert.rejects(restarted.begin(f.args('after-restart')),/ledger unavailable/i);
  assert.equal(restarted.status(budgetDate).paused,true);
  assert.equal(restarted.status(budgetDate).storageAvailable,false);
  assert.equal(fs.readFileSync(f.filePath,'utf8'),corrupted);
});
test('a structurally damaged budget ledger is not overwritten or admitted as an empty month',async t=>{
  const f=durableBudgetFixture(t);
  const damaged=JSON.stringify({version:1,periods:{'2026-12':{global:null,
    accounts:{'account-a':{held:50000,settled:0,paused:false}},reservations:{}}}});
  fs.writeFileSync(f.filePath,damaged);
  const guard=f.open();
  await assert.rejects(guard.begin(f.args('after-damage','account-b')),/ledger unavailable/i);
  assert.equal(fs.readFileSync(f.filePath,'utf8'),damaged);
});
test('a missing previously observed spending ledger fails closed and resumes from restored totals',async t=>{
  const f=durableBudgetFixture(t),guard=f.open();
  assert.equal((await guard.begin(f.args('first'))).status,'admitted');
  const saved=fs.readFileSync(f.filePath);
  fs.unlinkSync(f.filePath);
  await assert.rejects(guard.begin(f.args('missing')),/ledger unavailable/i);
  assert.equal(fs.existsSync(f.filePath),false);
  assert.equal(guard.status(budgetDate).storageAvailable,false);
  fs.writeFileSync(f.filePath,saved);
  assert.equal((await guard.begin(f.args('second'))).status,'admitted');
  assert.equal(guard.status(budgetDate).heldMicros,50000);
  assert.equal((await guard.begin(f.args('third'))).status,'global_limit');
});
test('failed first durable reservation write cannot bill or leave a phantom hold on recovery',async t=>{
  const f=durableBudgetFixture(t),guard=f.open(),tmp=f.filePath+'.'+process.pid+'.tmp';
  fs.mkdirSync(tmp);
  await assert.rejects(guard.begin(f.args('failed-write')),/ledger unavailable/i);
  assert.equal(guard.status(budgetDate).storageAvailable,false);
  fs.rmdirSync(tmp);
  assert.equal((await guard.begin(f.args('retry'))).status,'admitted');
  assert.equal(guard.status(budgetDate).heldMicros,25000);
  assert.equal(guard.status(budgetDate).storageAvailable,true);
});
test('a spending reservation exception releases the actual request gate and reports a retryable refusal',async()=>{
  const server=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8');
  const source=server.slice(server.indexOf('      const lease = requestGate.acquire();'),server.indexOf('      let budgetOutcome = "unknown";'));
  const {createRequestGate}=require('../ai-request-limits');
  let attempts=0;
  const run=vm.runInNewContext('(async()=>{'+source+'\nlease.release();return {status:200};})',{
    requestGate:createRequestGate({RW_AI_MAX_CONCURRENT:'1'}),
    MEMORY_STORE:{getSessionAccount:()=>null},req:{headers:{}},deviceAuthorized:false,tester:null,passHeader:'test',ip:'local',
    budgetGuard:{budgetActorId:()=>'actor',begin:async()=>{attempts++;throw Error('private filesystem path');}},
    buildKeyMatches:()=>false,randomUUID:()=>'operation',p:'/api/ai',body:{},
    send:(_res,status,body)=>({status,body}),res:{},console:{warn(){}},
    // Main's voice-minute meter and plan cap run in this part of the handler too (not a voice call here).
    voiceMicrosPerMinute:()=>0,LIVE_MODEL:()=>'model',VOICE_METER:{open:async()=>({ok:true}),cancel(){}},voiceCost:()=>0,
    PLAN_LIMITS_MOD:{policyFor:()=>({coachMessagesPerMonth:0,liveVoiceMinutesPerMonth:0})},planTier:'free',planEnforced:false,aiSubject:'subject',process:{env:{}}
  });
  for(let i=0;i<2;i++){
    const result=await run();
    assert.equal(result.status,503);
    assert.equal(result.body.reason,'budget_storage_unavailable');
    assert.match(result.body.error,/Manual workouts and logging still work/);
    assert(!JSON.stringify(result).includes('private filesystem path'));
  }
  assert.equal(attempts,2,'storage error must not strand the only concurrency lease');
});

test('valid version-one held and settled rows survive a new guard and settlement retries exactly once',async t=>{
  const f=durableBudgetFixture(t);
  const initial=f.open();
  const first=await initial.begin(f.args('first'));
  assert.equal(first.status,'admitted');
  const settlement={period:first.period,actor:'account-a',operation:'first',outcome:'billed',charge:10000};
  assert.equal((await initial.finish(settlement)).status,'settled');
  assert.equal((await initial.begin(f.args('second','account-b'))).status,'admitted');
  const reopened=f.open();
  const state=reopened.status(budgetDate);
  assert.equal(state.storageAvailable,true);
  assert.equal(state.heldMicros,25000);
  assert.equal(state.settledMicros,10000);
  assert.equal((await reopened.finish(settlement)).status,'duplicate');
  assert.equal((await reopened.begin(f.args('too-much','account-c'))).status,'global_limit');
});
test('a failed settlement write conservatively retains the durable reservation until recovery',async t=>{
  const f=durableBudgetFixture(t),guard=f.open();
  const first=await guard.begin(f.args('held'));
  const settlement={period:first.period,actor:'account-a',operation:'held',outcome:'billed',charge:30000};
  const temp=f.filePath+'.'+process.pid+'.tmp';
  fs.mkdirSync(temp);
  await assert.rejects(guard.finish(settlement),/ledger unavailable/i);
  assert.equal(guard.status(budgetDate).heldMicros,25000);
  assert.equal(guard.status(budgetDate).storageAvailable,false);
  fs.rmdirSync(temp);
  assert.equal((await guard.finish(settlement)).status,'settled_over_estimate');
  assert.equal(guard.status(budgetDate).heldMicros,0);
  assert.equal(guard.status(budgetDate).settledMicros,30000);
  assert.equal(guard.status(budgetDate).storageAvailable,true);
  assert.equal((await guard.begin(f.args('too-much','account-b'))).status,'global_limit');
});
