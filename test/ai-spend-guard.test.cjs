'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {reserveVoice,settleVoice,readStagingUsage}=require('../ai-spend-guard');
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

test('15m through 6h synthetic active-turn simulations keep admission inside daily/monthly limits without real calls',async()=>{
 const origin=Date.parse('2026-12-31T23:59:30Z');
 const holdMicros=1290000,ceiling=1500000;
 const policy={globalDaily:ceiling,userDaily:ceiling,globalMonthly:ceiling,userMonthly:ceiling};
 for(const minutes of [15,30,60,180,360]){
   const {store,inspect}=fixture();
   const crossing=await reserveVoice(store,{actor:'synthetic-owner',operation:'across-midnight',
     now:origin,endsBy:origin+50000,holdMicros,policy});
   assert.equal(crossing.status,'admitted');
   assert.deepEqual(new Set(crossing.approaching),new Set(Object.keys(policy)));
   assert.equal(inspect().buckets['global:month:2027-01'].held,holdMicros);
   assert.equal((await reserveVoice(store,{actor:'another-synthetic-owner',operation:'blocked-while-active',
     now:origin+40000,endsBy:origin+50000,holdMicros,policy})).status,'limit');
   // End the first simulated turn with a receipt, returning unused reservation capacity.
   await settleVoice(store,{actor:'synthetic-owner',operation:'across-midnight',complete:true,
     receipts:[{id:'r-crossing',at:origin+50000,micros:3500}]});
   let admitted=0,blocked=0;
   for(let i=0;i<minutes*2;i++){
     const at=origin+60000+i*30000,actor=i%2?'synthetic-owner':'another-synthetic-owner',operation='turn-'+i;
     const result=await reserveVoice(store,{actor,operation,now:at,endsBy:at+10000,holdMicros,policy});
     if(result.status==='admitted'){
       admitted++;
       const settle=await settleVoice(store,{actor,operation,complete:i%71!==5,
         receipts:i%71===5?[]:[{id:'synthetic-'+i,at:at+1000,micros:2000}]});
       assert.ok(settle.status==='settled'||settle.status==='held');
     }else{assert.equal(result.status,'limit');blocked++;}
   }
   for(const b of Object.values(inspect().buckets))assert.ok(b.spent+b.held<=ceiling);
   assert.equal(admitted+blocked,minutes*2);
   assert.ok(admitted>0&&blocked>0);
 }
});

test('isolated benchmark lifetime cap and admission count cannot reset at day/month boundaries',async()=>{
 const {store}=fixture();
 const policy={...base.policy,stagingLifetime:250000,stagingAdmissions:2};
 const a={...base,policy};
 assert.equal((await reserveVoice(store,a)).status,'admitted');
 // Missing final usage remains held even after the monthly window changed.
 assert.equal((await settleVoice(store,{...a,complete:false,receipts:[]})).status,'held');
 const month=Date.parse('2027-02-01T00:00:00Z');
 const later={...a,operation:'new-month',now:month,endsBy:month+50000};
 assert.deepEqual(await reserveVoice(store,later),{status:'limit',scope:'stagingLifetime'});
 let usage=await store.transact(tx=>readStagingUsage(tx,policy));
 assert.equal(usage.heldMicros,200000);
 assert.deepEqual(usage.admissions,{used:1,limit:2});
 // Reconcile once, assigning the receipt to the new UTC month but charging campaign lifetime only once.
 assert.equal((await settleVoice(store,{...a,complete:true,receipts:[{id:'confirmed',at:stamp+180000,micros:1000}]})).status,'settled');
 assert.equal((await reserveVoice(store,later)).status,'admitted');
 assert.equal((await settleVoice(store,{...later,complete:true,receipts:[]})).status,'settled');
 assert.deepEqual(await reserveVoice(store,{...later,operation:'third'}),{status:'limit',scope:'stagingAdmissions'});
 usage=await store.transact(tx=>readStagingUsage(tx,policy));
 assert.deepEqual(usage.admissions,{used:2,limit:2});
 assert.equal(usage.observedMicros,1000);
 assert.equal(usage.heldMicros,0);
});
