'use strict';
// A fail-closed adapter contract for a future trusted account session service.
// Not mounted as a public route. Never turn a shared passcode or caller ID into a user budget.
const {createHmac}=require('node:crypto');
const {createGovernedVoiceTurn}=require('./governed-voice-turn');
const money=n=>Number.isSafeInteger(n)&&n>=0;
const verifiedSubject=s=>typeof s==='string'&&s===s.trim()&&s.length>0&&Buffer.byteLength(s)<=256;
function createAccountVoiceGateway({
  verifySession,readVoiceEntitlement,pseudonymKey,globalDaily,globalMonthly,
  store,provider,model,rateCardAccepted=false,now=Date.now,maxTurnMs=15000,
  createTurn=createGovernedVoiceTurn,
}={}){
  if(typeof verifySession!=='function'||typeof readVoiceEntitlement!=='function'||
    !Buffer.isBuffer(pseudonymKey)||pseudonymKey.length<32||!money(globalDaily)||!money(globalMonthly)||
    !Number.isInteger(maxTurnMs)||maxTurnMs<100||maxTurnMs>30000||rateCardAccepted!==true)
    throw Error('Explicit verified account, budget and rate-card policy required.');
  const key=Buffer.from(pseudonymKey);
  const pseudonym=subject=>createHmac('sha256',key).update('beyondrep-production-voice-v1\0').update(subject).digest('hex');
  function valid(session,time){
    return session?.verified===true&&verifiedSubject(session.subject)&&
      Number.isSafeInteger(session.expiresAt)&&Number.isSafeInteger(time)&&session.expiresAt-time>=100;
  }
  async function turn(input={}, {signal}={}){
    if(signal?.aborted)return {ok:false,reason:'cancelled'};
    const {sessionCredential,text}=input??{};
    if(typeof sessionCredential!=='string'||!sessionCredential||sessionCredential.length>4096||
       typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>1600)
      return {ok:false,reason:'invalid-input'};
    let subject,expiresAt,entitlement;
    try{
      const session=await verifySession(sessionCredential,{signal});
      if(signal?.aborted)return {ok:false,reason:'cancelled'};
      if(!valid(session,now()))return {ok:false,reason:'account-required'};
      ({subject,expiresAt}=session);
      entitlement=await readVoiceEntitlement(subject,{signal});
    }catch{return {ok:false,reason:signal?.aborted?'cancelled':'account-budget-unavailable'};}
    if(signal?.aborted)return {ok:false,reason:'cancelled'};
    const at=now();
    if(!valid({verified:true,subject,expiresAt},at))return {ok:false,reason:'account-required'};
    if(entitlement?.allowed!==true||!money(entitlement.dailyMicros)||!money(entitlement.monthlyMicros))
      return {ok:false,reason:'account-budget-unavailable'};
    // Only the trusted entitlement service can select the customer cap/preset. Global caps never come from a request.
    const policy={globalDaily,globalMonthly,
      userDaily:Math.min(entitlement.dailyMicros,globalDaily),
      userMonthly:Math.min(entitlement.monthlyMicros,globalMonthly)};
    if(!policy.userDaily||!policy.userMonthly)return {ok:false,reason:'limit'};
    try{
      return await createTurn({store,provider,model,policy,rateCardAccepted,now,
        timeoutMs:Math.min(maxTurnMs,expiresAt-at),usageFeature:'realtime-response'}).run({
        verifiedActor:pseudonym(subject),trustedEndsBy:expiresAt,text,signal,style:entitlement.style,voice:entitlement.voice,
        adult:entitlement.adultVoiceAllowed===true,
      });
    }catch{return {ok:false,reason:'account-budget-unavailable'};}
  }
  return {turn};
}
module.exports={createAccountVoiceGateway};
