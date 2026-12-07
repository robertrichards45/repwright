/* Optional pre/post workout phases. No working sets or automatic completion. */
(function(root){
  'use strict';
  const labels={warmup:'Warm-up',cooldown:'Cool-down'};
  const sources=[
    {title:'American Heart Association: Warm Up, Cool Down',url:'https://www.heart.org/en/healthy-living/exercise-and-physical-activity/fitness-basics/warm-up-cool-down'},
    {title:'Muscle warm-up: systematic review and meta-analysis',url:'https://pubmed.ncbi.nlm.nih.gov/39864808/'}
  ];
  const phases=['warmup','cooldown'];
  const validPhase=p=>phases.includes(p);
  const validCategory=c=>['upper','lower','full','cardio','recovery','general'].includes(c);
  const recorded=(e,z)=>z.done===true||(e.kind==='cardio'&&!z.excludeFromWorkout&&(Number(z.min)>0||Number(z.hr)>0||parseFloat(z.dist)>0));
  function hasWork(workout){return (workout?.exercises||[]).some(e=>(e.sets||[]).some(z=>z.t!=='w'&&recorded(e,z)));}
  function safety(workout){
    if(workout?.readiness?.level==='urgent')return 'Stop exercising and seek appropriate urgent medical care. A cool-down is not treatment.';
    if((workout?.exercises||[]).some(e=>e.skipped==='pain'||e.feedback?.effort==='pain'||(e.sets||[]).some(z=>z.feedback?.effort==='pain')))return 'Do not push through pain. Stop the painful movement and seek appropriate assessment if symptoms persist or are concerning.';
    return null;
  }
  function plan(phase,category,workout={},limits=[]){
    if(!validPhase(phase))throw Error('Unknown phase');
    category=validCategory(category)?category:'general';
    const warning=safety(workout),restricted=Array.isArray(limits)&&limits.length>0;
    if(warning)return {phase,category,warning,steps:[],minutes:null};
    const lower=workout.readiness?.level&&workout.readiness.level!=='keep';
    const lift=['upper','lower','full'].includes(category);
    let steps;
    if(phase==='warmup'){
      steps=['Begin with an easy activity you can do comfortably; gradually increase effort while staying able to talk.'];
      if(category==='cardio')steps.push('Rehearse the planned cardio movement at an easy pace before increasing intensity. Do not start with a hard interval.');
      else if(lift)steps.push('Rehearse the planned movement unloaded or with a comfortably light load. Use the existing warm-up set controls for a non-fatiguing ramp-up based on your confirmed working weight.');
      else steps.push('Rehearse the planned movements in a comfortable range without adding fatigue.');
    }else{
      steps=[category==='cardio'?'Gradually ease the pace of your cardio rather than stopping abruptly if it is safe to continue gently.':'Ease out of the session with comfortable, light movement if appropriate.'];
      steps.push('Optional gentle mobility or stretching within a comfortable range; breathe normally. Stop if uncomfortable.');
    }
    if(restricted||lower)steps.push('Respect your reported limitations and readiness; omit any unsuitable movements and keep the effort easy.');
    return {phase,category,warning:null,steps,minutes:5,restricted:!!(restricted||lower),note:'About 5–10 minutes of gradual activity is a general starting point, not a required duration. Adjust to the session and your needs.'};
  }
  function cleanRecord(r){
    if(!r||!validCategory(r.category)||!Number.isFinite(r.at)||r.at<0)return null;
    if(r.status==='skipped')return {status:'skipped',category:r.category,at:r.at};
    if(r.status!=='performed'||typeof r.minutes!=='number'||!Number.isFinite(r.minutes)||r.minutes<=0||r.minutes>60)return null;
    return {status:'performed',category:r.category,minutes:r.minutes,at:r.at};
  }
  function records(workout){
    const p=workout?.prePost;if(!p||p.version!==1)return {};
    return Object.fromEntries(phases.map(k=>[k,cleanRecord(p[k])]).filter(([,v])=>v));
  }
  function canChange(workout,phase){
    return !!workout&&validPhase(phase)&&!workout.interval&&!workout.outdoorRun&&(phase==='warmup'?!hasWork(workout):hasWork(workout));
  }
  function change(workout,{phase,action,minutes,category},now=Date.now()){
    if(!canChange(workout,phase))throw Error(phase==='warmup'?'Warm-up logging is available before working sets.':'Log working sets and stop any active cardio timer first.');
    const old=records(workout);
    if(action==='undo'){
      if(!old[phase])throw Error('No phase record to undo');
      delete old[phase];return {version:1,...old};
    }
    if(old[phase])throw Error('Undo the existing phase record before replacing it.');
    if(!['performed','skipped'].includes(action)||!validCategory(category)||!Number.isFinite(now)||now<0)throw Error('Invalid phase action');
    if(action==='performed'&&safety(workout))throw Error('Do not continue with this phase while warning symptoms are reported.');
    const row=cleanRecord({status:action,minutes:typeof minutes==='string'&&/^\d+(?:\.\d{1,2})?$/.test(minutes.trim())?Number(minutes):minutes,category,at:now});
    if(!row)throw Error('Enter the actual minutes completed, between 0 and 60.');
    return {version:1,...old,[phase]:row};
  }
  function summary(workout){
    const r=records(workout);
    return phases.filter(p=>r[p]).map(p=>labels[p]+': '+(r[p].status==='skipped'?'skipped':r[p].minutes+' min (reported performed)'));
  }
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function render(workout,category,limits=[]){
    const r=records(workout),warning=safety(workout),active=workout.interval||workout.outdoorRun;
    return `<section class="card stack" aria-label="Workout preparation and recovery"><h3>Warm-up &amp; cool-down</h3><p class="small mute">Optional, separate from working sets and progression. Log only what you actually do.</p>${warning?`<p role="alert">${esc(warning)}</p>`:''}${phases.map(p=>{
      const row=r[p],suggestion=plan(p,category,workout,limits),allowed=canChange(workout,p);
      if(row)return `<div class="stack"><b>${labels[p]}</b><span>${esc(summary({prePost:{version:1,[p]:row}})[0])}</span>${allowed?`<button class="btn sm" data-act="phaseUndo" data-phase="${p}">Undo ${labels[p].toLowerCase()} record</button>`:''}</div>`;
      if(!allowed)return `<div><b>${labels[p]}</b><p class="small mute">${active?'Finish the active cardio timer first.':p==='warmup'?'Working sets have started; no warm-up recorded.':'Available after working sets.'}</p></div>`;
      return `<div class="stack"><b>${labels[p]}</b>${suggestion.warning?'':`<ul class="small">${suggestion.steps.map(step=>`<li>${esc(step)}</li>`).join('')}</ul><p class="small mute">${esc(suggestion.note)}</p><label class="f">${labels[p]} actual minutes<input id="phaseMinutes_${p}" inputmode="decimal" autocomplete="off" placeholder="e.g. 5"></label>`}<div class="row wrap">${suggestion.warning?'':`<button class="btn pri sm" data-act="phaseLog" data-phase="${p}">Log ${labels[p].toLowerCase()}</button>`}<button class="btn sm" data-act="phaseSkip" data-phase="${p}">Skip ${labels[p].toLowerCase()}</button></div></div>`;
    }).join('')}<details><summary>Guidance sources</summary><ul class="small">${sources.map(s=>`<li><a href="${s.url}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul><p class="small mute">General guidance only; no guarantee of preventing soreness or injury.</p></details></section>`;
  }
  const api={plan,records,canChange,change,summary,render,hasWork};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWWorkoutPhases=api;
})(typeof window==='undefined'?globalThis:window);
