'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {openRealtimeMeterStore}=require('../realtime-meter-store');
const {reserveVoice}=require('../ai-spend-guard');
const {createOwnerVoiceReport}=require('../realtime-owner-report');
const {configureRealtimeObservation}=require('../realtime-observation-config');
const opts={skip:Number(process.versions.node.split('.')[0])<22};
const now=Date.parse('2026-12-07T12:00:00Z'), model='gpt-realtime-2.1-mini';
const usage={input:{text:100,audio:0,image:0},cached:{text:0,audio:0,image:0},output:{text:0,audio:0,image:0}};
function tmp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'br-meter-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('private durable ledger exposes audited receipts separately from unverified invoice coverage',opts,async t=>{
  const dir=tmp(t);
  let store=openRealtimeMeterStore(dir);
  await store.begin({session:'session-1',model,at:now-1000});
  const r={session:'session-1',response:'response-1',model,status:'completed',usage:{...usage,transcript:'do not store'},estimatedNanos:0};
  assert.equal(await store.record(r,now-1),true);
  assert.equal(await store.record(r,now),false);
  await assert.rejects(store.record({...r,usage:null},now),/Conflicting/);
  await store.begin({session:'session-2',model,at:now-1000});
  await store.record({session:'session-2',response:'response-2',model,status:'unknown',usage:null},now);
  await store.finish({session:'session-2',status:'unconfirmed',at:now});
  await store.begin({session:'session-3',model,at:now-1000});
  await store.close();
  store=openRealtimeMeterStore(dir);
  try{
    const ownerToken='n'.repeat(40);
    assert.equal(createOwnerVoiceReport({store,ownerToken,appPasscode:ownerToken}),null);
    const report=createOwnerVoiceReport({store,ownerToken,appPasscode:'legacy-app-pass',now:()=>now});
    assert.equal(report.authorized('Bearer legacy-app-pass'),false);
    assert.equal(report.authorized('Bearer '+ownerToken),true);
    assert.equal((await report.report({from:'2026-11-01',through:'2026-12-07'})).ok,false);
    assert.equal((await report.report({from:'2026-02-30',through:'2026-02-30'})).ok,false);
    const snapshot=await report.report({from:'2026-12-07',through:'2026-12-07'});
    assert.equal(snapshot.ok,true);
    assert.equal(snapshot.total.responses,2);
    assert.equal(snapshot.total.unknownCosts,1);
    assert.equal(snapshot.total.estimatedUsd,.00006);
    assert.equal(snapshot.total.complete,false);
    assert.equal(snapshot.receiptCoverage.invoiceVerified,false);
    assert.equal(snapshot.receiptCoverage.sessionsWithoutReceipts,1);
    assert.equal(snapshot.receiptCoverage.observing,2);
    assert.equal(snapshot.dimensions.customer[0].id,'unattributed');
    assert.ok(!fs.readFileSync(path.join(dir,'voice-meter.sqlite')).includes(Buffer.from('do not store')));
    assert.equal((await store.snapshot({from:now-1000,through:now,maxRows:1})).truncated,true);
  }finally{await store.close();}
});
test('rollbacks keep simultaneous voice receipts and persisted reservation operations separate',opts,async t=>{
  const dir=tmp(t);
  let s=openRealtimeMeterStore(dir);
  await s.begin({session:'a',model,at:now});
  const failing=s.transact(async tx=>{
    tx.putBucket('temporary',{held:8,spent:0});
    await new Promise(r=>setImmediate(r));
    throw Error('rollback');
  });
  const insert=s.record({session:'a',response:'r',model,status:'completed',usage},now);
  await assert.rejects(failing,/rollback/);
  assert.equal(await insert,true);
  const voice={actor:'test-actor',operation:'operation-1',now,endsBy:now+60_000,holdMicros:35000,
    policy:{globalDaily:50000,globalMonthly:50000,userDaily:50000,userMonthly:50000}};
  assert.equal((await reserveVoice(s,voice)).status,'admitted');
  await s.close();
  s=openRealtimeMeterStore(dir);
  try{
    assert.equal((await reserveVoice(s,{...voice,operation:'next'})).status,'limit');
    assert.equal((await s.snapshot({from:now,through:now})).responses.length,1);
    assert.equal(await s.transact(tx=>tx.getBucket('temporary')),undefined);
  }finally{await s.close();}
});
test('configured observation rejects public, symlink and insecure storage rules; default stays off',opts,async t=>{
  const dir=tmp(t);
  const pub=path.join(dir,'public'), symlink=path.join(dir,'link');
  fs.mkdirSync(pub,{mode:0o700});
  fs.symlinkSync(pub,symlink);
  assert.throws(()=>openRealtimeMeterStore(pub,{publicDir:pub}),/public/);
  assert.throws(()=>openRealtimeMeterStore(symlink),/0700/);
  fs.chmodSync(pub,0o755);
  assert.throws(()=>openRealtimeMeterStore(pub),/0700/);
  const file=path.join(dir,'voice-meter.sqlite');
  fs.writeFileSync(file,'example',{mode:0o644});
  assert.throws(()=>openRealtimeMeterStore(dir),/Insecure/);
  assert.equal(configureRealtimeObservation({}).mode,'off');
  assert.equal(configureRealtimeObservation({RW_REALTIME_OBSERVATION:'blocked'}).mode,'blocked');
  assert.equal(configureRealtimeObservation({RW_REALTIME_OBSERVATION:'typo'}).mode,'blocked');
  assert.equal(configureRealtimeObservation({RW_REALTIME_OBSERVATION:'observe',RW_REALTIME_METER_DIRECTORY:dir},
    {provider:{name:'openai',key:'fake'}}).mode,'blocked');
  assert.equal(configureRealtimeObservation({RW_REALTIME_OBSERVATION:'staging'},{provider:{name:'anthropic'}}).stagingOnly,true);
});

