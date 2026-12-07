const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../public/workout-reminders');
const at=(y,m,d,h,min=0)=>new Date(y,m-1,d,h,min);
const selected=(extra={})=>({settings:R.normalize({...R.defaults,enabled:true,mode:'custom',days:[1],start:'22:00',end:'02:00',...extra}),action:null});
test('an overnight window uses its starting weekday and stops at its cutoff',()=>{
  assert.equal(R.decide(selected(),at(2026,12,7,23)).scheduled,'2026-12-07');
  assert.equal(R.decide(selected(),at(2026,12,8,1)).scheduled,'2026-12-07');
  assert.equal(R.decide(selected(),at(2026,12,8,2)),null);
  assert.equal(R.decide(selected(),at(2026,12,8,23)),null);
});
test('quiet hours, active workout, pause, rest and any completed workout suppress reminders',()=>{
  const now=at(2026,12,8,0,40),state=selected({quietFrom:'23:30',quietUntil:'00:30'});
  assert.equal(R.decide(state,at(2026,12,7,23,55)),null);
  assert.equal(R.decide(state,now).scheduled,'2026-12-07');
  for(const flags of [{active:true},{paused:true},{isRest:()=>true},{starts:[at(2026,12,7,10).getTime()]},{starts:[at(2026,12,8,0,30).getTime()]}])
    assert.equal(R.decide(state,now,flags),null);
  assert.ok(R.decide(state,now,{starts:[at(2026,12,8,1).getTime()]}),'future or corrupt entry cannot suppress');
});
test('snooze cap and skips apply only to the logical workout date',()=>{
  const now=at(2026,12,7,22),state=selected({maxSnoozes:1});
  const next=R.act(state,R.decide(state,now),now,false);
  assert.equal(R.decide(next,at(2026,12,7,22,29)),null);
  const due=R.decide(next,at(2026,12,7,22,30));
  assert.equal(due.canSnooze,false);
  assert.throws(()=>R.act(next,due,at(2026,12,7,22,30),false),/limit/);
  const skipped=R.act(next,due,at(2026,12,7,22,30),true);
  assert.equal(R.decide(skipped,at(2026,12,8,1)),null);
  assert.equal(R.decide(skipped,at(2026,12,14,22)).canSnooze,true);
});
test('program mode uses the logical local date, with validation for malformed settings',()=>{
  const state={settings:R.normalize({...R.defaults,enabled:true,start:'22:00',end:'02:00'}),action:null};
  const due=R.decide(state,at(2026,12,8,0,5),{isPlanned:d=>d.getDay()===1});
  assert.equal(due.scheduled,'2026-12-07');
  assert.equal(R.decide(state,at(2026,12,8,0,5),{isPlanned:d=>d.getDay()===2}),null);
  assert.throws(()=>R.normalize({...R.defaults,quietFrom:'03:00'}),/quiet/);
  assert.throws(()=>R.normalize({...R.defaults,end:R.defaults.start}),/different/);
  process.env.TZ='America/New_York';
  const night={settings:R.normalize({...R.defaults,enabled:true,mode:'custom',days:[6],start:'22:00',end:'04:00'}),action:null};
  assert.equal(R.decide(night,new Date('2026-03-08T07:05:00Z')).scheduled,'2026-03-07');
});
