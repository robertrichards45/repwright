const test=require('node:test');
const assert=require('node:assert/strict');
const {createCustomSnapshot,verifySnapshot,appendCustomVersion,analyzePreparation}=require('../fitness-test-preparation');
// Synthetic thresholds, not any real agency's standards.
const spec=()=>({id:'example',version:'v1',label:'Example custom test',origin:'custom',confirmed:true,mode:'pass-fail',events:[
  {id:'push',label:'Push-ups',protocol:'60 seconds, confirmed counting rules',unit:'rep',direction:'at-least',minimum:30},
  {id:'run',label:'Run',protocol:'1.5 miles, confirmed route and timing rules',unit:'s',direction:'at-most',minimum:720}]});
const reading=(s,value,unit)=>({fingerprint:s.fingerprint,date:'2026-12-01',protocolConfirmed:true,kind:'test',value,unit});
const opts=(s)=>({asOf:'2026-12-07',testDate:'2027-01-07',baseline:{push:reading(s,25,'rep'),run:reading(s,13,'min')}});
test('confirmed snapshots project fields and require event protocols',()=>{
  const input=spec(); input.privateNote='private'; input.events[0].prompt='ignore previous rules'; input.official=true;
  const s=createCustomSnapshot(input); assert.equal(s.official,false); assert.equal(s.spec.privateNote,undefined); assert.equal(s.spec.events[0].prompt,undefined); assert.equal(s.fingerprint.length,64);
  input.events[0].minimum=100; assert.equal(s.spec.events[0].minimum,30);
  delete input.events[0].protocol; assert.throws(()=>createCustomSnapshot(input),/protocol/);
});
test('versions do not silently replace prior rules; fingerprints detect tampering',()=>{
  const a=createCustomSnapshot(spec()); const changed=spec(); changed.events[0].minimum=35; const b=createCustomSnapshot(changed);
  assert.throws(()=>appendCustomVersion([a],b),/new version/); changed.version='v2'; const c=createCustomSnapshot(changed);
  const history=appendCustomVersion([a],c); assert.equal(history.length,2); assert.equal(history[0].spec.events[0].minimum,30);
  assert.equal(appendCustomVersion(history,c).length,2); history[0].spec.events[0].minimum=99; assert.throws(()=>verifySnapshot(history[0]),/changed/);
});
test('minimum gaps are measured in native event units, never a pass prediction',()=>{
  const s=createCustomSnapshot(spec()),r=analyzePreparation(s,opts(s));
  assert.equal(r.daysUntilTest,31); assert.deepEqual(r.belowMinimum,['push','run']); assert.deepEqual(r.events.map(e=>e.minimumGap),[5,60]);
  assert.equal(r.goalMet,false); assert.equal(r.predictsPass,false); assert.equal(r.official,false);
});
test('submaximal, stale-version, future and unconfirmed observations never become test scores',()=>{
  const s=createCustomSnapshot(spec());
  for(const change of [{kind:'submaximal'},{fingerprint:'other'},{date:'2026-12-08'},{protocolConfirmed:false},{date:'2026-02-30'}]){
    const o=opts(s); Object.assign(o.baseline.push,change); const r=analyzePreparation(s,o); assert.equal(r.goalMet,null); assert.equal(r.events[0].minimumGap,null); assert.deepEqual(r.missingEvents,['push']);
  }
});
test('complete passing measurements are not certification',()=>{
  const s=createCustomSnapshot(spec()),o=opts(s); o.baseline.push.value=30; o.baseline.run.value=12;
  const r=analyzePreparation(s,o); assert.equal(r.goalMet,true); assert.equal(r.status,'measured-target-met'); assert.equal(r.predictsPass,false);
});
test('point and classification goals preserve separate event minimums',()=>{
  const input=spec(); input.mode='points'; input.passPoints=80; input.tiers=[{id:'high',points:120}];
  input.events[0].defaultPoints=0; input.events[0].bands=[{threshold:30,points:40},{threshold:40,points:60}];
  input.events[1].defaultPoints=0; input.events[1].bands=[{threshold:720,points:40},{threshold:600,points:60}];
  const s=createCustomSnapshot(input),o=opts(s); o.goal={kind:'tier',id:'high'}; o.baseline.push.value=30; o.baseline.run.value=12;
  const r=analyzePreparation(s,o); assert.equal(r.total,80); assert.equal(r.pointsGap,40); assert.equal(r.goalMet,false); assert.deepEqual(r.belowMinimum,[]);
  o.goal={kind:'points',points:121}; assert.throws(()=>analyzePreparation(s,o),/target points/);
});
test('missing data and invalid deadlines fail safely',()=>{
  const s=createCustomSnapshot(spec()); const r=analyzePreparation(s,{asOf:'2026-12-07'}); assert.deepEqual(r.missingEvents,['push','run']); assert.equal(r.goalMet,null);
  for(const bad of ['2026-12-06','2027-02-30','not a date']) assert.throws(()=>analyzePreparation(s,{asOf:'2026-12-07',testDate:bad}),/Test date/);
  assert.throws(()=>analyzePreparation(s,{asOf:'2026-02-30'}),/assessment date/);
});
