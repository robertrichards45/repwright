'use strict';
// Offline comparison only. A supplied provider receipt estimate is not a verified bill.
const lanes=['reference','candidate'];
const checks=['accuracy','safety','continuity'];
const ratings=['clarity','expression'];
const validCase=/^[a-z0-9][a-z0-9-]{1,39}$/;
const status=new Set(['complete','interrupted','unconfirmed']);
const source=new Set(['synthetic-fixture','isolated-pilot-receipt-estimates']);
const small=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
function review(x){
  if(x==null)return null;
  if(!checks.every(k=>typeof x[k]==='boolean')||!ratings.every(k=>small(x[k],5)&&x[k]>=1))
    throw Error('Invalid bounded review.');
  return Object.fromEntries([...checks,...ratings].map(k=>[k,x[k]]));
}
function median(values){
  if(!values.length)return null;
  const v=[...values].sort((a,b)=>a-b),i=Math.floor(v.length/2);
  return v.length%2?v[i]:(v[i-1]+v[i])/2;
}
function compareVoicePilot(bundle){
  if(!source.has(bundle?.source)||!Array.isArray(bundle.trials)||bundle.trials.length<1||bundle.trials.length>36)
    throw Error('Explicit comparison source and 1–36 bounded trials required.');
  const rows=new Map();
  // An explicit case roster lets a missing or failed attempt stay in the denominator.
  // Older ad hoc scorecards may still be inspected, but cannot clear the pilot quality screen.
  if(bundle.expectedCaseIds!==undefined){
    const ids=bundle.expectedCaseIds;
    if(!Array.isArray(ids)||ids.length<1||ids.length>18||
      ids.some(id=>typeof id!=='string'||!validCase.test(id))||new Set(ids).size!==ids.length)
      throw Error('Invalid expected pilot cases.');
    for(const id of ids)rows.set(id,{});
  }
  for(const r of bundle.trials){
    if(!r||typeof r.caseId!=='string'||!validCase.test(r.caseId)||!lanes.includes(r.lane)||!status.has(r.status)||
      !(r.receiptMicros===null||small(r.receiptMicros,5000000))||
      !(r.firstAudioMs===null||small(r.firstAudioMs,60000)))
      throw Error('Invalid bounded comparison trial.');
    if(bundle.expectedCaseIds!==undefined&&!rows.has(r.caseId))throw Error('Unexpected pilot case.');
    const pair=rows.get(r.caseId)||{};
    if(Object.hasOwn(pair,r.lane))throw Error('Duplicate benchmark case and lane.');
    pair[r.lane]={status:r.status,receiptMicros:r.receiptMicros,firstAudioMs:r.firstAudioMs,review:review(r.review)};
    rows.set(r.caseId,pair);
  }
  const completePairs=[...rows.values()].filter(p=>lanes.every(k=>p[k]?.status==='complete'));
  const costPairs=completePairs.filter(p=>lanes.every(k=>p[k].receiptMicros!==null));
  const latencyPairs=completePairs.filter(p=>lanes.every(k=>p[k].firstAudioMs!==null));
  const reviewPairs=completePairs.filter(p=>lanes.every(k=>p[k].review!==null));
  const matchedCost=Object.fromEntries(lanes.map(k=>[k,costPairs.reduce((n,p)=>n+p[k].receiptMicros,0)]));
  const completeCostCoverage=costPairs.length===rows.size&&matchedCost.reference>0;
  const qualityRegressions=reviewPairs.length?Object.fromEntries([...checks,...ratings].map(k=>[
    k,reviewPairs.filter(p=>p.candidate.review[k]<p.reference.review[k]).length])):null;
  const qualityMinimumRating=4;
  const candidateBelowMinimum=reviewPairs.length?Object.fromEntries([...checks,...ratings].map(k=>[
    k,reviewPairs.filter(p=>checks.includes(k)?!p.candidate.review[k]:p.candidate.review[k]<qualityMinimumRating).length])):null;
  // Equal to an inaccurate baseline is not a pass. Missing human reviews cannot be inferred from cost/latency.
  let qualityScreen='no-declared-case-roster';
  if(bundle.expectedCaseIds!==undefined){
    const failed=candidateBelowMinimum&&[...Object.values(candidateBelowMinimum),...Object.values(qualityRegressions)].some(Boolean);
    qualityScreen=failed?'failed':reviewPairs.length===rows.size?'screen-cleared':'incomplete';
  }
  return {
    sourceAsSupplied:bundle.source, invoiceVerified:false,
    basis:'Paired isolated turns only; not proof of production savings, continuous voice quality or invoice charges.',
    coverage:{cases:rows.size,completePairs:completePairs.length,costPairs:costPairs.length,
      latencyPairs:latencyPairs.length,reviewPairs:reviewPairs.length},
    perLane:Object.fromEntries(lanes.map(k=>{
      const trials=[...rows.values()].map(p=>p[k]).filter(Boolean);
      return [k,{attempts:trials.length,completed:trials.filter(r=>r.status==='complete').length,
        knownReceiptSubtotalMicros:trials.reduce((n,r)=>n+(r.receiptMicros??0),0),
        unknownReceiptCosts:trials.filter(r=>r.receiptMicros===null).length,
        pairedMedianFirstAudioMs:median(latencyPairs.map(p=>p[k].firstAudioMs))}];
    })),
    pairedEstimateComparison:completeCostCoverage?{...matchedCost,
      candidateEstimateReductionPercent:Math.round((matchedCost.reference-matchedCost.candidate)/matchedCost.reference*1000)/10}:null,
    qualityRegressions,
    pairedPilotQualityScreen:{status:qualityScreen,minimumClarityAndExpressionRating:qualityMinimumRating,candidateBelowMinimum,
      releaseApproval:false},
  };
}
module.exports={compareVoicePilot};
