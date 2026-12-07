'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {RATE_DATE}=require('./realtime-cost');
const {createGovernedVoiceTurn}=require('./governed-voice-turn');
const {keysAt}=require('./ai-spend-guard');
const choices=Object.freeze({reference:'gpt-realtime-1.5',candidate:'gpt-realtime-2.1-mini'});
const token=/^[A-Za-z0-9_-]{32,128}$/;
const hash=x=>createHash('sha256').update(x).digest();
function createGovernedVoiceStaging(env,{store,provider,passcode,create=createGovernedVoiceTurn,now=Date.now}={}){
  // A no-default, single-owner benchmark lane. It is not a customer authentication system.
  if(env.RW_GOVERNED_VOICE_STAGING!=='on')return null;
  const secret=env.RW_GOVERNED_VOICE_TEST_TOKEN;
  const encoded=env.RW_GOVERNED_VOICE_TEST_CAP_MICROS??'';
  const cap=Number(encoded);
  if(!store||typeof secret!=='string'||!token.test(secret)||secret===passcode||
     secret===env.RW_REALTIME_OWNER_REPORT_TOKEN||env.RW_GOVERNED_VOICE_TEST_RATE_DATE!==RATE_DATE||
     !/^[1-9]\d{0,6}$/.test(encoded)||cap>5000000)
    throw Error('Invalid isolated voice test configuration.');
  const expected=hash(secret);
  const policy={globalDaily:cap,globalMonthly:cap,userDaily:cap,userMonthly:cap};
  const scoped={
    reference:create({store,provider,policy,model:choices.reference,rateCardAccepted:true}),
    candidate:create({store,provider,policy,model:choices.candidate,rateCardAccepted:true})
  };
  let active=null,pauseRequested=false;
  function authorized(header){
    if(typeof header!=='string'||!header.startsWith('Bearer '))return false;
    const value=header.slice(7);
    return token.test(value)&&timingSafeEqual(hash(value),expected);
  }
  async function sample(body,{signal}={}){
    if(!body||!Object.hasOwn(scoped,body.lane)||typeof body.text!=='string')return {ok:false,reason:'invalid-input'};
    if(pauseRequested)return {ok:false,reason:'paused'};
    const reviewed=Date.parse(RATE_DATE+'T00:00:00.000Z'),time=now();
    if(!Number.isFinite(time)||time<reviewed||time>=reviewed+7*86400000)return {ok:false,reason:'rate-card-expired'};
    if(active)return {ok:false,reason:'busy'};
    const controller=new AbortController();
    active=controller;
    const forward=()=>controller.abort();
    if(signal?.aborted)forward();
    else if(signal)signal.addEventListener('abort',forward,{once:true});
    try{
      return await scoped[body.lane].run({
        verifiedActor:'owner-voice-benchmark',text:body.text,context:'This is a short synthetic workout-coaching evaluation, not a live athlete session.',
        style:typeof body.style==='string'?body.style.slice(0,35):'motivational',
        voice:typeof body.voice==='string'?body.voice.slice(0,35):'auto',
        signal:controller.signal
      });
    }finally{
      if(signal)signal.removeEventListener('abort',forward);
      if(active===controller)active=null;
    }
  }
  async function pause(){
    pauseRequested=true;
    active?.abort();
    await store.transact(tx=>tx.pauseForOverrun('owner-pause'));
    return {ok:true,paused:true,scope:'isolated-voice-benchmark'};
  }
  async function budget(){
    const at=now(),keys=keysAt('owner-voice-benchmark',at).filter(b=>b.cap==='globalDaily'||b.cap==='globalMonthly');
    return store.transact(async tx=>{
      const limits={};
      for(const b of keys){
        const v=await tx.getBucket(b.key);
        const held=v?.held??0,observed=v?.spent??0,committed=held+observed;
        limits[b.cap==='globalDaily'?'daily':'monthly']={capMicros:cap,heldMicros:held,observedMicros:observed,
          approaching:committed>=Math.ceil(cap*.8),atLimit:committed>=cap};
      }
      return {scope:'isolated-voice-benchmark',paused:pauseRequested||await tx.isPaused('owner-voice-benchmark'),
        active:!!active,limits};
    });
  }
  return {authorized,sample,pause,budget};
}
module.exports={createGovernedVoiceStaging};
