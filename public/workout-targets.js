/* Local workout-count targets. Goals never change the plan, reminders, or workout history. */
(function(root){
  'use strict';
  const DAY=86400000,MAX=8;
  const dateKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  function ordinal(key){
    if(typeof key!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(key))return null;
    const n=Date.parse(key+'T00:00:00Z');
    return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===key?n/DAY:null;
  }
  const fromOrdinal=n=>new Date(n*DAY).toISOString().slice(0,10);
  function normalized(t){
    if(!t||typeof t!=='object')throw Error('Enter a workout target.');
    const name=typeof t.name==='string'?t.name.trim().replace(/\s+/g,' '):'';
    if(!name||name.length>60||/[\u0000-\u001f\u007f]/.test(name))throw Error('Enter a target name up to 60 characters.');
    if(typeof t.id!=='string'||!/^[a-z0-9_-]{1,96}$/i.test(t.id))throw Error('Choose a valid workout target.');
    const first=ordinal(t.start),last=ordinal(t.end);
    if(first===null||last===null||last<first||last-first>365)throw Error('Choose a valid start and deadline no more than one year apart.');
    if(!Number.isInteger(t.count)||t.count<1||t.count>366)throw Error('Enter 1 to 366 workouts.');
    const baselineEnd=ordinal(t.baselineThrough);
    if(baselineEnd===null||!Number.isInteger(t.baseline)||t.baseline<0)throw Error('Unable to record the baseline.');
    return {id:t.id,name,start:t.start,end:t.end,count:t.count,baseline:t.baseline,baselineThrough:t.baselineThrough};
  }
  function list(state){
    const result=[],seen=new Set();
    for(const row of (Array.isArray(state?.targets)?state.targets:[]).slice(0,MAX)){
      try{const t=normalized(row);if(!seen.has(t.id)){seen.add(t.id);result.push(t);}}catch{}
    }
    return result;
  }
  function editableTargets(state){
    const rows=list(state);
    if(state!=null&&(!Array.isArray(state.targets)||rows.length!==state.targets.length))
      throw Error('Existing workout targets need review before editing. No targets changed.');
    return rows;
  }
  function countWorkouts(sessions,start,end,now){
    const seen=new Set();
    for(const s of Array.isArray(sessions)?sessions:[]){
      if(!s||s.completionOnly||typeof s.id!=='string'||!s.id||!Number.isFinite(s.start)||s.start>+now)continue;
      const d=dateKey(new Date(s.start));
      if(d>=start&&d<=end)seen.add(s.id);
    }
    return seen.size;
  }
  function add(state,input,sessions,now){
    const day=ordinal(dateKey(now)),current=editableTargets(state);
    if(day===null)throw Error('The device date is not valid.');
    if(current.length>=MAX)throw Error('Remove a target before adding another.');
    if(current.some(x=>x.id===input.id))throw Error('That target already exists.');
    const baselineThrough=fromOrdinal(day-1);
    const baseline=countWorkouts(sessions,fromOrdinal(day-7),baselineThrough,now);
    return {targets:[...current,normalized({...input,baseline,baselineThrough})]};
  }
  function remove(state,id){
    const current=editableTargets(state);
    if(!current.some(x=>x.id===id))throw Error('That target was not found.');
    return {targets:current.filter(x=>x.id!==id)};
  }
  function progress(target,sessions,now){
    const t=normalized(target),today=dateKey(now);
    if(ordinal(today)===null)throw Error('The device date is not valid.');
    const logged=countWorkouts(sessions,t.start,t.end,now);
    const status=today<t.start?'Scheduled':logged>=t.count?'Met':today>t.end?'Deadline passed':'In progress';
    return {...t,logged,status};
  }
  function readback(question,state,sessions,now){
    if(typeof question!=='string'||question.length>155)return null;
    const words=question.replace(/[’‘]/g,"'").trim().replace(/\?+$/,"").trim();
    const bare=words.replace(/[.!]+$/,"").replace(/^(?:hey coach|coach)[,:]?\s+/i,"").replace(/,?\s+please$/i,"").replace(/^(?:can|could) you\s+/i,"").trim();
    const all=/^(?:show|list|read|give)(?: me)? (?:all )?my (?:saved |current )?workout targets$|^what(?: are|'re) my (?:saved |current )?workout targets$|^what workout targets do i have(?: saved)?$|^do i have any (?:saved )?workout targets$|^how am i doing (?:on|with) (?:all )?my workout targets$|^how are my workout targets (?:going|looking)$/i.test(bare);
    const specific=/^how many (?:more )?workouts (?:are left|are still left|left|remain|do i (?:still )?have left|do i (?:still )?need|are still needed|are needed) (?:for|to (?:meet|hit|reach|finish|complete)) (?:my )?(?:workout )?(?:target )?(.+)$/i.exec(bare)||
      /^how am i doing (?:on|with) (?:my )?workout target (.+)$/i.exec(bare)||
      /^how am i doing (?:on|with) (?:my )?(.+?) workout target$/i.exec(bare);
    const classic=/^how many workouts (?:are left|do i have left) for /i.test(words);
    if(!all&&!specific)return null;
    // Broader phrasings ("how many workouts do I need to hit 200 lb") answer only when they name a saved target
    // or say "target"; anything else stays with the Coach instead of a "no target" reply.
    const named=all||classic||/\btarget\b/i.test(bare);
    const targets=list(state).map(t=>progress(t,sessions,now));
    if(!targets.length&&!named)return null;
    if(!targets.length)return "No workout targets are saved on this device. Add one in Progress.";
    if(specific){
      const name=specific[1].trim().replace(/\s+/g," ").toLowerCase();
      const unquoted=name.replace(/^["']+|["']+$/g,"").trim();
      const candidates=[name,name.replace(/[.!]+$/,""),unquoted,unquoted.replace(/ (?:workout )?target$/,""),unquoted.replace(/^the /,"").replace(/ (?:workout )?target$/,"")];
      let found=[];
      for(const c of candidates){found=targets.filter(t=>t.name.toLowerCase()===c);if(found.length)break;}
      if(!found.length&&!named)return null;
      if(!found.length)return "There’s no workout target saved with that exact name. Check the names in Progress.";
      if(found.length>1)return "More than one workout target uses that name. Compare their dates in Progress.";
      const t=found[0],left=Math.max(0,t.count-t.logged),what=left===1?"workout":"workouts";
      if(t.status==="Scheduled")return t.name+" starts "+t.start+". It calls for "+t.count+(t.count===1?" workout":" workouts")+" by "+t.end+".";
      if(t.status==="Met")return t.name+" is met: "+t.logged+" of "+t.count+" workouts are logged.";
      if(t.status==="Deadline passed")return t.name+" ended "+t.end+". "+left+" more "+what+(left===1?" was":" were")+" needed to meet it.";
      return t.name+" has "+left+" "+what+" left by "+t.end+" ("+t.logged+" of "+t.count+" logged).";
    }
    const rows=targets.sort((a,b)=>a.end.localeCompare(b.end)).slice(0,4)
      .map(t=>t.name+": "+t.logged+" of "+t.count+" logged by "+t.end+" ("+t.status.toLowerCase()+")");
    return "Saved workout targets on this device: "+rows.join("; ")+"."+(targets.length>rows.length?" See Progress for the rest.":"");
  }
  function mergeBackup(local,backup){
    const incoming=list(backup),next=list(local);
    if(!Array.isArray(backup?.targets)||incoming.length!==backup.targets.length)throw Error("Invalid workout targets in the backup.");
    if(local!=null&&(!Array.isArray(local.targets)||next.length!==local.targets.length))throw Error("Existing workout targets need review before restoring. No targets changed.");
    let added=0,kept=0,full=0;
    for(const item of incoming){
      if(next.some(x=>x.id===item.id)){kept++;continue;}
      if(next.length>=MAX){full++;continue;}
      next.push(item);added++;
    }
    return {next:{targets:next},added,kept,full};
  }
  const api=Object.freeze({list,add,remove,progress,readback,mergeBackup});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWWorkoutTargets=api;
})(typeof window==='undefined'?globalThis:window);
