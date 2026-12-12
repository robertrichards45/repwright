'use strict';
// Offline import of provider-reported OpenAI Costs API buckets, not usage-rate estimates.
const {readPrivateSnapshot}=require('./ai-cost-report-reader');
const maxBytes=8*1024*1024, maxBuckets=366, maxRows=100000;
const scale=24, base=10n**BigInt(scale);
const bad=(why)=>{throw Error(why);};
const dollarValue=n=>{
  if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>1e9)bad('Invalid provider cost amount.');
  const m=/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(n));
  if(!m)bad('Invalid provider cost amount.');
  const tail=m[3]||'',power=scale-tail.length+Number(m[4]||0);
  if(power<0)bad('Provider amount exceeds supported decimal precision.');
  return (m[1]?-1n:1n)*BigInt(m[2]+tail)*10n**BigInt(power);
};
const decimal=n=>{
  const sign=n<0n?'-':'',v=n<0n?-n:n,frac=(v%base).toString().padStart(scale,'0').replace(/0+$/,'');
  return sign+(v/base)+(frac?'.'+frac:'');
};
const isTime=t=>Number.isSafeInteger(t)&&t>=0&&t<=4102444800;
const iso=s=>new Date(s*1000).toISOString();
function bounded(value,label,max=160){
  if(value==null)return null;
  if(typeof value!=='string'||!value||value.length>max||/[\u0000-\u001f\u007f]/.test(value))bad('Invalid '+label+' in provider export.');
  return value;
}
function normalize(input){
  const pages=Array.isArray(input)?input:[input];
  if(!pages.length||pages.length>maxBuckets)bad('Supply a bounded Costs API page or array of pages.');
  const buckets=[],cursors=new Set();let count=0;
  for(let i=0;i<pages.length;i++){
    const page=pages[i],hasFollowing=i+1<pages.length;
    if(page?.object!=='page'||!Array.isArray(page.data)||page.data.length>180||typeof page.has_more!=='boolean')bad('Expected an OpenAI Costs API page.');
    if(page.has_more!==hasFollowing)bad('Supply every page in order, with a final page that has no continuation.');
    if(hasFollowing){
      const cursor=bounded(page.next_page,'continuation',3000);
      if(!cursor||cursors.has(cursor))bad('Invalid repeated or missing continuation.');
      cursors.add(cursor);
    }else if(page.next_page!=null)bad('Final page still exposes a continuation.');
    for(const b of page.data){
      if(buckets.length>=maxBuckets||b?.object!=='bucket'||!isTime(b.start_time)||!isTime(b.end_time)||
          b.end_time<=b.start_time||b.end_time-b.start_time>86400||!Array.isArray(b.results))bad('Invalid or excessive provider cost buckets.');
      if(count+b.results.length>maxRows)bad('Provider costs export has too many rows.');
      count+=b.results.length;
      const results=b.results.map(r=>{
        if(r?.object!=='organization.costs.result'||typeof r.amount?.currency!=='string'||!/^[a-z]{3}$/i.test(r.amount.currency))bad('Expected a provider cost row with a currency.');
        return {currency:r.amount.currency.toLowerCase(),amount:dollarValue(r.amount.value),
          project:bounded(r.project_id,'project ID',120),model:bounded(r.model,'billed model'),line:bounded(r.line_item,'line item')};
      });
      buckets.push({start:b.start_time,end:b.end_time,results});
    }
  }
  if(!buckets.length)bad('No time buckets supplied. An empty export does not verify zero cost.');
  return buckets;
}
function summarize(input,{projectId=null}={}){
  if(projectId!==null)bounded(projectId,'requested project ID',120);
  const buckets=normalize(input),gaps=[];
  for(let i=1;i<buckets.length;i++){
    const before=buckets[i-1],current=buckets[i];
    if(current.start<before.end)bad('Costs buckets overlap, are repeated, or are out of order.');
    if(current.start>before.end)gaps.push({start:iso(before.end),end:iso(current.start)});
  }
  // Net is what the provider charged; gross is the magnitude of every row, so a refund or credit cannot hide
  // spend of the same size inside a net figure. Both are reported per currency.
  const totals=new Map(),gross=new Map(),models=new Map(),lines=new Map(),projects=new Map(),days=new Map();
  let included=0,excluded=0,unattributed=0;
  const projectOrdinal=new Map();
  const accumulate=(table,currency,name,value)=>{
    const key=JSON.stringify([currency,name]),r=table.get(key)||{currency,name,value:0n,rows:0};
    r.value+=value;r.rows++;table.set(key,r);
  };
  for(const bucket of buckets)for(const r of bucket.results){
    if(projectId!==null&&r.project!==projectId){excluded++;continue;}
    if(r.project===null)unattributed++;
    if(r.project!==null&&!projectOrdinal.has(r.project))projectOrdinal.set(r.project,projectOrdinal.size+1);
    included++;
    accumulate(totals,r.currency,null,r.amount);
    accumulate(gross,r.currency,null,r.amount<0n?-r.amount:r.amount);
    accumulate(models,r.currency,r.model,r.amount);
    accumulate(lines,r.currency,r.line,r.amount);
    accumulate(projects,r.currency,r.project===null?null:projectOrdinal.get(r.project),r.amount);
    accumulate(days,r.currency,iso(bucket.start),r.amount);
  }
  const output=t=>[...t.values()].map(r=>({currency:r.currency,label:r.name,amount:decimal(r.value),rows:r.rows}));
  return {source:'supplied OpenAI Costs API snapshot (not independently authenticated)',
    period:{startInclusive:iso(buckets[0].start),endExclusive:iso(buckets.at(-1).end),buckets:buckets.length,gaps},
    scope:projectId===null?'all rows in supplied export':'one explicitly selected project',
    coverage:{included,excluded,unattributed,missingModel:output(models).filter(r=>r.label===null).reduce((n,r)=>n+r.rows,0)},
    totalByCurrency:output(totals).map(({label,...rest})=>rest),grossByCurrency:output(gross).map(({label,...rest})=>rest),byBucket:output(days),byProject:output(projects),byBilledModel:output(models),byLineItem:output(lines),
    notes:['Groupings are different views of the same rows, not additional charges.',
      'Null labels mean attribution was absent. A missing bucket is unknown, not zero.',
      'Project labels are local ordinal numbers, not account IDs. No app features, customers or sessions are inferred from provider labels.',
      'This is not a reconciled invoice. Use consistently filtered/grouped pages from one export.',
      'totalByCurrency is net of negative rows (refunds, credits). grossByCurrency sums their magnitude; compare it with net before treating a low net total as low spend.']};
}
async function reportFile({inputFile,privateDir,publicDir,projectId=null}){
  const raw=await readPrivateSnapshot(inputFile,{privateDir,publicDir,maxBytes});
  let parsed;
  try{parsed=JSON.parse(raw);}catch{bad('Expected a complete JSON Costs API export, not a dashboard CSV or partial file.');}
  return summarize(parsed,{projectId});
}
module.exports={summarize,reportFile};
