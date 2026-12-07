'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {RATE_DATE}=require('./realtime-cost');
const {createGovernedVoiceTurn,turnHold,DEFAULT_TURN_TIMEOUT_MS}=require('./governed-voice-turn');
const {keysAt,budgetView,readStagingUsage}=require('./ai-spend-guard');
const {pilotFixture}=require('./voice-pilot-fixtures');
const choices=Object.freeze({reference:'gpt-realtime-1.5',candidate:'gpt-realtime-2.1-mini'});
const token=/^[A-Za-z0-9_-]{32,128}$/;
const caseFields=new Set(['lane','text','audioFixture','attemptId','style','voice']);
const attempt=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash=x=>createHash('sha256').update(x).digest();
const reviewed=Date.parse(RATE_DATE+'T00:00:00.000Z');
const rateCardValid=time=>Number.isSafeInteger(time)&&time>=reviewed&&time<reviewed+7*86400000;
const free=w=>Math.max(0,w.capMicros-w.observedMicros-w.heldMicros);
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
  const policy={globalDaily:cap,globalMonthly:cap,userDaily:cap,userMonthly:cap,stagingLifetime:cap,stagingAdmissions:12};
  const scoped={
    reference:create({store,provider,policy,model:choices.reference,usageFeature:'isolated-benchmark-voice',rateCardAccepted:true}),
    candidate:create({store,provider,policy,model:choices.candidate,usageFeature:'isolated-benchmark-voice',rateCardAccepted:true})
  };
  let active=null,pauseRequested=false;
  function authorized(header){
    if(typeof header!=='string'||!header.startsWith('Bearer '))return false;
    const value=header.slice(7);
    return token.test(value)&&timingSafeEqual(hash(value),expected);
  }
  async function sample(body,{signal}={}){
    if(!body||!Object.hasOwn(scoped,body.lane)||Object.keys(body).some(k=>!caseFields.has(k))||
      typeof body.attemptId!=='string'||!attempt.test(body.attemptId))return {ok:false,reason:'invalid-input'};
    const hasText=typeof body.text==='string', hasAudio=typeof body.audioFixture==='string';
    if(hasText===hasAudio||(hasAudio&&Object.hasOwn(body,'text'))||(hasText&&Object.hasOwn(body,'audioFixture')))
      return {ok:false,reason:'invalid-input'};
    if(pauseRequested)return {ok:false,reason:'paused'};
    if(!rateCardValid(now()))return {ok:false,reason:'rate-card-expired'};
    if(active)return {ok:false,reason:'busy'};
    let fixtureAudio;
    if(hasAudio){
      try{fixtureAudio=pilotFixture(body.audioFixture);}
      catch{return {ok:false,reason:'fixture-unavailable'};}
      if(!fixtureAudio)return {ok:false,reason:'invalid-input'};
    }
    const controller=new AbortController();
    active=controller;
    const forward=()=>controller.abort();
    if(signal?.aborted)forward();
    else if(signal)signal.addEventListener('abort',forward,{once:true});
    try{
      return await scoped[body.lane].run({
        verifiedActor:'owner-voice-benchmark',trustedOperationId:hash('beyondrep-benchmark-v1:'+body.attemptId.toLowerCase()).toString('hex'),text:body.text,fixtureAudio,context:'This is a short synthetic workout-coaching evaluation, not a live athlete session.',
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
    const actor='owner-voice-benchmark',at=now(),keys=keysAt(actor,at);
    return store.transact(async tx=>{
      const views=new Map();
      // Same UTC boundary windows as admission. An active hold can lower capacity even while displayed spend is low.
      for(const b of [...keys,...keysAt(actor,at+DEFAULT_TURN_TIMEOUT_MS)]){
        if(!views.has(b.key))views.set(b.key,budgetView(await tx.getBucket(b.key),policy[b.cap]));
      }
      const byCap=cap=>views.get(keys.find(b=>b.cap===cap).key);
      const limits={daily:byCap('globalDaily'),monthly:byCap('globalMonthly')};
      const campaign=await readStagingUsage(tx,policy);
      const paused=pauseRequested||await tx.isPaused(actor),busy=!!active;
      const headroomMicros=Math.min(free(campaign),...[...views.values()].map(free));
      const funding=Object.fromEntries(Object.entries(choices).map(([lane,model])=>{
        const holdMicros=turnHold(model);
        let status='fundable-at-check';
        if(paused)status='paused';
        else if(!rateCardValid(at))status='rate-card-expired';
        else if(busy)status='active-at-check';
        else if(campaign.admissions.used>=campaign.admissions.limit)status='attempt-limit';
        else if(holdMicros>headroomMicros)status='insufficient-room';
        return [lane,{model,holdMicros,status}];
      }));
      return {scope:'isolated-voice-benchmark',paused,active:busy,limits,campaign,headroomMicros,funding};
    });
  }
  return {authorized,sample,pause,budget};
}
module.exports={createGovernedVoiceStaging};
