'use strict';

/*
 * Provider-neutral reservation contract. Not connected to any live route.
 * Trusted server code supplies actor, spending bounds and observed provider outcome.
 * Storage adapter must serialize each UTC period's global, account and operation rows
 * in one durable transaction. Never authorize another provider call for a duplicate.
 * The caller must pin the UTC period and operation ID server-side across retries and
 * bind an operation to the same request; a client must not choose either value.
 * Cross-period reconciliation and the rate card belong to the eventual integration.
 */
const ID=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(v);
const micros=v=>Number.isSafeInteger(v)&&v>=0;
const PERIOD=/^(?:20|21)\d\d-(?:0[1-9]|1[012])$/;
const money=(a,b)=>{const v=a+b;if(!micros(v))throw new RangeError('Invalid spending totals.');return v;};
const blank=()=>({held:0,settled:0,paused:false});
function assertScope(store,period,actor,operation){
  if(typeof store?.transact!=='function'||typeof period!=='string'||!PERIOD.test(period)||!ID(actor)||!ID(operation))throw new TypeError('A trusted spending scope is required.');
}
function totals(t){
  if(!t||!micros(t.held)||!micros(t.settled)||typeof t.paused!=='boolean')throw new TypeError('Invalid stored spending totals.');
  return t;
}
async function reserve(store,{period,actor,operation,estimate,accountCap,globalCap}={}){
  assertScope(store,period,actor,operation);
  if(!micros(estimate)||estimate===0||!micros(accountCap)||!micros(globalCap))throw new TypeError('Explicit integer spending limits are required.');
  return store.transact(period,async tx=>{
    const existing=await tx.getReservation(actor,operation);
    if(existing)return {status:existing.estimate===estimate?'duplicate':'operation_mismatch'};
    const [g,a]=await Promise.all([tx.getGlobal(),tx.getAccount(actor)]);
    const global=totals(g??blank()),account=totals(a??blank());
    // Spending is held to the global and per-actor caps, which count what each request really cost. A request that
    // cost more than its hold no longer switches AI off for everyone until the month ends (owner report 2026-12-23:
    // a spoken watch answer, deliberately charged at twice the hold, paused every AI feature). A pause already
    // stored by the old rule is ignored.

    if(money(money(global.held,global.settled),estimate)>globalCap)return {status:'global_limit'};
    if(money(money(account.held,account.settled),estimate)>accountCap)return {status:'account_limit'};
    await tx.putGlobal({...global,held:money(global.held,estimate)});
    await tx.putAccount(actor,{...account,held:money(account.held,estimate)});
    await tx.putReservation(actor,operation,{estimate,state:'reserved'});
    return {status:'admitted'};
  });
}
async function settle(store,{period,actor,operation,outcome,charge}={}){
  assertScope(store,period,actor,operation);
  if(!['billed','confirmed_no_charge','unknown'].includes(outcome)||
    (outcome==='billed'?!micros(charge):charge!==undefined))throw new TypeError('A trusted billing outcome is required.');
  return store.transact(period,async tx=>{
    const r=await tx.getReservation(actor,operation);
    if(!r)return {status:'not_found'};
    if(r.state==='settled'){
      return {status:r.outcome===outcome&&r.charge===(charge??0)?'duplicate':'operation_mismatch'};
    }
    // An interrupted or uncertain provider call may have billed. Keep all of its hold.
    if(outcome==='unknown')return {status:'held'};
    const [g,a]=await Promise.all([tx.getGlobal(),tx.getAccount(actor)]);
    const global=totals(g),account=totals(a),actual=charge??0;
    if(!micros(r.estimate)||r.estimate===0||global.held<r.estimate||account.held<r.estimate)throw new TypeError('Missing reservation hold.');
    const over=actual>r.estimate;
    const next=t=>({...t,held:t.held-r.estimate,settled:money(t.settled,actual),paused:false});
    await tx.putGlobal(next(global));
    await tx.putAccount(actor,next(account));
    await tx.putReservation(actor,operation,{...r,state:'settled',outcome,charge:actual});
    return {status:over?'settled_over_estimate':'settled'};
  });
}
module.exports={reserve,settle};
