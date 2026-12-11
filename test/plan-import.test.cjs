const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const P=require('../public/plan-import');
const H=P.header.join(',');
const catalog={
  'Barbell bench press':{id:'barbell-bench-press',name:'Barbell bench press',kind:'strength'},
  'Incline treadmill walk':{id:'treadmill',name:'Incline treadmill walk',kind:'cardio'}
};
const resolve=n=>Object.hasOwn(catalog,n)?catalog[n]:null;
const parse=t=>P.parse(t,resolve);
const row='1-2,Monday,Upper,Barbell bench press,3,8-10,90,75 lb,"Easy, no grind"';
test('spreadsheet tabs and quoted CSV preserve prescription units, exercise order and phases',async()=>{
 const d=parse([H,row,'3,Friday,Walk,Incline treadmill walk,1,20 min,0,,"Note ""A"""'].join('\r\n'));
 assert.equal(d.weeksTotal,3);
 assert.deepEqual(d.blocks.map(b=>b.weeks),[[1,2],[3]]);
 assert.deepEqual(d.blocks.map(b=>b.days[0].dow),[1,5]);
 assert.deepEqual(d.blocks[0].days[0].items[0],{ex:'Barbell bench press',exId:'barbell-bench-press',kind:'strength',sets:3,reps:'8-10',rest:90,load:'75 lb',note:'Easy, no grind'});
 assert.equal(d.blocks[1].days[0].items[0].note,'Note "A"');
 const digest=async s=>crypto.createHash('sha256').update(s).digest('hex');
 assert.equal(await P.identity(d,digest),await P.identity(parse([H,'3,Friday,Walk,Incline treadmill walk,1,1200 s,0,,"Note ""A"""',row].join('\n')),digest));
 assert.equal(parse(P.example).rowCount,2);
});
test('bad and ambiguous rows fail closed so no unknown facts are silently accepted',()=>{
 for(const [t,pattern] of [
  ['Date,Workout Name,Exercise Name\n2026-12-01,Previous workout,Bench',/History exports/],
  [H+'\n'+row.replace('Barbell bench press','Unknown move'),/Row 2:.*catalog/],
  [H+'\n'+row.replace('8-10','10-8'),/Row 2:.*reps/],
  [H+'\n'+row.replace(',90,',',,') ,/Row 2:.*Rest/],
  [[H,row,row].join('\n'),/Row 3:.*twice/],
  [H+'\n'+row+'\n2-3,Wednesday,Cardio,Incline treadmill walk,1,30 min,0,,',/overlap/],
  [H+'\n'+row.replace('1-2','2-3'),/start at 1/],
  [H+'\n'+row.slice(0,-1),/not closed/],
  [H+'\n1,Monday,Walk,Incline treadmill walk,3,20 min,0,,',/one steady block/],
  ['x'.repeat(P.maxBytes+1),/64 KB/]
 ])assert.throws(()=>parse(t),pattern);
});

test('downloaded blank template and sample files use the importer’s supported columns',()=>{
 const blank=P.template('csv');
 assert.deepEqual(blank.trim().split(','),P.header);
 assert.doesNotMatch(blank,/bench|workout history|lb/i);
 assert.equal(parse(P.template('csv',true)).rowCount,2);
 assert.equal(parse(P.template('tsv',true)).rowCount,2);
 assert.throws(()=>P.template('xlsx'),/CSV or TSV/);
});

test('optional timer targets belong to each scheduled day and never represent performed phases',async()=>{
 const h=P.template('csv',false,true).trim();
 assert.equal(h,H+',warm-up minutes,cool-down minutes');
 const second='1-2,Monday,Upper,Incline treadmill walk,1,20 min,0,,';
 const later='3,Monday,Cardio,Incline treadmill walk,1,20 min,0,,';
 const a=parse([h,row+',6,',second+',,4',later+',,8'].join('\n'));
 const b=parse([h,row+',,4',second+',6,',later+',,8'].join('\n'));
 const digest=async s=>crypto.createHash('sha256').update(s).digest('hex');
 assert.equal(await P.identity(a,digest),await P.identity(b,digest));
 assert.deepEqual(a.blocks[0].days[0].phaseTargets,{version:1,warmup:6,cooldown:4});
 assert.deepEqual(a.blocks[1].days[0].phaseTargets,{version:1,warmup:null,cooldown:8});
 assert.equal(a.blocks[0].days[0].phases,undefined);
 assert.deepEqual(a.blocks[0].days[0].items,parse([H,row,second].join('\n')).blocks[0].days[0].items);
 assert.equal(await P.identity(parse([H,row].join('\n')),digest),await P.identity(parse([h,row+',,'].join('\n')),digest));
 assert.equal(parse(P.template('tsv',true,true)).blocks[0].days[0].phaseTargets.warmup,6);
 assert.throws(()=>parse([h,row+',6,4',second+',7,4'].join('\n')),/Row 3:.*only one warm-up/);
 assert.throws(()=>parse([h,row+',6.5,'].join('\n')),/Row 2: Warm-up target must be a whole number/);
 assert.throws(()=>parse([h,row+',,16'].join('\n')),/Row 2: Cool-down target must be a whole number/);
 assert.throws(()=>parse([h,row+',6'].join('\n')),/include all 11 columns/);
 assert.doesNotThrow(()=>parse([h,row+',6,4',second+',6,4'].join('\n')));
});

