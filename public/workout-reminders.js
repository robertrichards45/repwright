/* Local, foreground workout reminders. No permissions or external delivery. */
(function(root){
  'use strict';
  const validTime=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  const minutes=v=>Number(v.slice(0,2))*60+Number(v.slice(3));
  const localMinutes=d=>d.getHours()*60+d.getMinutes();
  const pad=n=>String(n).padStart(2,'0');
  const key=d=>[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
  const defaults=Object.freeze({enabled:false,mode:'program',days:Object.freeze([1,3,5]),start:'18:00',end:'22:00',quietFrom:'',quietUntil:'',snoozeMinutes:30,maxSnoozes:2});
  const toneOptions=Object.freeze({coach:"Match Coach style",gentle:"Gentle",encouraging:"Encouraging",direct:"Direct"});
  const toneCopy=Object.freeze({
    gentle:"Your workout window is open if you feel ready.",
    encouraging:"Ready to move? This is your workout window.",
    direct:"Your workout window is open. Start when you’re ready.",
    practical:"Your workout is on the schedule. Check the plan when you’re ready.",
    friendly:"Hey, your workout window is open if you’re up for it."
  });
  const styles=Object.freeze({calm:"gentle",supportive:"gentle",beginner:"gentle",motivational:"encouraging",
    intense:"direct",drill:"direct",competitive:"direct",discipline:"practical",trainer:"practical",gymBro:"friendly"});
  function message(tone,coachStyle){
    const selected=Object.hasOwn(toneOptions,tone)&&tone!=="coach"?tone:Object.hasOwn(styles,coachStyle)?styles[coachStyle]:"encouraging";
    return toneCopy[selected];
  }
  // Compare calendar dates, not elapsed 24-hour periods: DST cannot shift the cycle.
  function calendarDay(value){
    if(typeof value!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(value))return null;
    const [y,m,d]=value.split('-').map(Number),date=new Date(Date.UTC(y,m-1,d));
    return date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d?date.getTime()/86400000:null;
  }
  const MAX_ROTATION_DAYS=126, MAX_ROTATION_INPUT=1024;
  function readRotation(value){
    if(!value||calendarDay(value.anchor)===null)throw Error('Choose a valid first calendar date for the rotation.');
    const input=value.pattern;
    const invalid=()=>Error('Enter 2 to 126 days using both train and rest, separated by commas. Try train x4, rest x3.');
    if(typeof input!=='string'||input.length>MAX_ROTATION_INPUT)throw invalid();
    const days=[];
    for(const part of input.split(',')){
      const row=/^(train|rest)(?:\s*[x×]\s*([1-9]\d{0,2}))?$/i.exec(part.trim());
      if(!row)throw invalid();
      const count=Number(row[2]||1);
      if(days.length+count>MAX_ROTATION_DAYS)throw invalid();
      for(let i=0;i<count;i++)days.push(row[1].toLowerCase());
    }
    if(days.length<2||!days.includes('train')||!days.includes('rest'))throw invalid();
    return {anchor:value.anchor,pattern:days.join(', ')};
  }
  function rotatesOn(rotation,date){
    const day=calendarDay(date),anchor=calendarDay(rotation.anchor);
    if(day===null||anchor===null||day<anchor)return false;
    const pattern=rotation.pattern.split(', ');
    return pattern[(day-anchor)%pattern.length]==='train';
  }
  const within=(now,start,end)=>start<end?(start<=now&&now<end):(now>=start||now<end);
  function normalize(value){
    if(!value||typeof value!=='object')throw Error('Choose reminder settings first.');
    const {enabled,mode,days,start,end,quietFrom,quietUntil,snoozeMinutes,maxSnoozes,pauseThrough="",tone="coach",phoneAlerts=false,phoneRepeatMinutes=0}=value;
    if(typeof enabled!=='boolean'||typeof phoneAlerts!=='boolean'||!['program','custom','rotation'].includes(mode))throw Error('Choose a reminder schedule.');
    if(!Array.isArray(days)||days.length>7||days.some(d=>!Number.isInteger(d)||d<0||d>6)||(enabled&&mode==='custom'&&!days.length))throw Error('Choose at least one valid reminder day.');
    if(!validTime(start)||!validTime(end)||start===end)throw Error('Start and cutoff must be different valid times.');
    if(Boolean(quietFrom)!==Boolean(quietUntil)||(quietFrom&&(!validTime(quietFrom)||!validTime(quietUntil)||quietFrom===quietUntil)))throw Error('Set both quiet hours to different times, or leave both blank.');
    if(![15,30,60].includes(snoozeMinutes)||!Number.isInteger(maxSnoozes)||maxSnoozes<0||maxSnoozes>4)throw Error('Choose a supported snooze interval and limit.');
    if(![0,15,30,60].includes(phoneRepeatMinutes))throw Error('Choose a supported phone reminder repeat interval.');
    if(typeof tone!=='string'||!Object.hasOwn(toneOptions,tone))throw Error('Choose a supported reminder tone.');
    if(pauseThrough!==''&&calendarDay(pauseThrough)===null)throw Error('Choose a valid pause-through date or leave it blank.');
    return {enabled,mode,days:[...new Set(days)].sort(),start,end,quietFrom,quietUntil,snoozeMinutes,maxSnoozes,
      ...(phoneAlerts?{phoneAlerts:true}:{}),...(phoneRepeatMinutes?{phoneRepeatMinutes}:{}),...(tone!=="coach"?{tone}:{}),...(pauseThrough?{pauseThrough}:{}),...(mode==='rotation'?{rotation:readRotation(value.rotation)}:{})};
  }
  function updateSettings(before,value){
    const settings=normalize(value);
    let prior;
    try { prior=normalize(before?.settings); } catch {}
    const windowKey=({tone,phoneAlerts,phoneRepeatMinutes,...window})=>JSON.stringify(window);
    return {settings,action:prior&&windowKey(prior)===windowKey(settings)?before.action??null:null};
  }
  const MAX_PRESETS=8;
  function presetName(value){
    const name=typeof value==='string'?value.trim().replace(/\s+/g,' '):'';
    if(!name||name.length>40||/[\u0000-\u001f\u007f]/.test(name))throw Error('Enter a schedule name up to 40 characters.');
    return name;
  }
  function presetSchedule(value){
    if(!value||typeof value!=='object')throw Error('Choose a schedule first.');
    const {mode,days,start,end,quietFrom,quietUntil,rotation}=value;
    const c=normalize({...defaults,enabled:true,mode,days,start,end,quietFrom,quietUntil,rotation});
    return {mode:c.mode,days:c.days,start:c.start,end:c.end,quietFrom:c.quietFrom,quietUntil:c.quietUntil,
      ...(c.rotation?{rotation:c.rotation}:{})};
  }
  function presets(state){
    const result=[],names=new Set();
    for(const entry of (Array.isArray(state?.presets)?state.presets:[]).slice(0,MAX_PRESETS)){
      try{
        const name=presetName(entry?.name),key=name.toLowerCase();
        if(names.has(key))continue;
        result.push({name,schedule:presetSchedule(entry.schedule)});names.add(key);
      }catch{}
    }
    return result;
  }
  function presetReadback(question,state){
    if(typeof question!=='string'||question.length>100)return null;
    const q=question.trim().replace(/\s+/g,' ').replace(/[?!.]+$/,'').toLowerCase();
    if(!/^(?:(?:show|list) my saved (?:workout )?reminder schedules|what saved (?:workout )?reminder schedules do i have|what are my saved (?:workout )?reminder schedules)$/.test(q))return null;
    const list=presets(state);
    if(!list.length)return "No reminder schedule presets are saved on this device. Add one in Settings → Workout reminders.";
    const shown=list.slice(0,4).map(({name,schedule})=>name+" ("+schedule.start+" to "+schedule.end+" local time"+(schedule.start>schedule.end?", overnight":"")+")");
    return "Saved reminder presets on this device: "+shown.join("; ")+". "+(list.length>shown.length?"See Settings → Workout reminders for the rest. ":"")+"Listing presets doesn’t change your current reminder.";
  }
  function findPreset(state,name){return presets(state).find(entry=>entry.name===name)||null;}
  function editablePresets(state){
    const rows=presets(state);
    if(state!=null&&(!Array.isArray(state.presets)||rows.length!==state.presets.length))
      throw Error('Existing reminder presets need review before editing. No presets changed.');
    return rows;
  }
  function savePreset(state,value,draft){
    const name=presetName(value),list=editablePresets(state);
    if(list.some(x=>x.name.toLowerCase()===name.toLowerCase()))throw Error('That schedule name is already saved. Choose a different name.');
    if(list.length>=MAX_PRESETS)throw Error('Delete an unused preset before saving another.');
    return {presets:[...list,{name,schedule:presetSchedule(draft)}]};
  }
  function removePreset(state,name){
    const list=editablePresets(state);
    if(!list.some(x=>x.name===name))throw Error('The saved schedule was not found.');
    return {presets:list.filter(x=>x.name!==name)};
  }
  function mergePresetBackup(local,backup){
    const incoming=presets(backup),next=presets(local);
    if(!Array.isArray(backup?.presets)||incoming.length!==backup.presets.length)throw Error("Invalid reminder presets in the backup.");
    if(local!=null&&(!Array.isArray(local.presets)||next.length!==local.presets.length))throw Error("Existing reminder presets need review before restoring. No presets changed.");
    let added=0,kept=0,full=0;
    for(const item of incoming){
      if(next.some(x=>x.name.toLowerCase()===item.name.toLowerCase())){kept++;continue;}
      if(next.length>=MAX_PRESETS){full++;continue;}
      next.push(item);added++;
    }
    return {next:{presets:next},added,kept,full};
  }
  function scheduleDate(c,now){
    const opened=new Date(now),end=minutes(c.end);
    if(minutes(c.start)>end&&localMinutes(now)<end) opened.setDate(opened.getDate()-1);
    return opened;
  }
  function decide(state,now,{active=false,paused=false,isPlanned=()=>false,isRest=()=>false,starts=[]}={}){
    if(!(now instanceof Date)||!Number.isFinite(now.getTime())||active||paused||!state?.settings?.enabled)return null;
    let c;try{c=normalize(state.settings);}catch{return null;}
    const m=localMinutes(now),start=minutes(c.start),end=minutes(c.end),overnight=start>end;
    if(!within(m,start,end)||c.quietFrom&&within(m,minutes(c.quietFrom),minutes(c.quietUntil)))return null;
    const d=scheduleDate(c,now);
    const scheduled=key(d),today=key(now),action=state.action?.date===scheduled?state.action:null;
    const configuredDay=c.mode==='rotation'?rotatesOn(c.rotation,scheduled):c.mode==='program'?isPlanned(d):c.days.includes(d.getDay());
    if(!configuredDay||isRest(scheduled)||c.pauseThrough&&scheduled<=c.pauseThrough)return null;
    if(action?.skipped===true||Number.isFinite(action?.until)&&action.until>now.getTime())return null;
    if(starts.some(t=>{
      if(!Number.isFinite(t)||t>now.getTime())return false;
      const placed=new Date(t), day=key(placed);
      return day===scheduled||overnight&&today!==scheduled&&day===today&&localMinutes(placed)<end;
    }))return null;
    const used=Number.isInteger(action?.used)&&action.used>=0?action.used:0;
    return {scheduled,canSnooze:used<c.maxSnoozes,snoozeMinutes:c.snoozeMinutes,used};
  }
  // Plan one initial alert and up to three opt-in follow-ups per logical workout window.
  // Reschedule after changes/resume; do not invent a catch-up alert after its first due time.
  const ALERT_HORIZON_DAYS=14, MAX_ALERTS_PER_WINDOW=4, MAX_PHONE_ALERTS=56;
  function phoneAlertPlan(state,now,{active=false,paused=false,isPlanned=()=>false,isRest=()=>false,starts=[]}={}){
    if(!(now instanceof Date)||!Number.isFinite(now.getTime())||paused||!state?.settings?.enabled||!state.settings.phoneAlerts)return [];
    let c;try{c=normalize(state.settings);}catch{return [];}
    const start=minutes(c.start),end=minutes(c.end),overnight=start>end;
    const result=[],currentWindow=key(scheduleDate(c,now)),nowMs=now.getTime();
    for(let offset=-1;offset<ALERT_HORIZON_DAYS;offset++){
      const day=new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset,12);
      const scheduled=key(day);
      if(c.pauseThrough&&scheduled<=c.pauseThrough||isRest(scheduled))continue;
      if(!(c.mode==='rotation'?rotatesOn(c.rotation,scheduled):c.mode==='program'?isPlanned(day):c.days.includes(day.getDay())))continue;
      if(active&&scheduled===currentWindow)continue;
      const action=state.action?.date===scheduled?state.action:null;
      if(action?.skipped===true)continue;
      const begin=new Date(day.getFullYear(),day.getMonth(),day.getDate(),Math.floor(start/60),start%60);
      const cutoff=new Date(day.getFullYear(),day.getMonth(),day.getDate()+(overnight?1:0),Math.floor(end/60),end%60);
      // A requested wall time can be skipped or repeated by a clock change.
      // On transition days scan actual minutes and apply the same local-window
      // rules as the foreground card. Ordinary days keep the cheap direct range.
      const midnight=new Date(day.getFullYear(),day.getMonth(),day.getDate());
      const afterWindow=new Date(day.getFullYear(),day.getMonth(),day.getDate()+(overnight?2:1));
      const nextMidnight=new Date(day.getFullYear(),day.getMonth(),day.getDate()+1);
      const transition=midnight.getTimezoneOffset()!==nextMidnight.getTimezoneOffset()||
        (overnight&&nextMidnight.getTimezoneOffset()!==afterWindow.getTimezoneOffset());
      const last=transition?afterWindow.getTime():cutoff.getTime();
      let earliest=transition?midnight.getTime():begin.getTime();
      if(Number.isFinite(action?.until))earliest=Math.max(earliest,Math.ceil(action.until/60000)*60000);
      let first=null,slot=0;
      for(let t=earliest;t<last;t+=60000){
        const when=new Date(t),m=localMinutes(when);
        if(!within(m,start,end)||key(scheduleDate(c,when))!==scheduled)continue;
        if(c.quietFrom&&within(m,minutes(c.quietFrom),minutes(c.quietUntil)))continue;
        if(first===null)first=t;
        // Follow-ups are anchored to the first eligible minute, not app reopen time.
        // Quiet hours skip a due repeat rather than shifting the whole sequence.
        if(c.phoneRepeatMinutes){
          const elapsed=t-first,step=c.phoneRepeatMinutes*60000;
          if(elapsed%step!==0)continue;
          slot=elapsed/step;
          if(slot>=MAX_ALERTS_PER_WINDOW)break;
        }
        const due=decide(state,when,{isPlanned,isRest,starts});
        if(!due||due.scheduled!==scheduled)break;
        if(t>nowMs)result.push({id:scheduled,at:t,...(slot?{slot}:{})});
        if(!c.phoneRepeatMinutes)break;
      }
    }
    return result.slice(0,MAX_PHONE_ALERTS);
  }
  function act(state,due,now,skip){
    if(!due)throw Error('No workout reminder is due.');
    if(!skip&&!due.canSnooze)throw Error('The snooze limit has been reached for this window.');
    return {settings:state.settings,action:{date:due.scheduled,used:due.used+(skip?0:1),skipped:skip===true,until:skip?null:now.getTime()+due.snoozeMinutes*60000}};
  }
  const api={defaults,toneOptions,message,normalize,updateSettings,presets,presetReadback,findPreset,savePreset,removePreset,mergePresetBackup,decide,phoneAlertPlan,act,scheduleDate,maxRotationInput:MAX_ROTATION_INPUT,maxRotationDays:MAX_ROTATION_DAYS};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWWorkoutReminders=api;
})(typeof window==='undefined'?globalThis:window);
