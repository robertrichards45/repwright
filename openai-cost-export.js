'use strict';
// Offline reconciliation of a user-authorized API Costs export. No network or Admin-key access.
const day=86400;
const safeProject=/^proj_[A-Za-z0-9_-]{2,120}$/;
const utc=/^\d{4}-\d{2}-\d{2}$/;
const billableTokenTypes=new Set(['input','output','input_cached','input_cache_write_30m','input_cache_write_12h','total']);
const safeLabel=(x,pattern)=>typeof x==='string'&&pattern.test(x)&&!/(^|[^A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{8,}|key_[A-Za-z0-9_-]{8,}|user-[A-Za-z0-9_-]{8,})/i.test(x)?x:null;
const modelLabel=/^[A-Za-z0-9_.:-]{1,160}$/;
const itemLabel=/^[A-Za-z0-9_.:, ()%+/-]{1,180}$/;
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
  const groups=new Map(),lineItems=new Map(),daily=new Map();
  let matched=0,unattributed=0,others=0,knownOther=0,unknown=0,unattributedCount=0,matchedCount=0,projectAdjustmentRows=0,rows=0;
  for(let p=0;p<pages.length;p++){
    const page=pages[p];
    if(page?.object!=='page'||!Array.isArray(page.data)||page.data.length>31||page.has_more!==(p<pages.length-1)||
       (page.has_more&&(typeof page.next_page!=='string'||!page.next_page||page.next_page.length>2048))||
       (!page.has_more&&page.next_page!=null))
      throw Error('Incomplete or invalid cost export pages.');
    for(const b of page.data){
      if(b?.object!=='bucket'||!Array.isArray(b.results)||!Number.isSafeInteger(b.start_time)||b.start_time%day||
         b.end_time!==b.start_time+day||b.start_time<start||b.end_time>end||daily.has(b.start_time))
        throw Error('Overlapping or unaligned cost export buckets.');
      const thatDay={date:new Date(b.start_time*1000).toISOString().slice(0,10),costMicros:0,rows:0};
      daily.set(b.start_time,thatDay);
      for(const row of b.results){
        if(++rows>20000||row?.object!=='organization.costs.result'||row.project_id!=null&&
          (typeof row.project_id!=='string'||!safeProject.test(row.project_id)))throw Error('Invalid cost export row.');
        const m=micros(row.amount);
        if(row.project_id==null){unattributed+=m;unattributedCount++;continue;}
        if(row.project_id!==projectId){others+=m;knownOther++;continue;}
        if(m<0)projectAdjustmentRows++;
        const model=safeLabel(row.model,modelLabel);
        const lineItem=safeLabel(row.line_item,itemLabel);
        const tokenType=billableTokenTypes.has(row.token_type)?row.token_type:null;
        const lineKey=JSON.stringify([model,lineItem,tokenType]);
        const line=lineItems.get(lineKey)||{model,lineItem,tokenType,costMicros:0,rows:0};
        line.costMicros+=m;line.rows++;lineItems.set(lineKey,line);
        thatDay.costMicros+=m;thatDay.rows++;
        if(!model)unknown++;
        const k=model||'unlabeled';
        const value=groups.get(k)||{model,costMicros:0,rows:0};
        value.costMicros+=m;value.rows++;groups.set(k,value);
        matched+=m;matchedCount++;
      }
    }
  }
  const rollups=[...groups.values(),...lineItems.values(),...daily.values()];
  if(![matched,unattributed,others,...rollups.map(x=>x.costMicros)].every(Number.isSafeInteger))throw Error('Currency precision exceeded.');
  const money=(n,count)=>({usd:n/1e6,rows:count});
  return {scope:{from,through,projectId,bucketsReturned:daily.size,expectedBuckets:(end-start)/day},
    attributedProjectCost:money(matched,matchedCount),unattributedCost:money(unattributed,unattributedCount),
    excludedOtherProjectCosts:money(others,knownOther),projectRowsWithoutModel:unknown,projectAdjustmentRows,
    allDailyBucketsPresent:daily.size===(end-start)/day,
    groups:[...groups.values()].map(({model,costMicros,rows})=>({model,...money(costMicros,rows)})),
    billedLineItems:[...lineItems.values()].sort((a,b)=>b.costMicros-a.costMicros)
      .map(({model,lineItem,tokenType,costMicros,rows})=>({model,lineItem,tokenType,...money(costMicros,rows)})),
    dailyAttributedProjectCosts:[...daily].sort(([a],[b])=>a-b)
      .map(([, {date,costMicros,rows}])=>({date,...money(costMicros,rows)})),
    basis:'Provider-reported export, USD rounded to micros. Organization-unattributed rows are not BeyondRep spend. No app feature, customer, or session attribution is inferred.'};
}
module.exports={summarizeCostExport};
