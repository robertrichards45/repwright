const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {add,verify}=require('../public/backup-integrity');
const digest=async s=>createHash('sha256').update(s).digest('hex');
const record=()=>({app:'Repwright',version:1,state:{settings:{unit:'lb',name:'fixture'}},programs:[],sessions:[{id:'a',exercises:[]}]});
test('new backup checksums survive JSON formatting and reordered object keys',async()=>{
  const saved=await add(record(),digest);
  assert.equal(await verify(JSON.parse(JSON.stringify(saved,null,2)),digest),'checked');
  saved.state.settings={name:'fixture',unit:'lb'};
  assert.equal(await verify(saved,digest),'checked');
});
test('damaged payloads and unsupported checksum headers are rejected; old files still restore',async()=>{
  const saved=await add(record(),digest);
  saved.sessions[0].id='changed';
  await assert.rejects(verify(saved,digest),/did not match/);
  saved.integrity.algorithm='unknown';
  await assert.rejects(verify(saved,digest),/unsupported checksum/);
  assert.equal(await verify(record(),()=>assert.fail('Legacy files have no digest')),'legacy');
});
test('export seals a snapshot rather than a mutable workout reference',async()=>{
  const data=record();
  const saved=await add(data,async s=>{data.sessions[0].id='another';return digest(s);});
  assert.equal(saved.sessions[0].id,'a');
  assert.equal(await verify(saved,digest),'checked');
});
