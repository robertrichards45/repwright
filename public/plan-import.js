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
  function parseWorkbook(sheets, resolve, opts = {}) {
    if (!Array.isArray(sheets) || !sheets.length) fail(0, 'No worksheets found in this workbook.');
    if (typeof resolve !== 'function') fail(0, 'The exercise list is unavailable.');

    const colAliases = {
      weeks: /^(?:weeks?|wks?|week\s*#|week\s*range)$/i,
      day: /^(?:day|weekday|day\s*of\s*week|session\s*day)$/i,
      workout: /^(?:workout|session|split|focus|day\s*name|workout\s*name|title|training\s*day)$/i,
      exercise: /^(?:exercise|movement|lift|activity|exercise\s*name|movement\s*name)$/i,
      sets: /^(?:sets?|working\s*sets?|num\s*sets?)$/i,
      reps: /^(?:reps?|reps?\s*or\s*time|rep\s*range|duration|time|targets?|prescribed\s*reps?)$/i,
      rest: /^(?:rest|rest\s*seconds?|rest\s*\(?s(?:ec|ecs|econds?)?\)?|rest\s*time|recovery)$/i,
      load: /^(?:load|weights?|intensity|rpe|%\s*1rm|target\s*load|kg|lb|lbs)$/i,
      notes: /^(?:notes?|tempo|cues?|comments?|progression|coaching\s*cues?)$/i,
      superset: /^(?:superset|group|circuit|pair)$/i,
      warmup: /^(?:warm[- ]?up(?:\s*min(?:ute)?s?)?)$/i,
      cooldown: /^(?:cool[- ]?down(?:\s*min(?:ute)?s?)?)$/i,
    };

    const shortDays = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
    const parseDow = raw => {
      const s = String(raw || '').trim().toLowerCase();
      if (!s) return null;
      const fullIdx = days.indexOf(s);
      if (fullIdx >= 0) return fullIdx;
      for (const [k, v] of Object.entries(shortDays)) {
        if (s === k || s.startsWith(k + ' ') || s.startsWith(k + ':') || s.startsWith(k + '-')) return v;
      }
      const dm = /^day\s*([1-7])\b/i.exec(s);
      if (dm) return Number(dm[1]) % 7; // Day 1 -> Monday (1), Day 7 -> Sunday (0)
      return null;
    };

    const parseWeekNums = (raw, fallbackWeeks) => {
      const s = String(raw || '').trim();
      if (!s) return fallbackWeeks;
      const range = /(\d{1,2})\s*(?:[-–]|to)\s*(\d{1,2})/i.exec(s);
      if (range) {
        const a = Number(range[1]), b = Number(range[2]);
        if (a >= 1 && b >= a && b <= 52) return Array.from({ length: b - a + 1 }, (_, i) => a + i);
      }
      const single = /(?:week|wk|w)\s*#?\s*(\d{1,2})\b/i.exec(s) || /^(\d{1,2})$/.exec(s);
      if (single) {
        const w = Number(single[1]);
        if (w >= 1 && w <= 52) return [w];
      }
      return fallbackWeeks;
    };

    const resolveFlexible = name => {
      const clean = String(name || '').replace(/^[•*-]\s*/, '').trim();
      if (!clean) return null;
      const direct = resolve(clean);
      if (direct) return { ...direct, matchedExact: true };
      const stripped = clean.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
      if (stripped && stripped !== clean) {
        const alt = resolve(stripped);
        if (alt) return { ...alt, matchedExact: false };
      }
      return null;
    };

    const weekMap = new Map(); // weekNum -> { nameHint, deload, days: Map(dow -> dayObj) }
    const warnings = [];
    const ambiguities = [];
    const unmappedExercises = [];
    let sheetsProcessed = 0;
    let totalRows = 0;
    let seqWeek = 1;

    for (const sheet of sheets) {
      const rows = Array.isArray(sheet?.rows) ? sheet.rows : [];
      if (!rows.length) continue;
      const sheetName = String(sheet.name || `Sheet ${sheetsProcessed + 1}`).trim();
      const sheetDeload = /deload/i.test(sheetName);
      let sheetWeeks = parseWeekNums(sheetName, null);

      let headerIdx = -1;
      let colMap = {};
      for (let r = 0; r < Math.min(rows.length, 10); r++) {
        const row = rows[r].map(c => String(c || '').trim());
        const map = {};
        row.forEach((cell, idx) => {
          for (const [key, rx] of Object.entries(colAliases)) {
            if (map[key] == null && rx.test(cell)) map[key] = idx;
          }
        });
        if (map.exercise != null && (map.sets != null || map.reps != null || map.day != null)) {
          headerIdx = r;
          colMap = map;
          break;
        }
      }

      if (headerIdx < 0) {
        warnings.push(`Skipped worksheet "${sheetName}" (no workout table headings detected).`);
        continue;
      }
      sheetsProcessed++;
      if (!sheetWeeks) {
        // If multiple tabs exist and tab has no week number, infer sequential week if no Weeks column exists.
        sheetWeeks = colMap.weeks == null ? [seqWeek++] : [1];
        if (colMap.weeks == null && sheets.length > 1) {
          ambiguities.push(`Worksheet "${sheetName}" did not specify week numbers; assigned to Week ${sheetWeeks[0]}.`);
        }
      } else {
        seqWeek = Math.max(seqWeek, Math.max(...sheetWeeks) + 1);
      }

      let curWeeks = sheetWeeks;
      let curDow = parseDow(sheetName);
      let curWorkout = sheetName;
      let curDeload = sheetDeload;
      const seenPerDay = new Set();

      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r].map(c => String(c || '').trim());
        const nonEmpty = row.filter(Boolean);
        if (!nonEmpty.length) continue;

        // Check for section divider row (e.g. "Monday: Upper" or "Week 2" or "Deload")
        const exCell = row[colMap.exercise] || '';
        const setsCell = colMap.sets != null ? row[colMap.sets] || '' : '';
        const repsCell = colMap.reps != null ? row[colMap.reps] || '' : '';
        if (nonEmpty.length <= 2 && !setsCell && !repsCell) {
          const banner = nonEmpty.join(' ');
          const wBanner = parseWeekNums(banner, null);
          if (wBanner) curWeeks = wBanner;
          if (/deload/i.test(banner)) curDeload = true;
          const dBanner = parseDow(banner);
          if (dBanner != null) {
            curDow = dBanner;
            const afterColon = banner.split(/[:\-–]/).slice(1).join(':').trim();
            if (afterColon) curWorkout = afterColon.slice(0, 80);
            continue;
          }
          if (wBanner) continue;
        }

        if (!exCell) continue;
        if (colMap.weeks != null && row[colMap.weeks]) {
          curWeeks = parseWeekNums(row[colMap.weeks], curWeeks);
        }
        if (colMap.day != null && row[colMap.day]) {
          const parsedDay = parseDow(row[colMap.day]);
          if (parsedDay != null) curDow = parsedDay;
        }
        if (colMap.workout != null && row[colMap.workout]) {
          curWorkout = row[colMap.workout].slice(0, 80);
        }
        const effectiveDow = curDow != null ? curDow : 1; // default Monday if sheet omits weekday
        if (curDow == null) {
          ambiguities.push(`"${sheetName}" row ${r + 1} (${exCell}) had no weekday; placed on Monday.`);
        }

        // Parse sets & reps (supports combined "3x8-10" or separate columns)
        let sets = 3;
        let repsRaw = repsCell;
        const combined = /^(\d{1,2})\s*[x×]\s*(.+)$/i.exec(setsCell || repsCell);
        if (combined && (!setsCell || !repsCell || setsCell === repsCell)) {
          sets = Math.min(12, Math.max(1, Number(combined[1])));
          repsRaw = combined[2].trim();
        } else if (/^\d{1,2}/.test(setsCell)) {
          sets = Math.min(12, Math.max(1, Number(/^(\d{1,2})/.exec(setsCell)[1])));
        } else {
          ambiguities.push(`"${sheetName}" row ${r + 1} (${exCell}) omitted sets; defaulted to 3 sets.`);
        }

        let rest = 60;
        const restCell = colMap.rest != null ? row[colMap.rest] || '' : '';
        const restMin = /^(\d+(?:\.\d+)?)\s*m(?:in|ins|inutes?)?$/i.exec(restCell);
        const restSec = /^(\d{1,3})\s*(?:s|sec|secs|seconds?)?$/i.exec(restCell);
        if (restMin) rest = Math.min(600, Math.round(Number(restMin[1]) * 60));
        else if (restSec) rest = Math.min(600, Math.max(0, Number(restSec[1])));

        const load = colMap.load != null ? (row[colMap.load] || '').slice(0, 80) : '';
        const noteParts = [];
        if (colMap.superset != null && row[colMap.superset]) noteParts.push(`Superset ${row[colMap.superset]}`);
        if (colMap.notes != null && row[colMap.notes]) noteParts.push(row[colMap.notes]);
        if (curDeload && !/deload/i.test(noteParts.join(' '))) noteParts.push('Deload');
        const note = noteParts.join(' · ').slice(0, 240);

        const resolved = resolveFlexible(exCell);
        let kind = resolved?.kind || (/bike|treadmill|row|elliptical|run|jog|walk|cardio|swim|jump rope|sled|erg/i.test(exCell + ' ' + repsRaw) ? 'cardio' : 'strength');
        if (!resolved) {
          unmappedExercises.push(exCell);
          ambiguities.push(`"${exCell}" (${sheetName} row ${r + 1}) was not found in the Exercise Library and was kept as a custom exercise.`);
        } else if (!resolved.matchedExact) {
          warnings.push(`Matched "${exCell}" to "${resolved.name}".`);
        }

        let targetReps = '8-10';
        const timed = /^(\d{1,4})\s*(s|sec|secs|second|seconds|min|mins|minute|minutes)$/i.exec(repsRaw);
        const strengthReps = /^(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?(?:\s*reps?)?$/i.exec(repsRaw);
        if (timed) {
          const totalSec = Number(timed[1]) * (/^m/i.test(timed[2]) ? 60 : 1);
          targetReps = totalSec % 60 === 0 ? `${Math.max(1, totalSec / 60)} min` : `${Math.max(10, totalSec)} s`;
          kind = 'cardio';
        } else if (strengthReps) {
          targetReps = strengthReps[2] ? `${strengthReps[1]}-${strengthReps[2]}` : strengthReps[1];
        } else if (repsRaw) {
          targetReps = repsRaw.slice(0, 40);
        } else {
          ambiguities.push(`"${sheetName}" row ${r + 1} (${exCell}) omitted reps/duration; defaulted to ${kind === 'cardio' ? '15 min' : '8-10'}.`);
          targetReps = kind === 'cardio' ? '15 min' : '8-10';
        }

        const item = {
          ex: resolved ? resolved.name : exCell.slice(0, 120),
          exId: resolved ? resolved.id : 'custom_' + exCell.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40),
          kind,
          sets,
          reps: targetReps,
          rest,
          load,
          note,
        };

        const warmup = colMap.warmup != null ? row[colMap.warmup] || '' : '';
        const cooldown = colMap.cooldown != null ? row[colMap.cooldown] || '' : '';
        let phaseTargets;
        if (warmup || cooldown) {
          if (!phasesApi?.readTargets) fail(r + 1, 'the phase target editor is unavailable.');
          try { phaseTargets = phasesApi.readTargets({warmup,cooldown}); }
          catch(error) { fail(r + 1, error.message); }
        }

        for (const wk of curWeeks) {
          if (!weekMap.has(wk)) {
            weekMap.set(wk, {
              nameHint: curDeload ? `Week ${wk} · Deload` : `Week ${wk}`,
              days: new Map(),
            });
          }
          const wEntry = weekMap.get(wk);
          if (!wEntry.days.has(effectiveDow)) {
            wEntry.days.set(effectiveDow, { dow: effectiveDow, name: curWorkout || (curDeload ? 'Deload' : 'Workout'), items: [] });
          }
          const dEntry = wEntry.days.get(effectiveDow);
          if (phaseTargets) {
            const prior = dEntry.phaseTargets;
            if (prior && ['warmup','cooldown'].some(phase=>prior[phase]&&phaseTargets[phase]&&prior[phase]!==phaseTargets[phase])) {
              fail(r + 1, 'each workout day can have only one warm-up and one cool-down target. Leave repeated cells blank or repeat the same value.');
            }
            dEntry.phaseTargets={version:1,warmup:prior?.warmup||phaseTargets.warmup,cooldown:prior?.cooldown||phaseTargets.cooldown};
          }
          const dupKey = `${wk}/${effectiveDow}/${item.exId}`;
          if (seenPerDay.has(dupKey)) {
            // Keep distinct entry if duplicate in same day rather than crashing
            warnings.push(`Multiple entries for "${item.ex}" on Week ${wk} ${days[effectiveDow]}.`);
          }
          seenPerDay.add(dupKey);
          dEntry.items.push({ ...item });
          totalRows++;
        }
      }
    }

    if (!totalRows || !weekMap.size) {
      fail(0, 'Could not find any workout exercises across the Excel worksheets.');
    }

    const sortedWeeks = [...weekMap.keys()].sort((a, b) => a - b);
    const maxW = Math.max(...sortedWeeks);
    // Group consecutive weeks with identical day/item structure into blocks
    const blocks = [];
    for (const wk of sortedWeeks) {
      const wEntry = weekMap.get(wk);
      const daysArr = [...wEntry.days.values()].sort((a, b) => (a.dow + 6) % 7 - (b.dow + 6) % 7);
      const sig = JSON.stringify(daysArr);
      const prev = blocks[blocks.length - 1];
      if (prev && prev._sig === sig && prev.weeks[prev.weeks.length - 1] === wk - 1 && !/deload/i.test(wEntry.nameHint)) {
        prev.weeks.push(wk);
        prev.name = `Weeks ${prev.weeks[0]}–${wk}`;
      } else {
        blocks.push({ name: wEntry.nameHint, weeks: [wk], days: daysArr, _sig: sig });
      }
    }
    const cleanBlocks = blocks.map(({ _sig, ...rest }) => rest);
    return {
      weeksTotal: maxW,
      blocks: cleanBlocks,
      rowCount: totalRows,
      sheetsProcessed,
      warnings: [...new Set(warnings)].slice(0, 20),
      ambiguities: [...new Set(ambiguities)].slice(0, 25),
      unmappedExercises: [...new Set(unmappedExercises)].slice(0, 25),
    };
  }
  const api={header,parse,parseWorkbook,identity,template,example,textExample,privateShareCsv,maxBytes};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWPlanImport=api;
})(typeof window==='undefined'?globalThis:window);
