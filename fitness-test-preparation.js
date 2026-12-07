'use strict';
// BR2-09.04/.05/.06/.07 partial: private, confirmed custom test snapshots and measured gaps.
const {createHash} = require('node:crypto');
const {validateSpec,scoreCustomTest} = require('./fitness-test-scoring');
const requireThat = (ok,message) => { if (!ok) throw new TypeError(message); };
const text = (v,n) => typeof v === 'string' && v.trim().length > 0 && v.length <= n;
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const date = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
function createCustomSnapshot(input) {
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
  return {schema:1,official:false,fingerprint:digest(spec),spec};
}
function verifySnapshot(snapshot) {
  requireThat(snapshot && snapshot.schema===1 && snapshot.official===false,'Custom snapshot required');
  const normalized=createCustomSnapshot(snapshot.spec);
  requireThat(normalized.fingerprint===snapshot.fingerprint,'Snapshot version or rules changed');
  return normalized;
}
function appendCustomVersion(history,snapshot) {
  requireThat(Array.isArray(history),'Version history required');
  const previous=history.map(verifySnapshot), next=verifySnapshot(snapshot);
  const same=previous.find(p=>p.spec.id===next.spec.id && p.spec.version===next.spec.version);
  if(same) {
    requireThat(same.fingerprint===next.fingerprint,'Existing version cannot be replaced; confirm a new version');
    return previous;
  }
  return [...previous,next];
}
function analyzePreparation(snapshot,{baseline={},goal={kind:'pass'},testDate=null,asOf}={}) {
  const {spec,fingerprint}=verifySnapshot(snapshot);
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
module.exports={createCustomSnapshot,verifySnapshot,appendCustomVersion,analyzePreparation};