test('older metering stores retain receipts and isolate future benchmark attribution',opts,async t=>{
  const dir=tmp(t),file=path.join(dir,'voice-meter.sqlite'),{DatabaseSync}=require('node:sqlite');
  const old=new DatabaseSync(file);
  try{
    old.exec("CREATE TABLE meter_session (id TEXT PRIMARY KEY, model TEXT NOT NULL, actor TEXT, started INTEGER NOT NULL, ended INTEGER, status TEXT NOT NULL) STRICT;"+
      "CREATE TABLE meter_response (session TEXT NOT NULL REFERENCES meter_session(id), response TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL, ts INTEGER NOT NULL, usage TEXT, nanos INTEGER, PRIMARY KEY(session,response)) STRICT;");
    old.prepare("INSERT INTO meter_session VALUES (?,?,NULL,?,?,'provider-ended')").run('existing',model,now-1000,now-1);
    old.prepare("INSERT INTO meter_response VALUES ('existing','old-receipt',?,'completed',?,NULL,NULL)").run(model,now-2);
  }finally{old.close();}
  fs.chmodSync(file,0o600);
  const store=openRealtimeMeterStore(dir);
  try{
    assert.equal((await store.snapshot({from:now-1000,through:now})).responses[0].response,'old-receipt');
    await store.begin({session:'benchmark',model,actor:'fixture-pseudonym',feature:'isolated-benchmark-voice',at:now-500});
    await store.record({session:'benchmark',response:'r1',model,status:'completed',usage},now-1);
    assert.throws(()=>store.begin({session:'bad',model,feature:'user-supplied',at:now}),/Invalid voice metering scope/);
    const r=createOwnerVoiceReport({store,ownerToken:'a'.repeat(40),now:()=>now});
    const o=await r.report({from:'2026-12-07',through:'2026-12-07'});
    assert.equal(o.total.responses,2);
    assert.equal(o.total.unknownCosts,1);
    assert.deepEqual(new Set(o.dimensions.feature.map(r=>r.id)),new Set(['realtime-response','isolated-benchmark-voice']));
    assert.deepEqual(new Set(o.dimensions.customer.map(r=>r.id)),new Set(['unattributed','benchmark-operator']));
  }finally{await store.close();}
});
