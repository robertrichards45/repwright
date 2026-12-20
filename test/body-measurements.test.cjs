const test=require('node:test');const assert=require('node:assert/strict');const B=require('../public/body-measurements');
const e=(value,unit,method)=>({value,unit,method});
const today='2026-12-07';
test('partial same-day updates preserve existing fields and unknown metadata',()=>{const old=[{date:today,weight:210,waist:42,other:'retained'}];const rows=B.mergeDay(old,today,{bodyFatPct:e('23','%','bia')},today);assert.equal(rows[0].weight,210);assert.equal(rows[0].waist,42);assert.equal(rows[0].other,'retained');assert.equal(rows[0].bodyFatPct,23);assert.equal(old[0].bodyFatPct,undefined);});
test('original units, decimals and separate sides retained',()=>{const r=B.mergeDay([],today,{weight:e('94,5','kg','scale'),leftArm:e(40,'cm','tape'),rightArm:e(16,'in','tape')},today)[0];assert.equal(r.measurementMeta.weight.original,94.5);assert.equal(r.measurementMeta.weight.unit,'kg');assert.equal(r.rightArm,16);assert.equal(r.leftArm,15.748031496);assert.equal(r.arm,undefined);});
test('invalid and ambiguous inputs fail without mutation',()=>{for(const x of ['','-1','NaN','Infinity','30lb','1,234.5','1e2','0x20','1 2']){assert.throws(()=>B.normalize('weight',x,'lb'));}assert.throws(()=>B.normalize('waist',42,'lb'));assert.throws(()=>B.normalize('bodyFatPct',101,'%'));assert.throws(()=>B.mergeDay([],'2026-02-30',{weight:e(210,'lb')},today));assert.throws(()=>B.mergeDay([],'2026-12-08',{weight:e(210,'lb')},today));});
test('backdating preserves later records; same-day correction is explicit field merge',()=>{let r=B.mergeDay([],today,{weight:e(207,'lb','scale')},today);r=B.mergeDay(r,'2026-12-01',{weight:e(210,'lb','scale'),bodyFatPct:e(24,'%','bia')},today);assert.equal(r[0].weight,207);assert.equal(r[1].weight,210);r=B.mergeDay(r,'2026-12-01',{weight:e(211,'lb','scale')},today);assert.equal(r[1].bodyFatPct,24);assert.equal(r[1].weight,211);});
test('weight and body-fat changes have independent units',()=>{let r=B.mergeDay([],'2026-12-01',{weight:e(210,'lb','scale'),bodyFatPct:e(24,'%','bia')},today);r=B.mergeDay(r,today,{weight:e(207,'lb','scale'),bodyFatPct:e(23,'%','bia')},today);assert.equal(B.trend(r,'weight','lb').change,-3);assert.equal(B.trend(r,'bodyFatPct','%').change,-1);assert.equal(B.trend(r,'weight','kg').change,-1.36077711);});
test('unknown and mixed methods do not produce comparable change',()=>{let r=B.mergeDay([{date:'2026-12-01',weight:210}],today,{weight:e(207,'lb','scale')},today);assert.equal(B.trend(r,'weight','lb').change,null);r=B.mergeDay(r,'2026-12-02',{weight:e(209,'lb','estimate')},today);assert.equal(B.trend(r,'weight','lb').change,null);assert.equal(B.trend(r,'weight','lb').points.length,3);});
test('duplicate legacy dates are not silently dropped',()=>{assert.throws(()=>B.mergeDay([{date:today,weight:210},{date:today,waist:40}],today,{weight:e(207,'lb')},today),/Multiple records/);});
test('restore merges missing dates and independent fields without replacing local conflicts',()=>{const local=[{date:today,weight:207,waist:42}];const incoming=B.mergeDay([],today,{weight:e(210,'lb','scale'),bodyFatPct:e(23,'%','bia')},today);const r=B.mergeBackup(local,[...incoming,{date:'2026-12-01',weight:211}]);assert.equal(r.records[0].weight,207);assert.equal(r.records[0].waist,42);assert.equal(r.records[0].bodyFatPct,23);assert.equal(r.records[1].weight,211);assert.equal(r.conflicts,1);assert.equal(r.added,2);assert.equal(local[0].bodyFatPct,undefined);});
test('backup roundtrip keeps metadata and is idempotent',()=>{const a=B.mergeDay([],today,{weight:e(94,'kg','scale'),bodyFatPct:e(23,'%','bia')},today);assert.deepEqual(B.mergeBackup([],a).records,a);const twice=B.mergeBackup(a,a);assert.deepEqual(twice.records,a);assert.equal(twice.added,0);assert.equal(twice.conflicts,0);});
test('invalid and duplicate backup records fail without changing local',()=>{const local=[{date:today,weight:207}];for(const rows of [[{date:'invalid',weight:1}],[{date:today,weight:'oops'}],[{date:today,weight:210},{date:today,waist:42}],[{date:today,weight:210,measurementMeta:{weight:{original:1,unit:'kg',method:'scale',source:'manual'}}}]])assert.throws(()=>B.mergeBackup(local,rows));assert.deepEqual(local,[{date:today,weight:207}]);});
test('a background rerender restores unsaved fields and optional section state',()=>{const old={bodyDate:{value:today},b_weight:{value:'207'},b_leftThigh:{value:'24'},bodyOptional:{open:true}};const draft=B.captureDraft({getElementById:id=>old[id]});const fresh={bodyDate:{value:''},b_weight:{value:''},b_leftThigh:{value:''},bodyOptional:{open:false}};B.restoreDraft({getElementById:id=>fresh[id]},draft);assert.equal(fresh.b_weight.value,'207');assert.equal(fresh.b_leftThigh.value,'24');assert.equal(fresh.bodyOptional.open,true);});

