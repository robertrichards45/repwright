// Experimental local cycle detector. Input is a calibrated scalar motion projection
// (not raw accelerometer magnitude). No production calibration or device approval
// is provided here. Never writes workouts, estimates weight, or declares a set done.
"use strict";
const {MAX_REPS}=require("./wearable-reps");
function createDetector(cfg){
  const {low,high,minCycleMs,maxCycleMs,maxGapMs}=cfg||{};
  if(![low,high,minCycleMs,maxCycleMs,maxGapMs].every(Number.isFinite)||
     low>=high||minCycleMs<200||maxCycleMs<minCycleMs||maxCycleMs>30000||
     maxGapMs<=0||maxGapMs>=minCycleMs) throw new RangeError("Invalid calibration");
  let last=null,phase="seek-low",start=null,peak=null,reps=0,invalid=0,totalMs=0,blocked=false,finished=null;
  function resetCycle(){phase="seek-low";start=null;peak=null;}
  function result(){return {reps,invalid,meanCycleMs:reps?Math.round(totalMs/reps):null,usable:!blocked&&invalid===0&&reps>0};}
  return Object.freeze({
    push(sample){
      if(blocked)return result();
      const t=sample?.at,v=sample?.value;
      if(!Number.isFinite(t)||!Number.isFinite(v)||t<0||(last!==null&&t<=last)){
        invalid++;resetCycle();blocked=true;return result();
      }
      if(last!==null&&t-last>maxGapMs){invalid++;resetCycle();blocked=true;return result();}
      last=t;
      if(phase==="seek-low"&&v<=low){phase="seek-high";start=t;}
      else if(phase==="seek-high"){
        if(v<=low)start=t;
        else if(t-start>maxCycleMs){invalid++;resetCycle();}
        else if(v>=high){peak=t;phase="return-low";}
      }else if(phase==="return-low"){
        if(t-start>maxCycleMs){invalid++;resetCycle();}
        else if(v<=low){
          const duration=t-start;
          if(duration>=minCycleMs&&peak>start&&t>peak&&reps<MAX_REPS){reps++;totalMs+=duration;}
          else invalid++;
          phase="seek-high";start=t;peak=null;
          if(reps===MAX_REPS)blocked=true;
        }
      }
      return result();
    },
    finish(){if(finished)return {...finished};if(phase==="return-low"){invalid++;resetCycle();}finished=result();blocked=true;return {...finished};},
    snapshot:result
  });
}
module.exports={createDetector};
