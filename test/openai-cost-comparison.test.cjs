'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compareProjectCosts}=require('../openai-cost-comparison');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const scope='proj_testBeyondRep';
const row=(usd,project_id=scope,extra={})=>({
  object:'organization.costs.result',amount:{currency:'usd',value:usd},project_id,...extra,
});
const bucket=(date,results)=>{
  const start_time=Date.parse(date+'T00:00:00Z')/1000;
  return {object:'bucket',start_time,end_time:start_time+86400,results};
};
const pages=(...data)=>[{object:'page',data,has_more:false,next_page:null}];
const ref='2026-12-04',cur='2026-12-05';
const base={
  referencePages:pages(bucket(ref,[row(20,scope,{line_item:'Realtime audio',api_key_id:'never-emit-sensitive-id'}),row(50,null)])),
  candidatePages:pages(bucket(cur,[row(3),row(200,'proj_other')])),
  reference:{from:ref,through:ref},candidate:{from:cur,through:cur},projectId:scope,now:Date.parse('2026-12-06T10:00:00Z')
};
test('compares equal closed UTC windows for the same project without inferring savings',()=>{
  const r=compareProjectCosts(base);
  assert.equal(r.reference.providerReportedProjectCost.usd,20);
  assert.equal(r.reference.providerReportedUnattributedCost.usd,50);
  assert.equal(r.candidate.excludedOtherProjectCosts.usd,200);
  assert.equal(r.observedProjectComparison.changeUsd,-17);
  assert.equal(r.observedProjectComparison.percentChange,-85);
  assert.match(r.observedProjectComparison.interpretation,/not verified optimization savings/);
  assert.equal(r.invoiceVerified,false);
  assert.deepEqual(r.comparisonWithheld,[]);
  assert.doesNotMatch(JSON.stringify(r),/never-emit-sensitive-id|proj_testBeyondRep|proj_other/);
});

test('withholds comparisons when a period is open, unequal or lacks attributable evidence',()=>{
  const blocked=opts=>compareProjectCosts({...base,...opts});
  for(const [reason,opts] of [
    ['openDay',{now:Date.parse(cur+'T15:00:00Z')}],
    ['missingDays',{candidatePages:pages()}],
    ['unequalDays',{reference:{from:'2026-12-03',through:ref}}],
    ['noProjectRows',{candidatePages:pages(bucket(cur,[row(200,'proj_other')]))}],
    ['adjustments',{candidatePages:pages(bucket(cur,[row(4),row(-1)]))}],
    ['zeroBaseline',{referencePages:pages(bucket(ref,[row(0)]))}],
  ]){
    const r=blocked(opts);
    assert.equal(r.observedProjectComparison,null,reason);
    assert.ok(r.comparisonWithheld.some(v=>v.code===reason),reason);
  }
  assert.throws(()=>blocked({candidatePages:base.referencePages,candidate:base.reference}),/chronological/);
});

test('CLI reads only bounded owner-local files and does not emit raw identifiers',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'br-cost-compare-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const reference=path.join(dir,'reference.json'),candidate=path.join(dir,'candidate.json');
  fs.writeFileSync(reference,JSON.stringify(base.referencePages),{mode:0o600});
  fs.writeFileSync(candidate,JSON.stringify(base.candidatePages[0]),{mode:0o600});
  const args=['scripts/compare-openai-project-costs.cjs','--reference',reference,'--candidate',candidate,
    '--private-dir',dir,'--project',scope,'--reference-from',ref,'--reference-through',ref,'--candidate-from',cur,'--candidate-through',cur];
  assert.equal(JSON.parse(execFileSync(process.execPath,args,{encoding:'utf8'})).reference.providerReportedProjectCost.usd,20);
  fs.chmodSync(candidate,0o644);
  assert.throws(()=>execFileSync(process.execPath,args,{stdio:['pipe','pipe','pipe']}),err=>{
    assert.equal(err.status,1);
    assert.equal(err.stdout.length,0);
    assert.doesNotMatch(err.stderr.toString(),/never-emit-sensitive-id|proj_testBeyondRep/);
    return true;
  });
});