test('optional local check-in cadence accrues calendar days, not browser clock elapsed hours',()=>{
  const B=require('../public/body-measurements');
  assert.equal(B.reminderState(null,'2026-12-07',[]),null);
  const start=B.reminderChange(null,'2026-12-07',[],{days:7});
  assert.deepEqual(B.reminderState(start,'2026-12-13',[]),{days:7,due:false,daysUntil:1,when:'2026-12-14'});
  assert.equal(B.reminderState(start,'2026-12-14',[]).due,true);
  const skipped=B.reminderChange(start,'2026-12-14',[],{skip:true});
  assert.equal(B.reminderState(skipped,'2026-12-14',[]).when,'2026-12-21');
  const fresh=[{date:'2026-12-18',waist:40},{date:'2026-12-19',weight:-1},{date:'2026-12-23',weight:220}];
  assert.equal(B.reminderState(skipped,'2026-12-20',fresh).when,'2026-12-25');
  assert.equal(B.reminderChange(skipped,'2026-12-20',fresh,{days:0}),null);
  assert.throws(()=>B.reminderChange(start,'2026-12-08',[],{skip:true}),/no measurement check-in/);
});

test('quick body entry requires named units, rejects guesses, and returns only reported readings',()=>{
  const {parseQuickEntry:p}=require('../public/body-measurements');
  assert.deepEqual(p("Hey Coach, I checked my weight today and it’s 210 pounds and my body fat is 24 percent."),{
    weight:{value:210,unit:'lb',method:'unspecified'},bodyFatPct:{value:24,unit:'%',method:'unspecified'}
  });
  assert.deepEqual(p("weight 100.5 kg"),{weight:{value:100.5,unit:'kg',method:'unspecified'}});
  assert.deepEqual(p("body fat 24.5%"),{bodyFatPct:{value:24.5,unit:'%',method:'unspecified'}});
  const lb=v=>({weight:{value:v,unit:'lb',method:'unspecified'}});
  assert.deepEqual(p('I weighed 210 pounds this morning'),lb(210));
  assert.deepEqual(p('weighed in at 210 lbs'),lb(210));
  assert.deepEqual(p("I'm 210 pounds"),lb(210));
  assert.deepEqual(p('I weigh 95 kilos'),{weight:{value:95,unit:'kg',method:'unspecified'}});
  assert.deepEqual(p('weight 210 lb. body fat 24%'),{...lb(210),bodyFatPct:{value:24,unit:'%',method:'unspecified'}});
  assert.deepEqual(p('weight 210 lb; body fat 24%'),{...lb(210),bodyFatPct:{value:24,unit:'%',method:'unspecified'}});
  for(const text of ["I'm 210","I am 30 years old","I was 210 pounds last week","I was 210 pounds","I weighed 210","weighed in at 210 pounds yesterday"])
    assert.throws(()=>p(text),/measurement/,text);
  for(const text of ["weight 210","body fat 24 kilograms","I want to get down to 210 pounds","weight 210 pounds yesterday","weight 210 lb and weight 200 lb","weight 210 lb and body fat 240 percent"])
    assert.throws(()=>p(text),/measurement/);
});

