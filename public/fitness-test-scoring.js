(function(root){
'use strict';
// BR2-09.04/.07: deterministic scoring for CONFIRMED custom tests only.
// No official rules, readiness predictions, or AI-generated scoring tables.
const units = Object.freeze({rep:['count',1],s:['time',1],min:['time',60],m:['distance',1],km:['distance',1000],mi:['distance',1609.344],ft:['distance',0.3048],kg:['mass',1],lb:['mass',0.45359237]});
const finite = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const signedPoints = n => typeof n === 'number' && Number.isFinite(n);
const id = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const has = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const unit = u => has(units,u) ? units[u] : null;
const check = (ok,msg) => { if (!ok) throw new TypeError(msg); };
function validateSpec(spec) {
  check(spec && spec.origin === 'custom' && spec.confirmed === true && id(spec.id) && id(spec.version),'Confirmed versioned custom test required');
  check(Array.isArray(spec.events) && spec.events.length > 0 && spec.events.length <= 40,'Invalid event list');
  check(spec.mode === 'pass-fail' || spec.mode === 'points','Invalid scoring mode');
  const ids = new Set();
  let max = 0, min = 0;
  for (const e of spec.events) {
    check(e && id(e.id) && !ids.has(e.id),'Invalid or duplicate event ID'); ids.add(e.id);
    check(typeof e.label === 'string' && e.label.trim() && e.label.length <= 160,'Event label required');
    check(e.unit === 'bool' || unit(e.unit),'Unsupported unit');
    check(e.direction === 'at-least' || e.direction === 'at-most','Invalid direction');
    const valueOk = v => finite(v) && (e.unit !== 'rep' || Number.isSafeInteger(v)) && (e.unit !== 'bool' || v === 0 || v === 1);
    check(valueOk(e.minimum),'Explicit event threshold required');
    if (spec.mode === 'points') {
      check(signedPoints(e.defaultPoints) && Array.isArray(e.bands) && e.bands.length > 0 && e.bands.length <= 1000,'Explicit points table required');
      let last = null, points = e.defaultPoints;
      for (const b of e.bands) {
        check(b && valueOk(b.threshold) && signedPoints(b.points) && b.points >= points,'Invalid points band');
        check(last === null || (e.direction === 'at-least' ? b.threshold > last : b.threshold < last),'Bands must be strictly ordered from easier to harder');
        last = b.threshold; points = b.points;
      }
      max += points; min += e.defaultPoints;
    }
  }
  if (spec.mode === 'points') {
    check(finite(max) && Number.isFinite(min) && finite(spec.passPoints) && spec.passPoints <= max,'Invalid total pass threshold');
    let last = -1; const tierIds = new Set();
    for (const t of spec.tiers ?? []) {
      check(t && id(t.id) && !tierIds.has(t.id) && finite(t.points) && t.points >= spec.passPoints && t.points <= max && t.points > last,'Invalid tier');
      tierIds.add(t.id); last = t.points;
    }
  } else check(spec.tiers == null && spec.passPoints == null,'Points/tier rules require points mode');
  return spec;
}
function convert(reading,target) {
  if (!reading || typeof reading !== 'object') return null;
  if (target === 'bool') return reading.unit === 'bool' && typeof reading.value === 'boolean' ? Number(reading.value) : null;
  const a = unit(reading.unit), b = unit(target);
  if (!a || !b || a[0] !== b[0] || !finite(reading.value) || (a[0] === 'count' && !Number.isSafeInteger(reading.value))) return null;
  // A confirmed measurement already in the target unit must retain its exact value.
  if (reading.unit === target) return reading.value;
  const converted = reading.value * a[1] / b[1];
  return finite(converted) ? converted : null;
}
function scoreCustomTest(spec,readings = {}) {
  validateSpec(spec);
  check(readings && typeof readings === 'object' && !Array.isArray(readings),'Readings must be keyed by event ID');
  const events = spec.events.map(e => {
    const value = convert(has(readings,e.id) ? readings[e.id] : null,e.unit);
    if (value === null) return {id:e.id,status:'unknown',value:null,unit:e.unit,points:null};
    const meets = threshold => e.direction === 'at-least' ? value >= threshold : value <= threshold;
    let points = null;
    if (spec.mode === 'points') { points = e.defaultPoints; for (const b of e.bands) if (meets(b.threshold)) points = b.points; }
    return {id:e.id,status:meets(e.minimum) ? 'pass' : 'fail',value,unit:e.unit,points};
  });
  const complete = events.every(e => e.status !== 'unknown');
  const total = complete && spec.mode === 'points' ? events.reduce((s,e)=>s+e.points,0) : null;
  const passed = complete ? events.every(e=>e.status === 'pass') && (total === null || total >= spec.passPoints) : null;
  const tier = passed && total !== null ? (spec.tiers ?? []).filter(t=>total >= t.points).at(-1)?.id ?? null : null;
  return {testId:spec.id,version:spec.version,origin:'custom',official:false,events,complete,total,status:complete ? (passed ? 'pass' : 'fail') : 'incomplete',tier};
}
const requireThat=check;
const text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
function normalizeCustomSpec(input) {
  validateSpec(input);
  requireThat(text(input.label,160),'Test name required');
  // Explicit field projection: never preserve arbitrary imported instructions, personal data or official claims.
  const spec={id:input.id,version:input.version,origin:'custom',confirmed:true,label:input.label.trim(),mode:input.mode,
    events:input.events.map(e=>{
      requireThat(text(e.protocol,500),'Each event requires a confirmed protocol');
      const event={id:e.id,label:e.label.trim(),protocol:e.protocol.trim(),unit:e.unit,direction:e.direction,minimum:e.minimum};
      if(input.mode==='points') Object.assign(event,{defaultPoints:e.defaultPoints,bands:e.bands.map(b=>({threshold:b.threshold,points:b.points}))});
      return event;
    })};
  if(input.mode==='points') Object.assign(spec,{passPoints:input.passPoints,tiers:(input.tiers??[]).map(t=>({id:t.id,points:t.points}))});
  return spec;
}

function analyzeVerifiedPreparation(snapshot,{baseline={},goal={kind:'pass'},testDate=null,asOf}={}) {
  const {spec,fingerprint}=snapshot;
  validateSpec(spec);
  const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const own=has;
  requireThat(date(asOf),'Explicit valid assessment date required');
  requireThat(testDate===null || (date(testDate) && testDate>=asOf),'Test date must not precede assessment');
  requireThat(goal && ['pass','tier','points'].includes(goal.kind),'Unsupported goal');
  let targetPoints=spec.mode==='points'?spec.passPoints:null;
  if(goal.kind==='tier') {
    const tier=spec.tiers?.find(t=>t.id===goal.id);
    requireThat(tier,'Unknown classification'); targetPoints=tier.points;
  } else if(goal.kind==='points') {
    const max=spec.mode==='points'?spec.events.reduce((n,e)=>n+e.bands.at(-1).points,0):null;
    requireThat(max!==null && Number.isFinite(goal.points) && goal.points>=spec.passPoints && goal.points<=max,'Invalid target points'); targetPoints=goal.points;
  }
  requireThat(baseline && typeof baseline==='object' && !Array.isArray(baseline),'Baseline keyed by event required');
  // Scores are comparable only when protocol and version match. Unconfirmed or submaximal attempts are not test scores.
  const comparable=Object.create(null), excluded=Object.create(null);
  for(const e of spec.events) {
    const b=own(baseline,e.id)?baseline[e.id]:null;
    if(!b || b.fingerprint!==fingerprint || b.protocolConfirmed!==true || b.kind!=='test' || !date(b.date) || b.date>asOf) { excluded[e.id]=b?'not-comparable':'missing'; continue; }
    comparable[e.id]={value:b.value,unit:b.unit};
  }
  const scored=scoreCustomTest(spec,comparable);
  const gaps=spec.events.map((e,i)=>{
    const actual=scored.events[i], unknown=actual.status==='unknown';
    const difference=unknown?null:Math.max(0,e.direction==='at-least'?e.minimum-actual.value:actual.value-e.minimum);
    return {id:e.id,label:e.label,unit:e.unit,direction:e.direction,minimum:e.minimum,value:actual.value,minimumGap:difference,status:actual.status,
      reason:unknown?(excluded[e.id]??'invalid-reading'):null,points:actual.points};
  });
  const goalMet=!scored.complete?null:scored.status==='pass' && (targetPoints===null || scored.total>=targetPoints);
  return {testId:spec.id,version:spec.version,fingerprint,official:false,asOf,testDate,daysUntilTest:testDate===null?null:(Date.parse(testDate)-Date.parse(asOf))/86400000,
    events:gaps,missingEvents:gaps.filter(g=>g.status==='unknown').map(g=>g.id),belowMinimum:gaps.filter(g=>g.status==='fail').map(g=>g.id),
    total:scored.total,targetPoints,pointsGap:scored.total===null||targetPoints===null?null:Math.max(0,targetPoints-scored.total),goalMet,
    status:!scored.complete?'incomplete':goalMet?'measured-target-met':'measured-target-not-met',
    // A measured baseline never establishes eligibility, safety, training prescription or predicted test success.
    predictsPass:false};
}
const api={validateSpec,scoreCustomTest,normalizeCustomSpec,analyzeVerifiedPreparation};
if(typeof module==='object'&&module.exports)module.exports=api;else root.RWFitnessScoring=api;

})(typeof window==='undefined'?globalThis:window);