test('PDF layout accepts only positioned, unwrapped rows under the exact template headings',()=>{
  const {parsePages}=require('../public/plan-pdf');
  const x=[20,70,140,220,360,415,500,610,710];
  const make=(text,i,y)=>({str:text,width:text.length*4,transform:[8,0,0,8,x[i],y]});
  const header=['weeks','day','workout','exercise','sets','reps or time','rest seconds','load','notes'];
  const good=[
    ...header.map((s,i)=>make(s,i,480)),
    ...['1','Monday','Upper','Barbell bench press','3','8-10','90','55 lb','Reviewed exactly'].map((s,i)=>make(s,i,460))
  ];
  assert.match(parsePages([good]),/"1","Monday","Upper","Barbell bench press","3","8-10","90","55 lb","Reviewed exactly"/);
  assert.throws(()=>parsePages([[]]),/selectable PDF/);
  assert.throws(()=>parsePages([good,good.slice(9)]),/template headings on every page/);
  assert.throws(()=>parsePages([[...good,{str:'wrapped',width:25,transform:[8,0,0,8,220,438]}]]),/wrapped required cell/);
  const overlap=[...good];overlap[12]={...overlap[12],width:200};
  assert.throws(()=>parsePages([overlap]),/other PDF layouts/);
  const rotated=[...good];rotated[9]={...rotated[9],transform:[0,8,-8,0,20,460]};
  assert.throws(()=>parsePages([rotated]),/other PDF layouts/);
});

test('written-plan grammar maps declared data to the same reviewed plan as the CSV template',async()=>{
 const draft=parse(P.textExample);
 assert.deepEqual(draft.blocks[0].days[0].phaseTargets,{version:1,warmup:6,cooldown:4});
 assert.equal(draft.blocks[0].days[0].items[0].load,'75 lb');
 assert.equal(draft.blocks[0].days[1].items[0].reps,'20 min');
 const table=P.template('csv',false,true)+[
  '1-2,Monday,Upper,Barbell bench press,3,8-10,90,75 lb,Keep two reps in reserve,6,4',
  '1-2,Wednesday,Easy cardio,Incline treadmill walk,1,20 min,0,,,,'
 ].join('\n');
 // Empty optional fields and the example cardio line do not add facts.
 assert.deepEqual(draft,parse(table));
 const more=P.textExample+'\nWeeks 3\nFriday: Upper again\n- Barbell bench press | 2 sets | 6 reps | rest 2 min';
 const older=parse(more);
 assert.equal(older.weeksTotal,3);
 assert.equal(older.blocks[1].days[0].items[0].rest,120);
 assert.equal(await P.identity(draft,async s=>crypto.createHash('sha256').update(s).digest('hex')),await P.identity(parse(table),async s=>crypto.createHash('sha256').update(s).digest('hex')));
});
test('written-plan problems identify the actual input line and never fill a missing field',()=>{
 for(const [caseText,why] of [
   [P.textExample.replace('rest 90 s','rest normally'),/Line 5:.*explicit/],
   [P.textExample.replace('8-10 reps','8-10'),/Line 5:.*explicit/],
   [P.textExample.replace('Barbell bench press','Not a catalog exercise'),/Line 5:.*catalog/],
   [P.textExample.replace('warm-up 6','warm-up 18'),/Line 5:.*Warm-up target/],
   [P.textExample+'\nFriday: Unknown',/final workout day/],
   [P.textExample+'\nMonday: Upper',/list each weekday once/],
   [P.textExample.replace('BeyondRep training plan','Workout history'),/History exports/]
 ])assert.throws(()=>parse(caseText),why);
});

