/* Pure evidence estimators. Inputs are normalized completed observations, never planned targets. */
(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else root.RWLongitudinal=api;})(typeof globalThis!=="undefined"?globalThis:this,function(){
"use strict";
const positive=x=>typeof x==="number"&&Number.isFinite(x)&&x>0;
const DAY=86400000;
function recent(rows,now,days){
 if(!Number.isFinite(now))return [];
 return (Array.isArray(rows)?rows:[]).filter(r=>r&&r.completed===true&&typeof r.id==="string"&&r.id&&Number.isFinite(r.at)&&r.at<=now&&now-r.at<=days*DAY).sort((a,b)=>b.at-a.at).filter((r,i,a)=>a.findIndex(x=>x.id===r.id)===i);
}
function strength(rows,{exerciseId,reps,sets,unit,increment,maximum,now,restricted=false}={}){
 if(restricted||!exerciseId||!Number.isInteger(reps)||reps<1||reps>12||!Number.isInteger(sets)||sets<1||sets>10||!["lb","kg"].includes(unit)||!positive(increment)||(maximum!=null&&!positive(maximum)))return null;
 const evidence=recent(rows,now,90).filter(r=>r.exerciseId===exerciseId&&positive(r.load)&&["lb","kg"].includes(r.unit)&&Number.isInteger(r.reps)&&r.reps>=1&&r.reps<=12&&!r.pain&&!r.failed);
 if(!evidence.length)return null;
 const estimates=evidence.slice(0,12).map(r=>{const load=r.load*(r.unit===unit?1:unit==="lb"?2.2046226218:1/2.2046226218);return load*(r.reps===1?1:Math.min(1+r.reps/30,36/(37-r.reps)));}).sort((a,b)=>a-b);
 const max=estimates[Math.floor((estimates.length-1)/2)];
 const age=(now-evidence[0].at)/DAY;
 const factor=age>45?.85:age>21?.92:1;
 const raw=max/(1+reps/30)*.9*factor*Math.pow(.97,Math.max(0,sets-1));
 const load=Math.floor(Math.min(raw,maximum??Infinity)/increment)*increment;
 return positive(load)?{load,unit,estimatedMax:max,confidence:evidence.length>=3&&age<=21?"moderate":"low",evidenceIds:evidence.slice(0,12).map(r=>r.id),requiresCalibration:true}:null;
}
function cardio(rows,{modality,now,restricted=false}={}){
 if(restricted||!modality)return null;
 const e=recent(rows,now,60).filter(r=>r.modality===modality&&positive(r.minutes)&&!r.pain&&!r.stoppedEarly&&r.effort!=="hard").slice(0,8);
 if(!e.length)return null;
 const durations=e.map(r=>r.minutes).sort((a,b)=>a-b);
 const minutes=Math.floor(durations[Math.floor((durations.length-1)/2)]*.85*((now-e[0].at)/DAY>21?.85:1));
 return minutes>0?{minutes,intensity:"comfortable",confidence:"low",evidenceIds:e.map(r=>r.id),requiresCalibration:true}:null;
}
function nutrition(rows,{now}={}){
 const e=recent(rows,now,28).filter(r=>r.fullDay===true&&positive(r.calories)&&typeof r.day==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(r.day)).filter((r,i,a)=>a.findIndex(x=>x.day===r.day)===i);
 if(e.length<7)return null;
 return {observedAverageCalories:Math.round(e.reduce((s,r)=>s+r.calories,0)/e.length),loggedDays:e.length,evidenceIds:e.map(r=>r.id),isPrescription:false};
}
return Object.freeze({strength,cardio,nutrition});
});
