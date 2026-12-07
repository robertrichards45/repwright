'use strict';
// Offline reconciliation of a user-authorized API Costs export. No network or Admin-key access.
const day=86400;
const safeProject=/^proj_[A-Za-z0-9_-]{2,120}$/;
const utc=/^\d{4}-\d{2}-\d{2}$/;
function date(s){
  if(typeof s!=='string'||!utc.test(s))return NaN;
  const t=Date.parse(s+'T00:00:00.000Z');
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?t/1000:NaN;
}
function micros(amount){
  if(amount?.currency?.toLowerCase?.()!=='usd'||typeof amount.value!=='number'||!Number.isFinite(amount.value)||Math.abs(amount.value)>1000000)
    throw Error('Unsupported cost export currency or amount.');
  return Math.round(amount.value*1e6);
}
function summarizeCostExport(pages,{from,through,projectId}={}){
  const start=date(from),end=date(through)+day;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||end-start>31*day||
     typeof projectId!=='string'||!safeProject.test(projectId)||!Array.isArray(pages)||!pages.length||pages.length>32)
    throw Error('Explicit UTC date range and project attribution required.');
  const groups=new Map(),touched=new Set();
  let matched=0,unattributed=0,others=0,knownOther=0,unknown=0,unattributedCount=0,matchedCount=0,rows=0;
  for(let p=0;p<pages.length;p++){
    const page=pages[p];
    if(page?.object!=='page'||!Array.isArray(page.data)||page.data.length>31||page.has_more!==(p<pages.length-1)||
       (page.has_more&&(typeof page.next_page!=='string'||!page.next_page||page.next_page.length>2048))||
       (!page.has_more&&page.next_page!=null))
      throw Error('Incomplete or invalid cost export pages.');
    for(const b of page.data){
      if(b?.object!=='bucket'||!Array.isArray(b.results)||!Number.isSafeInteger(b.start_time)||b.start_time%day||
         b.end_time!==b.start_time+day||b.start_time<start||b.end_time>end||touched.has(b.start_time))
        throw Error('Overlapping or unaligned cost export buckets.');
      touched.add(b.start_time);
      for(const row of b.results){
        if(++rows>20000||row?.object!=='organization.costs.result'||row.project_id!=null&&
          (typeof row.project_id!=='string'||!safeProject.test(row.project_id)))throw Error('Invalid cost export row.');
        const m=micros(row.amount);
        if(row.project_id==null){unattributed+=m;unattributedCount++;continue;}
        if(row.project_id!==projectId){others+=m;knownOther++;continue;}
        const model=typeof row.model==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(row.model)?row.model:null;
        if(!model)unknown++;
        const k=model||'unlabeled';
        const value=groups.get(k)||{model,costMicros:0,rows:0};
        value.costMicros+=m;value.rows++;groups.set(k,value);
        matched+=m;matchedCount++;
      }
    }
  }
  if(![matched,unattributed,others].every(Number.isSafeInteger))throw Error('Currency precision exceeded.');
  const money=(n,count)=>({usd:n/1e6,rows:count});
  return {scope:{from,through,projectId,bucketsReturned:touched.size,expectedBuckets:(end-start)/day},
    attributedProjectCost:money(matched,matchedCount),unattributedCost:money(unattributed,unattributedCount),
    excludedOtherProjectCosts:money(others,knownOther),projectRowsWithoutModel:unknown,
    allDailyBucketsPresent:touched.size===(end-start)/day,
    groups:[...groups.values()].map(({model,costMicros,rows})=>({model,...money(costMicros,rows)})),
    basis:'Provider-reported export, USD rounded to micros. Organization-unattributed rows are not BeyondRep spend. No app feature, customer, or session attribution is inferred.'};
}
module.exports={summarizeCostExport};
