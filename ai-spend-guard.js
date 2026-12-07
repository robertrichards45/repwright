'use strict';
// Server-owned voice admission reservations. An adapter must implement one durable/global transaction.
// Actual limits also require gating every response before generation and server hangup; not activated.
const pid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(x);
const amount=x=>Number.isSafeInteger(x)&&x>=0;
const timestamp=x=>Number.isSafeInteger(x)&&x>=Date.UTC(2020,0,1)&&x<Date.UTC(2101,0,1);
const empty=()=>({held:0,spent:0});
const sum=(a,b)=>{const n=a+b;if(!amount(n))throw Error('Invalid spending total.');return n;};
const policyKeys=['globalDaily','globalMonthly','userDaily','userMonthly'];
const stagingLifetime={key:'staging:lifetime',cap:'stagingLifetime'};
const stagingAdmissionKey='staging:admissions';
function validBucket(entry){return amount(entry?.held)&&amount(entry?.spent);}
function budgetView(b,ceiling){
  const entry=b||empty();
  if(!validBucket(entry))throw Error('Invalid stored usage budget.');
  const committed=sum(entry.spent,entry.held);
  return {capMicros:ceiling,heldMicros:entry.held,observedMicros:entry.spent,
    approaching:committed>=Math.ceil(ceiling*.8),atLimit:committed>=ceiling};
}
function keysAt(actor,at){
  const date=new Date(at).toISOString().slice(0,10), month=date.slice(0,7);
  return [{key:'global:day:'+date,cap:'globalDaily'},{key:'global:month:'+month,cap:'globalMonthly'},
    {key:'user:'+actor+':day:'+date,cap:'userDaily'},{key:'user:'+actor+':month:'+month,cap:'userMonthly'}];
}
function check(store,actor,operation){
  if(typeof store?.transact!=='function'||!pid(actor)||!pid(operation))throw TypeError('Trusted budget scope required.');
}
async function reserveVoice(store,{actor,operation,now,endsBy,holdMicros,policy}){
  check(store,actor,operation);
  if(!timestamp(now)||!timestamp(endsBy)||endsBy<=now||endsBy-now>3600000||!amount(holdMicros)||!holdMicros||
      !policy||!policyKeys.every(k=>amount(policy[k])))throw TypeError('Explicit timed budget policy required.');
  const staging=policy.stagingLifetime!==undefined||policy.stagingAdmissions!==undefined;
  if(staging&&(!amount(policy.stagingLifetime)||!policy.stagingLifetime||!Number.isInteger(policy.stagingAdmissions)||
      policy.stagingAdmissions<1||policy.stagingAdmissions>100))throw TypeError('Explicit isolated benchmark limits required.');
  const buckets=[...new Map([...keysAt(actor,now),...keysAt(actor,endsBy)].map(w=>[w.key,w])).values()];
  if(staging)buckets.push(stagingLifetime);
  return store.transact(async tx=>{
    const old=await tx.getOperation(operation);
    if(old)return {status:old.actor===actor?'duplicate':'operation_mismatch'};
    if(await tx.isPaused(actor))return {status:'paused'};
    const updated=[],nudges=[];
    if(staging){
      const attempts=(await tx.getBucket(stagingAdmissionKey))||empty();
      if(!validBucket(attempts)||attempts.held!==0)throw Error('Invalid benchmark admission counter.');
      if(attempts.spent>=policy.stagingAdmissions)return {status:'limit',scope:'stagingAdmissions'};
      updated.push([stagingAdmissionKey,{held:0,spent:sum(attempts.spent,1)}]);
    }
    for(const {key,cap} of buckets){
      const entry=(await tx.getBucket(key))||empty();
      if(!validBucket(entry))throw Error('Invalid stored usage budget.');
      const held=sum(entry.held,holdMicros),committed=sum(entry.spent,held),ceiling=policy[cap];
      if(committed>ceiling)return {status:'limit',scope:cap};
      if(ceiling&&committed>=Math.ceil(.8*ceiling))nudges.push(cap);
      updated.push([key,{...entry,held}]);
    }
    for(const [key,value] of updated)await tx.putBucket(key,value);
    await tx.putOperation(operation,{actor,now,endsBy,holdMicros,buckets,state:'reserved'});
    return {status:'admitted',approaching:[...new Set(nudges)]};
  });
}
async function settleVoice(store,{actor,operation,complete,receipts}){
  check(store,actor,operation);
  if(typeof complete!=='boolean'||!Array.isArray(receipts)||receipts.length>4096)
    throw TypeError('Trusted reconciliation required.');
  return store.transact(async tx=>{
    const operationRow=await tx.getOperation(operation);
    if(!operationRow)return {status:'not_found'};
    if(operationRow.actor!==actor)return {status:'operation_mismatch'};
    if(operationRow.state==='settled')return {status:'duplicate'};
    if(!complete)return {status:'held'};
    const allocations=new Map(operationRow.buckets.map(w=>[w.key,0])),seen=new Set();
    for(const rec of receipts){
      if(!pid(rec?.id)||seen.has(rec.id)||!timestamp(rec.at)||rec.at<operationRow.now||rec.at>operationRow.endsBy||!amount(rec.micros))
        return {status:'held'};
      seen.add(rec.id);
      if(allocations.has(stagingLifetime.key))
        allocations.set(stagingLifetime.key,sum(allocations.get(stagingLifetime.key),rec.micros));
      for(const {key} of keysAt(actor,rec.at)){
        if(!allocations.has(key))return {status:'held'};
        allocations.set(key,sum(allocations.get(key),rec.micros));
      }
    }
    let over=false;
    for(const {key} of operationRow.buckets){
      const x=await tx.getBucket(key),used=allocations.get(key);
      if(!amount(x?.spent)||!amount(x?.held)||x.held<operationRow.holdMicros)throw Error('Missing voice budget reservation.');
      if(used>operationRow.holdMicros)over=true;
      await tx.putBucket(key,{held:x.held-operationRow.holdMicros,spent:sum(x.spent,used)});
    }
    if(over)await tx.pauseForOverrun(operation);
    await tx.putOperation(operation,{...operationRow,state:'settled'});
    return {status:over?'settled_over_estimate':'settled'};
  });
}
async function readStagingUsage(tx,policy){
  const attempts=(await tx.getBucket(stagingAdmissionKey))||empty();
  if(!validBucket(attempts)||attempts.held!==0)throw Error('Invalid benchmark admission counter.');
  return {...budgetView(await tx.getBucket(stagingLifetime.key),policy.stagingLifetime),
    admissions:{used:attempts.spent,limit:policy.stagingAdmissions}};
}
module.exports={keysAt,reserveVoice,settleVoice,budgetView,readStagingUsage};
