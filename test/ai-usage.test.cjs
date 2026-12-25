const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createUsageLedger } = require("../ai-usage");
const { requestCompletion } = require("../ai-provider");
const { createVoiceBudget } = require("../voice-budget");

// POSIX modes are only enforced where the platform stores them; Windows reports a synthetic 0o666.
const posix = process.platform !== "win32";


const provider = {name:"openai",key:"fixture-secret-key",model:"fixture-model"};
const request = {messages:[{role:"user",content:"private-user-workout"}],maxTokens:50};

test("records concurrent provider attempts and incomplete usage without sensitive inputs", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"rw-usage-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const file = path.join(root,"usage.jsonl");
  const record = createUsageLedger(file);
  const onUsage = event => record({...event,feature:"dialogue",provider:"openai",prompt:"private-user-workout"});
  const [first, second] = await Promise.allSettled([
    requestCompletion(provider,{...request,onUsage},async () => Response.json({
      model:"fixture-snapshot",status:"completed",output:[{type:"message",content:[{type:"output_text",text:"private-ai-answer"}]}],
      usage:{input_tokens:500,input_tokens_details:{cached_tokens:200},output_tokens:60,output_tokens_details:{reasoning_tokens:8},leak:"private-user-workout"}
    })),
    requestCompletion(provider,{...request,onUsage},async () => Response.json({
      status:"incomplete",usage:{input_tokens:300,output_tokens:8}
    }))
  ]);
  assert.equal(first.value,"private-ai-answer");
  assert.equal(second.status,"rejected");
  const raw = await fs.readFile(file,"utf8");
  const records = raw.trim().split("\n").map(JSON.parse);
  assert.equal(records.length,2);
  assert.equal(new Set(records.map(entry=>entry.id)).size,2);
  const finished = records.find(entry=>entry.status === "completed");
  assert.deepEqual(finished.usage,{inputTokens:500,cachedInputTokens:200,outputTokens:60,reasoningTokens:8});
  assert.equal(finished.model,"fixture-snapshot");
  assert.equal(finished.estimatedCostUsd,null);
  assert.equal(records.find(entry=>entry.status === "incomplete").usage.outputTokens,8);
  assert.doesNotMatch(raw,/private-user-workout|private-ai-answer|fixture-secret-key/);
  if (posix) assert.equal((await fs.stat(file)).mode & 0o777,0o600);
});

test("disabled and invalid ledger paths, and symlinks into the public tree, create no records", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"rw-usage-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const publicDir = path.join(root,"public");
  await fs.mkdir(publicDir);
  assert.throws(()=>createUsageLedger("relative.jsonl",{publicDir}),/absolute private path/);
  assert.throws(()=>createUsageLedger(path.join(publicDir,"usage.jsonl"),{publicDir}),/outside/);
  const shortcut = path.join(root,"test-link");
  try {
    await fs.symlink(publicDir,shortcut,posix ? "dir" : "junction");
  } catch (e) {
    if (posix || e?.code !== "EPERM") throw e;
    t.skip("Windows sandbox does not permit symlink creation");
    return;
  }
  let warnings = 0;
  const record = createUsageLedger(path.join(shortcut,"usage.jsonl"),{publicDir,warn:()=>warnings++});
  const event = {feature:"vision",provider:"openai",model:"model",status:"completed",imageCount:2};
  await createUsageLedger()(event);
  await record(event);
  await record(event);
  assert.equal(warnings,1);
  assert.deepEqual(await fs.readdir(publicDir),[]);
});

test("voice character caps reserve concurrent work and settle actual usage", () => {
  let now = Date.parse("2026-12-21T12:00:00Z");
  const budget = createVoiceBudget({dailyLimit:100,monthlyLimit:120,now:() => now});
  const first = budget.admit(70); assert.equal(first.ok, true); assert.equal(budget.admit(31).ok, false);
  budget.settle(first, 60); assert.equal(budget.snapshot().dayUsed, 60); assert.equal(budget.snapshot().monthUsed, 60);
  const second = budget.admit(40); assert.equal(second.ok, true); budget.settle(second, 40);
  now = Date.parse("2027-01-01T12:00:00Z"); assert.equal(budget.snapshot().dayUsed, 0); assert.equal(budget.snapshot().monthUsed, 0);
});

test("seeded voice usage is counted separately by day and month", () => {
  const budget = createVoiceBudget({dailyLimit:1000,monthlyLimit:5000,now:() => Date.parse("2026-12-21T12:00:00Z")});
  budget.seed([{date:"2026-12-01T00:00:00Z",usage:{characters:100}},{date:"2026-12-21T00:00:00Z",usage:{characters:200}}]);
  assert.equal(budget.snapshot().dayUsed, 200); assert.equal(budget.snapshot().monthUsed, 300);
});

test("ElevenLabs usage records characters and an owner-supplied estimate without content", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"rw-eleven-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const file = path.join(root,"usage.jsonl");
  const record = createUsageLedger(file,{rates:{elevenlabsPer1kCharacters:0.30}});
  await record({feature:"guided-speech",provider:"elevenlabs",model:"eleven_v4_turbo",status:"completed",usage:{characters:1234},prompt:"private",reply:"private"});
  const entry = JSON.parse((await fs.readFile(file,"utf8")).trim());
  assert.deepEqual(entry.usage,{characters:1234});
  assert.equal(entry.estimatedCostUsd,0.3702);
  assert.doesNotMatch(JSON.stringify(entry),/private/);
});
