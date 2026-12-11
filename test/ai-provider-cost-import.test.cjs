const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {summarize,reportFile}=require('../ai-provider-cost-import');
const day=1796601600;
const row=(value,{currency='usd',project='proj_private_fixture',model='metered-model',line='output audio',...extra}={})=>({
  object:'organization.costs.result',amount:{currency,value},project_id:project,model,line_item:line,...extra
});
const bucket=(start,results,end=start+86400)=>({object:'bucket',start_time:start,end_time:end,results});
const page=(data,has_more=false,next_page=null)=>({object:'page',data,has_more,next_page});
test('reads provider amounts exactly as normalized decimal strings without inventing attribution',()=>{
  const result=summarize([page([bucket(day,[
    row(.1,{api_key_id:'key_private_fixture',user_id:'user_private_fixture'}),
    row(.2),row(-.005),row(.111111111111111,{project:null,model:null,line:null})
  ])],true,'continuation-private'),page([bucket(day+172800,[row(2,{currency:'EUR',project:'another-private-project'})])])]);
  assert.deepEqual(result.totalByCurrency,[{currency:'usd',amount:'0.406111111111111',rows:4},{currency:'eur',amount:'2',rows:1}]);
  assert.deepEqual(result.coverage,{included:5,excluded:0,unattributed:1,missingModel:1});
  assert.equal(result.period.gaps.length,1);
  assert.equal(result.byProject[0].label,1);
  assert.equal(result.byBilledModel.find(r=>r.label==='metered-model'&&r.currency==='usd').amount,'0.295');
  assert.equal(result.byBilledModel.find(r=>r.label===null).amount,'0.111111111111111');
  assert.doesNotMatch(JSON.stringify(result),/proj_private_fixture|continuation-private|user_private_fixture|key_private_fixture|another-private-project/);
});
test('gross spend keeps refunds and credits from hiding same-size charges',()=>{
  // A refund cancels a charge in the net figure. The gross figure must still show the spend that happened.
  const cancelled=summarize(page([bucket(day,[row(.1),row(-.1)])]));
  assert.deepEqual(cancelled.totalByCurrency,[{currency:'usd',amount:'0',rows:2}]);
  assert.deepEqual(cancelled.grossByCurrency,[{currency:'usd',amount:'0.2',rows:2}]);
  // Mixed rows keep net and gross separate per currency, and negative rows never make gross negative.
  const mixed=summarize(page([bucket(day,[row(.3),row(-.1),row(2,{currency:'EUR'}),row(-.25,{currency:'EUR'})])]));
  assert.deepEqual(mixed.totalByCurrency,[{currency:'usd',amount:'0.2',rows:2},{currency:'eur',amount:'1.75',rows:2}]);
  assert.deepEqual(mixed.grossByCurrency,[{currency:'usd',amount:'0.4',rows:2},{currency:'eur',amount:'2.25',rows:2}]);
  assert.ok(mixed.notes.some(note=>/grossByCurrency/.test(note)),'the report must explain net versus gross');
});
test('project-selection is explicit and currencies and empty provider rows remain separate',()=>{
  const source=page([bucket(day,[row(.04),row(.06,{project:null}),row(.09,{project:'other'})])]);
  const result=summarize(source,{projectId:'proj_private_fixture'});
  assert.deepEqual(result.totalByCurrency,[{currency:'usd',amount:'0.04',rows:1}]);
  assert.equal(result.coverage.excluded,2);
  assert.deepEqual(summarize(source,{projectId:'no-such-project'}).totalByCurrency,[]);
  assert.deepEqual(summarize(page([bucket(day,[])])).totalByCurrency,[]);
});
test('reject incomplete pages, repeated time windows, malformed costs and unbounded precision',()=>{
  assert.throws(()=>summarize(page([bucket(day,[])],true,'secret-next-page')),/every page/);
  assert.throws(()=>summarize([page([bucket(day,[])],true,'same'),page([],true,'same'),page([])]),/continuation/);
  assert.throws(()=>summarize(page([bucket(day,[row(.1)]),bucket(day,[])])),/overlap/);
  assert.throws(()=>summarize(page([bucket(day,[row(.1)],day-1)])),/buckets/);
  assert.throws(()=>summarize(page([bucket(day,[row(.1,{currency:'$'})])])),/currency/);
  assert.throws(()=>summarize(page([bucket(day,[row(Infinity)])])),/amount/);
  assert.throws(()=>summarize(page([bucket(day,[row(1e-25)])])),/precision/);
  assert.throws(()=>summarize({data:[]}),/Costs API page/);
});
test('imports only explicitly scoped private files, not public or loosely permissioned exports',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'br-provider-cost-'));
  try{
    const privateDir=path.join(root,'private'),publicDir=path.join(root,'public');
    await fs.mkdir(privateDir);await fs.mkdir(publicDir);
    const inputFile=path.join(privateDir,'sample.json');
    await fs.writeFile(inputFile,JSON.stringify(page([bucket(day,[row(.2)])])),{mode:0o600});
    assert.equal((await reportFile({inputFile,privateDir,publicDir})).totalByCurrency[0].amount,'0.2');
    // Windows has no POSIX group/world bits: only assert the mode rejection where the mode is meaningful.
    // Windows has no POSIX group/world bits: only assert the mode rejection where the mode is meaningful.
    if(process.platform!=='win32'){
      await fs.chmod(inputFile,0o644);
      await assert.rejects(reportFile({inputFile,privateDir,publicDir}),/Unsafe report input file/);
    }
    const publicFile=path.join(publicDir,'sample.json');
    await fs.writeFile(publicFile,'{}',{mode:0o600});
    await assert.rejects(reportFile({inputFile:publicFile,privateDir,publicDir}),/approved private directory/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