test('explicit dictated-style exercise sentences normalize to the same reviewed plan',async()=>{
  const declared=P.textExample.replace('Weeks 1-2','Weeks 1 to 2')
    .replace('- Barbell bench press | 3 sets | 8-10 reps | rest 90 s | 75 lb | Keep two reps in reserve',
      'Barbell bench press: 3 sets of 8 to 10 reps, rest for 90 seconds, load 75 lb, note Keep two reps in reserve')
    .replace('- Incline treadmill walk | 1 set | 20 min | rest 0 s','Incline treadmill walk: one set of twenty minutes, rest zero seconds');
  assert.deepEqual(parse(declared),parse(P.textExample));
  assert.deepEqual(parse(declared.replace('3 sets of 8 to 10 reps','3x8-10 reps')),parse(P.textExample));
  assert.deepEqual(parse(declared.replace('3 sets of 8 to 10 reps, rest for 90 seconds','three sets of eight to ten reps, rest for ninety seconds')),parse(P.textExample));
  assert.throws(()=>parse(declared.replace('3 sets of 8 to 10 reps','three sets of at least eight reps')),/Line 5:.*explicitly/);
  const digest=async q=>crypto.createHash('sha256').update(q).digest('hex');
  assert.equal(await P.identity(parse(declared),digest),await P.identity(parse(P.textExample),digest));
  const withComma=declared.replace('Keep two reps in reserve','Easy, no grind');
  assert.equal(parse(withComma).blocks[0].days[0].items[0].note,'Easy, no grind');
  assert.throws(()=>parse(declared.replace('rest for 90 seconds','rest until ready')),/Line 5:.*explicitly/);
  assert.throws(()=>parse(declared.replace('8 to 10 reps','8 to 10')),/Line 5:.*explicitly/);
  assert.throws(()=>parse(declared.replace('Barbell bench press','Pronunciation error')),/Line 5:.*catalog/);
});


test('compact units such as 90s, 20min and 10reps read the same as spaced units, never inside names or notes',()=>{
  const compact=P.textExample.replace('| 8-10 reps | rest 90 s |','| 8-10reps | rest 90s |').replace('| 20 min | rest 0 s','| 20min | rest 0s');
  assert.deepEqual(parse(compact),parse(P.textExample));
  const spoken=P.textExample.replace('- Barbell bench press | 3 sets | 8-10 reps | rest 90 s | 75 lb | Keep two reps in reserve',
    'Barbell bench press: 3x8-10reps, rest 90s, load 75 lb, note Keep two reps in reserve')
    .replace('- Incline treadmill walk | 1 set | 20 min | rest 0 s','Incline treadmill walk: 1 set of 20min, rest 0s');
  assert.deepEqual(parse(spoken),parse(P.textExample));
  const note=parse(spoken.replace('Keep two reps in reserve','Pause 2s at the bottom')).blocks[0].days[0].items[0];
  assert.equal(note.note,'Pause 2s at the bottom');
  assert.equal(parse(P.textExample.replace('Keep two reps in reserve','Pause 2s at the bottom')).blocks[0].days[0].items[0].note,'Pause 2s at the bottom');
  assert.throws(()=>parse(P.textExample.replace('rest 90 s','rest 90x')),/Line 5:.*explicit/);
  assert.throws(()=>parse(P.textExample.replace('8-10 reps','8-10')),/Line 5:.*explicit/);
});

test('a shareable imported plan preserves fixed scheduling but omits weights, notes and history',()=>{
  const draft=parse(P.textExample);
  const program={...draft,source:"Imported from pasted plan",trainLog:[{actualWeight:"7777"}],original:[{targetLoad:"999 kg"}]};
  const shared=P.privateShareCsv(program,resolve);
  assert.ok(shared);
  assert.doesNotMatch(shared,/75 lb|Keep two reps in reserve|7777|999 kg/);
  const rebuilt=parse(shared);
  assert.equal(rebuilt.blocks[0].days[0].phaseTargets.warmup,6);
  const first=rebuilt.blocks[0].days[0].items[0];
  assert.deepEqual([first.ex,first.sets,first.reps,first.rest,first.load,first.note],["Barbell bench press",3,"8-10",90,"",""]);
  for(const edit of [
    q=>q.source="Coach generated plan",
    q=>q.blocks[0].days[0].items[0].group="A",
    q=>q.blocks[0].days[0].name="=unsafe trial",
    q=>q.blocks[0].days[0].items[0].kind="cardio",
    q=>q.blocks[0].weeks=[1,3],
    q=>q.blocks[0].days[1].dow=q.blocks[0].days[0].dow,
    q=>{delete q.blocks[0].days[0].items[0].exId;q.blocks[0].days[0].items[0].ex='Unknown';}
  ]){
    const state=structuredClone(program);
    edit(state);
    assert.equal(P.privateShareCsv(state,resolve),null);
  }
});

