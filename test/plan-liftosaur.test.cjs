const test=require('node:test'),assert=require('node:assert/strict');
const L=require('../public/plan-liftosaur'), P=require('../public/plan-import');
const text=[
  '======= Sample Strength =======', '# Week 1','## Day One',
  'Bench Press / 3x8-10 75lb 90s',
  '## Day Two','Barbell bench press / 4x6 45kg / 110s',
  '# Week 2','## Day One','Bench Press, Barbell / 2x8 80lb / 105s',
  '======= Another plan =======','# Week 1','## Leg Day','Squat / 3x5 / progress: lp(5lb)'
].join('\n');
const convert=(input=text)=>L.plan(L.list(input)[0]);
const assign=new Map([['day one','Tuesday'],['day two','Friday']]);
test('choose one official text export section and preserve fixed prescriptions and explicit weekday choices',()=>{
  const all=L.list(text);assert.deepEqual(all.map(x=>x.name),['Sample Strength','Another plan']);
  const draft=L.plan(all[0]);
  assert.deepEqual(draft.labels,[{key:'day one',label:'Day One'},{key:'day two',label:'Day Two'}]);
  const validated=P.parse(L.toCsv(draft,assign),name=>name==='Barbell bench press'?{name,id:'bench',kind:'strength'}:null);
  assert.deepEqual(validated.blocks.flatMap(b=>b.days.map(d=>[d.dow,d.name,d.items[0].sets,d.items[0].reps,d.items[0].rest,d.items[0].load])),[
    [2,'Day One',3,'8-10',90,'75 lb'],[5,'Day Two',4,'6',110,'45 kg'],[2,'Day One',2,'8',105,'80 lb']
  ]);
  assert.throws(()=>L.plan(all[1]),/progression scripts/i);
});
test('never execute dynamic instructions, guess missing data, or confuse history with prescribed plans',()=>{
  for(const [original,replacement,expected] of [
    ['75lb 90s','75lb',/Rest is not specified/],['75lb 90s','80% 90s',/Progression scripts/],
    ['75lb 90s','75lb 90s / {~ t(); ~}',/Progression scripts/],
    ['# Week 2','# Week 3',/consecutive/],['## Day Two','## Day One',/uniquely/],
    ['## Day Two','// Automatic progression',/descriptions/]
  ])assert.throws(()=>convert(text.replace(original,replacement)),expected);
  for(const input of ['Date,Exercise,Completed reps\n2026-11-28,Press,8','{"history":[],"programs":[]}'])assert.throws(()=>L.list(input),/Workout history and backups/);
  assert.throws(()=>L.toCsv(convert(),new Map()),/Choose the intended weekday/);
  assert.throws(()=>L.toCsv(convert(),new Map([['day one','Tuesday'],['day two','Tuesday']])),/different weekday/);
});
