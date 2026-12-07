'use strict';
// Pure provider usage accounting and synthetic comparisons. No network or billing writes.
const RATE_DATE='2026-12-07';
const RATE_SOURCE='https://developers.openai.com/api/docs/pricing';
const rates=Object.freeze({
  'gpt-realtime-1.5':Object.freeze({text:[4000,400,16000],audio:[32000,400,64000],image:[5000,500,0]}),
  'gpt-realtime-2.1':Object.freeze({text:[4000,400,24000],audio:[32000,400,64000],image:[5000,500,0]}),
  'gpt-realtime-2.1-mini':Object.freeze({text:[600,60,2400],audio:[10000,300,20000],image:[800,80,0]})
});
const kinds=['text','audio','image'];
const counts=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000;
const payload=(details,keys)=>{
  if(!details||typeof details!=='object'||Array.isArray(details))return null;
  const record={};
  for(const k of keys){
    const value=details[k+'_tokens'];
    if(value!==undefined&&!counts(value))return null;
    record[k]=value??0;
  }
  return record;
};
const sum=(row,keys)=>keys.reduce((n,k)=>n+row[k],0);
// Read only metering fields from an already-trusted provider event. Do not trust client reports for limits.
function observedUsage(raw){
  if(!raw||!counts(raw.input_tokens)||!counts(raw.output_tokens))return null;
  const input=payload(raw.input_token_details,kinds);
  const output=payload(raw.output_token_details,['text','audio']);
  const cachedTotal=raw.input_token_details?.cached_tokens;
  if(!input||!output||!counts(cachedTotal)||cachedTotal>raw.input_tokens||
      sum(input,kinds)!==raw.input_tokens||sum(output,['text','audio'])!==raw.output_tokens)return null;
  const cached=cachedTotal===0?{text:0,audio:0,image:0}:payload(raw.input_token_details.cached_tokens_details,kinds);
  if(!cached||sum(cached,kinds)!==cachedTotal||kinds.some(k=>cached[k]>input[k]))return null;
  if(raw.total_tokens!==undefined&&raw.total_tokens!==raw.input_tokens+raw.output_tokens)return null;
  return {input,cached,output:{...output,image:0}};
}
function estimate(model, usage){
  if(!Object.hasOwn(rates,model)||!usage)return null;
  const rate=rates[model];
  let nanos=0;
  for(const k of kinds){
    const i=usage.input?.[k],c=usage.cached?.[k],o=usage.output?.[k];
    if(!counts(i)||!counts(c)||!counts(o)||c>i||k==='image'&&o!==0)return null;
    nanos+=(i-c)*rate[k][0]+c*rate[k][1]+o*rate[k][2];
  }
  return {nanos,microsRoundedUp:Math.ceil(nanos/1000),usd:nanos/1e9};
}
function scenario(minutes,{model,localShare=0,turnsPerMinute=2,userSeconds=7,coachSeconds=9,contextTokens=750,sessionMinutes=12,historyTurns=18,cachedFraction=.5}={}){
  if(![15,30,60,180,360].includes(minutes)||!Object.hasOwn(rates,model)||
      !Number.isFinite(localShare)||localShare<0||localShare>1||
      !Number.isFinite(cachedFraction)||cachedFraction<0||cachedFraction>1||
      !Number.isFinite(turnsPerMinute)||turnsPerMinute<1||turnsPerMinute>6||
      ![userSeconds,coachSeconds].every(v=>Number.isFinite(v)&&v>=0&&v<=60)||
      !Number.isInteger(contextTokens)||contextTokens<0||contextTokens>5000||
      !Number.isInteger(sessionMinutes)||sessionMinutes<1||sessionMinutes>60||
      !Number.isInteger(historyTurns)||historyTurns<0||historyTurns>60)throw Error('Invalid scenario assumptions.');
  const requests=Math.round(minutes*turnsPerMinute),cloud=Math.round(requests*(1-localShare));
  const perSession=Math.max(1,Math.round(sessionMinutes*turnsPerMinute*(1-localShare)));
  let nanos=0;
  for(let i=0;i<cloud;i++){
    const past=Math.min(i%perSession,historyTurns), previousAudio=past*(Math.ceil(userSeconds*10)+Math.ceil(coachSeconds*20));
    const input={text:contextTokens+past*22,audio:Math.ceil(userSeconds*10)+previousAudio,image:0};
    const cached={text: i%perSession ? Math.floor(contextTokens*cachedFraction):0,audio:Math.floor(previousAudio*cachedFraction),image:0};
    const output={text:22,audio:Math.ceil(coachSeconds*20),image:0};
    nanos+=estimate(model,{input,cached,output}).nanos;
  }
  return {minutes,model,estimatedUsd:Math.round(nanos/1e5)/1e4,expectedInteractions:requests,modeledPaidResponses:cloud,
    assumptions:{localShare,turnsPerMinute,userSeconds,coachSeconds,contextTokens,sessionMinutes,historyTurns,cachedFraction}};
}
module.exports={RATE_DATE,RATE_SOURCE,rates,observedUsage,estimate,scenario};
