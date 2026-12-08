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
    const day=ordinal(dateKey(now)),current=list(state);
    if(day===null)throw Error('The device date is not valid.');
    if(current.length>=MAX)throw Error('Remove a target before adding another.');
    if(current.some(x=>x.id===input.id))throw Error('That target already exists.');
    const baselineThrough=fromOrdinal(day-1);
    const baseline=countWorkouts(sessions,fromOrdinal(day-7),baselineThrough,now);
    return {targets:[...current,normalized({...input,baseline,baselineThrough})]};
  }
  function remove(state,id){
    const current=list(state);
    if(!current.some(x=>x.id===id))throw Error('That target was not found.');
    return {targets:current.filter(x=>x.id!==id)};
  }
  function progress(target,sessions,now){
    const t=normalized(target),today=dateKey(now);
    const logged=countWorkouts(sessions,t.start,t.end,now);
    const status=today<t.start?'Scheduled':logged>=t.count?'Met':today>t.end?'Deadline passed':'In progress';
    return {...t,logged,status};
  }
  const api=Object.freeze({list,add,remove,progress});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWWorkoutTargets=api;
})(typeof window==='undefined'?globalThis:window);
