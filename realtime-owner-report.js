'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {summarizeReceipts}=require('./realtime-cost-summary');
const {RATE_DATE}=require('./realtime-cost');
const date=/^\d{4}-\d{2}-\d{2}$/;
const day=86400000;
const token=/^[A-Za-z0-9_-]{32,128}$/;
const digest=s=>createHash('sha256').update(s).digest();
function parseDay(value){
  if(typeof value!=='string'||!date.test(value))return NaN;
  const t=Date.parse(value+'T00:00:00.000Z');
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===value?t:NaN;
}
function createOwnerVoiceReport({store,ownerToken,appPasscode,readHttpCosts,readBenchmarkBudget,now=Date.now}={}){
  if(!store||typeof store.snapshot!=='function'||typeof ownerToken!=='string'||!token.test(ownerToken)||ownerToken===appPasscode)return null;
  const expected=digest(ownerToken);
  function authorized(header){
    if(typeof header!=='string'||!header.startsWith('Bearer '))return false;
    const value=header.slice(7);
    return token.test(value)&&timingSafeEqual(digest(value),expected);
  }
  async function report({from,through}={}){
    const a=parseDay(from),b=parseDay(through),today=now();
    if(!Number.isFinite(a)||!Number.isFinite(b)||!Number.isSafeInteger(today)||b<a||b-a>=31*day||b>today)
      return {ok:false};
    const snapshot=await store.snapshot({from:a,through:Math.min(today,b+day-1),maxRows:5000});
    const actors=new Map(snapshot.sessions.map(s=>[s.id,s.actor]));
    const features=new Map(snapshot.sessions.map(s=>[s.id,s.feature]));
    const results=summarizeReceipts(snapshot.responses.map(r=>({
      version:1,session:r.session,response:r.response,model:r.model,estimatedNanos:r.nanos
    })),actors,features);
    const sessions={observing:0,providerEnded:0,unconfirmed:0,failed:0};
    const byId=new Set();
    for(const s of snapshot.sessions){
      if(s.status==='observing')sessions.observing++;
      else if(s.status==='provider-ended')sessions.providerEnded++;
      else if(s.status==='failed')sessions.failed++;
      else sessions.unconfirmed++;
      byId.add(s.id);
    }
    const covered=new Set(snapshot.responses.map(r=>r.session));
    let sessionsWithoutReceipts=0;
    for(const s of byId)if(!covered.has(s))sessionsWithoutReceipts++;
    let httpUsage={status:'not-configured'};
    if(typeof readHttpCosts==='function'){
      try{
        const h=await readHttpCosts({from,through});
        httpUsage={status:'observed-text-estimates',basis:h.basis,total:h.total,groups:h.groups};
      }catch{httpUsage={status:'unavailable'};}
    }
    let benchmarkBudget=null;
    if(typeof readBenchmarkBudget==='function'){
      try{benchmarkBudget=await readBenchmarkBudget();}
      catch{benchmarkBudget={scope:'isolated-voice-benchmark',unavailable:true};}
    }
    return {ok:true,from,through,rateDate:RATE_DATE,httpUsage,benchmarkBudget,receiptCoverage:{...sessions,
      sessionsWithoutReceipts,truncated:snapshot.truncated,invoiceVerified:false},
      providerOnly:true,budgetEnforced:false,
      basis:results.basis,total:{...results.total,complete:false},dimensions:results.dimensions};
  }
  return {authorized,report};
}
module.exports={createOwnerVoiceReport};
