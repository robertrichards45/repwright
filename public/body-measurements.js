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
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=v=>Number(v.toFixed(2)).toString();
  function displayUnit(key,settings) { return key==='weight'?(settings.bodyWeightUnit==='kg'?'kg':'lb'):key==='bodyFatPct'?'%':(settings.bodyLengthUnit==='cm'?'cm':'in'); }
  function render(records,today,settings={}) {
    const field=key=>`<label class="f">${escape(fields[key][0])}${key==='bodyFatPct'?' (%)':''}<input type="text" inputmode="decimal" id="b_${key}" autocomplete="off"></label>`;
    const selector=(id,options,current)=>`<select id="${id}">${options.map(([value,label])=>`<option value="${value}"${value===current?' selected':''}>${label}</option>`).join('')}</select>`;
    const methods=[['unspecified','Not specified'],['scale','Scale'],['bia','Body composition scale (BIA)'],['caliper','Calipers'],['clinical','Clinical measurement'],['estimate','Personal estimate']];
    const trendCard=key=>{const unit=displayUnit(key,settings),t=trend(records,key,unit);const measure=r=>r?`${fmt(r.value)} ${unit} · ${escape(r.date)} (${escape(r.method)})`:'—';const delta=t.change===null?'No comparable previous reading':`${t.change>0?'+':''}${fmt(t.change)} ${key==='bodyFatPct'?'percentage points':unit} since previous matching-method reading`;return `<div class="card"><h3>${escape(fields[key][0])}</h3><p class="small">Latest: ${measure(t.latest)}<br>Previous: ${measure(t.previous)}<br>Baseline: ${measure(t.baseline)}</p><p class="small mute">${escape(delta)}</p><div class="fig" id="bodyChart_${key}"></div></div>`;};
    const history=records.map((r,i)=>`<div class="li"><span class="grow"><b>${escape(r.date)}</b><span class="small mute">${Object.keys(fields).filter(k=>number(r[k])).map(k=>{const m=r.measurementMeta?.[k];return `${escape(fields[k][0])}: ${m&&number(m.original)?fmt(m.original):fmt(r[k])} ${escape(m?.unit||fields[k][1])}`;}).join(' · ')}</span></span><button class="btn sm ghost" data-act="delBody" data-i="${i}" aria-label="Delete measurements for ${escape(r.date)}">Delete day</button></div>`).join('');
    return `<div class="stack"><h1>Body measurements</h1><p class="small mute">Optional private tracking. Enter only what you want to record. No weight or body-fat estimate is inferred.</p><div class="card stack"><label class="f">Measurement date<input type="date" id="bodyDate" value="${escape(today)}" max="${escape(today)}"></label><div class="grid2"><label class="f">Weight unit${selector('bodyWeightUnit',[['lb','Pounds (lb)'],['kg','Kilograms (kg)']],displayUnit('weight',settings))}</label><label class="f">Circumference unit${selector('bodyLengthUnit',[['in','Inches'],['cm','Centimeters']],displayUnit('waist',settings))}</label>${field('weight')}${field('bodyFatPct')}<label class="f">Weight method${selector('bodyWeightMethod',methods,'unspecified')}</label><label class="f">Body fat method${selector('bodyFatMethod',methods,'unspecified')}</label>${field('waist')}${field('chest')}${field('neck')}${field('arm')}</div><details><summary>Optional measurements</summary><div class="grid2">${['hips','leftArm','rightArm','leftThigh','rightThigh','leftCalf','rightCalf'].map(field).join('')}</div></details><label class="f">Circumference method${selector('bodyLengthMethod',[['unspecified','Not specified'],['tape','Tape measure'],['clinical','Clinical measurement'],['estimate','Personal estimate']],'unspecified')}</label><p class="small mute">Saving updates only the entered fields for the selected date. Leave other fields blank to keep them unchanged. Use consistent methods and conditions.</p><button class="btn pri" data-act="logBody">Save measurements</button></div>${['weight','bodyFatPct','waist'].map(trendCard).join('')}<p class="small mute">Readings vary with measurement conditions; a change does not establish fat loss or muscle gain.</p><div class="card list"><h3>History</h3>${history||'<div class="empty">No measurements yet.</div>'}</div><a class="btn" href="#photos">Compare private progress photos</a></div>`;
  }
  function readForm(doc) {
    const get=id=>doc.getElementById(id).value;
    const weight=get('bodyWeightUnit'),length=get('bodyLengthUnit'),entries={};
    for(const k of Object.keys(fields)){const value=get('b_'+k).trim();if(value==='')continue;entries[k]={value,unit:k==='weight'?weight:k==='bodyFatPct'?'%':length,method:get(k==='weight'?'bodyWeightMethod':k==='bodyFatPct'?'bodyFatMethod':'bodyLengthMethod')};}
    return {date:get('bodyDate'),entries,weightUnit:weight,lengthUnit:length};
  }
  const api={fields,normalize,mergeDay,trend,render,readForm,displayUnit};
  if(typeof module==='object'&&module.exports) module.exports=api; else root.RWBody=api;
})(typeof window==='undefined'?globalThis:window);
