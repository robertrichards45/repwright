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
module.exports={DEFAULTS,settings,proposal,MAX_REPS};
