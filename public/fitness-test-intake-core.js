/* Review-only test preparation intake, shared by browser and Node. */
(function(root){
  'use strict';
  const S=typeof module==='object'&&module.exports?require('./fitness-test-scoring'):root.RWFitnessScoring;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const question=(field,prompt,extra={})=>({status:'question',field,prompt,...extra});
const blocked=reason=>({status:'blocked',reason});
function prepareIntake(snapshot,input={}) {
  const {spec,fingerprint}=snapshot;
  S.validateSpec(spec);
  if(typeof fingerprint!=='string'||! /^[a-f0-9]{64}$/.test(fingerprint))throw new TypeError('Confirmed fitness test required');
  if(!input||typeof input!=='object'||Array.isArray(input)||!date(input.asOf)) throw new TypeError('Valid assessment date required');
  // An age-specific policy/consent check is separate from this intake. Do not generate a minor's plan here.
  if(input.safety==='urgent') return blocked('stop-exercise-and-seek-appropriate-urgent-care');
  if(!integer(input.age,1,120)) return question('age','How old are you now?');
  if(input.age<18) return blocked('youth-policy-and-qualified-review-required');
  if(input.safety==='restricted') return blocked('qualified-review-of-restrictions-required');
  if(input.safety!=='no-reported-restrictions') return question('safety','Do you have pain, an injury, symptoms, or any exercise restrictions we should account for?');
  if(!own(input,'testDate')||(input.testDate!==null&&(!date(input.testDate)||input.testDate<input.asOf))) return question('testDate','When is your test? You can say you do not have a date yet.');
  if(!input.goal) return question('goal','Are you aiming to pass, or targeting a particular score or classification?',{options:['pass',...(spec.mode==='points'?['points',...(spec.tiers?.length?['tier']:[])]:[])]});
  let analysis;
  try { analysis=S.analyzeVerifiedPreparation(snapshot,{asOf:input.asOf,testDate:input.testDate,goal:input.goal,baseline:{}}); }
  catch { return question('goal','Which valid target score or classification would you like to work toward?'); }
  if(!['beginner','intermediate','advanced'].includes(input.experience)) return question('experience','How much experience do you have with this kind of training?');
  if(!integer(input.daysPerWeek,1,7)||!integer(input.minutesPerSession,5,180)) return question('availability','How many days per week and minutes per session can you realistically train?');
  if(!Array.isArray(input.equipmentIds)||input.equipmentIds.length>100||input.equipmentIds.some(v=>typeof v!=='string'||! /^[A-Za-z0-9_-]{1,80}$/.test(v))) return question('equipmentIds','Which equipment and facilities can you use?');
  const observations=input.observations??{};
  if(!observations||typeof observations!=='object'||Array.isArray(observations)) throw new TypeError('Observations keyed by event required');
  const baseline=Object.create(null), context=[];
  for(const e of spec.events) {
    const b=own(observations,e.id)?observations[e.id]:null;
    const ask=()=>question('observation','What is your current result for '+e.label+'? You can report a recent result, a submaximal practice result, or say unknown.',{eventId:e.id,unit:e.unit,protocol:e.protocol});
    if(!b||b.fingerprint!==fingerprint) return ask();
    if(b.kind==='unknown'){ context.push({id:e.id,kind:'unknown',value:null,unit:e.unit}); continue; }
    if(!['test','submaximal'].includes(b.kind)||!date(b.date)||b.date>input.asOf||typeof b.protocolConfirmed!=='boolean') return ask();
    const actual=S.scoreCustomTest(spec,{[e.id]:{value:b.value,unit:b.unit}}).events.find(x=>x.id===e.id);
    if(actual.status==='unknown') return ask();
    context.push({id:e.id,kind:b.kind,value:actual.value,unit:e.unit,date:b.date,protocolConfirmed:b.protocolConfirmed});
    if(b.kind==='test'&&b.protocolConfirmed) baseline[e.id]={kind:b.kind,date:b.date,fingerprint,protocolConfirmed:true,value:b.value,unit:b.unit};
  }
  analysis=S.analyzeVerifiedPreparation(snapshot,{asOf:input.asOf,testDate:input.testDate,goal:input.goal,baseline});
  // A structured draft for the existing builder, not a saved plan. No extra health or prompt text.
  const draft={testId:spec.id,version:spec.version,fingerprint,official:false,asOf:input.asOf,testDate:input.testDate,age:input.age,experience:input.experience,daysPerWeek:input.daysPerWeek,minutesPerSession:input.minutesPerSession,equipmentIds:[...new Set(input.equipmentIds)],observations:context,analysis,events:spec.events.map(e=>({id:e.id,label:e.label,protocol:e.protocol,unit:e.unit,direction:e.direction,minimum:e.minimum})),requiresEvidenceReview:true,requiresPlanApproval:true};
  return {status:'review',draft};
}
  const gearLabels={run:'outdoor running route',pool:'pool',gym:'other gym access'};
  function builderFields(review,label,available,today){
    if(review?.status!=='review'||!review.draft||!date(today)||typeof label!=='string'||!label.trim()||!Array.isArray(available))
      throw Error('Review the fitness training setup first.');
    const d=review.draft;
    if(!integer(d.daysPerWeek,1,7)||!integer(d.minutesPerSession,15,180)||!['beginner','intermediate','advanced'].includes(d.experience))
      throw Error('The program builder needs at least 15 minutes per session.');
    if(d.asOf!==today||d.testDate&&(!date(d.testDate)||d.testDate<today))throw Error('Review the setup again for today.');
    const gear=(d.equipmentIds||[]).filter(k=>k!=='bw'&&available.includes(k));
    const unsupported=(d.equipmentIds||[]).filter(k=>k!=='bw'&&!available.includes(k)).map(k=>gearLabels[k]||'other equipment');
    return {days:Math.min(6,d.daysPerWeek),minutes:Math.min(120,Math.floor(d.minutesPerSession/5)*5),
      experience:d.experience==='beginner'?'new':d.experience,gear:[...new Set(gear)],unsupported:[...new Set(unsupported)],
      eventDate:d.testDate||'',outcome:'Prepare for '+label.trim().slice(0,160),
      adjusted:d.daysPerWeek>6||d.minutesPerSession>120||d.minutesPerSession%5!==0};
  }
  const api={prepareIntake,builderFields};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWFitnessIntake=api;
})(typeof window==='undefined'?globalThis:window);
