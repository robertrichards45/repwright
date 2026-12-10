const test = require('node:test');
const assert = require('node:assert/strict');
const {scoreCustomTest,validateSpec} = require('../fitness-test-scoring');
// Synthetic examples, NOT an agency's actual standards.
const spec = () => ({id:'example',version:'v1',origin:'custom',confirmed:true,mode:'pass-fail',events:[
  {id:'push',label:'Push-ups in 60 seconds',unit:'rep',direction:'at-least',minimum:30},
  {id:'run',label:'1.5 mile run',unit:'s',direction:'at-most',minimum:720},
  {id:'carry',label:'Carry completion',unit:'bool',direction:'at-least',minimum:1}
]});
const readings = () => ({push:{value:30,unit:'rep'},run:{value:12,unit:'min'},carry:{value:true,unit:'bool'}});
test('inclusive pass boundaries and time conversion',()=>{
  const r=scoreCustomTest(spec(),readings()); assert.equal(r.status,'pass'); assert.equal(r.events[1].value,720); assert.equal(r.official,false); assert.equal(r.version,'v1');
});
test('one failed event cannot be masked',()=>{
  const r=readings(); r.push.value=29; assert.equal(scoreCustomTest(spec(),r).status,'fail');
  r.push.value=30; r.run.value=12.01; assert.equal(scoreCustomTest(spec(),r).status,'fail');
});
test('missing, invalid, mismatched and fractional repetitions are not zero or passes',()=>{
  for(const bad of [undefined,{value:30,unit:'kg'},{value:30.5,unit:'rep'},{value:NaN,unit:'rep'},{value:-1,unit:'rep'}]){
    const r=readings(); r.push=bad; const out=scoreCustomTest(spec(),r); assert.equal(out.status,'incomplete'); assert.equal(out.events[0].value,null); assert.equal(out.total,null);
  }
});
test('reject draft, official claim, duplicate events, unknown units and invalid bounds',()=>{
  for(const change of [s=>s.confirmed=false,s=>s.origin='official',s=>s.events.push(s.events[0]),s=>s.events[0].unit='unknown',s=>s.events[0].minimum=30.5]){
    const s=spec(); change(s); assert.throws(()=>validateSpec(s),TypeError);
  }
});
test('points, classes and individual minimums are separate',()=>{
  const s={...spec(),mode:'points',events:[{...spec().events[0],defaultPoints:0,bands:[{threshold:30,points:40},{threshold:40,points:60}]},{...spec().events[1],defaultPoints:0,bands:[{threshold:720,points:40},{threshold:600,points:60}]}],passPoints:80,tiers:[{id:'basic',points:80},{id:'advanced',points:120}]};
  assert.equal(scoreCustomTest(s,readings()).tier,'basic');
  const r=readings(); r.push.value=40; r.run.value=10; assert.equal(scoreCustomTest(s,r).tier,'advanced');
  r.push.value=29; s.events[0].defaultPoints=30; assert.equal(scoreCustomTest(s,r).status,'fail'); assert.equal(scoreCustomTest(s,r).tier,null);
  delete r.run; assert.equal(scoreCustomTest(s,r).total,null);
  s.events[0].bands.reverse(); assert.throws(()=>validateSpec(s),TypeError);
});
test('mass and distance conversion, no implicit default units',()=>{
  const s={...spec(),events:[{id:'dist',label:'Distance',unit:'m',direction:'at-least',minimum:1609.344},{id:'load',label:'Load',unit:'kg',direction:'at-least',minimum:45.359237}]};
  assert.equal(scoreCustomTest(s,{dist:{value:1,unit:'mi'},load:{value:100,unit:'lb'}}).status,'pass');
  assert.equal(scoreCustomTest(s,{dist:{value:1609.344},load:{value:100,unit:'lb'}}).status,'incomplete');
});

test('exact same-unit measurements retain inclusive boundaries in either direction',()=>{
  for(const [unit,value] of [['lb',31],['mi',7],['ft',7],['lb',13.1],['kg',20.2],['min',7.3]]){
    for(const direction of ['at-least','at-most']){
      const s={...spec(),events:[{id:'e',label:'Synthetic boundary',unit,direction,minimum:value}]};
      const result=scoreCustomTest(s,{e:{value,unit}});
      assert.equal(result.events[0].value,value);
      assert.equal(result.status,'pass');
      const below=value-0.001,above=value+0.001;
      assert.equal(scoreCustomTest(s,{e:{value:below,unit}}).status,direction==='at-least'?'fail':'pass');
      assert.equal(scoreCustomTest(s,{e:{value:above,unit}}).status,direction==='at-most'?'fail':'pass');
    }
  }
});
test('exact same-unit score bands and preparation gaps do not lose earned credit',()=>{
  const s={...spec(),mode:'points',events:[{id:'load',label:'Synthetic load',unit:'lb',direction:'at-least',minimum:30,defaultPoints:0,bands:[{threshold:30,points:10},{threshold:31,points:20}]}],passPoints:10,tiers:[{id:'high',points:20}]};
  const result=scoreCustomTest(s,{load:{value:31,unit:'lb'}});
  assert.equal(result.total,20);
  assert.equal(result.tier,'high');
  const {analyzeVerifiedPreparation}=require('../fitness-test-scoring');
  const prep=analyzeVerifiedPreparation({spec:{...s,events:[{...s.events[0],minimum:31}]},fingerprint:'synthetic-v1'},{asOf:'2026-12-09',baseline:{load:{value:31,unit:'lb',date:'2026-12-09',fingerprint:'synthetic-v1',protocolConfirmed:true,kind:'test'}},goal:{kind:'tier',id:'high'}});
  assert.equal(prep.events[0].minimumGap,0);
  assert.equal(prep.goalMet,true);
  assert.equal(prep.predictsPass,false);
});
