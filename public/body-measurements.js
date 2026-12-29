/* BeyondRep body measurements: pure local arithmetic, compatible with existing S.body records. */
(function(root){
  'use strict';
  const fields=Object.freeze({weight:['Weight','lb','kg',20,1500],bodyFatPct:['Body fat','%',null,1,80],waist:['Waist','in','cm',0.1,250],chest:['Chest','in','cm',0.1,250],arm:['Arm, flexed (side unspecified)','in','cm',0.1,250],neck:['Neck','in','cm',0.1,250],hips:['Hips','in','cm',0.1,250],leftArm:['Left upper arm','in','cm',0.1,250],rightArm:['Right upper arm','in','cm',0.1,250],leftThigh:['Left thigh','in','cm',0.1,250],rightThigh:['Right thigh','in','cm',0.1,250],leftCalf:['Left calf','in','cm',0.1,250],rightCalf:['Right calf','in','cm',0.1,250]});
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const number=v=>typeof v==='number'&&Number.isFinite(v);
  const rounded=v=>Math.round(v*1e9)/1e9;
  function normalize(key,raw,unit,method='unspecified') {
    if(!own(fields,key)) throw Error('Unknown measurement');
    const [label,base,alt,min,max]=fields[key];
    if(typeof raw==='string') { if(!/^\d+(?:[.,]\d+)?$/.test(raw.trim())) throw Error(label+': enter a positive number'); raw=Number(raw.trim().replace(',','.')); }
    if(!number(raw)||!(unit===base||(alt&&unit===alt))) throw Error(label+': check value and unit');
    const value=rounded(unit===base?raw:unit==='kg'?raw/0.45359237:raw/2.54);
    if(value<min||value>max) throw Error(label+': check the measurement and unit');
    if(!['unspecified','scale','bia','caliper','clinical','tape','estimate'].includes(method)) throw Error('Unknown measurement method');
    return {value,original:raw,unit,method,source:'manual'};
  }
  function mergeDay(records,date,entries,today) {
    if(!Array.isArray(records)||!validDate(date)||!validDate(today)||date>today) throw Error('Choose a valid measurement date, not in the future');
    if(!entries||typeof entries!=='object'||Array.isArray(entries)) throw Error('Measurements required');
    const changes=Object.entries(entries).filter(([,v])=>v&&v.value!==''&&v.value!=null);
    if(!changes.length) throw Error('Enter at least one measurement');
    const existing=records.filter(r=>r?.date===date);
    if(existing.length>1) throw Error('Multiple records on that date need review before editing');
    const row={...(existing[0]||{date}),measurementMeta:{...(existing[0]?.measurementMeta||{})}};
    for(const [key,reading] of changes) {
      const n=normalize(key,reading.value,reading.unit,reading.method);
      row[key]=n.value; row.measurementMeta[key]={original:n.original,unit:n.unit,method:n.method,source:n.source};
    }
    return [row,...records.filter(r=>r?.date!==date)].sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  }
  function trend(records,key,unit) {
    if(!own(fields,key)) throw Error('Unknown measurement');
    const [,base,alt,min,max]=fields[key]; if(unit!==base&&!(alt&&unit===alt)) throw Error('Invalid comparison unit');
    const points=records.filter(r=>validDate(r?.date)&&number(r[key])&&r[key]>=min&&r[key]<=max).sort((a,b)=>a.date.localeCompare(b.date));
    const convert=v=>rounded(unit===base?v:unit==='kg'?v*0.45359237:v*2.54);
    const describe=r=>r?{date:r.date,value:convert(r[key]),method:r.measurementMeta?.[key]?.method||'unspecified'}:null;
    const latest=describe(points.at(-1));
    const comparable=latest&&latest.method!=='unspecified'?points.slice(0,-1).filter(r=>r.measurementMeta?.[key]?.method===latest.method&&r.date<latest.date):[];
    const previous=describe(comparable.at(-1)),baseline=describe(comparable[0]);
    return {unit,latest,previous,baseline,change:previous?rounded(latest.value-previous.value):null,baselineChange:baseline?rounded(latest.value-baseline.value):null,points:points.map(describe),uncertainty:'Readings can vary with measurement conditions. Changes do not establish fat or muscle change.'};
  }
  // The Body dashboard ignores future readings and cannot choose between
  // two recorded values for the same field on the same day.
  function dashboardTrend(records,key,unit,today){
    const counts=new Map();
    const eligible=records.filter(row=>{
      if(!validDate(row?.date)||!own(row,key)||row[key]==null)return false;
      counts.set(row.date,(counts.get(row.date)||0)+1);
      return true;
    });
    const asOf=validDate(today)?today:null;
    const trusted=eligible.filter(row=>asOf&&row.date<=asOf&&counts.get(row.date)===1);
    return {...trend(trusted,key,unit),excluded:eligible.length-trusted.length};
  }
  // Import body data independently of preferences; local fields win explicit conflicts.
  function mergeBackup(local,incoming) {
    if(!Array.isArray(local)||!(incoming===undefined||Array.isArray(incoming))) throw Error('Invalid body measurement backup');
    const rows=new Map();
    for(const r of local) {
      if(!validDate(r?.date)||rows.has(r.date)) throw Error('Existing measurement dates need review before restoring');
      rows.set(r.date,{...r,measurementMeta:{...(r.measurementMeta||{})}});
    }
    const seen=new Set(); let added=0,conflicts=0;
    for(const r of incoming||[]) {
      if(!validDate(r?.date)||seen.has(r.date)) throw Error('Invalid or duplicate measurement date in backup');
      seen.add(r.date);
      const existing=rows.get(r.date),row=existing||{date:r.date,measurementMeta:{}};
      for(const k of Object.keys(fields)) {
        if(!own(r,k)||r[k]===null) continue;
        if(!number(r[k])||r[k]<fields[k][3]||r[k]>fields[k][4]) throw Error('Invalid measurement in backup: '+fields[k][0]);
        const m=r.measurementMeta?.[k];
        if(m) {
          const normalized=normalize(k,m.original,m.unit,m.method);
          if(Math.abs(normalized.value-r[k])>1e-7||m.source!=='manual') throw Error('Measurement metadata needs review before restoring');
        }
        if(own(row,k)&&row[k]!==null) {
          const prior=row.measurementMeta[k];
          if(row[k]!==r[k]||(m&&(!prior||['original','unit','method','source'].some(field=>prior[field]!==m[field])))) conflicts++;
          continue;
        }
        row[k]=r[k];
        if(m) row.measurementMeta[k]={original:m.original,unit:m.unit,method:m.method,source:m.source};
        else delete row.measurementMeta[k];
        added++;
      }
      if(Object.keys(fields).some(k=>own(row,k))) rows.set(row.date,row);
    }
    // Preserve legacy records that had no metadata instead of adding an empty property on restore.
    const records=[...rows.values()].map(row=>{if(!Object.keys(row.measurementMeta).length&&!local.some(r=>r.date===row.date&&own(r,'measurementMeta'))&&!(incoming||[]).some(r=>r.date===row.date&&own(r,'measurementMeta')))delete row.measurementMeta;return row;}).sort((a,b)=>b.date.localeCompare(a.date));
    return {records,added,conflicts};
  }
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=v=>Number(v.toFixed(2)).toString();
  function displayUnit(key,settings) { return key==='weight'?(settings.bodyWeightUnit==='kg'?'kg':'lb'):key==='bodyFatPct'?'%':(settings.bodyLengthUnit==='cm'?'cm':'in'); }
  const primaryTrends=Object.freeze(['weight','bodyFatPct','waist']);
  function trendKeys(records) {
    const additional=new Set();
    for(const row of records) {
      if(!validDate(row?.date)) continue;
      for(const [key,[,,,min,max]] of Object.entries(fields))
        if(number(row[key])&&row[key]>=min&&row[key]<=max) additional.add(key);
    }
    return [...primaryTrends,...Object.keys(fields).filter(key=>!primaryTrends.includes(key)&&additional.has(key))];
  }
  function render(records,today,settings={}) {
    const field=key=>`<label class="f">${escape(fields[key][0])}${key==='bodyFatPct'?' (%)':''}<input type="text" inputmode="decimal" id="b_${key}" autocomplete="off"></label>`;
    const selector=(id,options,current)=>`<select id="${id}">${options.map(([value,label])=>`<option value="${value}"${value===current?' selected':''}>${label}</option>`).join('')}</select>`;
    const weightMethods=[['unspecified','Not specified'],['scale','Scale'],['clinical','Clinical measurement'],['estimate','Personal estimate']];
    const fatMethods=[['unspecified','Not specified'],['bia','Body composition scale (BIA)'],['caliper','Calipers'],['clinical','Clinical measurement'],['estimate','Personal estimate']];
    const niceDay=date=>{const d=new Date(`${date}T12:00:00`);return Number.isNaN(d.getTime())?String(date):d.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',...(d.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})});};
    const trendCard=key=>{
      const unit=displayUnit(key,settings),t=dashboardTrend(records,key,unit,today);
      // Friendly dates ("Mon, Dec 21") and the method only when one was chosen (2026-12-22 premium pass).
      const methodName=Object.fromEntries([...weightMethods,...fatMethods,['tape','Tape measure']]);
      const measure=r=>r?`${fmt(r.value)} ${unit} · ${escape(niceDay(r.date))}${r.method&&r.method!=='unspecified'?` (${escape(methodName[r.method]||r.method)})`:''}`:'—';
      const signed=v=>`${v>0?'+':''}${fmt(v)} ${key==='bodyFatPct'?'percentage points':unit}`;
      const delta=t.change===null?'No comparable previous reading':`${signed(t.change)} since previous matching-method reading`;
      const baseline=t.baseline&&t.previous&&t.baseline.date!==t.previous.date?`<br>${escape(signed(t.baselineChange))} since baseline`:'';
      const reported=primaryTrends.includes(key)&&t.latest?.method==='unspecified'&&t.points.filter(p=>p.method==='unspecified').length>1;
      const excluded=t.excluded?'<p class="small mute">Future or duplicate readings aren’t used for this trend. They’re still in History.</p>':'';
      const chart=(t.previous||reported)?`<div class="fig" id="bodyChart_${key}"></div>`:'';
      return `<section class="card" aria-label="${escape(fields[key][0])}"><h3>${escape(fields[key][0])}</h3><p class="small">Latest: ${measure(t.latest)}<br>Previous: ${measure(t.previous)}<br>Baseline: ${measure(t.baseline)}</p><p class="small mute">${escape(delta)}${baseline}</p>${excluded}${chart}</section>`;
    };
    const extraTrends=trendKeys(records).slice(primaryTrends.length);
    const extraHtml=extraTrends.length?`<details class="card"><summary>More measurement trends</summary><div class="stack">${extraTrends.map(trendCard).join('')}</div></details>`:'';
    const history=records.map((r,i)=>`<div class="li"><span class="grow"><b>${escape(niceDay(r.date))}</b><span class="small mute">${Object.keys(fields).filter(k=>number(r[k])).map(k=>{const m=r.measurementMeta?.[k];return `${escape(fields[k][0])}: ${m&&number(m.original)?fmt(m.original):fmt(r[k])} ${escape(m?.unit||fields[k][1])}`;}).join(' · ')}</span></span><button class="btn sm ghost" data-act="delBody" data-i="${i}" data-day="${escape(r.date)}" aria-label="Delete measurements for ${escape(r.date)}">Delete day</button></div>`).join('');
    const lengthKeys=['waist','chest','neck','arm','hips','leftArm','rightArm','leftThigh','rightThigh','leftCalf','rightCalf'];
    // Weight is always there; anything else shows once it's been recorded. The rest are one tap away.
    const tracked=key=>key==='weight'||records.some(r=>number(r[key]));
    const extraKeys=['bodyFatPct',...lengthKeys].filter(key=>!tracked(key));
    return `<div class="stack"><h1>Body measurements</h1><p class="small mute">Private and optional. Enter only what you want to record.</p><div class="card stack"><label class="f">Measurement date<input type="date" id="bodyDate" value="${escape(today)}" max="${escape(today)}"></label><div class="grid2">${['weight','bodyFatPct',...lengthKeys].filter(tracked).map(field).join('')}</div>${extraKeys.length?`<details id="bodyOptional"><summary>Add another measurement</summary><div class="grid2">${extraKeys.map(field).join('')}</div></details>`:''}<details id="bodyMethods"><summary>Units and methods</summary><div class="grid2"><label class="f">Weight unit${selector('bodyWeightUnit',[['lb','Pounds (lb)'],['kg','Kilograms (kg)']],displayUnit('weight',settings))}</label><label class="f">Circumference unit${selector('bodyLengthUnit',[['in','Inches'],['cm','Centimeters']],displayUnit('waist',settings))}</label><label class="f">Weight method${selector('bodyWeightMethod',weightMethods,'unspecified')}</label><label class="f">Body fat method${selector('bodyFatMethod',fatMethods,'unspecified')}</label><label class="f">Circumference method${selector('bodyLengthMethod',[['unspecified','Not specified'],['tape','Tape measure'],['clinical','Clinical measurement'],['estimate','Personal estimate']],'unspecified')}</label></div></details><p class="small mute">Fields left blank keep their saved values.</p><button class="btn pri" data-act="logBody">Save measurements</button></div>${primaryTrends.filter(key=>key==='weight'||records.some(r=>number(r[key]))).map(trendCard).join('')}${extraHtml}<p class="small mute">Readings vary with measurement conditions; a change does not establish fat loss or muscle gain.</p><div class="card list"><h3>History</h3>${history||'<div class="empty">No measurements yet.</div>'}</div><a class="btn" href="#photos">Compare private progress photos</a></div>`;
  }
  const cadenceDays=[7,14,30];
  function reminderState(value,today,records){
    if(!value||value.version!==1||!cadenceDays.includes(value.days)||!validDate(value.from)||!validDate(today)||value.from>today)return null;
    const last=(Array.isArray(records)?records:[]).reduce((recent,row)=>{
      if(!validDate(row?.date)||row.date>today||row.date<=recent)return recent;
      const known=Object.keys(fields).some(key=>number(row[key])&&row[key]>=fields[key][3]&&row[key]<=fields[key][4]);
      return known?row.date:recent;
    },value.from);
    const base=validDate(value.skippedOn)&&value.skippedOn<=today&&value.skippedOn>last?value.skippedOn:last;
    const daysUntil=value.days-Math.round((Date.parse(today)-Date.parse(base))/86400000);
    const when=new Date(Date.parse(base)+value.days*86400000).toISOString().slice(0,10);
    return {days:value.days,due:daysUntil<=0,daysUntil,when};
  }
  function reminderChange(value,today,records,{days,skip=false}){
    if(!validDate(today))throw Error('Choose a valid local date.');
    if(skip){
      if(!reminderState(value,today,records)?.due)throw Error('There is no measurement check-in due.');
      return {...value,skippedOn:today};
    }
    if(days===0)return null;
    if(!cadenceDays.includes(days))throw Error('Choose a supported measurement interval.');
    const current=reminderState(value,today,records);
    return current?.days===days?value:{version:1,days,from:today};
  }
  function renderReminderSettings(value,today,records){
    const current=reminderState(value,today,records);
    return `<section class="card stack" aria-label="Measurement check-in settings"><h2>Optional measurement check-ins</h2>
      <p class="small mute">A private card on Today when a check-in is due. No push notifications and nothing is logged automatically.</p>
      <label class="f">Show a check-in<select id="bodyReminderCadence">${[[0,'Off'],[7,'Every 7 days'],[14,'Every 14 days'],[30,'Every 30 days']].map(([n,label])=>`<option value="${n}" ${(current?.days??0)===n?'selected':''}>${label}</option>`).join('')}</select></label>
      <button class="btn sm" data-act="saveBodyReminder">Save check-in settings</button>
      ${current?`<p class="small mute">${current.due?'A check-in is due.':`Next check-in: ${escape(current.when)}.`}</p>`:''}</section>`;
  }
  function renderReminderCard(value,today,records){
    if(!reminderState(value,today,records)?.due)return '';
    return `<section class="fp-card stack" aria-label="Measurement check-in due"><h3>Time for a measurement check-in?</h3>
      <p class="small mute">Use whichever measurements help you track your own progress, or skip this one.</p>
      <div class="row wrap"><a class="btn sm" href="#body">Open measurements</a><button class="btn sm" data-act="skipBodyReminder">Skip this check-in</button></div></section>`;
  }
  function parseQuickEntry(input){
    if(typeof input!=='string'||input.length>160)throw Error('Enter up to two measurements for today.');
    const text=input.trim().toLowerCase().replaceAll('’',"'")
      .replace(/^(?:(?:hey|ok|okay) coach[,!:]?\s+)?(?:today[,!:]?\s+)?/,'')
      .replace(/\b(?:today|this morning|this evening|tonight|just now)\b[,]?/g,' ').replace(/[.!?]+$/,'').replace(/\s+/g,' ').trim();
    const parts=text.split(/\s*[,;]\s*|\.\s+|\s+and\s+(?=(?:my )?(?:weight|body fat))/);
    const entries={};
    for(let bit of parts){
      bit=bit.trim().replace(/^(?:i (?:checked|measured|weighed) (?:my )?)(?=(?:body fat|weight)\b)/,'')
        .replace(/\s+and\s+it(?:'s| is| was)\s+/,' is ');
      // A unit is still required: "I'm 210 pounds" is a weight, "I'm 210" is not.
      const weight=/^(?:(?:my )?weight(?: is| was|:)?|i weigh(?:ed)?(?: in at)?|weighed in at|i(?:'m| am)) (\d+(?:\.\d+)?) ?(pounds?|lbs?|kilograms?|kilos?|kg)$/.exec(bit);
      const fat=/^(?:my )?body\s+fat(?: is| was|:)? (\d+(?:\.\d+)?) ?(percent|%)$/.exec(bit);
      const key=weight?'weight':fat?'bodyFatPct':null;
      if(!key||own(entries,key))throw Error('Use a named measurement with its unit, e.g. “weight 210 pounds and body fat 24 percent”.');
      const match=weight||fat, unit=fat?'%':/^k/.test(match[2])?'kg':'lb';
      const n=normalize(key,match[1],unit,'unspecified');
      entries[key]={value:n.original,unit:n.unit,method:n.method};
    }
    if(!Object.keys(entries).length)throw Error('No measurement was recognized.');
    return entries;
  }
  function readForm(doc) {
    const get=id=>doc.getElementById(id).value;
    const weight=get('bodyWeightUnit'),length=get('bodyLengthUnit'),entries={};
    for(const k of Object.keys(fields)){const value=get('b_'+k).trim();if(value==='')continue;entries[k]={value,unit:k==='weight'?weight:k==='bodyFatPct'?'%':length,method:get(k==='weight'?'bodyWeightMethod':k==='bodyFatPct'?'bodyFatMethod':'bodyLengthMethod')};}
    return {date:get('bodyDate'),entries,weightUnit:weight,lengthUnit:length};
  }
  function captureDraft(doc) {
    const date=doc.getElementById('bodyDate'); if(!date) return null;
    const ids=['bodyDate','bodyWeightUnit','bodyLengthUnit','bodyWeightMethod','bodyFatMethod','bodyLengthMethod',...Object.keys(fields).map(k=>'b_'+k)];
    const quick=doc.getElementById('quickBodyText'), quickFocus=quick&&doc.activeElement===quick;
    if(quick)ids.push('quickBodyText');
    return {values:Object.fromEntries(ids.map(id=>[id,doc.getElementById(id)?.value??''])),expanded:!!doc.getElementById('bodyOptional')?.open,methods:!!doc.getElementById('bodyMethods')?.open,
      ...(quickFocus?{quickFocus:[quick.selectionStart,quick.selectionEnd]}:{})};
  }
  function restoreDraft(doc,draft) {
    if(!draft||!doc.getElementById('bodyDate')) return;
    for(const [id,value] of Object.entries(draft.values)) {const el=doc.getElementById(id); if(el) el.value=value;}
    const optional=doc.getElementById('bodyOptional'); if(optional)optional.open=draft.expanded;
    const methods=doc.getElementById('bodyMethods'); if(methods)methods.open=!!draft.methods;
    const quick=doc.getElementById('quickBodyText');
    if(quick&&draft.quickFocus){
      quick.focus?.({preventScroll:true});
      if(draft.quickFocus.every(Number.isInteger))quick.setSelectionRange?.(...draft.quickFocus);
    }
  }
  const api={fields,normalize,mergeDay,trend,dashboardTrend,trendKeys,mergeBackup,render,readForm,displayUnit,captureDraft,restoreDraft,reminderChange,reminderState,renderReminderSettings,renderReminderCard,parseQuickEntry};
  if(typeof module==='object'&&module.exports) module.exports=api; else root.RWBody=api;
})(typeof window==='undefined'?globalThis:window);
