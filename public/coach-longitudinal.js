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
function strength(rows,{exerciseId,loadBasis="",reps,sets,unit,increment,maximum,now,restricted=false,persistentConstraints=[]}={}){
 if(restricted||!exerciseId||!Number.isInteger(reps)||reps<1||reps>12||!Number.isInteger(sets)||sets<1||sets>10||!["lb","kg"].includes(unit)||!positive(increment)||(maximum!=null&&!positive(maximum)))return null;
 let evidence=recent(rows,now,90).filter(r=>r.exerciseId===exerciseId&&(r.loadBasis||"")===(loadBasis||"")&&positive(r.load)&&["lb","kg"].includes(r.unit)&&Number.isInteger(r.reps)&&r.reps>=1&&r.reps<=12&&!r.pain&&!r.failed);
 // If persistentConstraints are present, filter out rows violating them (e.g., knee pain constraint)
 if(Array.isArray(persistentConstraints)&&persistentConstraints.length) {
   evidence = evidence.filter(r=>{
     // For future extensibility; a constraint here could be: {type:'pain', bodyPart:'knee'}
     return !persistentConstraints.some(c => c.type==="pain" && c.bodyPart && r.notes?.toLowerCase().includes(c.bodyPart.toLowerCase()));
   });
 }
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
// Goal templates for the first week of a new program. Reps stay within the estimator's 1-12 range.
const GOALS=Object.freeze({strength:{sets:4,reps:5,rest:180},powerlifting:{sets:5,reps:3,rest:240},hypertrophy:{sets:3,reps:10,rest:90},
 endurance:{sets:3,reps:12,rest:60},"fat-loss":{sets:3,reps:10,rest:75},general:{sets:3,reps:8,rest:120}});
const isoDay=t=>new Date(t).toISOString().slice(0,10);
const median=a=>{const s=[...a].sort((x,y)=>x-y);return s[Math.floor((s.length-1)/2)];};
// A preview of the first week after a goal change, built from saved workouts only. Nothing is saved or changed;
// exercises without recent completed evidence get a calibration step instead of an invented load.
function transitionPlan(sessions,{goal,exercises,unit,now,persistentConstraints=[]}={}){
 const t=GOALS[goal];
 if(!t||!Array.isArray(exercises)||!["lb","kg"].includes(unit)||!Number.isFinite(now))return null;
 const lifts=strengthObservations(sessions),runs=cardioObservations(sessions);
 const items=exercises.filter(x=>x&&typeof x.exerciseId==="string"&&x.exerciseId).map(x=>{
  const base={exerciseId:x.exerciseId,kind:x.kind==="cardio"?"cardio":"strength"};
  if(x.restricted)return {...base,status:"restricted",load:null,reason:"restricted"};
  if(base.kind==="cardio"){
   const c=cardio(runs,{modality:x.exerciseId,now});
   if(!c)return {...base,status:"calibrate",minutes:null,reason:"no recent completed sessions"};
   const used=runs.filter(r=>c.evidenceIds.includes(r.id));
   return {...base,status:"estimated",minutes:c.minutes,intensity:c.intensity,confidence:c.confidence,evidenceIds:c.evidenceIds,from:isoDay(Math.min(...used.map(r=>r.at))),to:isoDay(Math.max(...used.map(r=>r.at)))};
  }
  const loadBasis=typeof x.loadBasis==="string"?x.loadBasis:"",plan={sets:t.sets,reps:t.reps,rest:t.rest};
  const s=strength(lifts,{exerciseId:x.exerciseId,loadBasis,reps:t.reps,sets:t.sets,unit,increment:x.increment,maximum:x.maximum,now,persistentConstraints:persistentConstraints});
  if(!s){
    // If persistentConstraints are present and non-empty, include them in the reason for calibration.
    let constraintNote;
    if(Array.isArray(persistentConstraints)&&persistentConstraints.length){
      constraintNote = `persistent constraint${persistentConstraints.length>1?"s":""} provided: `+
        persistentConstraints.map(c=>c.bodyPart?`${c.type}: ${c.bodyPart}`:c.type).join(", ");
    }
    return {...base,...plan,loadBasis,status:"calibrate",load:null,reason:constraintNote ? `no recent completed working sets (${constraintNote})` : "no recent completed working sets"};
  }
  const used=lifts.filter(r=>s.evidenceIds.includes(r.id)),notes=[];
  let load=s.load;
  // Logged RIR near failure or a recent painful/stopped set for this lift makes the first week one increment lighter.
  const rir=used.filter(r=>Number.isFinite(r.rir)).map(r=>r.rir);
  if(rir.length&&median(rir)<=1){load-=x.increment;notes.push("logged sets were close to failure");}
  if(lifts.some(r=>r.exerciseId===x.exerciseId&&(r.loadBasis||"")===loadBasis&&(r.pain||r.failed)&&r.at<=now&&now-r.at<=21*DAY)){load-=x.increment;notes.push("a recent set was painful or stopped early");}
  if(!positive(load))return {...base,...plan,loadBasis,status:"calibrate",load:null,reason:"evidence too limited after adjustments"};
  if(!rir.length)notes.push("no RIR logged");
  // If persistent constraints present, make sure to reflect it in the output reason string for traceability
  if(Array.isArray(persistentConstraints)&&persistentConstraints.length){
    notes.push(
      `persistent constraint${persistentConstraints.length>1?"s":""}: `+
      persistentConstraints.map(c=>c.bodyPart?`${c.type}: ${c.bodyPart}`:c.type).join(", ")
    );
  }
  return {...base,...plan,loadBasis,status:"estimated",load,unit,estimatedMax:s.estimatedMax,confidence:s.confidence,evidenceIds:s.evidenceIds,
   from:isoDay(Math.min(...used.map(r=>r.at))),to:isoDay(Math.max(...used.map(r=>r.at))),notes};
 });
 return {goal,unit,items,isPreview:true,requiresConfirmation:true};
}
// After the first session of a new program: the next load for this exercise only. Completed history and the
// preview item are left as they were.
function firstSessionUpdate(item,completedSets,{increment,maximum}={}){
 if(!item||item.status!=="estimated"||item.kind!=="strength"||!positive(item.load)||!positive(increment)||!Array.isArray(completedSets))return null;
 const done=completedSets.filter(z=>z&&z.done===true&&(z.t==null||z.t!=="w"));
 if(!done.length)return {nextLoad:item.load,reason:"no completed sets"};
 if(done.some(z=>z.feedback?.effort==="pain"))return {nextLoad:item.load,reason:"pain reported; hold and review"};
 const reps=done.map(z=>reading(z.r));
 if(done.length<item.sets||reps.some(r=>!Number.isFinite(r)||r<item.reps)||done.some(z=>z.feedback?.stoppedEarly===true)){
  const next=item.load-increment;
  return positive(next)?{nextLoad:next,reason:"missed target reps"}:{nextLoad:item.load,reason:"missed target reps; already at the lightest step"};
 }
 const rir=done.map(z=>reading(z.rir)).filter(Number.isFinite);
 if((rir.length&&median(rir)>=3)||done.every(z=>z.feedback?.effort==="easy")){
  const next=item.load+increment;
  return maximum!=null&&next>maximum?{nextLoad:item.load,reason:"equipment limit"}:{nextLoad:next,reason:"all target reps with reps to spare"};
 }
 return {nextLoad:item.load,reason:"target reps met"};
}
// Coach durable memory gap patch (knee pain persistent constraint)
// Patch: Also export a means to capture/accept persistentConstraints.
function performance_plateau(rows, { exerciseId, windowDays = 42, now } = {}) {
  // Estimate a performance plateau: looks for at least 3 non-improving observations in the last windowDays.
  // Returns { plateau: true/false, evidenceIds, note }
  if (!exerciseId || !Array.isArray(rows) || !Number.isFinite(now)) return null;
  const DAY = 86400000;
  // Take only completed, pain-free, non-failed rows for this lift (strength), most recent N (12)
  const recentRows = rows.filter(
    r => r.completed === true && r.exerciseId === exerciseId && Number.isFinite(r.load) && r.load > 0 && !r.pain && !r.failed && Number.isFinite(r.at) && now - r.at <= windowDays * DAY
  ).sort((a, b) => b.at - a.at).slice(0, 12);
  if (recentRows.length < 3) return { plateau: false, evidenceIds: recentRows.map(r => r.id), note: "Not enough recent sets" };
  // Sort by recency, check if best load in the recent window is not noticeably higher than the oldest
  const loads = recentRows.map(r => r.load);
  const best = Math.max(...loads), oldest = loads[loads.length - 1];
  // Define a plateau as max load not increasing by at least 2% relative to earliest in window
  const improved = best > 1.02 * oldest;
  return {
    plateau: !improved,
    evidenceIds: recentRows.map(r => r.id),
    note: !improved ? `No significant strength increase in last ${windowDays} days` : "Load has increased"
  };
}
return Object.freeze({strengthObservations,cardioObservations,strength,cardio,nutrition,transitionPlan,firstSessionUpdate,GOALS,performance_plateau});
});
