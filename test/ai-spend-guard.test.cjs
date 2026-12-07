'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {reserveVoice,settleVoice}=require('../ai-spend-guard');
function fixture(){
 let queue=Promise.resolve(),state={buckets:{},operations:{},pause:null};
 const store={transact(fn){
  const task=queue.then(async()=>{
   const draft=structuredClone(state);
   const r=await fn({getBucket:k=>draft.buckets[k],putBucket:(k,v)=>{draft.buckets[k]=v;},
    getOperation:k=>draft.operations[k],putOperation:(k,v)=>{draft.operations[k]=v;},
    isPaused:()=>!!draft.pause,pauseForOverrun:id=>{draft.pause=id;}});
   state=draft;return r;
  });
  queue=task.catch(()=>{});return task;
 }};
 return {store,inspect:()=>structuredClone(state)};
}
const stamp=Date.parse('2026-12-31T23:58:00Z');
const base={actor:'pseudonymous-account',operation:'voice-01',now:stamp,endsBy:stamp+600000,
 holdMicros:200000,policy:{globalDaily:300000,globalMonthly:900000,userDaily:300000,userMonthly:700000}};
test('concurrent voice holds reserve both day and month across midnight, and block another open call',async()=>{
 const {store,inspect}=fixture();
 const r=await Promise.all([reserveVoice(store,base),reserveVoice(store,{...base,actor:'other',operation:'voice-02'})]);
 assert.deepEqual(r.map(x=>x.status),['admitted','limit']);
 assert.equal(Object.keys(inspect().buckets).length,8);
 assert.equal(inspect().buckets['global:day:2027-01-01'].held,200000);
 assert.equal((await reserveVoice(store,base)).status,'duplicate');
 assert.equal((await reserveVoice(store,{...base,actor:'other'})).status,'operation_mismatch');
});
test('unknown and inconsistent provider receipts retain the hold until trusted reconciliation',async()=>{
 const {store,inspect}=fixture();
 await reserveVoice(store,base);
 const ctx={actor:base.actor,operation:base.operation,receipts:[]};
 assert.equal((await settleVoice(store,{...ctx,complete:false})).status,'held');
 assert.equal((await settleVoice(store,{...ctx,complete:true,receipts:[{id:'r1',at:stamp-1,micros:99}]})).status,'held');
 assert.equal(inspect().buckets['global:day:2027-01-01'].held,200000);
 const actual=[{id:'r1',at:stamp+1000,micros:10000},{id:'r2',at:stamp+220000,micros:30000}];
 assert.equal((await settleVoice(store,{...ctx,complete:true,receipts:actual})).status,'settled');
 assert.deepEqual(inspect().buckets['global:month:2026-12'],{held:0,spent:10000});
 assert.deepEqual(inspect().buckets['global:month:2027-01'],{held:0,spent:30000});
 assert.equal((await settleVoice(store,{...ctx,complete:true,receipts:actual})).status,'duplicate');
});
test('an over-estimate is billed, not erased, and trips the server emergency pause',async()=>{
 const {store,inspect}=fixture();
 await reserveVoice(store,base);
 const r=await settleVoice(store,{actor:base.actor,operation:base.operation,complete:true,receipts:[{id:'r1',at:stamp+1000,micros:210000}]});
 assert.equal(r.status,'settled_over_estimate');
 assert.equal(inspect().pause,base.operation);
 assert.equal((await reserveVoice(store,{...base,operation:'next-operation'})).status,'paused');
});

let DatabaseSync;
try{({DatabaseSync}=require('node:sqlite'));}catch(error){if(error.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw error;}
test('a synthetic durable transaction preserves active holds and emergency pause across restart',{skip:!DatabaseSync},async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'br-spend-fixture-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'fixture.sqlite');
 const open=()=>{
  const db=new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS spend_fixture (scope TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
  const get=db.prepare('SELECT value FROM spend_fixture WHERE scope=?');
  const put=db.prepare('INSERT OR REPLACE INTO spend_fixture VALUES (?, ?)');
  const read=k=>{const row=get.get(k);return row?JSON.parse(row.value):null;};
  const write=(k,v)=>put.run(k,JSON.stringify(v));
  return {db,read,store:{async transact(fn){
   db.exec('BEGIN IMMEDIATE');
   try{
    const r=await fn({getBucket:k=>read('bucket:'+k),putBucket:(k,v)=>write('bucket:'+k,v),
     getOperation:k=>read('operation:'+k),putOperation:(k,v)=>write('operation:'+k,v),
     isPaused:()=>!!read('system'),pauseForOverrun:id=>write('system',id)});
    db.exec('COMMIT');return r;
   }catch(error){db.exec('ROLLBACK');throw error;}
  }}};
 };
 let env=open();
 try{assert.equal((await reserveVoice(env.store,base)).status,'admitted');}
 finally{env.db.close();}
 env=open();
 try{
  assert.equal((await reserveVoice(env.store,{...base,operation:'new'})).status,'limit');
  const x=await settleVoice(env.store,{actor:base.actor,operation:base.operation,complete:true,receipts:[{id:'r',at:stamp+1000,micros:210000}]});
  assert.equal(x.status,'settled_over_estimate');
 }finally{env.db.close();}
 env=open();
 try{
  assert.equal((await reserveVoice(env.store,{...base,operation:'new'})).status,'paused');
  assert.deepEqual(env.read('bucket:global:day:2026-12-31'),{held:0,spent:210000});
 }finally{env.db.close();}
});