test('private plan CSV round-trips optional named phase activities without including notes or loads',()=>{
 const headings=H+',warm-up minutes,cool-down minutes,warm-up activity,cool-down activity';
 const original=parse([headings,row+',6,4,stationary bike,rowing machine'].join('\n'));
 const csv=P.privateShareCsv({...original,source:'Imported from pasted plan'},resolve);
 assert.doesNotMatch(csv,/75 lb|Easy, no grind/);
 const back=parse(csv);
 assert.deepEqual(back.blocks[0].days[0].phaseActivities,{version:1,warmup:'spin-bike-steady',cooldown:'rowing-machine-steady'});
 assert.deepEqual(back.blocks[0].days[0].phaseTargets,{version:1,warmup:6,cooldown:4});
 assert.throws(()=>parse([headings,row+',6,4,unknown,rowing machine'].join('\n')),/Use stationary bike/);
 const two='1-2,Monday,Upper,Incline treadmill walk,1,20 min,0,,,,,elliptical,';
 assert.throws(()=>parse([headings,row+',6,4,stationary bike,rowing machine',two].join('\n')),/one opening activity/);
});

test('private plan CSV restores a supported mixed warm-up sequence and rejects unsupported scope',()=>{
 const headings=H+',warm-up minutes,cool-down minutes,warm-up activity,cool-down activity,warm-up sequence';
 const lifting=row+',7,4,stationary bike,,cardio first';
 const cardio='1-2,Monday,Upper,Incline treadmill walk,1,20 min,0,,,,,,,';
 const parsed=parse([headings,lifting,cardio].join('\n'));
 const result=P.privateShareCsv({...parsed,source:'Imported from pasted plan'},resolve);
 assert.doesNotMatch(result,/75 lb|Easy, no grind/);
 assert.deepEqual(parse(result).blocks[0].days[0].phaseStepOrder,{version:1,warmup:['opening','cardio','lift']});
 assert.throws(()=>parse([headings,lifting].join('\n')),/needs both strength and cardio/);
 assert.throws(()=>parse([headings,lifting.replace('cardio first','anything first'),cardio].join('\n')),/use cardio first/);
});

test('private plan CSV round-trips bounded phase routines, not private load and notes',()=>{
 const headings=H+',warm-up minutes,cool-down minutes,warm-up activity,cool-down activity,warm-up sequence,warm-up activity sequence,cool-down activity sequence';
 const source=row+',7,4,,,,4 min rowing machine; 2 min stationary bike,2 min elliptical; 3 min rowing machine';
 const parsed=parse([headings,source].join('\n'));
 const data=parsed.blocks[0].days[0];
 const result=P.privateShareCsv({...parsed,source:'Imported from pasted plan'},resolve);
 assert.doesNotMatch(result,/75 lb|Easy, no grind/);
 assert.deepEqual(parse(result).blocks[0].days[0].phaseRoutines,data.phaseRoutines);
 assert.deepEqual(data.phaseRoutines.warmup,[{id:'rowing-machine-steady',minutes:4},{id:'spin-bike-steady',minutes:2}]);
 assert.throws(()=>parse([headings,source.replace('2 min stationary bike','12 min stationary bike')].join('\n')),/at most 15 minutes/);
 assert.throws(()=>parse([headings,source.replace('2 min stationary bike','2 min rowing machine')].join('\n')),/different activities/);
 assert.throws(()=>parse([headings,source.replace('2 min stationary bike','2 min stationary bike; 1 min mystery')].join('\n')),/use sequences like/);
 const unsafe=structuredClone(parsed);
 unsafe.blocks[0].days[0].phaseRoutines.warmup[0].privateNote='test fixture hidden note';
 assert.equal(P.privateShareCsv({...unsafe,source:'Imported from pasted plan'},resolve),null);
});

test('written plan rejects repeated weekday headings across equivalent week range spellings',()=>{
  const start=['BeyondRep training plan','Weeks 1','Monday: Mixed',
    '- Barbell bench press | 3 sets | 8 reps | rest 90 s'];
  for(const repeat of ['Weeks 1','Weeks 01','Weeks 1-1','Weeks 01–01','Weeks 1 to 1']){
    assert.throws(()=>parse([...start,repeat,'Monday: Mixed',
      '- Incline treadmill walk | 1 set | 20 min | rest 0 s'].join('\n')),/Line 6:.*list each weekday once/);
  }
  const distinct=parse([...start,'Weeks 01-01','Wednesday: Walk',
    '- Incline treadmill walk | 1 set | 20 min | rest 0 s'].join('\n'));
  assert.equal(distinct.weeksTotal,1);
  assert.deepEqual(distinct.blocks[0].days.map(d=>d.dow),[1,3]);
  const later=parse([...start,'Weeks 2','Monday: Mixed',
    '- Incline treadmill walk | 1 set | 20 min | rest 0 s'].join('\n'));
  assert.equal(later.weeksTotal,2);
  assert.equal(later.blocks.length,2);
});
