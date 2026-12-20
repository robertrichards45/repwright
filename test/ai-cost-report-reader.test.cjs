const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {readPrivateSnapshot,parseLedger,createPrivateCostReport}=require('../ai-cost-report-reader');
async function fixture(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rw-cost-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const privateDir=path.join(dir,'private'),publicDir=path.join(dir,'public');await fs.mkdir(privateDir,{mode:0o700});await fs.mkdir(publicDir);return {dir,privateDir,publicDir};}
const row={version:1,id:'fixture-one',date:'2026-12-07T00:00:00Z',provider:'openai',model:'fixture-model',feature:'dialogue',status:'completed',cacheStatus:'disabled',imageCount:0,usage:{inputTokens:100,cachedInputTokens:0,outputTokens:50},privatePrompt:'secret fixture never echoed'};
// POSIX modes are only enforced where the platform stores them; Windows reports a synthetic 0o666.
const posix = process.platform !== 'win32';
const rate={provider:'openai',model:'fixture-model',version:'synthetic',from:'2026-12-01',through:'2026-12-31',checkedOn:'2026-12-07',source:'https://example.com/synthetic',input:1,output:2,cachedInput:0.5};
test('read-only aggregate uses the existing ledger schema and excludes private payloads',async t=>{
 const f=await fixture(t),ledgerFile=path.join(f.privateDir,'ledger.jsonl'),catalogFile=path.join(f.privateDir,'rates.json');const input=JSON.stringify(row)+'\n';
 await fs.writeFile(ledgerFile,input,{mode:0o600});await fs.writeFile(catalogFile,JSON.stringify([rate]),{mode:0o600});
 const r=await createPrivateCostReport({...f,ledgerFile,catalogFile,from:'2026-12-01',through:'2026-12-31'});
 assert.equal(r.total.requests,1);assert.equal(r.total.estimatedUsd,0.0002);assert.doesNotMatch(JSON.stringify(r),/secret fixture|privatePrompt|fixture-one/);
 assert.equal(await fs.readFile(ledgerFile,'utf8'),input);
});
test('reject public, outside-root, symlink, hardlink and readable-by-group inputs',async t=>{
 const f=await fixture(t),safe=path.join(f.privateDir,'safe'),outside=path.join(f.dir,'outside'),pub=path.join(f.publicDir,'pub'),symlink=path.join(f.privateDir,'symlink'),hard=path.join(f.privateDir,'hard');
 for(const p of [safe,outside,pub])await fs.writeFile(p,'abc',{mode:0o600});
 for(const p of [outside,pub])await assert.rejects(readPrivateSnapshot(p,{...f,maxBytes:100}));
  try {
    await fs.symlink(outside, symlink, posix ? 'dir' : 'file');
    await assert.rejects(readPrivateSnapshot(symlink, { ...f, maxBytes: 100 }));
  } catch (e) {
    if (posix || !['EPERM', 'ENOENT'].includes(e?.code)) throw e;
  }
  try {
    await fs.link(safe, hard);
    await assert.rejects(readPrivateSnapshot(safe, { ...f, maxBytes: 100 }));
    await fs.unlink(hard);
  } catch (e) {
    if (posix || !['EPERM', 'ENOENT'].includes(e?.code)) throw e;
  }
 if(posix){await fs.chmod(safe,0o640);await assert.rejects(readPrivateSnapshot(safe,{...f,maxBytes:100}));}
});
test('bounded snapshot rejects directories, oversized inputs and invalid encoding',async t=>{
 const f=await fixture(t),p=path.join(f.privateDir,'input');await fs.writeFile(p,'123456',{mode:0o600});
 await assert.rejects(readPrivateSnapshot(p,{...f,maxBytes:5}),/size limit/);
 await assert.rejects(readPrivateSnapshot(f.privateDir,{...f,maxBytes:100}));
 await fs.writeFile(p,Buffer.from([0xc3,0x28]));await assert.rejects(readPrivateSnapshot(p,{...f,maxBytes:100}),/UTF-8/);
});
test('partial writes and corrupted rows are not silently dropped or leaked',()=>{
 assert.deepEqual(parseLedger(''),[]);assert.deepEqual(parseLedger('{"id":"x"}\n'),[{id:'x'}]);
 assert.throws(()=>parseLedger('{"id":"x"}'),/incomplete final line/);
 assert.throws(()=>parseLedger('{"id":"x"}\nprivate data\n'),/line 2/);
 assert.throws(()=>parseLedger('[]\n'),/line 1/);
});
