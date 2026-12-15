// Provider-neutral device registry and ephemeral connection state. No native pairing,
 // credentials, network requests or workout writes. Only trusted adapter integration
 // may supply identity and permissions; registry entries require actual validation.
"use strict";
const PROVIDERS=Object.freeze(["apple","garmin","wear-os","fitbit","amazfit","whoop","oura","bluetooth-hr"]);
const CAPABILITIES=Object.freeze(["motion","heartRate","haptics","controls","sleep","recovery","activity"]);
const clean=v=>typeof v==="string" && v.length>0 && v.length<=120 && v===v.trim() ? v : null;
function identity(raw){
  if(!raw || !PROVIDERS.includes(raw.provider)) return null;
  const model=clean(raw.model), firmware=clean(raw.firmware), phoneOS=clean(raw.phoneOS), adapterVersion=clean(raw.adapterVersion);
  return model&&firmware&&phoneOS&&adapterVersion ? {provider:raw.provider,model,firmware,phoneOS,adapterVersion}:null;
}
const key=id=>JSON.stringify([id.provider,id.model,id.firmware,id.phoneOS,id.adapterVersion]);
function registry(entries=[]){
  const rows=new Map();
  for(const row of entries){
    const id=identity(row);
    if(!id || !clean(row.evidence) || !/^\d{4}-\d{2}-\d{2}$/.test(row.verifiedOn||"")) continue;
    const capabilities=Object.fromEntries(CAPABILITIES.map(c=>[c,["validated","unsupported"].includes(row.capabilities?.[c])?row.capabilities[c]:"unverified"]));
    const k=key(id);
    // Conflicting evidence is not silently overwritten.
    rows.set(k,rows.has(k)?null:capabilities);
  }
  return Object.freeze({lookup(raw){
    const id=identity(raw), found=id&&rows.get(key(id));
    return Object.fromEntries(CAPABILITIES.map(c=>[c,found?.[c]||"unverified"]));
  }});
}
// Production registry intentionally empty until physical-device evidence is reviewed.
const productionRegistry=registry();
function connectionContext(raw, verifiedRegistry=productionRegistry){
  const id=identity(raw), caps=verifiedRegistry.lookup(id);
  return {device:id,connected:!!id&&raw?.connected===true,
    motionCapability:caps.motion,motionAuthorized:!!id&&raw?.permissions?.motion===true,
    capabilities:caps};
}
function createNoticeTracker(){
  let previous=null;
  return Object.freeze({
    update({enabled=false,deviceKey=null,warning=null}={}){
      // Reset when disabled or ready; never repeat an unchanged problem every set.
      if(enabled!==true||!warning||warning.available!==false||!warning.message){previous=null;return null;}
      const fingerprint=JSON.stringify([deviceKey,warning.code]);
      if(fingerprint===previous)return null;
      previous=fingerprint;return warning.message;
    },
    reset(){previous=null;}
  });
}
module.exports={PROVIDERS,CAPABILITIES,identity,registry,productionRegistry,connectionContext,createNoticeTracker};
