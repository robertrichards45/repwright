'use strict';
const {observedUsage,estimate}=require('./realtime-cost');
const conversationEvents=new Set(['input_audio_buffer.speech_started','input_audio_buffer.speech_stopped']);
const supportedStatus=new Set(['completed','incomplete','failed','cancelled']);
const identifier=/^[A-Za-z0-9_-]{1,160}$/;
const boundedCount=n=>Number.isSafeInteger(n)&&n>=1&&n<=4096;

// Bind only to a provider-authenticated sideband. Browsers must not submit authoritative receipts.
// This creates metadata for a budget controller; it does not authorize responses or promise a cap.
function createRealtimeObserver({session,model,onReceipt,onActivity=()=>{},maxResponses=2048}={}){
  if(typeof session!=='string'||!identifier.test(session)||typeof model!=='string'||!/^[A-Za-z0-9_.:-]{1,160}$/.test(model)||
      typeof onReceipt!=='function'||typeof onActivity!=='function'||!boundedCount(maxResponses))throw TypeError('Trusted voice observer config required.');
  const seen=new Map(),lastActivityByType=new Map();
  let count=0,unk=0,costNanos=0,closed=false,exhausted=false,tainted=false,queue=Promise.resolve();
  const summary=()=>({session,model,responses:count,unknownReceipts:unk,recordedNanos:costNanos,
    usageComplete:closed&&!exhausted&&!tainted&&unk===0});
  function consume(raw){
    if(closed||exhausted)return Promise.resolve({status:'closed'});
    let event;
    try{
      if(Buffer.isBuffer(raw))raw=raw.toString('utf8');
      if(typeof raw!=='string'||raw.length>5000000)return Promise.resolve({status:'ignored'});
      event=JSON.parse(raw);
    }catch{return Promise.resolve({status:'ignored'});}
    if(conversationEvents.has(event?.type)){
      if(typeof event.item_id==='string'&&identifier.test(event.item_id)&&lastActivityByType.get(event.type)!==event.item_id){
        lastActivityByType.set(event.type,event.item_id);
        onActivity();
      }
      return Promise.resolve({status:'ignored'});
    }
    if(event?.type!=='response.done')return Promise.resolve({status:'ignored'});
    const r=event.response;
    if(!r||typeof r.id!=='string'||!identifier.test(r.id)){tainted=true;return Promise.resolve({status:'invalid'});}
    const status=supportedStatus.has(r.status)?r.status:'unknown';
    const totals=observedUsage(r.usage);
    const fingerprint=JSON.stringify([status,totals]);
    if(seen.has(r.id)){
      if(seen.get(r.id)!==fingerprint){tainted=true;return Promise.resolve({status:'conflicting_receipt'});}
      return Promise.resolve({status:'duplicate'});
    }
    if(count>=maxResponses){exhausted=true;return Promise.resolve({status:'capacity'});}
    seen.set(r.id,fingerprint);count++;onActivity();
    const cost=totals?estimate(model,totals):null;
    const usable=!!cost&&status!=='unknown'&&Number.isSafeInteger(costNanos+cost.nanos);
    if(!usable)unk++;
    else costNanos+=cost.nanos;
    const record=Object.freeze({version:1,session,model,response:r.id,status,usage:totals,
      estimatedNanos:usable?cost.nanos:null});
    const task=queue.then(async()=>{
      try{await onReceipt(record);return {status:'recorded'};}
      catch{tainted=true;return {status:'sink_unavailable'};}
    });
    queue=task.then(()=>undefined);
    return task;
  }
  async function finish({providerEnded=false,completeCapture=false}={}){
    closed=true;
    if(!providerEnded||!completeCapture)tainted=true; // loss of sideband is not proof of zero charge or an ended voice call.
    await queue;
    return summary();
  }
  return {consume,finish,summary};
}
module.exports={createRealtimeObserver};
