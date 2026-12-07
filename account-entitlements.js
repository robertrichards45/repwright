'use strict';

/*
 * Server-side entitlement evaluation only. Caller must load the account and grants from trusted
 * storage after authenticating the identity. Never call with account/grant fields from request
 * JSON or a user-editable JWT claim. This does not verify sessions, transactions or receipts.
 */
const ID=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(v);
const TIER=Object.freeze({free:0,pro:1,elite:2});
const own=(o,k)=>Object.hasOwn(o,k);
const SOURCE=Object.freeze({none:0,beta:1,complimentary:2,store:3,founder:4});
const time=n=>Number.isSafeInteger(n)&&n>=0;
const inactive=Object.freeze({canUseAccount:false,canJoinPrivateBeta:false,tier:'free',source:'none',canUseOwnerControls:false});
function resolveEntitlements({identity,account,grants=[],founderSubject,now}={}){
  if(!time(now)||identity?.verified!==true||!ID(identity.subject)||account?.subject!==identity.subject||account.status!=='active')
    return inactive;
  // Founder membership must be bound both to the verified deployment mapping and the server's explicit grant.
  const founder=ID(founderSubject)&&founderSubject===identity.subject&&account.founderApproved===true;
  let tier=founder?'elite':'free',source=founder?'founder':'none';
  let canJoinPrivateBeta=founder;
  for(const grant of Array.isArray(grants)?grants:[]){
    if(!grant||grant.subject!==identity.subject||grant.status!=='active'||
      !time(grant.startsAt)||grant.startsAt>now)continue;
    const lifetimeComp=grant.kind==='complimentary'&&grant.lifetime===true&&grant.expiresAt===null;
    if(!lifetimeComp&&(!time(grant.expiresAt)||grant.expiresAt<=now))continue;
    if(grant.kind==='beta'&&grant.approved===true)canJoinPrivateBeta=true;
    const promotion=grant.kind==='complimentary'&&grant.approved===true||grant.kind==='beta'&&grant.approved===true;
    const store=grant.kind==='store'&&grant.verifiedTransaction===true;
    if((promotion||store)&&typeof grant.tier==='string'&&own(TIER,grant.tier)&&
      (TIER[grant.tier]>TIER[tier]||tier!=='free'&&TIER[grant.tier]===TIER[tier]&&SOURCE[grant.kind]>SOURCE[source])){
      tier=grant.tier;source=grant.kind;
    }
  }
  return {canUseAccount:true,canJoinPrivateBeta,tier,source,canUseOwnerControls:founder&&identity.mfaVerified===true};
}
module.exports={resolveEntitlements};
