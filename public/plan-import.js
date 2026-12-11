/* Local prescription import. No historical sessions, automatic activation or inference. */
(function(root){
  'use strict';
  const header=['weeks','day','workout','exercise','sets','reps or time','rest seconds','load','notes'];
  const phaseHeader=['warm-up minutes','cool-down minutes'];
  const activityHeader=['warm-up activity','cool-down activity'];
  const sequenceHeader=['warm-up sequence'];
  const routineHeader=['warm-up activity sequence','cool-down activity sequence'];
  const phasesApi=typeof module==='object'&&module.exports?require('./workout-phases.js'):root.RWWorkoutPhases;
  const days=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
  const maxBytes=64000, maxRows=240;
  const fail=(line,why)=>{throw Error(line?'Row '+line+': '+why:why);};
  function columns(line,separator,index){
    const cells=[];let value='',state='start';
    for(let i=0;i<line.length;i++){
      const c=line[i];
      if(state==='quoted'){
        if(c==='"' && line[i+1]==='"'){value+='"';i++;}
        else if(c==='"')state='closed';
        else value+=c;
      }else if(c===separator){cells.push(value.trim());value='';state='start';}
      else if(c==='"'&&state==='start')state='quoted';
      else if(state==='closed'||c==='"')fail(index,'quotes must wrap a complete cell, on one row.');
      else{value+=c;state='plain';}
    }
    if(state==='quoted')fail(index,'a quoted cell is not closed.');
    cells.push(value.trim());return cells;
  }
  const textHeading='BeyondRep training plan';
  const textExample=[
    textHeading,'Weeks 1-2','Monday: Upper','Timers: warm-up 6, cool-down 4',
    '- Barbell bench press | 3 sets | 8-10 reps | rest 90 s | 75 lb | Keep two reps in reserve',
    'Wednesday: Easy cardio','- Incline treadmill walk | 1 set | 20 min | rest 0 s'
  ].join('\n');
  // A conservative spoken-style spelling of a single prescribed exercise, with no inference.
  const unitWords='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
  const tensWords='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
  function explicitNumber(input){
    const value=input.toLowerCase();
    if(/^\d{1,4}$/.test(value))return value;
    if(unitWords.includes(value))return String(unitWords.indexOf(value));
    if(value==='one hundred')return '100';
    const [first,second,extra]=value.split(/[- ]/), index=tensWords.indexOf(first);
    if(index<0||extra||second&&(!unitWords.includes(second)||unitWords.indexOf(second)<1||unitWords.indexOf(second)>9))return null;
    return String(20+index*10+(second?unitWords.indexOf(second):0));
  }
  const countPattern=String.raw`(?:\d{1,4}|[a-z]{2,9}(?:[- ][a-z]{2,9})?)`;
  const timeUnits='s|secs?|seconds?|mins?|minutes?';
  const plainPattern=new RegExp(String.raw`^(.{1,120}?):\s*(${countPattern})\s*(?:sets?\s+of|x|×|times)\s*(${countPattern})(?:\s*(?:[-–]|\bto\b)\s*(${countPattern}))?\s+(reps?|${timeUnits})\s*,\s*rest\s+(?:for\s+)?(${countPattern})\s+(${timeUnits})(?:\s*,\s*load\s+([^,]{1,80}))?(?:\s*,\s*notes?\s+(.{1,240}))?$`,'i');
  // "90s", "20min", "10reps" mean "90 s", "20 min", "10 reps". Only digits directly followed by a unit word are split.
  const spaceUnits=value=>value.replace(/(\d)(?=(?:s|secs?|seconds?|mins?|minutes?|reps?)\b)/gi,'$1 ');
  function plainExercise(line){
    const colon=line.indexOf(':'),tail=colon<0?'':line.slice(colon+1),extra=tail.search(/,\s*(?:load|notes?)\s/i);
    const prescription=extra<0?tail:tail.slice(0,extra),trailing=extra<0?'':tail.slice(extra);
    const m=plainPattern.exec(colon<0?line:line.slice(0,colon+1)+spaceUnits(prescription)+trailing);
    if(!m)return null;
    const sets=explicitNumber(m[2]),lo=explicitNumber(m[3]),hi=m[4]?explicitNumber(m[4]):null,rest=explicitNumber(m[6]);
    if(sets===null||lo===null||m[4]&&hi===null||rest===null)return null;
    return [m[1],sets+' sets',lo+(hi!==null?'-'+hi:'')+' '+m[5],'rest '+rest+' '+m[7],m[8]||'',m[9]||''].map(s=>s.trim());
  }
  function textTable(lines,first){
    const csv=[...header,...phaseHeader].join(','),quote=value=>'"'+value.replaceAll('"','""')+'"';
    const rows=[csv],lineNumbers=[first+1],seenDays=new Set();let weeks=null,weekday=null,workout='',dayItems=0,phaseItems=0,timers=null;
    const error=(at,why)=>{throw Error('Line '+at+': '+why);};
    for(let i=first+1;i<lines.length;i++){
      const value=lines[i].trim(), at=i+1;
      if(!value)continue;
      const range=/^Weeks?\s+(\d{1,2}(?:\s*(?:[-–]|to)\s*\d{1,2})?)$/i.exec(value);
      if(range){
        if((weeks&&!phaseItems)||(weekday&&!dayItems))error(at,'add at least one exercise before starting a new week block.');
        weeks=range[1].replace(/\s*to\s*/i,'-');weekday=null;workout='';dayItems=0;phaseItems=0;timers=null;
        continue;
      }
      const day=/^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday):\s*(.+)$/i.exec(value);
      if(day){
        if(!weeks)error(at,'start with a week range, such as Weeks 1-2.');
        if(weekday&&!dayItems)error(at,'add exercises to the workout above before starting another day.');
        const when=day[1].toLowerCase();
        // Equivalent spellings (1, 01, 1-1) are the same scheduled week range.
        const [from,to=from]=weeks.split(/\s*[-–]\s*/).map(Number);
        const key=from+'-'+to+'/'+when;
        if(seenDays.has(key))error(at,'list each weekday once per week block.');
        seenDays.add(key);weekday=when;workout=day[2].trim();dayItems=0;timers=null;
        continue;
      }
      const phase=/^Timers:\s*warm[- ]up\s+(\d{1,2}|-),\s*cool[- ]down\s+(\d{1,2}|-)$/i.exec(value);
      if(phase){
        if(!weekday||dayItems||timers)error(at,'put one optional timer line after the weekday, before exercise rows.');
        timers=[phase[1]==='-'?'':phase[1],phase[2]==='-'?'':phase[2]];
        continue;
      }
      const withDash=/^[-•]\s/.test(value), exerciseLine=withDash?value.slice(1).trim():value;
      const chunks=withDash&&value.includes('|')?exerciseLine.split('|').map((s,n)=>n>=1&&n<=3?spaceUnits(s.trim()):s.trim()):plainExercise(exerciseLine);
      if(!chunks||chunks.length<4||chunks.length>6)error(at,'use a weekday heading like Monday: Strength, or state the exercise, sets, reps or time, and rest explicitly.');
      if(!weekday)error(at,'add a weekday and workout name above this exercise.');
      const [exercise,sets,effort,rest,load='',note='']=chunks;
      const amount=/^(\d{1,2})\s+sets?$/i.exec(sets), seconds=/^rest\s+(\d{1,3})\s+(s|secs?|seconds?|mins?|minutes?)$/i.exec(rest);
      if(!amount||!seconds||!/^\d{1,4}(?:\s*[-–]\s*\d{1,3})?\s+(?:reps?|s|secs?|seconds?|mins?|minutes?)$/i.test(effort))
        error(at,'include explicit sets, reps or time, and rest, e.g. 3 sets | 8-10 reps | rest 90 s.');
      if(rows.length>maxRows)error(at,'the plan can have at most '+maxRows+' exercise rows.');
      rows.push([weeks,weekday,workout,exercise,amount[1],effort.replace(/\s+reps?$/i,''),String(Number(seconds[1])*(/^m/i.test(seconds[2])?60:1)),load,note,...(timers||['',''])].map(quote).join(','));
      lineNumbers.push(at);dayItems++;phaseItems++;
    }
    if(!rows[1]||!dayItems)error(lines.length,'add at least one exercise to the final workout day.');
    return {csv:rows.join('\n'),lineNumbers};
  }
  function parse(raw,resolve){
    if(typeof raw!=='string'||new TextEncoder().encode(raw).length>maxBytes)fail(0,'Paste up to 64 KB of plan text.');
    if(typeof resolve!=='function')fail(0,'The exercise list is unavailable.');
    const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/),first=lines.findIndex(line=>line.trim());
    if(first<0)fail(0,'Paste a plan with the template headings and at least one exercise.');
    if(lines[first].trim().toLowerCase()===textHeading.toLowerCase()){
      const text=textTable(lines,first);
      try{return parse(text.csv,resolve);}
      catch(error){
        const m=/^Row (\d+): (.*)$/.exec(error?.message||'');
        if(m&&text.lineNumbers[+m[1]-1])throw Error('Line '+text.lineNumbers[+m[1]-1]+': '+m[2]);
        throw error;
      }
    }
    const sep=lines[first].includes('\t')?'\t':',';
    const keys=columns(lines[first],sep,first+1);
    const headings=keys.map(key=>key.toLowerCase());
    const sequenced=header.length+phaseHeader.length+activityHeader.length+sequenceHeader.length;
    const hasRoutines=headings.length===sequenced+routineHeader.length;
    const hasSequence=hasRoutines||headings.length===sequenced;
    const hasActivities=hasSequence||headings.length===header.length+phaseHeader.length+activityHeader.length;
    const hasTargets=hasActivities||headings.length===header.length+phaseHeader.length;
    const expected=hasActivities?[...header,...phaseHeader,...activityHeader,...(hasSequence?sequenceHeader:[]),...(hasRoutines?routineHeader:[])]:hasTargets?[...header,...phaseHeader]:header;
    if(headings.length!==expected.length||headings.some((key,i)=>key!==expected[i])){
      fail(first+1,'use the plan template headings. History exports do not belong here.');
    }
    const phases=new Map(), normalized=[], seen=new Set();
    for(let i=first+1;i<lines.length;i++){
      if(!lines[i].trim())continue;
      if(normalized.length>=maxRows)fail(i+1,'a plan can have at most '+maxRows+' rows.');
      const col=columns(lines[i],sep,i+1);
      if(col.length!==expected.length)fail(i+1,'include all '+expected.length+' columns. Leave optional cells blank if not specified.');
      const [range,weekday,name,exercise,setsValue,reps,restValue,load,note,warmup,cooldown,warmupActivity,cooldownActivity,warmupSequence,warmupRoutine,cooldownRoutine]=col, day=days.indexOf(weekday.toLowerCase());
      let targets, activities;
      if(hasTargets){
        if(!phasesApi?.readTargets)fail(i+1,'the phase target editor is unavailable.');
        try{targets=phasesApi.readTargets({warmup,cooldown});}
        catch(error){fail(i+1,error.message);}
      }
      if(hasActivities){
        if(!phasesApi?.readActivities)fail(i+1,'the phase activity editor is unavailable.');
        try{activities=phasesApi.readActivities({warmup:warmupActivity,cooldown:cooldownActivity});}
        catch(error){fail(i+1,error.message);}
      }
      const routines={};
      if(hasRoutines){
        if(!phasesApi?.readRoutine)fail(i+1,'the phase routine editor is unavailable.');
        for(const [p,raw] of [['warmup',warmupRoutine],['cooldown',cooldownRoutine]]){
          if(!raw)continue;
          const rows=raw.split(';').map(part=>{
            const match=/^\s*(\d{1,2}) min (stationary bike|elliptical|rowing machine)\s*$/i.exec(part);
            if(!match)fail(i+1,'use sequences like 4 min rowing machine; 2 min stationary bike.');
            const id=phasesApi.readActivities({warmup:match[2]}).warmup;
            return {id,minutes:match[1]};
          });
          try{routines[p]=phasesApi.readRoutine(p,rows);}catch(error){fail(i+1,error.message);}
        }
      }
      const m=/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/.exec(range);
      const from=m?Number(m[1]):0,to=m?Number(m[2]||m[1]):0;
      if(from<1||to<from||to>12)fail(i+1,'Weeks must be between 1 and 12, for example 1-3.');
      if(day<0)fail(i+1,'use the full weekday name.');
      if(!name||name.length>80||!exercise||exercise.length>120)fail(i+1,'enter a workout and exercise name.');
      if(load.length>80||note.length>240)fail(i+1,'limit Load to 80 characters and Notes to 240 characters.');
      if(!/^\d{1,2}$/.test(setsValue)||Number(setsValue)<1||Number(setsValue)>12)fail(i+1,'Sets must be a whole number from 1 to 12.');
      if(!/^\d{1,3}$/.test(restValue)||Number(restValue)>600)fail(i+1,'enter Rest seconds from 0 to 600.');
      const x=resolve(exercise);
      if(!x||typeof x.id!=='string'||typeof x.name!=='string'||!['strength','cardio'].includes(x.kind))
        fail(i+1,'use the exact name of a supported catalog strength or cardio exercise.');
      const strength=/^(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?$/.exec(reps);
      const timed=/^(\d{1,4})\s*(s|sec|secs|second|seconds|min|mins|minute|minutes)$/i.exec(reps);
      const sets=Number(setsValue),rest=Number(restValue);
      let target;
      if(x.kind==='strength'){
        const lo=Number(strength?.[1]),hi=Number(strength?.[2]||lo);
        if(!strength||lo<1||hi<lo||hi>100)fail(i+1,'enter 1 to 100 reps or a range such as 8-10.');
        target=lo===hi?String(lo):lo+'-'+hi;
      }else{
        const total=timed?Number(timed[1])*(/^m/i.test(timed[2])?60:1):0;
        if(!total||total>3600||((rest===0&&sets!==1)||(total+rest)*sets>7200))fail(i+1,'for cardio use a duration up to 60 minutes and one steady block, or enter rest for intervals.');
        target=total%60===0?(total/60)+' min':total+' s';
      }
      const phaseKey=from+'-'+to,key=phaseKey+'/'+day+'/'+x.id;
      if(seen.has(key))fail(i+1,'this exercise appears twice on the same day. Combine the rows or use the editor for distinct entries.');
      seen.add(key);
      let phase=phases.get(phaseKey);
      if(!phase){phase={from,to,days:new Map()};phases.set(phaseKey,phase);}
      let d=phase.days.get(day);
      if(!d){d={dow:day,name,items:[]};phase.days.set(day,d);}
      if(targets){
        const prior=d.phaseTargets;
        if(prior&&['warmup','cooldown'].some(p=>prior[p]&&targets[p]&&prior[p]!==targets[p])){
          fail(i+1,'each workout day can have only one warm-up and one cool-down target. Leave repeated cells blank or repeat the same value.');
        }
        d.phaseTargets={version:1,warmup:prior?.warmup||targets.warmup,cooldown:prior?.cooldown||targets.cooldown};
      }
      if(activities){
        const prior=d.phaseActivities;
        if(prior&&['warmup','cooldown'].some(p=>prior[p]&&activities[p]&&prior[p]!==activities[p]))
          fail(i+1,'each workout day can have only one opening activity per phase.');
        d.phaseActivities={version:1,warmup:prior?.warmup||activities.warmup,cooldown:prior?.cooldown||activities.cooldown};
      }
      if(routines.warmup||routines.cooldown){
        const prior=d.phaseRoutines;
        if(prior&&['warmup','cooldown'].some(p=>prior[p]&&routines[p]&&JSON.stringify(prior[p])!==JSON.stringify(routines[p])))
          fail(i+1,'each workout day can have only one activity sequence per phase.');
        d.phaseRoutines={version:1,warmup:prior?.warmup||routines.warmup||null,cooldown:prior?.cooldown||routines.cooldown||null};
      }
      if(warmupSequence){
        if(warmupSequence.toLowerCase()!=="cardio first")fail(i+1,'use cardio first or leave Warm-up sequence blank.');
        d.phaseStepOrder={version:1,warmup:["opening","cardio","lift"]};
      }
      if(d.name!==name)fail(i+1,'give every row on this workout day the same workout name.');
      if(d.items.length>=24)fail(i+1,'a workout can have at most 24 exercise rows.');
      const item={ex:x.name,exId:x.id,kind:x.kind,sets,reps:target,rest,load,note};
      d.items.push(item);normalized.push(item);
    }
    if(!normalized.length)fail(0,'Enter at least one exercise row under the headings.');
    for(const p of phases.values())for(const d of p.days.values())
      if(d.phaseStepOrder&&!phasesApi?.scheduledSequence?.(d))fail(0,'A cardio-first warm-up sequence needs both strength and cardio exercises on its day.');
    let next=1;
    const ordered=[...phases.values()].sort((a,b)=>a.from-b.from);
    const blocks=ordered.map(p=>{
      if(p.from!==next)fail(0,'Week ranges must start at 1 and cannot overlap or leave gaps.');
      next=p.to+1;
      return {name:p.from===p.to?'Week '+p.from:'Weeks '+p.from+'–'+p.to,
        weeks:Array.from({length:p.to-p.from+1},(_,i)=>p.from+i),
        days:[...p.days.values()].sort((a,b)=>(a.dow+6)%7-(b.dow+6)%7)};
    });
    return {weeksTotal:next-1,blocks,rowCount:normalized.length};
  }
  async function identity(draft,digest){
    const hash=await digest(JSON.stringify([draft.weeksTotal,draft.blocks]));
    if(typeof hash!=='string'||!/^[0-9a-f]{64}$/.test(hash))fail(0,'Couldn’t verify the imported draft.');
    return 'pasted-plan-'+hash;
  }
  const exampleRows=[
    ['1-2','Monday','Strength','Barbell bench press','3','8-10','90','75 lb','Keep two reps in reserve'],
    ['1-2','Wednesday','Cardio','Incline treadmill walk','1','20 min','0','','Easy pace'],
  ];
  function template(format,includeExamples=false,includeTargets=false){
    const separator=format==='csv'?',':format==='tsv'?'\t':null;
    if(!separator)throw Error('Choose CSV or TSV.');
    const safe=value=>value.includes(separator)||value.includes('"')?'"'+value.replaceAll('"','""')+'"':value;
    const withTargets=includeTargets===true;
    const headings=withTargets?[...header,...phaseHeader]:header;
    const rows=includeExamples!==true?[]:withTargets?exampleRows.map((row,i)=>[...row,i?'':'6',i?'4':'']):exampleRows;
    return [headings,...rows].map(row=>row.map(safe).join(separator)).join('\n')+'\n';
  }
  const example=template('tsv',true);
  // Export only the supported imported plan shape. Never consult records or carry loads/notes.
  function privateShareCsv(program,resolve){
    if(typeof resolve!=="function"||program?.source!=="Imported from pasted plan"||!Array.isArray(program.blocks)||!program.blocks.length)return null;
    const readable=(value,max)=>typeof value==="string"&&value.length>0&&value.length<=max&&
      !/^[=+@-]/.test(value.normalize("NFKC").trim())&&!/[\u0000-\u001f]/.test(value);
    const keysOnly=(obj,keys)=>!!obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).every(k=>keys.includes(k));
    const q=value=>'"'+String(value??"").replaceAll('"','""')+'"';
    const withRoutines=program.blocks.some(b=>Array.isArray(b?.days)&&b.days.some(d=>d?.phaseRoutines));
    const withSequence=withRoutines||program.blocks.some(b=>Array.isArray(b?.days)&&b.days.some(d=>d?.phaseStepOrder));
    const withActivities=withSequence||program.blocks.some(b=>Array.isArray(b?.days)&&b.days.some(d=>d?.phaseActivities));
    const rows=[[...header,...phaseHeader,...(withActivities?activityHeader:[]),...(withSequence?sequenceHeader:[]),...(withRoutines?routineHeader:[])].join(",")];
    for(const b of program.blocks){
      if(!keysOnly(b,["name","weeks","days"])||!Array.isArray(b.weeks)||!b.weeks.length||!Array.isArray(b.days)||!b.days.length)return null;
      if(!b.weeks.every((w,i)=>Number.isInteger(w)&&w===b.weeks[0]+i))return null;
      const range=b.weeks[0]===b.weeks.at(-1)?b.weeks[0]:b.weeks[0]+"-"+b.weeks.at(-1);
      const seenDays=new Set();
      for(const d of b.days){
        if(!keysOnly(d,["dow","name","items","phaseTargets","phaseActivities","phaseStepOrder","phaseRoutines"])||!days[d.dow]||!Number.isInteger(d.dow)||!readable(d.name,80)||!Array.isArray(d.items)||!d.items.length)return null;
        if(seenDays.has(d.dow))return null;seenDays.add(d.dow);
        const phase=d.phaseTargets;
        if(phase&&(!keysOnly(phase,["version","warmup","cooldown"])||phase.version!==1))return null;
        const activity=d.phaseActivities;
        if(activity&&(!keysOnly(activity,["version","warmup","cooldown"])||activity.version!==1||
           !['warmup','cooldown'].every(key=>activity[key]==null||phasesApi?.activityLabel?.(activity[key]))))return null;
        if(d.phaseStepOrder&&(!keysOnly(d.phaseStepOrder,["version","warmup"])||!phasesApi?.scheduledSequence?.(d)))return null;
        const routine=d.phaseRoutines;
        if(routine&&(!keysOnly(routine,["version","warmup","cooldown"])||!phasesApi?.scheduledRoutines?.(d)||
          !["warmup","cooldown"].every(k=>routine[k]==null||
            Array.isArray(routine[k])&&routine[k].every(row=>keysOnly(row,["id","minutes"]))&&phasesApi.phaseRoutine(d,k))))return null;
        for(const item of d.items){
          if(rows.length>maxRows||!keysOnly(item,["ex","exId","kind","sets","reps","rest","load","note","uid"])||
            !readable(item.ex,120)||!readable(item.reps,80)||!Number.isInteger(item.sets)||!Number.isInteger(item.rest))return null;
          const resolved=resolve(item.ex);
          if(!resolved||resolved.id!==item.exId||resolved.kind!==item.kind)return null;
          const weekday=days[d.dow].charAt(0).toUpperCase()+days[d.dow].slice(1);
          rows.push([range,weekday,d.name,item.ex,item.sets,item.reps,item.rest,"","",phase?.warmup??"",phase?.cooldown??"",...(withActivities?[phasesApi?.activityLabel?.(activity?.warmup)||"",phasesApi?.activityLabel?.(activity?.cooldown)||""]:[]),...(withSequence?[d.phaseStepOrder?"cardio first":""]:[]),...(withRoutines?["warmup","cooldown"].map(k=>phasesApi.routineText(phasesApi.phaseRoutine(d,k))):[])].map(q).join(","));
        }
      }
    }
    const csv=rows.join("\n")+"\n";
    try{if(parse(csv,resolve).weeksTotal!==program.weeksTotal)return null;}catch{return null;}
    return csv;
  }
  const api={header,parse,identity,template,example,textExample,privateShareCsv,maxBytes};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWPlanImport=api;
})(typeof window==='undefined'?globalThis:window);
