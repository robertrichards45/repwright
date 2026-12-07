const test=require('node:test'),assert=require('node:assert/strict');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {applyRecordOperation}=require('../account-sync-contract');

let DatabaseSync;
try{({DatabaseSync}=require('node:sqlite'));}catch(e){if(e.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw e;}
const feature={skip:!DatabaseSync&&'Node without the test-only SQLite module'};

// Synthetic local fixture only: production never loads this file. For Node documentation:
// https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html
function open(file){
  const db=new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS record(owner TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK(revision>0), deleted INTEGER NOT NULL CHECK(deleted IN(0,1)),
      payload TEXT, CHECK((deleted=1 AND payload IS NULL) OR (deleted=0 AND payload IS NOT NULL)),
      PRIMARY KEY(owner,kind,id)) STRICT;
    CREATE TABLE IF NOT EXISTS receipt(owner TEXT NOT NULL, operation TEXT NOT NULL,
      fingerprint TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
      deleted INTEGER NOT NULL CHECK(deleted IN(0,1)), PRIMARY KEY(owner,operation)) STRICT;
  `);
  const read=db.prepare('SELECT revision,deleted,payload FROM record WHERE owner=? AND kind=? AND id=?');
  const receipt=db.prepare('SELECT fingerprint,revision,deleted FROM receipt WHERE owner=? AND operation=?');
  const write=db.prepare(`INSERT INTO record VALUES(?,?,?,?,?,?) ON CONFLICT(owner,kind,id)
    DO UPDATE SET revision=excluded.revision,deleted=excluded.deleted,payload=excluded.payload`);
  const putReceipt=db.prepare('INSERT INTO receipt VALUES(?,?,?,?,?)');
  let queued=Promise.resolve();
  const store={
    transact(owner,fn){
      const pending=queued.catch(()=>{}).then(async()=>{
        db.exec('BEGIN IMMEDIATE');
        try{
          const value=await fn({
            getRecord(kind,id){const row=read.get(owner,kind,id);return row?{revision:row.revision,deleted:!!row.deleted,...(row.deleted?{}:{data:JSON.parse(row.payload)})}:null;},
            getReceipt(id){const row=receipt.get(owner,id);return row?{fingerprint:row.fingerprint,revision:row.revision,deleted:!!row.deleted}:null;},
            putRecord(row){write.run(owner,row.kind,row.recordId,row.revision,Number(row.deleted),row.deleted?null:JSON.stringify(row.data));},
            putReceipt(id,row){putReceipt.run(owner,id,row.fingerprint,row.revision,Number(row.deleted));},
          });
          db.exec('COMMIT');
          return value;
        }catch(e){db.exec('ROLLBACK');throw e;}
      });
      queued=pending;
      return pending;
    }
  };
  return {store,db,read,receipt};
}
async function fileFor(t){
  const dir=await mkdtemp(join(tmpdir(),'beyondrep-sync-fixture-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return join(dir,'fixture.sqlite');
}
const put=(operationId,baseRevision,data)=>({operationId,recordId:'same-record',kind:'workout',intent:'put',baseRevision,data});
const del=(operationId,baseRevision)=>({operationId,recordId:'same-record',kind:'workout',intent:'delete',baseRevision});
const apply=(f,owner,operation)=>applyRecordOperation(f.store,owner,operation);

test('disk-backed records, isolation, prior receipts and tombstones survive reopen',feature,async t=>{
  const file=await fileFor(t), a='fixture-a', b='fixture-b', common='operation-from-device';
  let f=open(file);
  try{
    assert.equal((await apply(f,a,put(common,0,{reps:4}))).status,'applied');
    assert.equal((await apply(f,b,put(common,0,{reps:9}))).status,'applied');
    assert.equal((await apply(f,a,del('delete',1))).status,'applied');
  }finally{f.db.close();}
  f=open(file);
  try{
    assert.deepEqual(await apply(f,a,del('delete',1)),{status:'replayed',revision:2,deleted:true});
    assert.deepEqual(await apply(f,a,put('stale-device',1,{reps:6})),{status:'deleted',revision:2});
    assert.equal(f.read.get(a,'workout','same-record').payload,null);
    assert.deepEqual(JSON.parse(f.read.get(b,'workout','same-record').payload),{reps:9});
    assert.equal(f.read.get('fixture-other','workout','same-record'),undefined);
  }finally{f.db.close();}
});
test('a failed durable receipt rolls back its record write',feature,async t=>{
  const file=await fileFor(t);
  let f=open(file);
  try{
    f.db.exec("CREATE TRIGGER fixture_receipt_error BEFORE INSERT ON receipt BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
    await assert.rejects(apply(f,'fixture-a',put('first',0,{reps:4})),/fixture failure/);
    assert.equal(f.read.get('fixture-a','workout','same-record'),undefined);
    assert.equal(f.receipt.get('fixture-a','first'),undefined);
    f.db.exec('DROP TRIGGER fixture_receipt_error');
  }finally{f.db.close();}
  f=open(file);
  try{
    assert.deepEqual(await apply(f,'fixture-a',put('first',0,{reps:4})),{status:'applied',revision:1,deleted:false});
    const simultaneous=await Promise.all([
      apply(f,'fixture-a',put('phone',1,{reps:5})),
      apply(f,'fixture-a',put('tablet',1,{reps:6})),
    ]);
    assert.deepEqual(simultaneous,[{status:'applied',revision:2,deleted:false},{status:'conflict',revision:2}]);
    assert.deepEqual(JSON.parse(f.read.get('fixture-a','workout','same-record').payload),{reps:5});
  }finally{f.db.close();}
});
