// Reviewed calibration lookup. Synthetic fixtures must never populate production.
"use strict";
const {identity}=require("./wearable-devices");
const {createDetector}=require("./wearable-motion");
const fields=["low","high","minCycleMs","maxCycleMs","maxGapMs"];
function key(c){
 const d=identity(c?.device);
 if(!d||typeof c.exerciseId!=="string"||!c.exerciseId||!["left","right"].includes(c.wrist)||
 !["crown-left","crown-right"].includes(c.orientation)||typeof c.projectionVersion!=="string"||!c.projectionVersion)return null;
 return JSON.stringify([d,c.exerciseId,c.wrist,c.orientation,c.projectionVersion]);
}
function createCalibrationRegistry(entries=[]){
 const rows=new Map();
 for(const entry of entries){
  const k=key(entry);
  if(!k||typeof entry.evidence!=="string"||!entry.evidence.trim()||
    !/^\d{4}-\d{2}-\d{2}$/.test(entry.verifiedOn||""))continue;
  const cfg=Object.fromEntries(fields.map(f=>[f,entry.calibration?.[f]]));
  try{createDetector(cfg);}catch{continue;}
  rows.set(k,rows.has(k)?null:Object.freeze(cfg));
 }
 return Object.freeze({lookup(context){const k=key(context);return k?rows.get(k)||null:null;}});
}
const productionCalibrations=createCalibrationRegistry();
module.exports={createCalibrationRegistry,productionCalibrations,calibrationKey:key};
