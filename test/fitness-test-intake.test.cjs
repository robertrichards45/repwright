const test=require('node:test');
const assert=require('node:assert/strict');
const {createCustomSnapshot}=require('../fitness-test-preparation');
const {prepareIntake}=require('../fitness-test-intake');
const s=createCustomSnapshot({id:'example',version:'v1',label:'Synthetic test',origin:'custom',confirmed:true,mode:'pass-fail',events:[{id:'push',label:'Push-ups',protocol:'60 seconds',unit:'rep',direction:'at-least',minimum:30},{id:'run',label:'Run',protocol:'1.5 miles',unit:'s',direction:'at-most',minimum:720}]});
const observation=(kind,value,unit)=>({fingerprint:s.fingerprint,kind,value,unit,date:'2026-12-01',protocolConfirmed:true});
const full=()=>({asOf:'2026-12-07',age:30,safety:'no-reported-restrictions',testDate:'2027-01-07',goal:{kind:'pass'},experience:'intermediate',daysPerWeek:4,minutesPerSession:45,equipmentIds:['treadmill','treadmill'],observations:{push:observation('test',25,'rep'),run:observation('test',13,'min')}});
test('asks only next missing question, reuses supplied answers',()=>{
  const o={asOf:'2026-12-07'}; assert.equal(prepareIntake(s,o).field,'age'); o.age=30; assert.equal(prepareIntake(s,o).field,'safety');
  o.safety='no-reported-restrictions'; assert.equal(prepareIntake(s,o).field,'testDate'); o.testDate=null; assert.equal(prepareIntake(s,o).field,'goal');
  const f=full(); delete f.observations.run; const q=prepareIntake(s,f); assert.equal(q.eventId,'run'); assert.equal(q.unit,'s');
});
test('youth, urgent symptoms and restrictions block automatic adult plan intake',()=>{
  for(const [patch,reason] of [[{age:16},'youth-policy-and-qualified-review-required'],[{age:12},'youth-policy-and-qualified-review-required'],[{age:16,safety:'urgent'},'stop-exercise-and-seek-appropriate-urgent-care'],[{safety:'urgent'},'stop-exercise-and-seek-appropriate-urgent-care'],[{safety:'restricted'},'qualified-review-of-restrictions-required']]){
    assert.deepEqual(prepareIntake(s,{...full(),...patch}),{status:'blocked',reason});
  }
});
test('complete intake provides measured gaps and requires review, never saved plan',()=>{
  const o=full(),copy=JSON.stringify(o),r=prepareIntake(s,o); assert.equal(r.status,'review'); assert.deepEqual(r.draft.analysis.belowMinimum,['push','run']); assert.deepEqual(r.draft.analysis.events.map(e=>e.minimumGap),[5,60]); assert.deepEqual(r.draft.equipmentIds,['treadmill']); assert.equal(r.draft.requiresPlanApproval,true); assert.equal(r.draft.requiresEvidenceReview,true); assert.equal(r.draft.official,false); assert.equal(JSON.stringify(o),copy);
});
test('submaximal and explicitly unknown readings permit review without fake test results',()=>{
  const o=full(); o.observations.push=observation('submaximal',20,'rep'); o.observations.run={kind:'unknown',fingerprint:s.fingerprint}; const r=prepareIntake(s,o); assert.equal(r.status,'review'); assert.equal(r.draft.observations[0].value,20); assert.equal(r.draft.analysis.goalMet,null); assert.deepEqual(r.draft.analysis.missingEvents,['push','run']);
});
test('stale version, future date, and invalid units ask again',()=>{
  for(const patch of [{fingerprint:'old'},{date:'2026-12-08'},{unit:'lb'},{value:-1}]){const o=full(); Object.assign(o.observations.push,patch); assert.equal(prepareIntake(s,o).eventId,'push');}
});
test('invalid dates and goals are corrected, invalid availability is not assumed',()=>{
  for(const [patch,field] of [[{testDate:'2026-12-01'},'testDate'],[{goal:{kind:'tier',id:'fake'}},'goal'],[{daysPerWeek:8},'availability'],[{equipmentIds:['https://example.com']},'equipmentIds']]) assert.equal(prepareIntake(s,{...full(),...patch}).field,field);
  assert.throws(()=>prepareIntake(s,{asOf:'2026-02-30'}),/assessment/);
});

