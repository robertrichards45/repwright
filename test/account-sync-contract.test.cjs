const test=require('node:test'),assert=require('node:assert/strict');
const {applyRecordOperation:apply}=require('../account-sync-contract');
const put=(operationId,baseRevision,data={label:'Fixture record'})=>({operationId,kind:'workout',recordId:'same-id',intent:'put',baseRevision,data});
function fixture(){
  const boxes=new Map(),queues=new Map();
  const state=owner=>boxes.get(owner)||{records:new Map(),receipts:new Map()};
  return {
    state,
    transact(owner,fn){
      const next=(queues.get(owner)||Promise.resolve()).catch(()=>{}).then(async()=>{
        const old=state(owner),records=new Map(old.records),receipts=new Map(old.receipts);
        const value=await fn({getRecord:(kind,id)=>records.get(kind+'/'+id),getReceipt:id=>receipts.get(id),
          putRecord:row=>records.set(row.kind+'/'+row.recordId,row),putReceipt:(id,row)=>receipts.set(id,row)});
        boxes.set(owner,{records,receipts});return value;
      });
      queues.set(owner,next);
      return next;
    },
  };
}
test('authenticated account scope is external and different accounts never share same IDs',async()=>{
  const db=fixture();
  await assert.rejects(apply(db,null,put('first',0)),/authenticated/);
  await assert.rejects(apply(db,'b',{...put('first',0),ownerId:'a'}),/Invalid record operation/);
  assert.deepEqual(await apply(db,'a',put('first',0,{label:'A'})),{status:'applied',revision:1,deleted:false});
  assert.deepEqual(await apply(db,'b',put('first',0,{label:'B'})),{status:'applied',revision:1,deleted:false});
  assert.equal(db.state('a').records.get('workout/same-id').data.label,'A');
  assert.equal(db.state('b').records.get('workout/same-id').data.label,'B');
});
test('an exact replay is idempotent even if property order changes; changed intent does not replay',async()=>{
  const db=fixture();
  await apply(db,'a',put('first',0,{reps:6,sets:[1,2]}));
  assert.deepEqual(await apply(db,'a',put('first',0,{sets:[1,2],reps:6})),{status:'replayed',revision:1,deleted:false});
  assert.deepEqual(await apply(db,'a',put('first',0,{reps:7,sets:[1,2]})),{status:'operation_mismatch'});
  assert.equal(db.state('a').records.get('workout/same-id').data.reps,6);
  assert.equal(db.state('a').receipts.size,1);
});
test('competing device edits return explicit conflict and do not overwrite a newer revision',async()=>{
  const db=fixture();
  await apply(db,'a',put('first',0));
  const [one,two]=await Promise.all([apply(db,'a',put('phone',1,{reps:6})),apply(db,'a',put('tablet',1,{reps:7}))]);
  assert.deepEqual(one,{status:'applied',revision:2,deleted:false});
  assert.deepEqual(two,{status:'conflict',revision:2});
  assert.equal(db.state('a').records.get('workout/same-id').data.reps,6);
  assert.equal(db.state('a').receipts.has('tablet'),false);
});
test('a deleted record retains no active payload and stale queues cannot resurrect it',async()=>{
  const db=fixture();
  await apply(db,'a',put('first',0));
  const deletion={operationId:'remove',kind:'workout',recordId:'same-id',intent:'delete',baseRevision:1};
  assert.deepEqual(await apply(db,'a',deletion),{status:'applied',revision:2,deleted:true});
  assert.deepEqual(db.state('a').records.get('workout/same-id'),{kind:'workout',recordId:'same-id',revision:2,deleted:true});
  assert.deepEqual(await apply(db,'a',put('queued',1,{reps:8})),{status:'deleted',revision:2});
  assert.deepEqual(await apply(db,'a',put('later',2,{reps:8})),{status:'deleted',revision:2});
  assert.deepEqual(await apply(db,'a',deletion),{status:'replayed',revision:2,deleted:true});
});
test('bad record types, oversize payloads and impossible versions fail before a transaction',async()=>{
  const db=fixture();
  for(const op of [{...put('o',0),kind:'unexpected'},put('o',-1),put('o',0,{v:'x'.repeat(300000)}),
    put('o',0,{a:'👍'.repeat(40000),b:'👍'.repeat(40000)}),
    put('o',0,JSON.parse('{"__proto__":{"value":1}}')),
    put('o',0,{when:new Date()})])await assert.rejects(apply(db,'a',op),/record|Record|Unsupported/);
  assert.equal(db.state('a').records.size,0);
});
