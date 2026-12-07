'use strict';
// Provider export comparison only. No call to the provider, no benchmark or causal claim.
const {summarizeCostExport}=require('./openai-cost-export');
const excludedReasons=Object.freeze({
  missingDays:'Missing daily buckets in at least one provider export.',
  openDay:'The candidate period contains the current or a future UTC day.',
  noProjectRows:'At least one export contains no rows attributed to the selected project.',
  adjustments:'Negative project billing adjustments would distort this comparison.',
  zeroBaseline:'The reference project cost is not positive.',
  unequalDays:'The periods contain different numbers of UTC days.',
});
const currencyMicros=usd=>Math.round(usd*1e6);

function compareProjectCosts({referencePages,candidatePages,reference,candidate,projectId,now=Date.now()}={}){
  if(!Number.isSafeInteger(now)||now<0||now>=Date.UTC(2101,0,1))
    throw Error('A trusted comparison time is required.');
  const baseline=summarizeCostExport(referencePages,{from:reference?.from,through:reference?.through,projectId});
  const current=summarizeCostExport(candidatePages,{from:candidate?.from,through:candidate?.through,projectId});
  if(baseline.scope.through>=current.scope.from)throw Error('Periods must be distinct and in chronological order.');
  const today=new Date(now).toISOString().slice(0,10);
  const reasons=[];
  if(!baseline.allDailyBucketsPresent||!current.allDailyBucketsPresent)reasons.push('missingDays');
  if(current.scope.through>=today)reasons.push('openDay');
  if(baseline.attributedProjectCost.rows===0||current.attributedProjectCost.rows===0)reasons.push('noProjectRows');
  if(baseline.projectAdjustmentRows||current.projectAdjustmentRows)reasons.push('adjustments');
  if(baseline.attributedProjectCost.usd<=0)reasons.push('zeroBaseline');
  if(baseline.scope.expectedBuckets!==current.scope.expectedBuckets)reasons.push('unequalDays');
  const select=r=>({
    from:r.scope.from,through:r.scope.through,bucketsReturned:r.scope.bucketsReturned,expectedBuckets:r.scope.expectedBuckets,
    providerReportedProjectCost:r.attributedProjectCost,providerReportedUnattributedCost:r.unattributedCost,
    excludedOtherProjectCosts:r.excludedOtherProjectCosts,negativeProjectAdjustmentRows:r.projectAdjustmentRows,
    dailyAttributedProjectCosts:r.dailyAttributedProjectCosts,
    billedLineItems:r.billedLineItems,
  });
  const a=currencyMicros(baseline.attributedProjectCost.usd),b=currencyMicros(current.attributedProjectCost.usd);
  return {
    source:'supplied-openai-api-costs-export',currency:'USD',invoiceVerified:false,
    reference:select(baseline),candidate:select(current),
    observedProjectComparison:reasons.length?null:{
      changeUsd:(b-a)/1e6,percentChange:Math.round((b-a)/a*1000)/10,
      interpretation:'Change in provider-reported project spend only. Different usage, features, or prices can explain it; this is not verified optimization savings.',
    },
    comparisonWithheld:reasons.map(code=>({code,reason:excludedReasons[code]})),
    attribution:'No customer, session or app feature is inferred. Organization-unattributed charges are excluded from the selected project. Supplied exports are not authenticated invoices.',
  };
}
module.exports={compareProjectCosts};
