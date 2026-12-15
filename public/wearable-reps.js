// Local, provider-independent wearable rep proposal gate. No sensor access or workout writes.
"use strict";
const MAX_REPS = 200;
const DEFAULTS = Object.freeze({enabled:false, autoSet:false, spoken:false, haptics:false, tempo:false});
function settings(raw) {
  return Object.fromEntries(Object.keys(DEFAULTS).map(k=>[k,raw?.[k]===true]));
}
function proposal(input, context, prefs) {
  if (!settings(prefs).enabled) return {ok:false,reason:"disabled"};
  if (!input || !context || context.active!==true || context.exerciseSupported!==true ||
      context.connected!==true || context.motionAuthorized!==true) return {ok:false,reason:"unavailable"};
  if (context.motionCapability !== "validated" || !compatibility(context).available) return {ok:false,reason:"unavailable"};
  if (!context.sessionId || !context.setId || !context.exerciseId || !context.captureId ||
      ["sessionId","setId","exerciseId","captureId"].some(k=>input[k]!==context[k]))
    return {ok:false,reason:"stale-capture"};
  if (!Number.isSafeInteger(input.reps) || input.reps<1 || input.reps>MAX_REPS ||
      !Number.isFinite(input.confidence) || input.confidence<0.9 || input.confidence>1)
    return {ok:false,reason:"manual-or-voice"};
  // Always require explicit confirmation for initial release; never infer weight,
  // completion, or a successful save from motion alone.
  return {ok:true,reps:input.reps,sessionId:context.sessionId,setId:context.setId,
    exerciseId:context.exerciseId,captureId:context.captureId,requiresConfirmation:true};
}
// Capability facts must originate from a validated model-specific adapter, not the brand name.
// Unknown hardware is not evidence of incompatibility. Only report a limitation when known.
function compatibility(context = {}, {preview = false} = {}) {
  const c = context || {};
  if (c.connected !== true) return {code:"disconnected",available:false,message:"Your watch isn't connected right now. You can still log your reps by speaking to Coach or entering them yourself."};
  if (c.motionCapability === "unsupported") return {code:"unsupported-device",available:false,message:"Your device can still be useful for supported fitness tracking, but BeyondRep can't use it to count reps automatically. You can keep logging reps by voice or by hand."};
  if (c.motionCapability !== "validated") return {code:"unverified-device",available:false,message:"We haven't verified automatic rep counting on your device yet. You can still use voice or manual logging while we work on compatibility."};
  if (c.motionAuthorized !== true) return {code:"permission",available:false,message:"Allow motion tracking on your watch to use automatic rep counting. You can also leave it off and log your reps as usual."};
  if (preview && c.exerciseSupported == null) return {code:"ready",available:true,message:null};
  if (c.exerciseSupported === false) return {code:"unsupported-exercise",available:false,message:"Your watch may not move enough during this exercise to count reps accurately. Coach can still log your reps when you tell it how many you completed."};
  if (c.exerciseSupported !== true) return {code:"unverified-exercise",available:false,message:"Automatic rep counting hasn't been verified for this exercise yet. Tell Coach your reps or enter them yourself."};
  if (c.fitIssue === true) return {code:"fit",available:false,message:"Your watch may be moving around on your wrist. Adjust it so it fits comfortably and securely, or use voice logging for this set."};
  if (c.signalQuality === "poor") return {code:"signal",available:false,message:"Your watch isn't picking up a clear movement pattern for this set. Rather than guess, Coach can log the count you give it."};
  return {code:"ready",available:true,message:null};
}

module.exports={DEFAULTS,settings,proposal,compatibility,MAX_REPS};
