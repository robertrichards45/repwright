/* Review future changes without mutating the saved plan or workout history. */
(function(root){
  const DAY=86400000;
  const ADAPT_LABEL="Coach: adapt future workouts";
  const keyOf=item=>String(item?.exId||item?.ex||"").trim().toLowerCase();
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const recovery=block=>/\b(?:deload|taper|recovery)\b/i.test(block.name||"");

  function schedule(program){
    if(!Number.isInteger(program?.weeksTotal)||program.weeksTotal<1||program.weeksTotal>520||!Array.isArray(program.blocks))
      throw Error("This plan's weeks could not be verified.");
    const weeks=new Map();
    for(const block of program.blocks){
      if(!Array.isArray(block?.weeks)||!Array.isArray(block.days)||
          block.days.some(day=>!Number.isInteger(day?.dow)||day.dow<0||day.dow>6||!Array.isArray(day.items))||
          new Set(block.days.map(day=>day.dow)).size!==block.days.length)
        throw Error("This plan has an unreadable workout schedule.");
      for(const week of block.weeks){
        if(!Number.isInteger(week)||week<1||week>program.weeksTotal||weeks.has(week))
          throw Error("This plan has overlapping or invalid weeks.");
        weeks.set(week,block);
      }
    }
    return [...weeks].sort(([a],[b])=>a-b);
  }
  function compile(program, edit){
    const result=[];
    for(const [week,block] of schedule(program)){
      const {weeks,...fields}=block;
      const next={...fields,days:block.days.map(day=>edit(week,day,block))};
      const previous=result.at(-1);
      if(previous?.template===block&&previous.weeks.at(-1)===week-1&&same(previous.value,next))
        previous.weeks.push(week);
      else result.push({template:block,weeks:[week],value:next});
    }
    return result.map(({weeks,value})=>({...value,weeks}));
  }

  // Locks identify duplicate movements by their ordinal. Keep earlier matching
  // rows and locked pairing partners so an unchanged lock remains addressable.
  function protectedRows(program,week,day,isLocked){
    const indexes=new Set(), keys=new Set(), groups=new Set();
    for(let i=day.items.length-1;i>=0;i--){
      const item=day.items[i];
      if(isLocked(program,week,day.dow,i)||keys.has(keyOf(item))){
        indexes.add(i);keys.add(keyOf(item));
        if(item.group)groups.add(item.group);
      }
    }
    day.items.forEach((item,i)=>{if(item.group&&groups.has(item.group))indexes.add(i);});
    return indexes;
  }

  function rebuild(program,candidate,{eligible,isLocked,fits,duration,limit,withinLimit,ordinary,intervalsAllowed}){
    const design=new Map(schedule(candidate));
    const details=[];
    const warnings=[];
    let held=0, lockedDays=0, lockedRows=0;
    const blocks=compile(program,(week,day,block)=>{
      if(!eligible(week,day.dow)){held++;return day;}
      if(isLocked(program,week,day.dow)){
        lockedDays++;
        if(!fits(day)||duration(day)>limit)warnings.push({week,dow:day.dow,name:day.name});
        return day;
      }
      if(recovery(block)){held++;return day;}
      const designWeek=Math.min(candidate.weeksTotal,Math.max(1,Math.ceil(week*candidate.weeksTotal/program.weeksTotal)));
      const template=design.get(designWeek)?.days.find(row=>row.dow===day.dow);
      if(!template?.items.length)throw Error(`Week ${week} has a workout on a day missing from the new design. Include every existing workout day.`);
      const protectedIndexes=protectedRows(program,week,day,isLocked);
      lockedRows+=protectedIndexes.size;
      const protectedKeys=new Set([...protectedIndexes].map(i=>keyOf(day.items[i])));
      const additions=template.items.filter(item=>!protectedKeys.has(keyOf(item)));
      const items=[];
      for(let i=0;i<day.items.length;i++){
        if(protectedIndexes.has(i))items.push(day.items[i]);
        else if(additions.length)items.push(additions.shift());
      }
      items.push(...additions);
      const preserved=new Set([...protectedIndexes].map(i=>day.items[i]));
      const next={...day,items:items.slice()};
      if(!protectedIndexes.size)next.name=template.name;
      // Preserve the scheduled phase timing and working slots. Trim new work
      // from the end when it cannot fit around protected exercise rows.
      if(candidate.phaseTargets)next.phaseTargets=candidate.phaseTargets;
      for(const [index,draft] of items.entries()){
        if(preserved.has(draft)||!draft.exId||items.filter(row=>row.exId===draft.exId).length!==1)continue;
        const previous=day.items.filter(row=>row.exId===draft.exId);
        if(previous.length!==1)continue;
        const carried=carryTarget(previous[0],draft,{withinLimit,ordinary,intervalsAllowed});
        next.items[index]=carried;
        if(draft.kind==="cardio"&&cardioWorkSeconds(carried)>cardioWorkSeconds(draft)&&duration(next)>limit)next.items[index]=draft;
      }
      while(duration(next)>limit){
        const index=next.items.findLastIndex(item=>!preserved.has(item));
        if(index<0)throw Error(`Protected work in ${day.name} (Week ${week}) exceeds the selected time. Increase the time or review its locks.`);
        next.items.splice(index,1);
      }
      if(!next.items.length)throw Error(`The new design leaves ${day.name} (Week ${week}) empty. Choose more time or different equipment.`);
      if(!fits(next))throw Error(`${day.name} (Week ${week}) includes a movement outside the saved gear or restrictions. Review the draft and locks.`);
      const carriedTargets=next.items.filter(row=>!preserved.has(row)&&!items.includes(row)).length;
      if(!same(day,next))details.push({week,dow:day.dow,oldDay:day,newDay:next,protectedItems:preserved.size,carriedTargets});
      return next;
    });
    return {blocks,details,held,lockedDays,lockedRows,warnings};
  }

  const range=item=>/^\s*(\d{1,2})\s*[-–]\s*(\d{1,2})\s*$/.exec(String(item?.reps||""));
  const explicitLoad=item=>/^(\d{1,4}(?:\.\d{1,2})?)\s*(lb|kg)(?:\s+(each|total))?$/.exec(String(item.load||"").trim());
  const sameTarget=(target,item)=>!!range(target)&&!!range(item)&&
    range(target)[1]===range(item)[1]&&range(target)[2]===range(item)[2]&&Number(target.sets)===Number(item.sets);
  // Keep targets only for the same exercise and prescription on that
  // occurrence. Other authored fields such as rest follow the new design.
  function carryTarget(previous,draft,{withinLimit,ordinary,intervalsAllowed=true}){
    if(previous.group||draft.group||draft.setTargets||Number(previous.sets)!==Number(draft.sets))return draft;
    if(previous.kind==="cardio"||draft.kind==="cardio"){
      if(previous.kind!=="cardio"||draft.kind!=="cardio"||previous.load!==draft.load)return draft;
      const priorInterval=intervalTarget(previous), newInterval=intervalTarget(draft);
      if(priorInterval||newInterval){
        return intervalsAllowed&&priorInterval&&newInterval&&previous.rest===draft.rest&&previous.studioIntervalBase===newInterval&&
          priorInterval>newInterval?{...draft,reps:previous.reps,studioIntervalBase:newInterval}:draft;
      }
      const baseline=previous.studioCardioBase, minutes=steadyMinutes(previous);
      if(draft.sets!==1||previous.rest||draft.rest||!Number.isInteger(baseline)||baseline<5||baseline>45||
         !Number.isInteger(minutes)||minutes<1||minutes>45||steadyMinutes(draft)!==baseline)return draft;
      return {...draft,reps:previous.reps,studioCardioBase:baseline};
    }
    const load=explicitLoad(previous), targets=previous.setTargets;
    const sameLoad=(draft.load||"")===(previous.studioBaseline||"")||draft.load===previous.load;
    if(previous.studioLoad!==true||!load||!sameTarget(previous,draft)||!sameLoad||!ordinary?.(draft)||
       targets?.version!==1||targets.base?.exId!==previous.exId||targets.base?.reps!==previous.reps||
       targets.base?.load!==previous.load||!Array.isArray(targets.rows)||targets.rows.length!==previous.sets)return draft;
    const weight=Number(load[1]), unit=load[2], basis=load[3]||"";
    const [,lower,upper]=range(draft).map(Number);
    const rep=targets.rows[0]?.r;
    if(!weight||!withinLimit?.(draft,{weight,unit},basis)||
       (rep!==""&&(!/^\d{1,2}$/.test(rep)||Number(rep)<lower||Number(rep)>upper))||
       targets.rows.some(row=>row?.t!=="n"||Number(row.w)!==weight||row.u!==unit||row.r!==rep))return draft;
    return {...draft,load:previous.load,studioLoad:true,studioBaseline:previous.studioBaseline||"",
      setTargets:{...targets,base:{...targets.base,reps:draft.reps}}};
  }
  function strengthTarget(item,weight,unit,basis,reps=""){
    const load=loadText({weight,unit},basis);
    return {...item,load,studioLoad:true,studioBaseline:item.studioLoad?item.studioBaseline||"":item.load||"",
      setTargets:{version:1,base:{exId:item.exId,reps:item.reps,load},
        rows:Array.from({length:item.sets},()=>({t:"n",w:String(weight),u:unit,r:reps}))}};
  }
  const loadText=({weight,unit},basis)=>`${weight} ${unit}${basis?" "+basis:""}`;
  const pain=feedback=>feedback?.effort==="pain"||feedback?.pain===true;
  function recentPair(sessions,programId,exerciseId,now){
    const log=sessions.filter(row=>row?.programId===programId&&!row.completionOnly&&Number.isFinite(row.start)&&row.start<=now&&
      row.start>=now-28*DAY&&row.exercises?.some(ex=>ex?.exId===exerciseId)).sort((a,b)=>b.start-a.start).slice(0,2);
    if(log.length!==2||!log[0].id||!log[1].id||log[0].id===log[1].id||now-log[0].start>7*DAY||
      new Date(log[0].start).toDateString()===new Date(log[1].start).toDateString())return null;
    return log.map(row=>{
      const matches=row.exercises.filter(ex=>ex?.exId===exerciseId);
      const gear=Array.isArray(row.equipmentToday?.available)?[...new Set(row.equipmentToday.available)].sort():null;
      return {row,exercise:matches.length===1?matches[0]:null,
        setup:JSON.stringify([row.equipmentToday?.gym?.id||row.gymProfileId||null,gear])};
    });
  }
  function measuredPair(sessions,program,item,basis,now){
    const log=recentPair(sessions,program.id,item.exId,now);
    if(!log)return null;
    const rows=log.map(({row,exercise,setup})=>{
      const sets=exercise?.sets;
      if(!exercise||exercise.kind!=="strength"||exercise.skipped||exercise.assisted||exercise.timed||!sameTarget(exercise.target,item)||
        (exercise.loadBasis||"")!==basis||pain(exercise.feedback)||exercise.feedback?.stoppedEarly||
        !Array.isArray(sets)||sets.some(set=>!set||pain(set.feedback)||set.feedback?.stoppedEarly))return null;
      const work=sets.filter(set=>set.t==="n"||set.t==="a");
      if(work.length!==Number(item.sets)||work.some(set=>set.t!=="n"||!set.done||set.side||!Number.isInteger(Number(set.r))||Number(set.r)<1||Number(set.r)>100))return null;
      const weight=Number(work[0]?.w),unit=work[0]?.u;
      if(!Number.isFinite(weight)||weight<=0||!["lb","kg"].includes(unit)||
        work.some(set=>Number(set.w)!==weight||set.u!==unit))return null;
      return {weight,unit,setup,week:row.wk,dow:row.dow,targetLoad:exercise.target.load,
        lowestReps:Math.min(...work.map(set=>Number(set.r))),
        comfortable:work.every(set=>Number(set.rpe)>=1&&Number(set.rpe)<=7),
        // Overall effort can support a same-load rep preview only. A more
        // specific set report must not contradict the exercise-level rating.
        comfortableOverall:["easy","right"].includes(exercise.feedback?.effort)&&work.every(set=>
          (!set.feedback?.effort||["easy","right"].includes(set.feedback.effort))&&
          (set.rpe==null||String(set.rpe).trim()===""||(Number(set.rpe)>=1&&Number(set.rpe)<=7))&&
          (set.rir==null||String(set.rir).trim()===""||(Number.isInteger(Number(set.rir))&&Number(set.rir)>=3))),
        hard:exercise.feedback?.effort==="hard"||work.some(set=>set.feedback?.effort==="hard"||Number(set.rpe)>=9)||
          (row.readiness?.applied&&row.readiness.level!=="keep"),date:row.start};
    });
    return rows.every(Boolean)&&rows[0].setup===rows[1].setup&&rows[0].weight===rows[1].weight&&rows[0].unit===rows[1].unit?rows:null;
  }
  // A planned load that was left at its original baseline can progress after
  // the athlete logs the previous Studio target on two scheduled occurrences.
  function followsAppliedLoad(weeks,readings,item,basis){
    return readings.every(reading=>{
      const day=weeks.get(reading.week)?.days.find(row=>row.dow===reading.dow);
      const matching=day?.items.filter(row=>row.exId===item.exId);
      const target=matching?.length===1?matching[0]:null;
      const measured=explicitLoad({load:reading.targetLoad});
      return target?.studioLoad&&target.studioBaseline===item.load&&target.load===reading.targetLoad&&
        target.setTargets?.base?.load===target.load&&sameTarget(target,item)&&!!measured&&
        Number(measured[1])===reading.weight&&measured[2]===reading.unit&&(measured[3]||"")===basis;
    });
  }
  const steadyMinutes=item=>Number(/^([1-9]\d?) min$/.exec(String(item?.reps||"").trim())?.[1]);
  // Only repeatable brisk prescriptions use this rule. A completed timer
  // and explicit effort are required. Saved heart rate alone grants nothing.
  function intervalTarget(item){
    const seconds=Number(/^([1-9]\d) s brisk$/.exec(String(item?.reps||""))?.[1]);
    return seconds>=20&&seconds<=45&&Number.isInteger(item.rest)&&item.rest>=seconds&&item.rest<=180&&
      Number.isInteger(item.sets)&&item.sets>=3&&item.sets<=10?seconds:null;
  }
  const cardioWorkSeconds=item=>intervalTarget(item)||steadyMinutes(item)*60;
  function intervalChange(program,weeks,sessions,item,used,cutoff,now,verifiedIntervals){
    const baseline=intervalTarget(item);
    if(!baseline||!verifiedIntervals||used>=2||item.setTargets||item.load!=="Brisk effort you can repeat")return null;
    const log=recentPair(sessions,program.id,item.exId,now);
    if(!log||log[0].row.start<=cutoff||log[0].setup!==log[1].setup)return null;
    const work=intervalTarget(log[0].exercise?.target);
    if(!work||work<baseline||work+2>45||item.rest<work+2)return null;
    const comparable=log.every(({row,exercise})=>{
      const target=exercise?.target;
      if(exercise?.kind!=="cardio"||exercise.skipped||target?.rest!==item.rest||target?.sets!==item.sets||
         intervalTarget(target)!==work||target.load!==item.load||
         pain(exercise.feedback)||exercise.feedback?.stoppedEarly||exercise.feedback?.effort==="hard"||
         (row.readiness?.applied&&row.readiness.level!=="keep"))return false;
      const sets=verifiedIntervals(row,exercise);
      if(!sets||sets.length!==item.sets||sets.some(set=>set?.interval?.work!==work||set.interval.recovery!==item.rest||
         pain(set.feedback)||set.feedback?.stoppedEarly||set.feedback?.effort==="hard"))return false;
      if(!["easy","right"].includes(exercise.feedback?.effort)&&!sets.every(set=>["easy","right"].includes(set.feedback?.effort)))return false;
      if(work===baseline)return true;
      const sameItems=weeks.get(row.wk)?.days.find(day=>day.dow===row.dow)?.items.filter(entry=>entry.exId===item.exId);
      const prior=sameItems?.length===1?sameItems[0]:null;
      return prior?.studioIntervalBase===baseline&&intervalTarget(prior)===work&&prior.rest===item.rest&&
        prior.sets===item.sets&&prior.load===item.load;
    });
    if(!comparable)return null;
    const next=work+2, label=seconds=>`${seconds} sec work · ${item.rest} sec recovery`;
    return {item:{...item,reps:`${next} s brisk`,studioIntervalBase:item.studioIntervalBase||baseline},
      before:label(work),after:label(next),dates:log.map(({row})=>row.start),
      reason:"You completed two matching interval workouts at a comfortable effort. Try two more seconds per round with the same pace and recovery."};
  }
  function cardioChange(program,weeks,sessions,item,used,cutoff,now){
    const baseline=steadyMinutes(item);
    if(item.sets!==1||Number(item.rest)>0||item.setTargets||!Number.isInteger(baseline)||baseline<5||baseline>45||
       !/\b(?:easy|steady|conversational|moderate|comfortable)\b/i.test(item.load||"")||
       /\b(?:hard|vigorous|threshold|race)\b/i.test(item.load||""))return null;
    const log=recentPair(sessions,program.id,item.exId,now);
    if(!log||log[0].row.start<=cutoff||log[0].setup!==log[1].setup)return null;
    const minutes=steadyMinutes(log[0].exercise?.target);
    if(!Number.isInteger(minutes)||minutes<baseline||minutes>45)return null;
    if(minutes!==baseline&&!log.every(({row,exercise})=>{
      const match=weeks.get(row.wk)?.days.find(day=>day.dow===row.dow)?.items.filter(target=>target.exId===item.exId);
      const scheduled=match?.length===1?match[0]:null;
      return scheduled?.studioCardioBase===baseline&&steadyMinutes(scheduled)===minutes&&
        scheduled.load===item.load&&exercise?.target?.load===scheduled.load;
    }))return null;
    const efforts=log.map(({row,exercise})=>{
      const set=exercise?.sets?.length===1?exercise.sets[0]:null;
      if(exercise?.kind!=="cardio"||exercise.skipped||pain(exercise.feedback)||pain(set?.feedback)||exercise.intervalLog?.length||set?.interval||Number(exercise.target?.rest)>0||
        steadyMinutes(exercise.target)!==minutes||!set?.done||set.t!=="n"||
        !Number.isFinite(Number(set.min))||Number(set.min)<minutes*.75||Number(set.min)>minutes+5)return null;
      const ratings=[exercise.feedback?.effort,set.feedback?.effort];
      if(ratings.includes("hard")||exercise.feedback?.stoppedEarly||set.feedback?.stoppedEarly||
        (row.readiness?.applied&&row.readiness.level!=="keep"))return "hard";
      return Number(set.min)>=minutes&&ratings.some(rating=>["easy","right"].includes(rating))?"comfortable":null;
    });
    const step=Math.min(2,Math.max(1,Math.floor(minutes/10)));
    const recovery=!used&&efforts.every(effort=>effort==="hard");
    const progress=used<2&&minutes>=10&&minutes+step<=45&&efforts.every(effort=>effort==="comfortable");
    if(!recovery&&!progress)return null;
    const next=minutes+(recovery?-step:step);
    return {item:{...item,reps:`${next} min`,studioCardioBase:item.studioCardioBase||baseline},before:`${minutes} min`,after:`${next} min`,
      dates:log.map(({row})=>row.start),reason:recovery?
        "Two comparable steady workouts were hard or needed reduced work. Try a slightly shorter session.":
        "Two comparable steady workouts reached the planned time at a comfortable effort. Keep the intensity the same."};
  }
  function adapt(program,sessions,options){
    const {eligible,isLocked,fits,ordinary,basisFor,evidence,concern,propose,withinLimit,atEquipmentCeiling,verifiedIntervals,duration,timeLimit,now}=options;
    const cutoff=(program.revisions||[]).find(rev=>rev.label===ADAPT_LABEL)?.at||0;
    const weeks=new Map(schedule(program));
    const adjustments=new Map(), details=[];
    const blocks=compile(program,(week,day,block)=>{
      if(!eligible(week,day.dow)||isLocked(program,week,day.dow)||recovery(block)||!fits(day))return day;
      const held=protectedRows(program,week,day,isLocked);
      let cardioEdited=false;
      const items=day.items.map((item,index)=>{
        if(held.has(index)||item.group||!item.exId||day.items.filter(row=>row.exId===item.exId).length!==1||details.length>=12||
          concern(item.exId))return item;
        const used=adjustments.get(item.exId)||0;
        if(item.kind==="cardio"){
          if(cardioEdited)return item;
          const change=intervalTarget(item)?intervalChange(program,weeks,sessions,item,used,cutoff,now,verifiedIntervals):
            cardioChange(program,weeks,sessions,item,used,cutoff,now);
          if(!change||duration({...day,items:day.items.map((row,i)=>i===index?change.item:row)})>timeLimit)return item;
          const {item:next,...detail}=change;
          cardioEdited=true;
          adjustments.set(item.exId,used+1);
          details.push({week,dow:day.dow,name:day.name,exercise:item.ex,...detail});
          return next;
        }
        if(!ordinary(item)||!range(item)||!Number.isInteger(item.sets)||item.sets<2||item.sets>6||
          (item.setTargets&&!item.studioLoad))return item;
        const basis=basisFor(item), readings=measuredPair(sessions,program,item,basis,now);
        if(!readings||readings[0].date<=cutoff)return item;
        const [last,previous]=readings, load=explicitLoad(item);
        if(load&&(load[2]!==last.unit||(load[3]||"")!==basis||
          (Number(load[1])!==last.weight&&(Number(load[1])>last.weight||!followsAppliedLoad(weeks,readings,item,basis)))))return item;
        let next, reason, before, after;
        if(last.hard&&previous.hard&&!used&&!item.setTargets){
          next={...item,sets:item.sets-1};
          before=`${item.sets} sets`;after=`${next.sets} sets`;
          reason="Two comparable sessions were hard or needed reduced work. Try one fewer set in the next matching workout.";
        }else if(!last.hard&&!previous.hard&&used<2){
          const [,lower,upper]=range(item).map(Number);
          const floor=Math.min(last.lowestReps,previous.lowestReps);
          const currentRep=Number(item.setTargets?.rows?.[0]?.r)||lower;
          if(((last.comfortable&&previous.comfortable)||(last.comfortableOverall&&previous.comfortableOverall))&&
             floor>=Math.max(lower,currentRep)&&floor<upper&&
             withinLimit(item,last,basis)&&atEquipmentCeiling?.(item,last,basis)){
            next=strengthTarget(item,last.weight,last.unit,basis,String(floor+1));
            before=`${currentRep} reps per set`;after=`${floor+1} reps per set`;
            reason=`Two comparable sessions supported an extra rep at your saved equipment limit of ${loadText(last,basis)}.`;
          }else if(evidence(sessions,item.exId,item,program.id,now)){
            const target=propose(last,item);
            if(!target||target.weight<=last.weight||target.unit!==last.unit||!withinLimit(item,target,basis))return item;
            next=strengthTarget(item,target.weight,target.unit,basis);
            before=loadText(last,basis);after=next.load;
            reason="Two comparable sessions reached the top of the rep range at RPE 7 or lower.";
          }
        }
        if(!next)return item;
        adjustments.set(item.exId,used+1);
        details.push({week,dow:day.dow,name:day.name,exercise:item.ex,before,after,reason,dates:readings.map(row=>row.date)});
        return next;
      });
      return items.some((item,i)=>item!==day.items[i])?{...day,items}:day;
    });
    return {blocks,details};
  }

  // These requests only navigate to a review. The complete sentence must
  // match so a scoped edit or an extra instruction goes to the normal Coach.
  const planSubject="(?:(?:my|the|this) )?(?:(?:training|workout|exercise) )?(?:plan|program|routine)";
  const rebuildSubject=`(?:(?:the rest of )?${planSubject}|(?:(?:my|the|this) )?(?:entire|whole|full|remaining|upcoming) (?:(?:training|workout|exercise) )?(?:plan|program|routine)|(?:all )?(?:(?:my|the) )?(?:remaining|upcoming|future) workouts)`;
  const lockedRows="(?:days|workouts|exercises|lifts|sessions|movements)";
  const keepLocks=`(?:without (?:changing|touching|moving)|(?:(?:and|while|but) )?(?:keep(?:ing)?|preserv(?:e|ing)|leav(?:e|ing))) (?:all )?(?:(?:my|the|any) )?locked ${lockedRows}(?: and (?:locked )?${lockedRows})?(?: (?:as they are|unchanged|untouched))?`;
  const rebuildRequest=new RegExp(`^(?:rebuild|regenerate|redesign|redo|rewrite|overhaul) ${rebuildSubject}(?: ${keepLocks})?$`);
  const findings="(?:(?:my|the) )?(?:workouts|recent workouts|last (?:few|two|three) workouts|(?:workout |training )?logs|(?:workout|training) history|past sessions|progress|performance|recorded performance|recovery|how (?:i've|i have) been training|how i'm recovering)";
  const adaptVerb="(?:adapt|adjust|update|review|fine[- ]tune|reassess)";
  const adaptTail=`(?: (?:over time|as i improve|(?:based on|using|from) ${findings}))?`;
  // "Review my plan" on its own is a whole-plan review that Coach does (exercises, equipment against their own gym);
  // review/reassess open Plan studio only when they're about recent training (owner, 2026-12-29).
  const adaptOnly="(?:adapt|adjust|update|fine[- ]tune)";
  const adaptTailRequired=`(?: (?:over time|as i improve|(?:based on|using|from) ${findings}))`;
  const adaptRequest=new RegExp(`^(?:${adaptOnly} ${planSubject}${adaptTail}|(?:review|reassess) ${planSubject}${adaptTailRequired})$`);
  const evidenceRequest=new RegExp(`^(?:use|check|review|look at|take a look at) ${findings} (?:to|and) (?:${adaptVerb} ${planSubject}${adaptTail}|(?:suggest|recommend) (?:changes|updates) (?:for|to) ${planSubject})$`);
  function intent(text){
    if(typeof text!=="string"||text.length>240)return null;
    const q=text.normalize("NFKC").toLowerCase().replace(/[’‘]/g,"'").replace(/[\s,]+/g," ").trim()
      .replace(/^(?:(?:hey|ok|okay) )?coach /,"").replace(/[?.!]+$/,"")
      .replace(/^(?:(?:(?:can|could|would|will) (?:you|we)|i(?:'d| would) like (?:you )?to|i want (?:you )?to|let's) )?(?:please )?/,"")
      .replace(/ please$/,"");
    if(rebuildRequest.test(q))return "rebuild";
    if(adaptRequest.test(q)||evidenceRequest.test(q))return "adapt";
    return null;
  }
  function hasReviewEvidence(program,sessions,now){
    if(!program)return false;
    const cutoff=(program.revisions||[]).find(rev=>rev.label===ADAPT_LABEL)?.at||0;
    const moves=new Map();
    for(const session of sessions){
      if(session?.programId!==program.id||session.completionOnly||!Number.isFinite(session.start)||
         session.start>now||session.start<now-28*DAY)continue;
      const date=new Date(session.start).toDateString();
      for(const movement of session.exercises||[]){
        if(!movement?.exId||movement.skipped||!movement.sets?.some(row=>row?.done&&row.t==="n"&&
          (movement.kind==="strength"&&Number(row.r)>0||movement.kind==="cardio"&&Number(row.min)>0)))continue;
        const previous=moves.get(movement.exId);
        if(previous&&previous.date!==date&&Math.max(previous.start,session.start)>Math.max(cutoff,now-7*DAY))return true;
        if(!previous||session.start>previous.start)moves.set(movement.exId,{date,start:session.start});
      }
    }
    return false;
  }
  const api={ADAPT_LABEL,rebuild,adapt,intent,schedule,hasReviewEvidence};
  if(typeof module==="object"&&module.exports)module.exports=api;
  else root.RWProgramStudio=api;
})(typeof window==="undefined"?globalThis:window);
