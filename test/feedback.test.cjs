const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const R = require('../public/problem-report');
const {createFeedbackStore} = require('../feedback');
// POSIX modes are only enforced where the platform stores them; Windows reports a synthetic 0o666.
const posix = process.platform !== 'win32';


test('reports are built from allowlisted fields and redact sensitive text', () => {
  const r = R.build({category:'audio', description:'Voice cut out. my passcode: hunter2 email me at a@b.com key sk-abcdefghijklmnop card 4111111111111111',
    includeDiagnostics:true, diagnostics:{build:'41', platform:'ios', screen:'train', errorCode:'TypeError app.js:12', online:true, aiEnabled:true,
      activeWorkout:true, exerciseCount:5, coachStyle:'drill', workout:{sets:[1]}, notes:'private', hr:150, location:'x'}});
  assert.match(r.id, /^r-/); assert.equal(r.category, 'audio');
  for (const secret of ['hunter2','a@b.com','sk-abcdefghijklmnop','4111111111111111']) assert.ok(!r.description.includes(secret), secret);
  assert.deepEqual(Object.keys(r.diagnostics).sort(), ['activeWorkout','aiEnabled','build','coachStyle','errorCode','exerciseCount','nativeVersion','online','platform','screen']);
  assert.equal(R.build({category:'nope', description:'x'}).category, 'other');
  assert.equal(R.build({category:'audio', includeDiagnostics:false, diagnostics:{build:'1'}}).diagnostics, null);
  assert.equal(R.build({category:'audio', includeDiagnostics:true, diagnostics:{platform:'Mozilla/5.0 (iPhone)', screen:'../etc'}}).diagnostics.platform, 'other');
  assert.equal(R.platformOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)'), 'ios');
  assert.equal(R.platformOf('Mozilla/5.0 (Windows NT 10.0)'), 'desktop');
});

test('server validation rejects malformed reports', () => {
  assert.equal(R.validate(null), null);
  assert.equal(R.validate({id:'bad', category:'audio', description:''}), null);
  assert.equal(R.validate({id:'r-abc12345', category:'unknown', description:'x'}), null);
  assert.equal(R.validate({id:'r-abc12345', category:'other', description:''}), null);
  assert.equal(R.validate({id:'r-abc12345', category:'audio', description:'x'.repeat(2001)}), null);
  assert.ok(R.validate({id:'r-abc12345', category:'audio', description:''}));
});

test('the store is off by default, refuses public paths and de-duplicates retries', async () => {
  assert.equal(createFeedbackStore('').enabled, false);
  const pub = path.join(__dirname, '..', 'public');
  assert.throws(() => createFeedbackStore(path.join(pub, 'reports.jsonl'), {publicDir:pub}), /RW_FEEDBACK_FILE/);
  assert.throws(() => createFeedbackStore('relative.jsonl'), /absolute/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-fb-'));
  const file = path.join(dir, 'reports.jsonl');
  const store = createFeedbackStore(file, {publicDir:pub});
  const body = {id:'r-test-0001', category:'command', description:'Coach misheard me'};
  assert.deepEqual(await store.submit(body), {ok:true, duplicate:false});
  assert.deepEqual(await store.submit(body), {ok:true, duplicate:true});
  assert.equal((await store.submit({id:'x'})).status, 400);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  const saved = JSON.parse(lines[0]);
  assert.equal(saved.description, 'Coach misheard me'); assert.equal(saved.diagnostics, null);
  if (posix) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

async function serve(env) {
  // Disjoint test range, outside Fetch’s blocked ports and typical ephemeral ports.
  const port = 18500 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {env:{PATH:process.env.PATH, PORT:String(port), ...env}, stdio:'ignore'});
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/api/health`); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  return {port, stop:() => child.kill()};
}

test('HTTP: reports are refused honestly when collection is off and stored once when on', async () => {
  const off = await serve({});
  try {
    const health = await (await fetch(`http://127.0.0.1:${off.port}/api/health`)).json();
    assert.equal(health.reports, false);
    const res = await fetch(`http://127.0.0.1:${off.port}/api/feedback`, {method:'POST', body:JSON.stringify({id:'r-http-0001', category:'other', description:'x'})});
    assert.equal(res.status, 503); assert.equal((await res.json()).collected, false);
  } finally { off.stop(); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-fb-'));
  const on = await serve({RW_FEEDBACK_FILE:path.join(dir, 'r.jsonl')});
  try {
    const send = () => fetch(`http://127.0.0.1:${on.port}/api/feedback`, {method:'POST', body:JSON.stringify({id:'r-http-0002', category:'audio', description:'cut out'})});
    assert.deepEqual(await (await send()).json(), {ok:true, duplicate:false});
    assert.deepEqual(await (await send()).json(), {ok:true, duplicate:true});
    assert.equal((await fetch(`http://127.0.0.1:${on.port}/api/feedback`, {method:'POST', body:'{"id":1}'})).status, 400);
    const read = await fetch(`http://127.0.0.1:${on.port}/api/feedback`);
    assert.equal(read.status, 404); assert.ok(!(await read.text()).includes('cut out'));
    assert.equal(fs.readFileSync(path.join(dir, 'r.jsonl'), 'utf8').trim().split('\n').length, 1);
  } finally { on.stop(); }
});

test('concurrent retries of one report commit once; different reports still persist',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rw-fb-race-'));
  try {
    const file=path.join(dir,'reports.jsonl'),store=createFeedbackStore(file);
    const body={id:'r-race-0001',category:'audio',description:'Synthetic fixture'};
    const replies=await Promise.all(Array.from({length:16},()=>store.submit(body)));
    assert.equal(replies.filter(r=>r.ok&&!r.duplicate).length,1);
    assert.equal(replies.filter(r=>r.ok&&r.duplicate).length,15);
    assert.deepEqual(await store.submit({...body,id:'r-race-0002'}),{ok:true,duplicate:false});
    const saved=fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(saved.map(r=>r.id),['r-race-0001','r-race-0002']);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a failed write does not reserve the report ID and the next queued retry may succeed',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rw-fb-retry-'));
  try {
    const file=path.join(dir,'reports.jsonl'),store=createFeedbackStore(file);
    fs.mkdirSync(file);
    const body={id:'r-retry-0001',category:'audio',description:'Synthetic fixture'};
    assert.deepEqual(await store.submit(body),{ok:false,status:500});
    fs.rmdirSync(file);
    assert.deepEqual(await store.submit(body),{ok:true,duplicate:false});
    assert.deepEqual(await store.submit(body),{ok:true,duplicate:true});
    assert.equal(fs.readFileSync(file,'utf8').trim().split('\n').length,1);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('redacted reports stay within the submission limit and survive repeated validation',()=>{
  const samples=['1234567 '.repeat(250),'passcode: x '.repeat(160),'a@b.co '.repeat(250),'password: fixture'];
  for(const description of samples){
    const built=R.build({id:'r-redact-fixture',category:'audio',description});
    assert.ok(built.description.length<=R.MAX_DESCRIPTION);
    assert.deepEqual(R.validate(built),built);
    assert.equal(R.redact(built.description),built.description);
    assert.ok(!built.description.includes('1234567'));
    assert.ok(!built.description.includes('a@b.co'));
  }
  const near=R.redact('x'.repeat(1990)+' 1234567');
  assert.equal(near,'x'.repeat(1990));
  assert.equal(R.redact('passage preserved'), 'passage preserved');
});
