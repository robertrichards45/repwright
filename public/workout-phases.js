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
  const activityOptions=Object.freeze({
    'spin-bike-steady':'stationary bike','elliptical-steady':'elliptical','rowing-machine-steady':'rowing machine',
  });
  function activityLabel(id){return Object.hasOwn(activityOptions,id)?activityOptions[id]:"";}
  function phaseActivity(workout,phase){
    const data=workout?.phaseActivities;
    if(!validPhase(phase)||data?.version!==1)return null;
    return activityLabel(data[phase])?data[phase]:null;
  }
  function scheduledActivities(workout){
    const warmup=phaseActivity(workout,'warmup'), cooldown=phaseActivity(workout,'cooldown');
    return warmup||cooldown?{version:1,warmup,cooldown}:null;
  }
  // Only new generated days use this. Callers pass phase-eligible catalog IDs
  // after checking the saved equipment, exclusions and limitations.
  function nameGeneratedPhases(day,eligibleIds){
    const targets=scheduledTargets(day);
    if(!targets||!Array.isArray(day?.items)||!day.items.length||
       day.phaseActivities!=null||day.phaseRoutines!=null||!Array.isArray(eligibleIds))return day;
    const eligible=new Set(eligibleIds.filter(id=>typeof id==="string"&&activityLabel(id)));
    const machine=day.items.map(item=>item?.exId).find(id=>eligible.has(id))||
      Object.keys(activityOptions).find(id=>eligible.has(id));
    if(!machine)return day;
    const warmup=targets.warmup&&!scheduledWarmup(day)?machine:null;
    const cooldown=targets.cooldown?machine:null;
    return warmup||cooldown?{...day,phaseActivities:{version:1,warmup,cooldown}}:day;
  }
  function readActivities({warmup,cooldown}){
    const read=value=>{
      const v=String(value??'').trim().toLowerCase();
      if(!v)return null;
      const id=Object.keys(activityOptions).find(id=>id===v||activityOptions[id]===v);
      if(!id)throw Error('Use stationary bike, elliptical, or rowing machine for each phase activity.');
      return id;
    };
    return scheduledActivities({phaseActivities:{version:1,warmup:read(warmup),cooldown:read(cooldown)}});
  }
  function phaseRoutine(workout,phase){
    const stored=workout?.phaseRoutines;
    const rows=validPhase(phase)&&stored?.version===1?stored[phase]:null;
    if(!Array.isArray(rows)||rows.length<2||rows.length>3||rows.some(r=>!activityLabel(r?.id)||!target(r?.minutes))||
       new Set(rows.map(r=>r.id)).size!==rows.length||rows.reduce((sum,r)=>sum+r.minutes,0)>15)return null;
    return rows.map(({id,minutes})=>({id,minutes}));
  }
  function scheduledRoutines(workout){
    const warmup=phaseRoutine(workout,'warmup'),cooldown=phaseRoutine(workout,'cooldown');
    return warmup||cooldown?{version:1,warmup,cooldown}:null;
  }
  // Exercise routines are optional written preparation/recovery, distinct
  // from session phases, actual warm-up rows and performed activity.
  function exercisePhaseRoutine(exercise,phase){
    return phaseRoutine({phaseRoutines:exercise?.exercisePhaseRoutines},phase);
  }
  function scheduledExercisePhaseRoutines(exercise){
    return scheduledRoutines({phaseRoutines:exercise?.exercisePhaseRoutines});
  }
  const plainExercisePhaseItem=item=>!!item&&strengthExercise(item)&&!item.skipped&&!item.timed&&!item.assisted&&!item.sides&&!item.group;
  function exercisePhaseRoutineFields(item,{phase,rows,canUseActivity}={}){
    const invalid=message=>({invalid:message});
    if(!plainExercisePhaseItem(item)||!validPhase(phase)||(rows!==null&&(!Array.isArray(rows)||rows.some(r=>!r||typeof r!=="object"))))
      return invalid("Choose one regular strength exercise and one optional phase.");
    const stored=item.exercisePhaseRoutines;
    if(stored!=null&&(stored.version!==1||Array.isArray(stored)))return invalid("This saved exercise routine could not be verified.");
    const before=exercisePhaseRoutine(item,phase);
    let after;
    try{
      after=readRoutine(phase,rows??[],id=>typeof canUseActivity==="function"&&canUseActivity(id)===true);
    }catch(error){return invalid(error.message);}
    if(JSON.stringify(before)===JSON.stringify(after))return invalid("That exercise sequence hasn’t changed.");
    const values={...stored,version:1};
    if(after)values[phase]=after;
    else delete values[phase];
    const next={...item};
    if(Object.keys(values).some(key=>key!=="version"))next.exercisePhaseRoutines=values;
    else delete next.exercisePhaseRoutines;
    return {before,after,next};
  }
  function exactExercisePhase(workout,exerciseUid,phase,{limits=[],now=Date.now()}={}){
    const invalid=message=>({invalid:message});
    if(typeof exerciseUid!=="string"||!exerciseUid.trim()||!validPhase(phase)||!Array.isArray(workout?.exercises)||
       workout.exercises.some(e=>!e||(e.sets!=null&&(!Array.isArray(e.sets)||e.sets.some(row=>!row)))))
      return invalid("I couldn’t verify that exact exercise in this workout.");
    const rows=workout.exercises.flatMap((entry,index)=>entry.uid===exerciseUid?[{entry,index}]:[]);
    if(rows.length!==1||rows[0].entry.kind!=="strength"||!plainExercisePhaseItem(rows[0].entry)||rows[0].entry.skipped)
      return invalid("I couldn’t verify that exact exercise in this workout.");
    if(safety(workout)||(workout.readiness?.level&&workout.readiness.level!=="keep")||!Array.isArray(limits)||limits.length)
      return invalid("This exercise routine isn’t available with the current readiness or limitations.");
    if(workout.interval||workout.outdoorRun||workout.phaseTimer||workout.restPausedMs>0||!Number.isFinite(now)||now<0||workout.restEnd>now)
      return invalid("Finish the active timer before changing an exercise routine.");
    const {entry,index}=rows[0], work=entry.sets?.filter(row=>row.t!=="w");
    if(!work?.length||new Set(work.map(row=>row.id)).size!==work.length||work.some(row=>typeof row.id!=="string"||!row.id||row.t!=="n"||row.side||(row.sec!=null&&row.sec!=="")||row.excludeFromWorkout||
      (row.done!==undefined&&row.done!==false&&row.done!==true)))
      return invalid("This exercise doesn’t have a verifiable sequence of regular working sets.");
    if(phase==="warmup"&&work.some(row=>row.done)||phase==="cooldown"&&work.some(row=>row.done!==true||!Number.isSafeInteger(row.at)||row.at<=0||row.at>now))
      return invalid(phase==="warmup"?"This exercise has already started.":"Finish this exercise’s working sets first.");
    return {entry,index};
  }
  function canEditExercisePhaseRoutine(workout,{exerciseUid,phase,limits,now}={}){
    const found=exactExercisePhase(workout,exerciseUid,phase,{limits,now});
    return !!found.entry;
  }
  function exercisePhaseRoutineEdit(workout,{exerciseUid,phase,rows,limits,canUseActivity,now}={}){
    const found=exactExercisePhase(workout,exerciseUid,phase,{limits,now});
    if(found.invalid)return found;
    const changed=exercisePhaseRoutineFields(found.entry,{phase,rows,canUseActivity});
    if(changed.invalid)return changed;
    // Clone the active workout; exact persisted compare-and-put and Undo are
    // the app's responsibility, and this helper never writes the result.
    const draft=JSON.parse(JSON.stringify(workout));
    if(changed.next.exercisePhaseRoutines)draft.exercises[found.index].exercisePhaseRoutines=JSON.parse(JSON.stringify(changed.next.exercisePhaseRoutines));
    else delete draft.exercises[found.index].exercisePhaseRoutines;
    return {before:changed.before,after:changed.after,draft};
  }
  function exercisePhaseRoutineView(workout,{exerciseUid,phase,limits,canUseActivity,now}={}){
    const found=exactExercisePhase(workout,exerciseUid,phase,{limits,now});
    const rows=found.entry&&exercisePhaseRoutine(found.entry,phase);
    return rows&&typeof canUseActivity==="function"&&rows.every(({id})=>canUseActivity(id)===true)?rows:null;
  }
  const routineText=rows=>rows?.map(({id,minutes})=>minutes+' min '+activityLabel(id)).join('; ')||'';
  function readRoutine(phase,rows,canUseActivity){
    const all=Array.from(rows||[]);
    if(!validPhase(phase)||all.length>3)throw Error('Choose a supported phase and up to three activities.');
    const selected=all.filter(({id,minutes})=>id||String(minutes??'').trim());
    if(!selected.length)return null;
    if(selected.some(({id,minutes})=>!activityLabel(id)||!/^\d{1,2}$/.test(String(minutes??'').trim())||
       (canUseActivity&&!canUseActivity(id))))throw Error('Choose an available machine and enter whole minutes for each filled row.');
    const value=phaseRoutine({phaseRoutines:{version:1,[phase]:selected.map(({id,minutes})=>({id,minutes:Number(minutes)}))}},phase);
    if(!value)throw Error('Use two or three different activities, at least one minute each and at most 15 minutes total.');
    return value;
  }
  function routineFields(rows=[],canUseActivity){
    const choices=Object.entries(activityOptions).filter(([id])=>!canUseActivity||canUseActivity(id));
    return Array.from({length:3},(_,index)=>{
      const row=rows[index]||{}, n=index+1;
      const opts=choices.map(([id,label])=>`<option value="${id}" ${row.id===id?'selected':''}>${esc(label)}</option>`).join('');
      const unavailable=activityLabel(row.id)&&!choices.some(([id])=>id===row.id)?`<option value="${row.id}" selected>${esc(activityLabel(row.id))} (not available)</option>`:'';
      return `<fieldset class="card stack"><legend>Step ${n}</legend><label class="f">Activity ${n}<select aria-label="Activity ${n}" data-phase-routine-activity><option value="">None</option>${opts}${unavailable}</select></label><label class="f">Step ${n} planned minutes<input aria-label="Step ${n} planned minutes" data-phase-routine-minutes inputmode="numeric" autocomplete="off" maxlength="2" value="${esc(row.minutes??'')}"></label></fieldset>`;
    }).join('');
  }
  function activityCue(phase,id){
    const label=activityLabel(id);
    return phase==='warmup'?`Begin with an easy pace on the ${label}; increase effort gradually while staying able to talk.`:
      `Use the ${label} at a comfortable pace and gradually ease down if it is safe to continue gently.`;
  }
  const validCategory=c=>['upper','lower','full','cardio','recovery','general'].includes(c);
  const positiveMeasurement=(value,distance=false)=>{
    if(typeof value==='number')return Number.isFinite(value)&&value>0;
    if(typeof value!=='string')return false;
    const pattern=distance?/^(\d+(?:\.\d*)?|\.\d+)\s*(?:mi|km|m|yd|ft|miles?|kilometers?|kilometres?|meters?|metres?|yards?|feet)?$/i:/^(\d+(?:\.\d*)?|\.\d+)$/;
    const match=pattern.exec(value.trim());
    return !!match&&Number.isFinite(Number(match[1]))&&Number(match[1])>0;
  };
  const recorded=(e,z)=>!!e&&!!z&&z.t!=='w'&&!z.excludeFromWorkout&&(z.done===true||(!e.skipped&&e.kind==='cardio'&&(positiveMeasurement(z.min)||positiveMeasurement(z.hr)||positiveMeasurement(z.dist,true))));
  function hasWork(workout){return (Array.isArray(workout?.exercises)?workout.exercises:[]).some(e=>e&&Array.isArray(e.sets)&&e.sets.some(z=>recorded(e,z)));}
  function safety(workout){
    if(workout?.readiness?.level==='urgent')return 'Stop exercising and seek appropriate urgent medical care. A cool-down is not treatment.';
    if((Array.isArray(workout?.exercises)?workout.exercises:[]).some(e=>e&&(e.skipped==='pain'||e.feedback?.effort==='pain'||(Array.isArray(e.sets)?e.sets:[]).some(z=>z?.feedback?.effort==='pain'))))return 'Do not push through pain. Stop the painful movement and seek appropriate assessment if symptoms persist or are concerning.';
    return null;
  }
  let catalog, movementNames;
  const strengthExercise=e=>['strength','main','superset','power','acc'].includes(e.kind);
  function catalogName(exercise){
    const current=root.RW?.EX_RAW;
    if(!exercise||!Array.isArray(current))return "";
    // Never take a name from private notes, custom fields, or imported text.
    // These recommendations may also be played using the selected AI voice.
    if(current!==catalog){
      catalog=current;
      movementNames=new Map(current.map(([name])=>[String(name).toLowerCase().normalize("NFKD")
        .replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""),name]));
    }
    return movementNames.get(exercise.exId)||"";
  }
  function phaseMovements(workout){
    const available=(Array.isArray(workout?.exercises)?workout.exercises:[]).filter(e=>e&&!e.skipped);
    const firstLift=catalogName(available.find(strengthExercise));
    const firstCardio=catalogName(available.find(e=>e.kind==="cardio"));
    const recentCardio=available.filter(e=>e.kind==="cardio"&&e.sets?.some(z=>recorded(e,z))).at(-1);
    return {firstLift,firstCardio,cooldownCardio:catalogName(recentCardio)};
  }
  const liftStep=name=>`Rehearse ${name||"the planned movement"} unloaded or with a comfortably light load. Use the existing warm-up set controls for a non-fatiguing ramp-up based on your confirmed working weight.`;
  const cardioStep=name=>`Rehearse ${name||"the planned cardio movement"} at an easy pace before increasing intensity. Do not start with a hard interval.`;
  const easeStep=name=>`Gradually ease the pace ${name?"during "+name:"of your cardio"} rather than stopping abruptly if it is safe to continue gently.`;
  function phaseStepOrder(keys, order){
    if(!Array.isArray(keys)||!Array.isArray(order)||order.length!==keys.length||order[0]!=="opening"||
       new Set(order).size!==order.length||order.some(key=>!keys.includes(key)))return null;
    return order.slice();
  }
  function plan(phase,category,workout={},limits=[],canUseActivity){
    if(!validPhase(phase))throw Error('Unknown phase');
    category=validCategory(category)?category:'general';
    const warning=safety(workout),restricted=Array.isArray(limits)&&limits.length>0;
    if(warning)return {phase,category,warning,steps:[],minutes:null};
    const lower=workout.readiness?.level&&workout.readiness.level!=='keep';
    const usable=Array.isArray(workout?.exercises)?workout.exercises.filter(e=>e&&!e.skipped):[];
    const hasCardio=usable.some(e=>e.kind==='cardio');
    const hasStrength=usable.some(strengthExercise), names=phaseMovements(workout);
    const lift=hasStrength||['upper','lower','full'].includes(category);
    const cardio=hasCardio||category==='cardio';
    let steps;
    const keys=["opening"];
    if(phase==='warmup'){
      steps=['Begin with an easy activity you can do comfortably; gradually increase effort while staying able to talk.'];
      if(lift){steps.push(liftStep(names.firstLift));keys.push("lift");}
      if(cardio){steps.push(cardioStep(names.firstCardio));keys.push("cardio");}
      if(!lift&&!cardio){steps.push('Rehearse the planned movements in a comfortable range without adding fatigue.');keys.push("rehearsal");}
    }else{
      const completedCardio=usable.some(e=>e.kind==='cardio'&&e.sets?.some(z=>recorded(e,z)));
      steps=[completedCardio||cardio&&!hasWork(workout)?easeStep(names.cooldownCardio):'Ease out of the session with comfortable, light movement if appropriate.'];
      steps.push('Optional gentle mobility or stretching within a comfortable range; breathe normally. Stop if uncomfortable.');
      keys.push("mobility");
    }
    const selected=restricted||lower?null:phaseActivity(workout,phase);
    const preferred=selected&&(!canUseActivity||canUseActivity(selected))?selected:null;
    if(preferred)steps[0]=activityCue(phase,preferred);
    if(restricted||lower){steps.push('Respect your reported limitations and readiness; omit any unsuitable movements and keep the effort easy.');keys.push("caution");}
    const order=!restricted&&!lower&&workout.phaseStepOrder?.version===1?phaseStepOrder(keys,workout.phaseStepOrder[phase]):null;
    const ordered=order?order.map(key=>steps[keys.indexOf(key)]):steps;
    const savedRoutine=phaseRoutine(workout,phase);
    const routine=restricted||lower?null:savedRoutine;
    const usableRoutine=routine&&routine.every(({id})=>!canUseActivity||canUseActivity(id))?routine:null;
    // A deliberately saved sequence wins, even if it currently doesn't fit.
    // Falling back to authored load targets in that case would be misleading.
    const authored=phase==='warmup'&&!restricted&&!lower&&!savedRoutine?authoredWarmup(workout):null;
    if(authored){
      const authoredKeys=authored.steps.map((_,i)=>i===0?"opening":`authored-${i}`);
      return {phase,category,warning:null,steps:authored.steps.map(authoredWarmupStepText),stepKeys:authoredKeys,defaultStepKeys:authoredKeys,
        preferred:null,routine:null,authoredWarmup:authored,minutes:null,restricted:false,
        note:"Written steps from your saved plan, shown in order. Use only what fits today and keep it easy."};
    }
    const shownSteps=usableRoutine?[...usableRoutine.map(({id,minutes},index)=>`Planned: ${minutes} min on the ${activityLabel(id)}. ${index===0?activityCue(phase,id):'Keep a comfortable, easy pace as you switch activities.'}`),...ordered.slice(1)]:ordered;
    const shownKeys=usableRoutine?[...usableRoutine.map((_,index)=>index===0?'opening':`routine-${index}`),...(order||keys).slice(1)]:order||keys;
    return {phase,category,warning:null,steps:shownSteps,stepKeys:shownKeys,defaultStepKeys:keys,preferred:usableRoutine?usableRoutine[0].id:preferred,routine:usableRoutine,authoredWarmup:null,minutes:5,restricted:!!(restricted||lower),note:'About 5–10 minutes of gradual activity is a general starting point, not a required duration. Adjust to the session and your needs.'};
  }
  // Only use the confirmed next working set, never historical or placeholder loads.
  // Plate denominations follow the existing calculator's per-side convention.
  function barbellRamp(exercise,equipment,bar,plates){
    if(!exercise||exercise.kind!=='strength'||exercise.timed||exercise.assisted||exercise.sides||
       typeof equipment!=='string'||equipment.includes('|')||!equipment.split('+').includes('bb'))
      return {reason:'manual',sets:[]};
    if(exercise.skipped||(exercise.sets||[]).some(s=>s.done&&s.t!=='w'))return {reason:'started',sets:[]};
    const z=(exercise.sets||[]).find(s=>!s.done&&s.t==='n');
    const numeric=v=>typeof v==='number'?Number.isFinite(v):typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v.trim());
    if(!z||!numeric(z.w)||!['lb','kg'].includes(z.u)||Number(z.w)<=0)return {reason:'target',sets:[]};
    if(!numeric(bar)||Number(bar)<=0||Number(bar)>200||!Array.isArray(plates))return {reason:'equipment',sets:[]};
    const denominations=[...new Set(plates.filter(n=>numeric(n)&&Number(n)>0&&Number(n)<=100).map(Number))].sort((a,b)=>b-a);
    const kg=0.45359237, work=Number(z.w)/(z.u==='kg'?kg:1), base=Number(bar);
    if(!Number.isFinite(work)||work>2000)return {reason:'target',sets:[]};
    if(work<=base)return {reason:'light',sets:[]};
    const sets=[];
    for(const [fraction,reps] of [[0,8],[.45,5],[.65,3],[.8,2]]){
      let remaining=Math.max(0,(work*fraction-base)/2),loaded=base;
      for(const plate of denominations){
        const count=Math.floor((remaining+1e-9)/plate);
        loaded+=2*count*plate;remaining-=count*plate;
      }
      const weight=z.u==='kg'?Math.round(loaded*kg*100)/100:Math.round(loaded*100)/100;
      if(weight>=Number(z.w)||sets.some(s=>s.w===weight))continue;
      sets.push({w:weight,u:z.u,r:reps});
    }
    return {reason:sets.length?'ok':'light',sets};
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
  // Ephemeral guide timers deliberately do not share the whole-phase timer
  // record. A target must be re-read from the current workout before every view
  // or notification; an ended or replaced guide cannot award credit or chime.
  const stepWorkout = Symbol('step timer workout');
  const stepExercise = Symbol('step timer exercise');
  const guideLease = value => typeof value==='symbol'||(value!==null&&typeof value==='object');
  const stepClock = value => Number.isSafeInteger(value)&&value>=0;
  function phaseStepTimerTarget(workout,{phase,lease,index,category,limits=[],canUseActivity}={}){
    if(!guideLease(lease)||!Number.isInteger(index)||index<0||!canChange(workout,phase)||
       records(workout)[phase]||workout.phaseTimer!=null||typeof canUseActivity!=='function')return null;
    const info=plan(phase,category,workout,limits,canUseActivity);
    const step=info.routine?.[index];
    if(!step)return null;
    return Object.freeze({lease,phase,index,id:step.id,seconds:step.minutes*60,
      routineKey:JSON.stringify(info.routine),[stepWorkout]:workout});
  }
  function exercisePhaseStepTimerTarget(workout,{exerciseUid,phase,lease,index,approvedRoutineKey,limits,canUseActivity,now=Date.now()}={}){
    if(!guideLease(lease)||!Number.isInteger(index)||index<0||!stepClock(now)||
       typeof approvedRoutineKey!=="string"||!approvedRoutineKey||approvedRoutineKey.length>512)return null;
    const rows=exercisePhaseRoutineView(workout,{exerciseUid,phase,limits,canUseActivity,now});
    const step=rows?.[index];
    if(!step||JSON.stringify(rows)!==approvedRoutineKey)return null;
    const exercise=workout.exercises.find(entry=>entry.uid===exerciseUid);
    return Object.freeze({lease,phase,index,id:step.id,seconds:step.minutes*60,routineKey:approvedRoutineKey,exerciseUid,
      [stepWorkout]:workout,[stepExercise]:exercise});
  }
  function startPhaseStepTimer(target,now=Date.now()){
    if(!target?.[stepWorkout]||!guideLease(target.lease)||!stepClock(now)||
       !Number.isInteger(target.seconds)||target.seconds<60||target.seconds>900)return null;
    const deadline=now+target.seconds*1000;
    if(!stepClock(deadline))return null;
    return Object.freeze({target,startedAt:now,deadline});
  }
  function phaseStepTimerView(timer,target,now=Date.now()){
    const started=timer?.target;
    if(!started?.[stepWorkout]||!target||!stepClock(now)||!stepClock(timer.deadline)||now<timer.startedAt||
       started[stepWorkout]!==target[stepWorkout]||started[stepExercise]!==target[stepExercise]||
       started.exerciseUid!==target.exerciseUid||started.lease!==target.lease||started.phase!==target.phase||
       started.index!==target.index||started.id!==target.id||started.seconds!==target.seconds||
       started.routineKey!==target.routineKey)return null;
    if(timer.deadline===0){
      if(!Number.isSafeInteger(timer.pausedMs)||timer.pausedMs<=0||timer.pausedMs>target.seconds*1000)return null;
      return {left:Math.ceil(timer.pausedMs/1000),reached:false,paused:true};
    }
    if(timer.pausedMs!==undefined)return null;
    return {left:Math.max(0,Math.ceil((timer.deadline-now)/1000)),reached:now>=timer.deadline};
  }
  function changePhaseStepTimer(timer,target,action,now=Date.now()){
    const view=phaseStepTimerView(timer,target,now);
    if(!view||view.reached)return null;
    if(action==="pause"&&!view.paused)
      return Object.freeze({target,startedAt:now,deadline:0,pausedMs:timer.deadline-now});
    if(action==="resume"&&view.paused&&stepClock(now+timer.pausedMs))
      return Object.freeze({target,startedAt:now,deadline:now+timer.pausedMs});
    return null;
  }
  function phaseStepTimerReached(timer,target,now=Date.now(),maxLateMs=5000){
    const view=phaseStepTimerView(timer,target,now);
    return view?.reached===true&&Number.isSafeInteger(maxLateMs)&&maxLateMs>=0&&now-timer.deadline<=Math.min(maxLateMs,5000);
  }
  // A saved cardio row has its own clock, never a generic phase duration.
  // Bind to its exact unfinished row; the existing phase clock provides pause,
  // review and discard without crediting any other warm-up exercise.
  function warmupCardioRow(workout,itemId,setId){
    const rows=workout?.phaseItems?.version===1&&Array.isArray(workout.phaseItems.warmup)?workout.phaseItems.warmup:[];
    const matches=rows.filter(item=>item?.id===itemId&&item.kind==='cardio');
    const item=matches.length===1?matches[0]:null;
    const sets=Array.isArray(item?.sets)?item.sets.filter(row=>row?.id===setId):[];
    const row=sets.length===1?sets[0]:null;
    const seconds=Number(row?.min)*60;
    return row&&row.done!==true&&Number.isFinite(seconds)&&Math.abs(seconds-Math.round(seconds))<0.031&&seconds>=1&&seconds<=3600?
      {item,row,seconds:Math.round(seconds)}:null;
  }
  function startWarmupCardioRow(workout,itemId,setId,now=Date.now()){
    const found=warmupCardioRow(workout,itemId,setId);
    if(!found||!Number.isSafeInteger(now)||now<0||workout.phaseTimer||!canChange(workout,'warmup')||records(workout).warmup||safety(workout))
      throw Error('Choose an unfinished timed cardio warm-up row. No timer started.');
    return {version:1,phase:'warmup',itemId,setId,target:found.seconds,elapsed:0,status:'running',startedAt:now};
  }
  // A whole-phase start is only useful for a deliberately scheduled cardio
  // opening, or a cardio session. The row-specific controls handle everything else.
  function phaseTimerAllowed(workout,phase,category='general',canUseActivity){
    if(phase==='cooldown')return true;
    if(phase!=='warmup')return false;
    const authored=authoredWarmup(workout);
    if(authored)return !!authored.steps?.some(step=>String(step.type||'').trim().toLowerCase()==='cardio');
    const selected=phaseActivity(workout,phase),routine=phaseRoutine(workout,phase);
    const exercises=Array.isArray(workout?.exercises)?workout.exercises.filter(e=>e&&!e.skipped):[];
    return !!(routine&&routine.every(({id})=>!canUseActivity||canUseActivity(id)))||!!(selected&&(!canUseActivity||canUseActivity(selected)))||
      exercises.length>0&&exercises.every(e=>e.kind==='cardio');
  }
  function timer(workout){
    const t=workout?.phaseTimer;
    const exact=t?.itemId!=null||t?.setId!=null;
    const row=exact&&t.phase==='warmup'&&warmupCardioRow(workout,t.itemId,t.setId);
    if(!t||t.version!==1||!validPhase(t.phase)||!Number.isInteger(t.target)||(exact?!row||row.seconds!==t.target:t.target<60||t.target>900)||!Number.isInteger(t.elapsed)||t.elapsed<0||t.elapsed>t.target||!['running','paused','review'].includes(t.status))return null;
    if(t.status==='running'&&(!Number.isFinite(t.startedAt)||t.startedAt<0))return null;
    return {version:1,phase:t.phase,...(exact?{itemId:t.itemId,setId:t.setId}:{}),target:t.target,elapsed:t.elapsed,status:t.status,startedAt:t.status==='running'?t.startedAt:null};
  }
  function timerView(workout,now=Date.now()){
    const t=timer(workout);if(!t||!Number.isFinite(now)||now<0)return null;
    const elapsed=Math.min(t.target,t.elapsed+(t.status==='running'?Math.max(0,Math.floor((now-t.startedAt)/1000)):0));
    return {...t,elapsed,left:t.target-elapsed};
  }
  function timerChange(workout,{phase,action,minutes},now=Date.now()){
    if(!Number.isFinite(now)||now<0)throw Error('Invalid clock');
    const t=timerView(workout,now);
    if(action==='discard'){if(t?.phase!==phase&&!(workout?.phaseTimer?.phase===phase&&workout.phaseTimer.itemId))throw Error('No matching timer');return null;}
    if(!canChange(workout,phase)||records(workout)[phase]||safety(workout))throw Error('This phase is no longer available. Discard its timer if needed.');
    if(action==='start'){
      if(t)throw Error('Finish or discard the existing phase timer first.');
      const n=typeof minutes==='string'&&/^\d+$/.test(minutes)?Number(minutes):minutes;
      if(!Number.isInteger(n)||n<1||n>15)throw Error('Choose 1–15 minutes.');
      return {version:1,phase,target:n*60,elapsed:0,status:'running',startedAt:now};
    }
    if(!t||t.phase!==phase)throw Error('No matching timer');
    const {left,...base}=t;
    if(action==='pause'&&t.status==='running'&&t.left>0)return {...base,status:'paused',startedAt:null};
    if(action==='resume'&&t.status==='paused'&&t.left>0)return {...base,status:'running',startedAt:now};
    if(action==='review'&&['running','paused'].includes(t.status))return {...base,status:'review',startedAt:null};
    throw Error('Invalid timer action');
  }
  function changeFields(workout,{phase,action,mode,minutes,category},now=Date.now()){
    const current=timer(workout);
    if(action==="timer")return {phaseTimer:timerChange(workout,{phase,action:mode,minutes},now)};
    if(current&&current.phase!==phase)throw Error("Resolve the other phase timer first.");
    if(current?.itemId&&action==="performed")throw Error("Log this exact cardio row first; the rest of the warm-up is separate.");
    if(current&&action==="performed"&&current.status!=="review")throw Error("Review elapsed time before logging it.");
    return {phaseTimer:null,prePost:change(workout,{phase,action,minutes,category},now)};
  }
  function pendingTimerMessage(t,next){
    const action=next?`Discard just that timer to continue with ${labels[next].toLowerCase()}.`:"Discard that timer before continuing.";
    return `The ${labels[t.phase].toLowerCase()} timer ${t.left===0?"has ended but hasn’t been cleared":"is still open"}. ${action} No minutes will be logged.`;
  }
  // Guided cues are advisory and never start a timer or record completed activity.
  // The authored note stays in the workout UI, not in cloud speech requests.
  // BR3-28.01: with options.offerGeneral (default on), a workout whose plan has no warm-up still starts with an
  // optional, skippable general warm-up — the same guidance the Train card shows — instead of jumping to set 1.
  // Nothing is recorded unless the athlete reports it; "skip warm-up" records a skip and moves on.
  function nextGuidedCue(workout,next,now=Date.now(),options={}){
    if(!workout||workout.interval||workout.outdoorRun)return null;
    const warning=safety(workout);
    if(warning)return {message:warning};
    const targets=scheduledTargets(workout), recordsNow=records(workout), activeTimer=timerView(workout,now);
    const hasNote=typeof workout.warmupNote==='string'&&!!workout.warmupNote.trim();
    const phase=next&&canChange(workout,'warmup')?'warmup':
      !next&&canChange(workout,'cooldown')?'cooldown':null;
    const info=phase&&plan(phase,'general',workout,options.limits||[],options.canUseActivity);
    const activity=info?.preferred;
    const generalWarmup=phase==='warmup'&&options.offerGeneral!==false&&!targets?.warmup&&!hasNote&&activeTimer?.phase!=='warmup';
    if(!phase||recordsNow[phase])return null;
    if(activeTimer&&activeTimer.phase!==phase)
      return {phase,showNote:phase==='warmup'&&hasNote,message:pendingTimerMessage(activeTimer,phase)};
    if(info.routine&&activeTimer?.phase!==phase){
      const label=labels[phase].toLowerCase(), order=info.routine.map(({id,minutes})=>`${minutes} min on the ${activityLabel(id)}`).join(', then ');
      return {phase,showNote:phase==='warmup'&&hasNote,general:true,message:`Your optional ${label} sequence is ${order}. Keep it easy. Say “show my ${label} steps” for the guide. Nothing starts until you choose.`};
    }
    if(info.authoredWarmup&&activeTimer?.phase!==phase)
      return {phase,showNote:false,general:true,message:'Start with your planned warm-up. Your plan has optional written warm-up steps in Train. Say “show my warm-up steps” to open them, or “skip warm-up” to move on. Nothing starts automatically.'};
    // A validated catalog activity with a saved duration is a plan entry,
    // not interchangeable with a generic optional timer.
    if(activity&&targets?.[phase]&&activeTimer?.phase!==phase){
      const command=labels[phase].toLowerCase(), minutes=targets[phase];
      const intro=phase==='warmup'?'Start with your planned warm-up':'Your planned cool-down';
      return {phase,showNote:phase==='warmup'&&hasNote,message:`${intro}: ${activityLabel(activity)}, ${minutes} ${minutes===1?"minute":"minutes"}. Keep it easy. Say “start ${command}” for a timer or “skip ${command}” to move on.`};
    }
    if(generalWarmup){
      const steps=info.steps;
      const start=activity?'Before your first set, an optional warm-up. '+steps[0]:
        'Before your first set, an optional warm-up: easy activity, building gradually.';
      const easy=steps.length>1?' Then '+steps[1].charAt(0).toLowerCase()+steps[1].slice(1).replace(/ Use the existing warm-up set controls.*$/,''):'';
      return {phase,showNote:false,general:true,message:start+easy+
        (phaseTimerAllowed(workout,phase,options.category,options.canUseActivity)?' Say “start warm-up” for a cardio timer or “skip warm-up” to go straight to your first set.':' Check off the planned warm-up rows in Train, or say “skip warm-up” to go straight to your first set.')};
    }
    if(phase==='cooldown'&&!targets?.cooldown&&activeTimer?.phase!=='cooldown'){
      // Optional close-out after working sets, even without a plan target.
      // The suggestion cannot start a timer, log activity, or block Finish.
      const step=info.steps[0];
      return {phase,showNote:false,general:true,message:'Working sets are done. Optional cool-down: '+step+
        ' Say “start cool-down” for a timer, or finish your workout when ready.'};
    }
    if(!targets?.[phase]&&!activity&&!(phase==='warmup'&&hasNote)&&activeTimer?.phase!==phase)return null;
    const label=labels[phase];
    if(activeTimer?.phase===phase){
      const cue=activeTimer.status==='review'||!activeTimer.left
        ? 'Review the elapsed time and log only what you actually did.'
        : activeTimer.status==='paused' ? 'Your timer is paused. Resume or review it when ready.'
        : 'Your timer is running. Tell me when you’re ready to review it.';
      return {phase,showNote:phase==='warmup'&&hasNote,message:label+': '+cue};
    }
    const intro=phase==='warmup'?'Start with your planned warm-up. Begin at an easy pace.':'Working sets are done. Ease into your planned cool-down.';
    const duration=targets?.[phase]?' Your optional target is '+targets[phase]+' minutes.':'';
    const names=phaseMovements(workout);
    const details=activity?' '+activityCue(phase,activity):phase==='warmup'?(hasNote?' Your plan’s movements are listed in the warm-up card.':
      names.firstLift?" "+liftStep(names.firstLift).split(". Use ")[0]+".":names.firstCardio?" "+cardioStep(names.firstCardio):""):
      names.cooldownCardio?" "+easeStep(names.cooldownCardio):"";
    return {phase,showNote:phase==='warmup'&&hasNote,message:intro+duration+details+(phaseTimerAllowed(workout,phase,options.category,options.canUseActivity)?' Say “start '+label.toLowerCase()+'” for a timer or “skip '+label.toLowerCase()+'” to move on.':' Check off the planned warm-up rows in Train, or say “skip warm-up” to move on.')};
  }
  function coachStatus(workout,phase,mode,category,limits=[],now=Date.now(),canUseActivity){
    if(!validPhase(phase)||!["guide","status","saved"].includes(mode)||mode==="saved"&&phase!=="warmup")throw Error("Unknown phase request.");
    const label=labels[phase], row=records(workout)[phase], t=timerView(workout,now), suggestion=plan(phase,category,workout,limits,canUseActivity);
    if(suggestion.warning)return suggestion.warning;
    if(row)return label+(row.status==="skipped"?" was skipped.":` was logged at ${row.minutes} minutes.`);
    if(mode==="status"&&t&&(!canChange(workout,t.phase)||t.phase!==phase&&canChange(workout,phase)))
      return pendingTimerMessage(t);
    if(!canChange(workout,phase))return phase==="warmup"?"Warm-up is available before your working sets.":"Cool-down is available after working sets and after stopping the cardio tracker.";
    if(mode==="saved"){
      if(suggestion.restricted) return "Review the saved warm-up note in Train first. It may not fit your current readiness or reported limitations.";
      if(authoredWarmup(workout))return phaseRoutine(workout,phase)?"Open Train to review your selected warm-up routine.":
        "Open the written warm-up steps in Train to review what your plan lists.";
      const note=typeof workout?.warmupNote==="string" ? workout.warmupNote.replace(/\s+/g," ").trim() : "";
      if(!note)return "There’s no warm-up note saved for this workout.";
      if(note.length>230||note.split(" ").length>36)return "The saved warm-up note is too long to read aloud here. Open the warm-up card for the full note.";
      return "Your saved warm-up note says: "+note;
    }
    if(mode==="guide")return suggestion.authoredWarmup?"Open the written warm-up steps in Train to review them in order. Nothing starts or records automatically.":suggestion.steps.join(" ");
    if(!t||t.phase!==phase)return `No ${label.toLowerCase()} timer is running.`;
    if(t.status==="review"||t.left===0)return `${label} timer: review the elapsed time and log only the minutes you actually completed.`;
    return `${label} timer is ${t.status} with ${t.left} seconds left.`;
  }
  function timerReached(workout,view){
    const current=timer(workout);
    if(current?.status!=="running"||view?.status!=="running"||view.left!==0||view.elapsed!==current.target||
       view.phase!==current.phase||view.startedAt!==current.startedAt||view.target!==current.target||
       !canChange(workout,current.phase)||records(workout)[current.phase]||safety(workout))return null;
    return {key:JSON.stringify([workout.id,current.phase,current.startedAt,current.target,current.itemId,current.setId]),message:current.itemId?"Cardio warm-up time reached. Review and log this row, then continue your warm-up.":`${labels[current.phase]} time reached. Review the timer and log only the time you completed.`};
  }
  function timerText(t){if(!t)return '';return Math.floor(t.left/60)+':'+String(t.left%60).padStart(2,'0')+(t.status==='review'?' · Review':t.left===0?' · Time reached; review when ready.':t.status==='paused'?' · Paused':'');}
  function summary(workout){
    const r=records(workout);
    return phases.filter(p=>r[p]).map(p=>labels[p]+': '+(r[p].status==='skipped'?'skipped':r[p].minutes+' min (reported performed)'));
  }
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function target(value){
    return typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=15?value:null;
  }
  function scheduledTargets(record){
    const val=record?.phaseTargets;
    if(val?.version!==1)return null;
    const warmup=target(val.warmup),cooldown=target(val.cooldown);
    return warmup||cooldown?{version:1,warmup,cooldown}:null;
  }
  // Estimate only optional phase time still ahead, not completed activity.
  function phaseBudgetSeconds(workout,now=Date.now()){
    if(!workout||!Number.isFinite(now)||now<0||
       (workout.exercises!=null&&(!Array.isArray(workout.exercises)||workout.exercises.some(e=>
         !e||typeof e!=='object'||(e.sets!=null&&(!Array.isArray(e.sets)||e.sets.some(z=>!z||typeof z!=='object'))))))||
       safety(workout))return 0;
    const scheduled=scheduledTargets(workout), done=records(workout), live=timerView(workout,now);
    return phases.reduce((total,phase)=>{
      if(done[phase]||(phase==='warmup'&&!canChange(workout,phase)))return total;
      if(live?.phase===phase){
        return total+(canChange(workout,phase)&&['running','paused'].includes(live.status)?live.left:0);
      }
      // If a malformed timer claims this phase, don't inflate the estimate by
      // substituting its full optional target. The other phase is independent.
      if(workout.phaseTimer?.phase===phase)return total;
      return total+60*(scheduled?.[phase]||0);
    },0);
  }
  function readTargets(values={}){
    const read=p=>{
      const raw=String(values[p]??'').trim();
      if(raw==='')return null;
      if(!/^\d{1,2}$/.test(raw)||!target(Number(raw)))throw Error(labels[p]+' target must be a whole number from 1 to 15 minutes, or blank.');
      return Number(raw);
    };
    return scheduledTargets({phaseTargets:{version:1,warmup:read('warmup'),cooldown:read('cooldown')}});
  }
  function targetFields(context, values={}){
    if(context!=='edit'&&context!=='builder')return '';
    const scope=context==='edit'?'for this workout day':'for all workout days in this draft';
    return `<fieldset class="card stack"><legend>Optional phase targets</legend>
      <p class="small mute">Set an optional timer target ${scope}. Whole minutes, 1–15. Leave blank for no planned target. This doesn’t add working sets or guarantee the total session will fit your time limit.</p>
      ${phases.map(p=>`<label class="f">${labels[p]} target minutes<input inputmode="numeric" autocomplete="off" maxlength="6" data-rw-phase-target="${p}" data-rw-phase-context="${context}" value="${esc(values[p]??'')}"></label>`).join('')}</fieldset>`;
  }
  function activityFields(values={},canUseActivity,phaseOnly=null){
    const choices=Object.entries(activityOptions).filter(([id])=>!canUseActivity||canUseActivity(id));
    return `<fieldset class="card stack"><legend>Optional opening activities</legend>
      <p class="small mute">Choose just the first easy activity in each phase, or keep Coach’s suggestion. This won’t start a timer or log anything.</p>
      ${phases.filter(phase=>!phaseOnly||phase===phaseOnly).map(phase=>{
        const selected=activityLabel(values[phase])?values[phase]:"";
        const options=choices.map(([id,label])=>`<option value="${id}" ${id===selected?"selected":""}>${esc(label)}</option>`).join("");
        const unavailable=selected&&!choices.some(([id])=>id===selected)?`<option value="${selected}" selected>${esc(activityLabel(selected))} (not available)</option>`:"";
        return `<label class="f">${labels[phase]} opening activity<select aria-label="${labels[phase]} opening activity" data-rw-phase-activity="${phase}"><option value="" ${selected?"":"selected"}>Coach suggestion</option>${options}${unavailable}</select></label>`;
      }).join("")}
      ${choices.length?"":'<p class="small mute">No supported machines match this plan’s equipment and activity rules.</p>'}</fieldset>`;
  }
  // The easy opening cue stays first. Only the optional later cues can
  // move; no queue action is a timer, set credit, or performed log.
  function stepSequence(steps,order){
    const canonical=Array.isArray(steps)?steps.slice(0,8).map((text,index)=>({index,text})).filter(row=>typeof row.text==="string"):[];
    if(!Array.isArray(order)||order.length!==canonical.length||order[0]!==canonical[0]?.index||
       new Set(order).size!==order.length||order.some(index=>!canonical.some(x=>x.index===index)))return canonical;
    return order.map(index=>canonical.find(x=>x.index===index));
  }
  const mixedDay=day=>Array.isArray(day?.items)&&day.items.some(strengthExercise)&&day.items.some(item=>item.kind==="cardio");
  function scheduledSequence(day){
    const order=day?.phaseStepOrder;
    return mixedDay(day)&&order?.version===1&&Array.isArray(order.warmup)&&order.warmup.length===3&&
      order.warmup.join("|")==="opening|cardio|lift"?"cardio-first":"";
  }
  function phaseSequenceFields(day,value){
    if(!mixedDay(day))return "";
    const selected=(value??scheduledSequence(day))==="cardio-first";
    return `<label class="f">Warm-up sequence<select aria-label="Warm-up sequence" data-rw-phase-sequence>
      <option value="" ${selected?"":"selected"}>Default: easy start, lifting rehearsal, then cardio rehearsal</option>
      <option value="cardio-first" ${selected?"selected":""}>Easy start, cardio rehearsal, then lifting rehearsal</option></select></label>
      <p class="small mute">This changes the selected plan day only. Readiness and equipment rules still apply when starting it.</p>`;
  }
  function targetSummary(workout,orderedPhases=[]){
    const planned=scheduledTargets(workout), activities=scheduledActivities(workout);
    return phases.flatMap(p=>[
      ...(!orderedPhases.includes(p)&&planned?.[p]?[labels[p]+' target: '+planned[p]+' min (optional)']:[]),
      ...(orderedPhases.includes(p)?[]:phaseRoutine(workout,p)?[labels[p]+' activity sequence: '+routineText(phaseRoutine(workout,p))+' (optional)']:
        activities?.[p]?[labels[p]+' opening activity: '+activityLabel(activities[p])+' (optional)']:[]),
      ...(p==="warmup"&&scheduledSequence(workout)?["Warm-up sequence: easy start, cardio rehearsal, then lifting rehearsal."]:[])
    ]);
  }
  function historySummary(workout){
    const actual=records(workout), planned=scheduledTargets(workout);
    return phases.flatMap(p=>{
      if(!planned?.[p]&&!actual[p])return [];
      const goal=planned?.[p]?'Planned '+planned[p]+' min · ':'';
      const outcome=actual[p]?.status==='skipped'?'skipped':actual[p]?.status==='performed'?actual[p].minutes+' min (reported performed)':'not logged';
      return [labels[p]+': '+goal+outcome];
    });
  }
  // Imported/legacy warm-up rows are authored instructions, never proof of
  // work, a computed load, or an implied timer. Keep only this bounded shape.
  const MAX_AUTHORED_WARMUP_STEPS=8;
  const authoredText=(value,max)=>(typeof value==="string"?value:typeof value==="number"&&Number.isFinite(value)?String(value):"")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim().slice(0,max);
  function cleanAuthoredWarmupStep(row){
    if(!row||row.kind!=="warmup")return null;
    const name=authoredText(row.name,100)||authoredText(row.ex,100);
    const type=authoredText(row.type,40), reps=authoredText(row.reps,90), load=authoredText(row.load,90), note=authoredText(row.note,280);
    const setsText=authoredText(row.sets,2), n=/^(?:[1-9]|[1-3]\d|40)$/.test(setsText)&&String(row.sets).trim()===setsText?Number(setsText):null;
    // Older plan rows put explicitly timed text in the reps slot. Recognize
    // the label for display, without calculating or creating a timer target.
    const timedReps=/^(?:\d{1,3}(?:\.\d{1,2})?\s*(?:min(?:ute)?s?|sec(?:ond)?s?)|\d{1,2}:[0-5]\d)$/i.test(reps)?reps:"";
    const duration=typeof row.duration==="string"&&authoredText(row.duration,60)||
      (Number.isFinite(row.durationSeconds)&&row.durationSeconds>0&&row.durationSeconds<=3600?`${row.durationSeconds} sec`:
       Number.isFinite(row.durationMinutes)&&row.durationMinutes>0&&row.durationMinutes<=60?`${row.durationMinutes} min`:timedReps);
    if(!name&&!type&&!n&&!reps&&!load&&!duration&&!note)return null;
    return {kind:"warmup",name:name||"Warm-up",type,sets:n,reps,load,duration,note};
  }
  function warmupSnapshot(rows){
    if(!Array.isArray(rows))return null;
    const steps=[];
    for(const row of rows.slice(0,200)){
      const step=cleanAuthoredWarmupStep(row);
      if(step)steps.push(step);
      if(steps.length===MAX_AUTHORED_WARMUP_STEPS)break;
    }
    return steps.length?{version:1,steps}:null;
  }
  function scheduledWarmup(day){return warmupSnapshot(day?.items);}
  function authoredWarmup(workout){
    const snapshot=workout?.authoredWarmup;
    return snapshot?.version===1?warmupSnapshot(snapshot.steps):null;
  }
  function authoredWarmupStepText(step){
    const labels=[step.type,step.sets?`${step.sets} set${step.sets===1?"":"s"}`:"",step.reps,step.load,step.duration===step.reps?"":step.duration].filter(Boolean);
    const detail=labels.join(" · ");
    return step.name+(detail?": "+detail:"")+(step.note?(detail?" — ":": ")+step.note:"");
  }
  // Preserve the established, deliberately narrower plan-note projection
  // for typed Coach briefs, legacy notes and shared summaries.
  function listedWarmup(day){
    if(!Array.isArray(day?.items))return "";
    const text=(value,max)=>typeof value==="string"?value.replace(/\s+/g," ").trim().slice(0,max):"";
    return day.items.filter(row=>row?.kind==="warmup").map(row=>{
      const note=text(row.note,600);
      const name=text(row.ex,100)||"Warm-up";
      if(note)return /^warm[ -]?up$/i.test(name)?note:name+": "+note;
      const reps=text(row.reps,100);
      const sets=Number.isInteger(row.sets)&&row.sets>1&&row.sets<=40?row.sets:null;
      const load=text(row.load,100);
      const detail=[sets&&sets+" sets",reps,load].filter(Boolean).join(" · ");
      return name+(detail?": "+detail:"");
    }).join(" / ").slice(0,3200);
  }
  function warmupNote(text,collapsed=true){
    if(typeof text!=="string"||!text.trim())return "";
    const body=`<p class="small">${esc(text)}</p><p class="small mute">This note is for reference. It does not set a timer or record activity.</p>`;
    return collapsed?`<details class="stack" aria-label="Plan warm-up note"><summary>Plan warm-up note</summary>${body}</details>`
      :`<section class="stack" aria-label="Plan warm-up note"><b>Plan warm-up note</b>${body}</section>`;
  }
  function plannedPhaseOrder(day,limits=[],category='general',canUseActivity){
    const work=Array.isArray(day?.items)?day.items.filter(e=>e&&e.kind!=='warmup'&&e.kind!=='rest'):[];
    if(!work.length)return null;
    const exercises=work.map(({kind,exId})=>({kind,exId}));
    const state={exercises,authoredWarmup:scheduledWarmup(day),phaseActivities:scheduledActivities(day),phaseRoutines:scheduledRoutines(day),phaseStepOrder:scheduledSequence(day)?day.phaseStepOrder:undefined};
    const targets=scheduledTargets(day), plans=Object.fromEntries(phases.map(phase=>[phase,plan(phase,category,state,limits,canUseActivity)]));
    const bookends=Object.fromEntries(phases.flatMap(phase=>{
      const info=plans[phase];
      const entries=info.routine||(info.preferred&&targets?.[phase]?[{id:info.preferred,minutes:targets[phase]}]:[]);
      return entries.length?[[phase,{label:labels[phase],description:entries.map(({id,minutes})=>`${activityLabel(id)}, ${minutes} min`).join('; then ')}]]:[];
    }));
    return {work,targets,plans,bookends};
  }
  function renderPlannedDay(day,limits=[],category='general',canUseActivity,concrete=null){
    const order=plannedPhaseOrder(day,limits,category,canUseActivity);
    if(!order)return '';
    const {work,targets,plans,bookends}=order;
    const namedRow=phase=>{
      const row=bookends[phase];
      return row?`<li data-planned-phase="${phase}"><b>${row.label}</b>: ${esc(row.description)} <span class="mute">(skippable)</span></li>`:"";
    };
    const start=namedRow('warmup'),end=namedRow('cooldown');
    const ordered=start||end?`<section class="fp-card stack" aria-label="Workout order"><h3>Workout order</h3>
      <ol class="small">${start}${work.map(item=>typeof item.ex==='string'&&item.ex.trim()?`<li>${esc(item.ex.trim())}</li>`:'').join('')}${end}</ol></section>`:'';
    return ordered+`<details class="fp-card stack" aria-label="Optional warm-up and cool-down preview"><summary>Preview warm-up &amp; cool-down</summary>
      <p class="small mute">For ${esc(day.name||'your next workout')}. Preview optional preparation and recovery. Saved phase times contribute to the workout estimate.</p>
      ${phases.map(phase=>{
        const info=plans[phase];
        // What the workout's warm-up and cool-down cards will list (unless the plan wrote its own or saved a sequence).
        const list=!info.authoredWarmup&&!info.routine&&Array.isArray(concrete?.[phase])&&concrete[phase].length?concrete[phase]:info.steps;
        const steps=`<ul class="small">${list.map(step=>`<li>${esc(step)}</li>`).join('')}</ul>`;
        const content=info.warning?`<p>${esc(info.warning)}</p>`:info.authoredWarmup
          ?`<section class="stack" aria-label="Plan warm-up note">${steps}<p class="small mute">This written guide does not set a timer or record activity.</p></section>`:steps;
        return `<h3>${labels[phase]}</h3>${scheduledTargets(day)?.[phase]?`<p class="small">Optional planned target: ${scheduledTargets(day)[phase]} min.</p>`:""}${content}`;
      }).join('')}
      <p class="small mute">In Train you can use the timers, log what you actually did, or skip either phase.</p></details>`;
  }
  function trackedPhaseItems(workout,phase,suggestion,concrete){
    // Limits and lowered readiness don't hide the rows (owner decision 2026-12-15): the rows already respect the
    // person's limits, and the caution line is shown above them.
    if(!concrete||typeof concrete.html!=="string"||!concrete.html||suggestion.routine)return false;
    const selected=phaseActivity(workout,phase);
    return !selected||suggestion.preferred===selected&&concrete.items?.some(item=>item.exId===selected);
  }
  function phaseBlock(workout,p,category,limits,canUseActivity,r,active,t,planned,warning,card=false,concrete=null){
      const row=r[p],suggestion=plan(p,category,workout,limits,canUseActivity),allowed=canChange(workout,p);
      if(!t&&workout.phaseTimer?.phase===p&&workout.phaseTimer.itemId)return `<div class="stack"><b>${labels[p]}</b><p class="small mute">This cardio warm-up row changed. Discard its timer; nothing was logged.</p><button class="btn sm" data-act="phaseTimer" data-phase="${p}" data-mode="discard">Discard timer</button></div>`;
      if(t?.phase===p&&(!allowed||warning||row))return `<div class="stack"><b>${labels[p]}</b><p class="small mute">This phase timer is no longer eligible. Discard it; no activity was automatically logged.</p><button class="btn sm" data-act="phaseTimer" data-phase="${p}" data-mode="discard">Discard timer</button></div>`;
      if(row)return `<div class="stack"><b>${labels[p]}</b><span>${esc(summary({prePost:{version:1,[p]:row}})[0])}</span>${allowed?`<button class="btn sm" data-act="phaseUndo" data-phase="${p}">Undo ${labels[p].toLowerCase()} record</button>`:''}</div>`;
      if(!allowed)return `<div><b>${labels[p]}</b><p class="small mute">${active?'Finish the active cardio timer first.':p==='warmup'?'Working sets have started; no warm-up recorded.':'Available after your last working set.'}</p></div>`;
      if(t&&t.phase!==p) return `<div class="stack"><b>${labels[p]}</b>
        <p class="small mute">${pendingTimerMessage(t,p)}</p>
        <button type="button" class="btn sm" data-act="phaseTimer" data-phase="${t.phase}" data-mode="discard">Discard ${labels[t.phase].toLowerCase()} timer</button>
      </div>`;
      // Authored warm-ups are rendered as exact rows. A mixed authored plan
      // may contain one cardio row, but it must not also expose a blanket
      // phase countdown; the cardio row owns its own duration and controls.
      const exactWarmupRows=p==='warmup'&&suggestion.authoredWarmup&&concrete?.items?.length;
      const allowTimer=phaseTimerAllowed(workout,p,category,canUseActivity)&&!exactWarmupRows;
      const timerButton=(mode,label)=>`<button class="btn sm" data-act="phaseTimer" data-phase="${p}" data-mode="${mode}">${label}</button>`;
      const timing=t?.phase===p?`<div class="card stack"><b>${t.itemId?"Cardio warm-up timer":"Optional timer"}</b><span id="phaseClock" class="num" aria-label="Phase timer">${esc(timerText(t))}</span><p id="phaseReached" class="small mute" role="status">${esc(timerReached(workout,t)?.message||'')}</p><p class="small mute">Time is an estimate, not proof of activity. No automatic workout credit.</p><div class="row wrap">${t.status==='running'?timerButton('pause','Pause timer'):t.status==='paused'&&t.left>0?timerButton('resume','Resume timer'):''}${t.status!=='review'?timerButton('review','Review elapsed time'):''}${timerButton('discard','Discard timer')}</div></div>`:!t&&allowTimer?`<div class="row"><label class="f grow">${labels[p]} timer minutes<input id="phaseTarget_${p}" type="number" min="1" max="15" step="1" value="${planned?.[p]??5}"></label>${timerButton('start','Start '+labels[p].toLowerCase()+' timer')}</div>`:'';
      const suggested=t?.phase===p&&t.status==='review'&&t.elapsed>0?String(Math.round(t.elapsed/60*100)/100):'';
      const steps=`<ul class="small">${suggestion.steps.map(step=>`<li>${esc(step)}</li>`).join('')}</ul>`;
      const shownSteps=suggestion.authoredWarmup?`<section class="stack" aria-label="Plan warm-up note">${steps}</section>`:steps;
      if(card){
        const tracked=trackedPhaseItems(workout,p,suggestion,concrete);
        const general=tracked&&!suggestion.authoredWarmup?`<p class="small mute">Coach’s general guidance</p>${shownSteps}`:'';
        const minutesField=`<label class="f">${labels[p]} actual minutes<input id="phaseMinutes_${p}" inputmode="decimal" autocomplete="off" placeholder="Enter actual minutes" value="${esc(t?.itemId?'':suggested)}"></label>`;
        const options=`<details class="phase-options" data-phase-options="${p}"${optionsOpen(p)?' open':''}><summary>${allowTimer||t?"Timer and options":"Warm-up options"}</summary>${tracked?minutesField:''}${general}${planned?.[p]?`<p class="small">Optional planned target: ${planned[p]} min.</p>`:''}${!t&&allowTimer?`<label class="f">${labels[p]} timer minutes<input id="phaseTarget_${p}" type="number" min="1" max="15" step="1" value="${planned?.[p]??5}"></label>`:''}<div class="row wrap"><button class="btn sm" data-act="phaseWalkthrough" data-phase="${p}">Go through ${labels[p].toLowerCase()} steps</button>${!t?`<button class="btn sm" data-act="editPhaseOpening" data-phase="${p}">Edit ${labels[p].toLowerCase()} opening</button>${!suggestion.restricted?`<button class="btn sm" data-act="editPhaseRoutine" data-phase="${p}">Edit ${labels[p].toLowerCase()} activity sequence</button>`:''}`:''}</div><p class="small mute">${esc(suggestion.note)}</p></details>`;
        // Concrete exercises replace the general guidance unless the plan wrote its own warm-up or a sequence was saved.
        // Tracked like working sets: each warm-up or cool-down item has set rows with a check. A plan's own written
        // warm-up stays visible above them.
        const caution=tracked&&suggestion.restricted?'<p class="small mute">Respect your reported limitations and readiness; skip anything that doesn’t feel right and keep the effort easy.</p>':'';
        const list=tracked?(suggestion.authoredWarmup?shownSteps:'')+caution+concrete.html:shownSteps;
        return `<div class="stack">${suggestion.warning?'':`${list}${!suggestion.routine&&phaseRoutine(workout,p)?'<p class="small mute">The saved activity sequence doesn’t fit your current equipment or readiness. Coach’s suggestions are shown instead.</p>':''}${t?.phase===p?timing:''}${tracked?'':minutesField}`}<div class="row wrap">${suggestion.warning||t?.itemId||(t?.phase===p&&t.status!=='review')?'':`<button class="btn pri sm" data-act="phaseLog" data-phase="${p}">Log ${labels[p].toLowerCase()}</button>`}<button class="btn sm" data-act="phaseSkip" data-phase="${p}">Skip ${labels[p].toLowerCase()}</button>${!t&&allowTimer&&!suggestion.warning?timerButton('start','Start '+labels[p].toLowerCase()+' timer'):''}</div>${suggestion.warning?'':options}</div>`;
      }
      return `<div class="stack"><b>${labels[p]}</b>${suggestion.warning?'':`${planned?.[p]?`<p class="small">Optional planned target: ${planned[p]} min.</p>`:''}${shownSteps}${!suggestion.routine&&phaseRoutine(workout,p)?'<p class="small mute">The saved activity sequence doesn’t fit your current equipment or readiness. Coach’s suggestions are shown instead.</p>':''}<div class="row wrap"><button class="btn sm" data-act="phaseWalkthrough" data-phase="${p}">Go through ${labels[p].toLowerCase()} steps</button>${!t?`<button class="btn sm" data-act="editPhaseOpening" data-phase="${p}">Edit ${labels[p].toLowerCase()} opening</button>${!suggestion.restricted?`<button class="btn sm" data-act="editPhaseRoutine" data-phase="${p}">Edit ${labels[p].toLowerCase()} activity sequence</button>`:''}`:''}</div><p class="small mute">${esc(suggestion.note)}</p><label class="f">${labels[p]} actual minutes<input id="phaseMinutes_${p}" inputmode="decimal" autocomplete="off" placeholder="e.g. 5" value="${esc(suggested)}"></label>${timing}` }<div class="row wrap">${suggestion.warning||t?.itemId||(t?.phase===p&&t.status!=='review')?'':`<button class="btn pri sm" data-act="phaseLog" data-phase="${p}">Log ${labels[p].toLowerCase()}</button>`}<button class="btn sm" data-act="phaseSkip" data-phase="${p}">Skip ${labels[p].toLowerCase()}</button></div></div>`;
    }
  function render(workout,category,limits=[],showNote=false,canUseActivity){
    const r=records(workout),warning=safety(workout),active=workout.interval||workout.outdoorRun,t=timerView(workout),planned=scheduledTargets(workout);
    return `<section class="card stack" aria-label="Workout preparation and recovery"><h3>Warm-up &amp; cool-down</h3><p class="small mute">Optional, separate from working sets and progression. Log only what you actually do.</p>${warning?`<p role="alert">${esc(warning)}</p>`:authoredWarmup(workout)?"":warmupNote(workout.warmupNote,!showNote)}${phases.map(p=>phaseBlock(workout,p,category,limits,canUseActivity,r,active,t,planned,warning)).join('')}<details><summary>Guidance sources</summary><ul class="small">${sources.map(s=>`<li><a href="${s.url}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul><p class="small mute">General guidance only; no guarantee of preventing soreness or injury.</p></details></section>`;
  }
  // One phase as its own card in the workout flow: the warm-up before the first exercise and the cool-down after the
  // last, listing what to do with Log and Skip up front. Timer, actual minutes and editing stay one tap away.
  // Whether "Timer and options" is open survives re-renders during the visit (the workout screen redraws often).
  function optionsOpen(p){try{return root.sessionStorage?.getItem('br-phase-options-'+p)==='1';}catch{return false;}}
  function setOptionsOpen(p,open){try{if(phases.includes(p))root.sessionStorage?.setItem('br-phase-options-'+p,open?'1':'0');}catch{}}
  function renderCard(workout,p,category,limits=[],showNote=false,canUseActivity,concrete=null){
    if(!phases.includes(p))return '';
    const r=records(workout),warning=safety(workout),active=workout.interval||workout.outdoorRun,t=timerView(workout),planned=scheduledTargets(workout);
    const row=r[p],suggestion=plan(p,category,workout,limits,canUseActivity),allowed=canChange(workout,p);
    const done=!!row||(!allowed&&p==='warmup');
    const minutes=planned?.[p]?` · ${planned[p]} min`:'';
    const note=p==='warmup'&&!warning&&!authoredWarmup(workout)?warmupNote(workout.warmupNote,!showNote):'';
    const body=phaseBlock(workout,p,category,limits,canUseActivity,r,active,t,planned,warning,true,concrete).replace(`<b>${labels[p]}</b>`,'');
    // One line until it is opened. A safety warning or a running timer is never folded away; a plan's own written warm-up,
    // and whatever Guided Coach is talking about, starts open.
    const fold=concrete?.fold?.((!!warning&&p==='warmup')||t?.phase===p,!row&&allowed&&(!!concrete.guided||(p==='warmup'&&!!authoredWarmup(workout))));
    const head=`<h3>${labels[p]}</h3><span class="small mute">${row?'Done':allowed?'Optional'+minutes:p==='cooldown'?'After your last set':''}</span>`;
    return `<section class="card stack phase-card phase-${p}${done?' phase-done':''}" aria-label="${labels[p]}" data-phase-card="${p}">
      ${fold===undefined?`<div class="row between">${head}</div>`:`<details class="phase-fold" ${fold}><summary>${head}</summary><div class="stack">`}
      ${warning&&p==='warmup'?`<p role="alert">${esc(warning)}</p>`:note}${body}${!row&&!allowed&&p==='cooldown'&&!warning?(trackedPhaseItems(workout,p,suggestion,concrete)?concrete.html:`<ol class="phase-steps small mute">${suggestion.steps.map(step=>`<li>${esc(step)}</li>`).join('')}</ol>`):''}
      ${p==='cooldown'?`<details><summary>Guidance sources</summary><ul class="small">${sources.map(s=>`<li><a href="${s.url}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul><p class="small mute">General guidance only; no guarantee of preventing soreness or injury.</p></details>`:''}
  ${fold===undefined?'':'</div></details>'}
    </section>`;
  }
  const api={warmupCardioRow,startWarmupCardioRow,phaseTimerAllowed,renderCard,setOptionsOpen,plan,phaseRoutine,scheduledRoutines,exercisePhaseRoutine,scheduledExercisePhaseRoutines,exercisePhaseRoutineFields,canEditExercisePhaseRoutine,exercisePhaseRoutineEdit,exercisePhaseRoutineView,routineText,readRoutine,routineFields,phaseActivity,scheduledActivities,nameGeneratedPhases,readActivities,activityFields,stepSequence,phaseStepOrder,scheduledSequence,phaseSequenceFields,activityLabel,barbellRamp,changeFields,coachStatus,savedWarmupStatus:(workout,category,limits)=>coachStatus(workout,"warmup","saved",category,limits),nextGuidedCue,records,canChange,change,summary,historySummary,plannedPhaseOrder,listedWarmup,scheduledWarmup,authoredWarmup,targetFields,scheduledTargets,phaseBudgetSeconds,readTargets,targetSummary,render,renderPlannedDay,hasWork,timer,timerView,timerChange,timerText,timerReached,phaseStepTimerTarget,exercisePhaseStepTimerTarget,startPhaseStepTimer,phaseStepTimerView,changePhaseStepTimer,phaseStepTimerReached};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWWorkoutPhases=api;
})(typeof window==='undefined'?globalThis:window);
