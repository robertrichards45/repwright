// Exact-set capture state machine. Internal trusted adapter boundary; no writes,
 // native sensor access, network calls, or synthetic confidence estimates.
"use strict";
const {settings,compatibility,MAX_REPS}=require("./wearable-reps");
const {createDetector}=require("./wearable-motion");
const {identity}=require("./wearable-devices");
const {productionCalibrations,calibrationKey}=require("./wearable-calibration");
const FIELDS=["sessionId","setId","exerciseId","captureId","workoutRevision","connectionEpoch"];
const validId=v=>typeof v==="string"&&v.length>0&&v.length<=128;
function binding(c){
  const device=identity(c?.device);
  if(!device||!FIELDS.every(k=>validId(c[k])))return null;
  const calibration=calibrationKey(c);
  return calibration?JSON.stringify([calibration,...FIELDS.map(k=>c[k])]):null;
}
function allowed(c,p){
  return settings(p).enabled&&c?.active===true&&compatibility(c).available&&binding(c)!==null;
}
function createCaptureManager({clock=Date.now,maxCaptureMs=180000,calibrations=productionCalibrations}={}){
  if(!Number.isFinite(maxCaptureMs)||maxCaptureMs<=0||maxCaptureMs>300000)throw new RangeError("Invalid capture duration");
  let state=null;
  const used=new Set();
  const MAX_CAPTURES=2000;
  const fail=reason=>({ok:false,reason});
  function cancel(reason="cancelled"){state=null;return fail(reason);}
  function check(c,p){
    if(!state)return fail("no-capture");
    if(!allowed(c,p)||binding(c)!==state.binding)return cancel("context-changed");
    const now=clock();
    if(!Number.isFinite(now)||now<state.started||now-state.started>maxCaptureMs)return cancel("expired");
    return {ok:true};
  }
  return Object.freeze({
    start(c,p){
      if(state)return fail("capture-already-active");
      if(!allowed(c,p))return fail("unavailable");
      if(used.has(c.captureId)||used.size>=MAX_CAPTURES)return fail("capture-id-unavailable");
      let detector;
      try{detector=createDetector(calibrations.lookup(c));}catch{return fail("calibration-unavailable");}
      const started=clock();
      if(!Number.isFinite(started))return fail("clock-unavailable");
      used.add(c.captureId);
      state={binding:binding(c),started,detector,review:null};
      return {ok:true};
    },
    update(c,p){return check(c,p);},
    sample(event,c,p){
      const r=check(c,p);if(!r.ok)return r;
      if(state.review)return fail("review-pending");
      // Ignore unrelated late packets instead of attaching them to the active set.
      if(event?.captureId!==c.captureId||event?.connectionEpoch!==c.connectionEpoch)return fail("stale-packet");
      const result=state.detector.push({at:event.at,value:event.value});
      if(result.invalid>0)return cancel("signal-unreliable");
      return {ok:true,reps:result.reps};
    },
    finish(c,p){
      const r=check(c,p);if(!r.ok)return r;
      if(state.review)return {...state.review};
      const result=state.detector.finish();
      if(!result.usable)return cancel("manual-or-voice");
      state.review={ok:true,reps:result.reps,meanCycleMs:result.meanCycleMs,
        requiresConfirmation:true,source:"experimental-motion",...Object.fromEntries(FIELDS.map(k=>[k,c[k]]))};
      return {...state.review};
    },
    confirm(c,p,{captureId,reps,explicit}={}){
      const r=check(c,p);if(!r.ok)return r;
      if(!state.review||explicit!==true||captureId!==c.captureId||
        !Number.isSafeInteger(reps)||reps<1||reps>MAX_REPS)return fail("confirmation-required");
      const result={...state.review,reps,corrected:reps!==state.review.reps,requiresConfirmation:false,
        requiresVerifiedSave:true};
      state=null;
      return result; // existing workout writer must still recheck context and save idempotently.
    },
    cancel,
    status(){return state?(state.review?"review":"capturing"):"idle";}
  });
}
module.exports={createCaptureManager};
