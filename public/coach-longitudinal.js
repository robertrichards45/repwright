/* Pure evidence estimators. Inputs are normalized completed observations, never planned targets. */
(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else root.RWLongitudinal=api;})(typeof globalThis!=="undefined"?globalThis:this,function(){
"use strict";
const positive=x=>typeof x==="number"&&Number.isFinite(x)&&x>0;
const DAY=86400000;
function recent(rows,now,days){
 if(!Number.isFinite(now))return [];
 return (Array.isArray(rows)?rows:[]).filter(r=>r&&r.completed===true&&typeof r.id==="string"&&r.id&&Number.isFinite(r.at)&&r.at<=now&&now-r.at<=days*DAY).sort((a,b)=>b.at-a.at).filter((r,i,a)=>a.findIndex(x=>x.id===r.id)===i);
}
// Completed working sets from saved workouts, in the shape strength() reads. Warm-ups, unfinished, timed,
// assisted, skipped and completion-only entries are not load evidence. Saved sessions are never modified.
const reading=v=>typeof v==="number"||(typeof v==="string"&&v.trim()!=="")?Number(v):NaN;
function strengthObservations(sessions){
 const out=[];
 for(const session of Array.isArray(sessions)?sessions:[]){
  if(!session||session.completionOnly||typeof session.id!=="string"||!session.id||!Number.isFinite(session.start)||!Array.isArray(session.exercises))continue;
  session.exercises.forEach((ex,ei)=>{
   if(!ex||ex.kind!=="strength"||ex.skipped||ex.timed||ex.assisted||typeof ex.exId!=="string"||!ex.exId||!Array.isArray(ex.sets))return;
   ex.sets.forEach((z,si)=>{
    if(!z||z.done!==true||(z.t!=="n"&&z.t!=="a")||!["lb","kg"].includes(z.u))return;
    const load=reading(z.w),reps=reading(z.r);
    if(!positive(load)||!Number.isSafeInteger(reps)||reps<1)return;
    const rir=reading(z.rir);
    out.push({id:session.id+":"+ei+":"+si,at:session.start,completed:true,exerciseId:ex.exId,loadBasis:typeof ex.loadBasis==="string"?ex.loadBasis:"",
     load,unit:z.u,reps,...(Number.isFinite(rir)&&rir>=0?{rir}:{}),pain:z.feedback?.effort==="pain",failed:z.feedback?.stoppedEarly===true});
   });
  });
 }
 return out;
}
// One row per completed cardio exercise in a saved workout: total minutes of its finished, non-warm-up sets.
function cardioObservations(sessions){
 const out=[];
 for(const session of Array.isArray(sessions)?sessions:[]){
  if(!session||session.completionOnly||typeof session.id!=="string"||!session.id||!Number.isFinite(session.start)||!Array.isArray(session.exercises))continue;
  session.exercises.forEach((ex,ei)=>{
   if(!ex||ex.kind!=="cardio"||ex.skipped||typeof ex.exId!=="string"||!ex.exId||!Array.isArray(ex.sets))return;
   const done=ex.sets.filter(z=>z&&z.done===true&&z.t!=="w"&&positive(reading(z.min)));
   if(!done.length)return;
   const minutes=done.reduce((sum,z)=>sum+reading(z.min),0);
   out.push({id:session.id+":"+ei,at:session.start,completed:true,modality:ex.exId,minutes,
    pain:done.some(z=>z.feedback?.effort==="pain"),stoppedEarly:done.some(z=>z.feedback?.stoppedEarly===true),
    ...(done.some(z=>z.feedback?.effort==="hard")?{effort:"hard"}:{})});
  });
 }
 return out;
}
function strength(rows,{exerciseId,loadBasis="",reps,sets,unit,increment,maximum,now,restricted=false}={}){
 if(restricted||!exerciseId||!Number.isInteger(reps)||reps<1||reps>12||!Number.isInteger(sets)||sets<1||sets>10||!["lb","kg"].includes(unit)||!positive(increment)||(maximum!=null&&!positive(maximum)))return null;
 const evidence=recent(rows,now,90).filter(r=>r.exerciseId===exerciseId&&(r.loadBasis||"")===(loadBasis||"")&&positive(r.load)&&["lb","kg"].includes(r.unit)&&Number.isInteger(r.reps)&&r.reps>=1&&r.reps<=12&&!r.pain&&!r.failed);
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
return Object.freeze({strengthObservations,cardioObservations,strength,cardio,nutrition});
});