test('legacy measurement backups enforce the same base-unit ranges as manual input',()=>{
  const local=[{date:today,weight:207,waist:42}];
  const before=JSON.stringify(local);
  for(const [key,value] of [['weight',-5],['weight',1501],['bodyFatPct',150],['waist',0],['leftArm',251]]){
    assert.throws(()=>B.mergeBackup(local,[{date:'2026-12-01',[key]:value}]),/Invalid measurement in backup/);
    assert.equal(JSON.stringify(local),before);
  }
  const valid=B.mergeBackup(local,[{date:'2026-12-01',weight:210,bodyFatPct:23,waist:41,leftArm:null}]);
  assert.equal(valid.added,3);
  assert.equal(valid.records[1].weight,210);
  assert.equal(valid.records[1].leftArm,undefined);
});
test('equivalent reordered metadata does not report a false backup conflict',()=>{
  const local=B.mergeDay([],today,{weight:e(94,'kg','scale')},today);
  const row=local[0],m=row.measurementMeta.weight;
  const incoming=[{...row,measurementMeta:{weight:{source:m.source,method:m.method,unit:m.unit,original:m.original}}}];
  const report=B.mergeBackup(local,incoming);
  assert.equal(report.conflicts,0);
  assert.equal(report.added,0);
  assert.deepEqual(report.records,local);
});
test('restoring a missing legacy value cannot inherit unrelated stale measurement metadata',()=>{
  const local=[{date:today,weight:null,measurementMeta:{weight:{original:94,unit:'kg',method:'scale',source:'manual'}}}];
  const result=B.mergeBackup(local,[{date:today,weight:210}]);
  assert.equal(result.records[0].weight,210);
  assert.equal(result.records[0].measurementMeta.weight,undefined);
  assert.equal(result.added,1);
  assert.equal(local[0].measurementMeta.weight.original,94);
  assert.equal(B.mergeBackup([],result.records).records[0].weight,210);
});

test('additional trend cards show valid recorded measurements without pairing sides',()=>{
  const readings=[
    {date:'2026-11-15',leftArm:15,rightArm:17,measurementMeta:{leftArm:{method:'tape'},rightArm:{method:'clinical'}}},
    {date:'2026-12-01',leftArm:14,measurementMeta:{leftArm:{method:'tape'}}},
    {date:today,leftArm:13,rightArm:18,rightThigh:Infinity,leftThigh:'23',measurementMeta:{leftArm:{method:'tape'},rightArm:{method:'tape'}}},
    {date:'invalid',hips:36}
  ];
  assert.deepEqual(B.trendKeys(readings),['weight','bodyFatPct','waist','leftArm','rightArm']);
  const left=B.trend(readings,'leftArm','cm');
  assert.equal(left.change,-2.54);
  assert.equal(left.baselineChange,-5.08);
  assert.equal(B.trend(readings,'rightArm','cm').change,null);
  const view=B.render(readings,today,{bodyLengthUnit:'cm'});
  assert.match(view,/-5\.08 cm since baseline/);
  assert.match(view,/id="bodyChart_leftArm"/);
  assert.doesNotMatch(view,/id="bodyChart_rightArm"|aria-label="Left thigh"/);
});

test('Body dashboard keeps future and ambiguous dates out of matching-method trends without changing history',()=>{
  const reading=(date,weight)=>({date,weight,measurementMeta:{weight:{method:'scale'}}});
  const rows=[reading('2026-12-01',205),reading('2026-12-03',300),reading('2026-12-03',350),
    reading('2026-12-06',200),reading('2026-12-22',900),{date:'2026-12-06',neck:15}];
  const before=JSON.stringify(rows);
  const t=B.dashboardTrend(rows,'weight','lb','2026-12-10');
  assert.deepEqual(t.points.map(p=>[p.date,p.value]),[['2026-12-01',205],['2026-12-06',200]]);
  assert.equal(t.change,-5);assert.equal(t.excluded,3);
  assert.equal(B.trend(rows,'weight','lb').latest.value,900);
  const html=B.render(rows,'2026-12-10');
  assert.match(html,/Future or duplicate readings aren’t used for this trend/);
  assert.match(html,/Weight: 900 lb/);
  assert.equal(JSON.stringify(rows),before);
});
