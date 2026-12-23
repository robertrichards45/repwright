'use strict';
// Partial BR2-15.02/.04/.05. Offline reporting over sanitized ledger metadata.
// Rates are explicitly supplied by the owner/reconciler; no guessed provider rates.
const textFeatures=new Set(['dialogue','training-plan','structured','text','watch-coach']);
const voiceFeatures=new Set(['voice-preview','guided-speech']);
const features=new Set([...textFeatures,...voiceFeatures,'vision','workout-screenshot','realtime-connect','model-check','watch-transcribe']);
const providers=new Set(['openai','anthropic']);
const statuses=new Set(['completed','incomplete','failed']);
const cacheStates=new Set(['disabled','hit','miss','coalesced']);
const count=v=>Number.isSafeInteger(v)&&v>=0;
const money=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e6;
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const instant=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v)&&day(v.slice(0,10))&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,19)===v.slice(0,19);
const model=v=>typeof v==='string'&&/^[\w.:-]{1,100}$/.test(v);
function validateCatalog(catalog){
  if(!Array.isArray(catalog)||catalog.length>1000)throw Error('Explicit bounded price catalog required');
  const out=[];
  for(const r of catalog){
    if(!r||!providers.has(r.provider)||!model(r.model)||!model(r.version)||!day(r.from)||!day(r.through)||r.from>r.through||!day(r.checkedOn)||typeof r.source!=='string'||r.source.length>500)throw Error('Invalid price record');
    const url=new URL(r.source);
    if(url.protocol!=='https:'||url.username||url.password)throw Error('HTTPS price source required');
    if(!money(r.input)||!money(r.output)||!money(r.cachedInput)||(r.provider==='anthropic'&&!money(r.cacheWrite)))throw Error('Explicit USD per million token rates required');
    if(out.some(p=>p.provider===r.provider&&p.model===r.model&&p.from<=r.through&&p.through>=r.from))throw Error('Overlapping price records');
    out.push({provider:r.provider,model:r.model,version:r.version,from:r.from,through:r.through,checkedOn:r.checkedOn,source:r.source,input:r.input,output:r.output,cachedInput:r.cachedInput,...(r.provider==='anthropic'?{cacheWrite:r.cacheWrite}:{})});
  }
  return out;
}
function estimateValidated(entry,catalog){
  const unknown=reason=>({status:'unknown',reason,usd:null});
  if(voiceFeatures.has(entry.feature)&&['hit','coalesced'].includes(entry.cacheStatus)&&entry.status==='completed'&&entry.usage==null){
    return {status:'cache-no-incremental-provider-call',usd:0};
  }
  if(!textFeatures.has(entry.feature))return unknown('unsupported-meter');
  if(!model(entry.model)||!entry.usage||typeof entry.usage!=='object'||(entry.imageCount!=null&&entry.imageCount!==0))return unknown('missing-or-unsupported-usage');
  if(['hit','coalesced'].includes(entry.cacheStatus))return unknown('inconsistent-cache-metadata');
  const u=entry.usage;
  if((u.inputAudioTokens!=null&&u.inputAudioTokens!==0)||(u.outputAudioTokens!=null&&u.outputAudioTokens!==0))return unknown('audio-usage');
  if(!count(u.inputTokens)||!count(u.outputTokens))return unknown('missing-token-count');
  const date=entry.date.slice(0,10);
  const rate=catalog.find(r=>r.provider===entry.provider&&r.model===entry.model&&r.from<=date&&date<=r.through);
  if(!rate)return unknown('no-matching-rate');
  let inputCost;
  if(entry.provider==='openai'){
    // Cached input is a subset of total input. Reasoning is already included in output.
    if(u.cachedInputTokens==null&&rate.input===rate.cachedInput)inputCost=u.inputTokens*rate.input;
    else{
      if(!count(u.cachedInputTokens)||u.cachedInputTokens>u.inputTokens)return unknown('unknown-cache-breakdown');
      inputCost=(u.inputTokens-u.cachedInputTokens)*rate.input+u.cachedInputTokens*rate.cachedInput;
    }
  }else{
    // Anthropic input_tokens excludes cache read/write counts. Missing is not presumed zero.
    if(!count(u.cachedInputTokens)||!count(u.cacheWriteInputTokens))return unknown('unknown-cache-breakdown');
    inputCost=u.inputTokens*rate.input+u.cachedInputTokens*rate.cachedInput+u.cacheWriteInputTokens*rate.cacheWrite;
  }
  const usd=(inputCost+u.outputTokens*rate.output)/1e6;
  return {status:'estimated',usd,priceVersion:rate.version};
}
function normalize(entry){
  if(!entry||entry.version!==1||typeof entry.id!=='string'||! /^[a-zA-Z0-9_-]{1,100}$/.test(entry.id)||!instant(entry.date)||!providers.has(entry.provider)||!features.has(entry.feature)||!statuses.has(entry.status))throw Error('Invalid ledger metadata');
  return entry;
}
function estimate(entry,catalog){return estimateValidated(normalize(entry),validateCatalog(catalog));}
function percentile(values,p){
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.max(0,Math.ceil(p*sorted.length)-1)];
}
const bucket=()=>({requests:0,estimatedRequests:0,cacheNoCallRequests:0,unknownRequests:0,failed:0,incomplete:0,estimatedUsd:0,latencies:[],cache:{hit:0,miss:0,coalesced:0,disabled:0,unknown:0},unknownReasons:Object.create(null)});
function add(b,e,cost){
  b.requests++;
  if(e.status==='failed')b.failed++;
  if(e.status==='incomplete')b.incomplete++;
  if(count(e.latencyMs))b.latencies.push(e.latencyMs);
  b.cache[cacheStates.has(e.cacheStatus)?e.cacheStatus:'unknown']++;
  if(cost.status==='unknown'){b.unknownRequests++;b.unknownReasons[cost.reason]=(b.unknownReasons[cost.reason]||0)+1;}
  else if(cost.status==='cache-no-incremental-provider-call')b.cacheNoCallRequests++;
  else{b.estimatedRequests++;b.estimatedUsd+=cost.usd;}
}
function finish(b){
  const {latencies, ...out}=b;
  return {...out,estimatedUsd:Math.round(b.estimatedUsd*1e9)/1e9,coverageComplete:b.unknownRequests===0,
    latencyMs:{samples:latencies.length,p50:percentile(latencies,.5),p95:percentile(latencies,.95),p99:percentile(latencies,.99)}};
}
function summarize(entries,catalog,{from,through}={}){
  if(!Array.isArray(entries)||entries.length>250000||!day(from)||!day(through)||from>through)throw Error('Bounded entries and explicit date range required');
  const prices=validateCatalog(catalog),all=bucket(),groups=new Map(),seen=new Map();
  let duplicates=0;
  for(const raw of entries){
    const e=normalize(raw); const date=e.date.slice(0,10);
    if(date<from||date>through)continue;
    // Project only metering fields. No prompt, identity, audio, image or other content leaves the report.
    const usage=e.usage&&typeof e.usage==='object'?Object.fromEntries(['inputTokens','cachedInputTokens','outputTokens','cacheWriteInputTokens','inputAudioTokens','outputAudioTokens'].map(k=>[k,e.usage[k]??null])):null;
    const fingerprint=JSON.stringify([e.date,e.feature,e.provider,model(e.model)?e.model:null,e.status,e.cacheStatus??null,e.latencyMs??null,e.imageCount??null,usage]);
    if(seen.has(e.id)){if(seen.get(e.id)!==fingerprint)throw Error('Conflicting duplicate ledger ID');duplicates++;continue;}
    seen.set(e.id,fingerprint);
    const key=JSON.stringify([e.provider,model(e.model)?e.model:null,e.feature]);
    if(!groups.has(key))groups.set(key,bucket());
    const c=estimateValidated(e,prices);add(all,e,c);add(groups.get(key),e,c);
  }
  return {from,through,currency:'USD',basis:'estimated provider text-token cost only; no invoice reconciliation',duplicates,total:finish(all),groups:[...groups].map(([key,b])=>{const [provider,model,feature]=JSON.parse(key);return {provider,model,feature,...finish(b)};})};
}
module.exports={validateCatalog,estimate,summarize};