test('builder handoff shares only supported local inputs without rounding past availability', () => {
 const {builderFields}=require('../public/fitness-test-intake-core');
 const review={status:'review',draft:{asOf:'2026-12-07',testDate:'2026-12-31',age:35,experience:'beginner',daysPerWeek:7,minutesPerSession:38,equipmentIds:['db','pool','db'],analysis:{private:'omit'}}};
 const out=builderFields(review,'Example assessment',['db'],'2026-12-07');
 assert.deepEqual(out,{days:6,minutes:35,experience:'new',gear:['db'],unsupported:['pool'],eventDate:'2026-12-31',outcome:'Prepare for Example assessment',adjusted:true});
 assert.throws(()=>builderFields({...review,status:'blocked'},'Example',['db'],'2026-12-07'),/Review/);
 assert.throws(()=>builderFields(review,'Example',['db'],'2026-12-08'),/again for today/);
 assert.throws(()=>builderFields({...review,draft:{...review.draft,minutesPerSession:10}},'Example',['db'],'2026-12-07'),/at least 15/);
});

const {preparationPreview}=require('../public/fitness-test-intake-core');
test('calendar preview differs between undated, test day, short and longer windows',()=>{
  for(const [testDate,kinds] of [
    [null,['baseline']],['2026-12-07',[]],['2026-12-12',['short-window']],
    ['2027-01-07',['baseline','practice-review']],
    ['2027-06-07',['baseline','practice-review','final-review']]
  ]){
    const r=prepareIntake(s,{...full(),testDate}),p=preparationPreview(r);
    assert.deepEqual(p.phases.map(x=>x.kind),kinds);
    assert.equal(p.predictsPass,false);
    if(testDate&&!kinds.length)assert.equal(p.days,0);
    if(testDate&&kinds.length){
      assert.equal(p.phases[0].start,r.draft.asOf);
      assert.equal(Date.parse(testDate)-Date.parse(p.phases.at(-1).end),86400000);
      p.phases.slice(1).forEach((phase,i)=>assert.equal(Date.parse(phase.start)-Date.parse(p.phases[i].end),86400000));
    }
  }
});
test('planning priorities never turn submaximal or missing events into failure or predictions',()=>{
  const f=full();f.observations.push=observation('test',35,'rep');f.observations.run=observation('submaximal',13,'min');
  const r=prepareIntake(s,f),before=JSON.stringify(r),p=preparationPreview(r);
  assert.deepEqual(p.events.map(e=>[e.status,e.value]),[['recorded-minimum-met',35],['not-comparable',null]]);
  assert.equal(JSON.stringify(r),before);
  assert.equal(preparationPreview(prepareIntake(s,{...f,age:17})),null);
  assert.equal(preparationPreview({...r,draft:{...r.draft,fingerprint:'other'}}),null);
});

test('builder handoff rejects invalid adult profiles, equipment records and stale dates',()=>{
 const {builderFields}=require('../public/fitness-test-intake-core');
 const review=prepareIntake(s,full()), today=full().asOf;
 for(const age of [undefined,16,121,"30"])assert.throws(()=>builderFields({...review,draft:{...review.draft,age}},'Example',['db'],today),/adult fitness/);
 for(const equipmentIds of [null,{},['invalid/gear'],Array(101).fill('db'),[23]])assert.throws(()=>builderFields({...review,draft:{...review.draft,equipmentIds}},'Example',['db'],today),/equipment selection/);
 for(const testDate of [undefined,'',0,'2026-12-06'])assert.throws(()=>builderFields({...review,draft:{...review.draft,testDate}},'Example',['db'],today),/again for today/);
 assert.equal(builderFields({...review,draft:{...review.draft,testDate:null}},'Example',['db'],today).eventDate,'');
});
test('unknown equipment IDs always map to bounded display labels',()=>{
 const {builderFields}=require('../public/fitness-test-intake-core');
 const review=prepareIntake(s,{...full(),equipmentIds:['constructor','__proto__','toString','db','pool']});
 const result=builderFields(review,'Example',['db'],full().asOf);
 assert.deepEqual(result.gear,['db']);
 assert.deepEqual(result.unsupported,['other equipment','pool']);
});
