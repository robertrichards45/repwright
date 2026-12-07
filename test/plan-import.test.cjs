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
