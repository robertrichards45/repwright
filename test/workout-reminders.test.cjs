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
test('date-only workout history uses the opening calendar day, not a placeholder time',()=>{
  const early=selected({start:'07:00',end:'09:00'});
  assert.equal(R.decide(early,at(2026,12,7,7,40),{completedDates:['2026-12-07']}),null);
  const overnight=at(2026,12,8,0,45);
  assert.equal(R.decide(selected(),overnight,{completedDates:['2026-12-07']}),null);
  assert.ok(R.decide(selected(),overnight,{completedDates:['2026-12-08','2026-12-06','invalid']}));
  assert.ok(R.decide(early,at(2026,12,14,7,40),{completedDates:['2026-12-07']}));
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

test('a true calendar-date rotation skips rest, pre-anchor dates and explicit rest overrides',()=>{
  const state=selected({mode:'rotation',rotation:{anchor:'2026-12-07',pattern:'TRAIN, Rest, Train, Rest, Rest'}});
  assert.equal(state.settings.rotation.pattern,'train, rest, train, rest, rest');
  for(const [day,hour,date] of [[6,23,null],[7,23,'2026-12-07'],[8,1,'2026-12-07'],[8,23,null],[9,23,'2026-12-09'],[11,23,null],[12,23,'2026-12-12']]) {
    assert.equal(R.decide(state,at(2026,12,day,hour))?.scheduled??null,date);
  }
  assert.equal(R.decide(state,at(2026,12,9,23),{isRest:()=>true}),null);
  assert.equal(R.decide(state,at(2026,12,9,23),{paused:true}),null);
  assert.equal(R.decide(state,at(2026,12,9,23),{starts:[at(2026,12,9,14).getTime()]}),null);
  for(const pattern of ['train','train, train','train,,rest','train, off', 'rest, '.repeat(126)+'train'])
    assert.throws(()=>selected({mode:'rotation',rotation:{anchor:'2026-12-07',pattern}}),/train and rest|short rotation/);
  for(const anchor of ['2026-02-29','2026-04-31','2026-13-01','bad'])
    assert.throws(()=>selected({mode:'rotation',rotation:{anchor,pattern:'train, rest'}}),/calendar date/);
  assert.equal(selected({mode:'rotation',rotation:{anchor:'2028-02-29',pattern:'train, rest'}}).settings.rotation.anchor,'2028-02-29');
});
test('a rotation keeps its calendar offset after a DST clock change and respects quiet hours',()=>{
  const prior=process.env.TZ;
  process.env.TZ='America/New_York';
  try{
    const state=selected({mode:'rotation',rotation:{anchor:'2026-03-07',pattern:'train, rest, train, rest'},
      start:'22:00',end:'04:00',quietFrom:'23:30',quietUntil:'00:30'});
    assert.equal(R.decide(state,new Date('2026-03-08T07:05:00Z')).scheduled,'2026-03-07');
    assert.equal(R.decide(state,new Date('2026-03-09T03:00:00Z')),null);
    assert.equal(R.decide(state,new Date('2026-03-10T03:00:00Z')).scheduled,'2026-03-09');
    assert.equal(R.decide(state,new Date('2026-03-10T03:59:00Z')),null);
  }finally{
    if(prior===undefined) delete process.env.TZ;else process.env.TZ=prior;
  }
});

test('a reminder-only pause is inclusive for overnight windows and then naturally expires',()=>{
  const state=selected({mode:'rotation',rotation:{anchor:'2026-12-07',pattern:'train, rest'},pauseThrough:'2026-12-09'});
  assert.equal(R.decide(state,at(2026,12,9,23)),null);
  assert.equal(R.decide(state,at(2026,12,10,1)),null);
  assert.equal(R.decide(state,at(2026,12,10,23)),null); // Rotation rest day.
  assert.equal(R.decide(state,at(2026,12,11,23)).scheduled,'2026-12-11');
  const base=selected({pauseThrough:'2026-12-07'});
  assert.equal(R.decide(base,at(2026,12,8,1)),null);
  assert.equal(R.decide(base,at(2026,12,14,23)).scheduled,'2026-12-14');
  assert.throws(()=>selected({pauseThrough:'2026-02-30'}),/pause-through date/);
  assert.ok(!Object.hasOwn(R.normalize(R.defaults),'pauseThrough'));
});

test('reminders match the selected Coach by default and have bounded text overrides',()=>{
  assert.match(R.message(undefined,'calm'),/if you feel ready/);
  assert.match(R.message('coach','drill'),/Start when you’re ready/);
  assert.match(R.message('coach','trainer'),/on the schedule/);
  assert.match(R.message('coach','gymBro'),/^Hey,/);
  assert.match(R.message('gentle','drill'),/if you feel ready/);
  assert.match(R.message('coach','constructor'),/Ready to move/);
  assert.throws(()=>R.normalize({...R.defaults,tone:"unsupported"}),/supported reminder tone/);
});
test('wording-only edits keep snooze and skip actions; schedule changes do not',()=>{
  const state=selected();
  state.action={date:'2026-12-07',used:1,skipped:false,until:123};
  const value={...state.settings,tone:"gentle"};
  assert.deepEqual(R.updateSettings(state,value),{settings:{...value},action:state.action});
  const previous={...state,action:{date:'2026-12-07',used:1,skipped:true,until:null}};
  assert.deepEqual(R.updateSettings(previous,value).action,previous.action);
  assert.equal(R.updateSettings(state,{...value,start:"21:30"}).action,null);
  assert.equal(R.updateSettings(null,value).action,null);
});

test('a complete 18-week train/rest rotation accepts bounded shorthand, crosses dates and repeats',()=>{
 const state={settings:R.normalize({...R.defaults,enabled:true,mode:'rotation',start:'22:00',end:'02:00',
    rotation:{anchor:'2026-12-08',pattern:'train x 4, rest × 121, train' }}),action:null};
 assert.equal(state.settings.rotation.pattern.split(', ').length,126);
 assert.deepEqual(R.normalize(state.settings),state.settings);
 const n=(offset,hour=23)=>new Date(2026,11,8+offset,hour,0,0,0);
 assert.equal(R.decide(state,n(-1)),null);
 assert.ok(R.decide(state,n(3)));
 assert.equal(R.decide(state,n(4)),null);
 assert.equal(R.decide(state,n(124)),null);
 const final=R.decide(state,n(125));
 assert.ok(final);
 assert.equal(R.decide(state,n(126,1)).scheduled,final.scheduled);
 assert.ok(R.decide(state,n(126)));
 for(const pattern of ['train x127, rest','train x0, rest','train x1.5, rest','train x1000, rest','train x4,, rest','train x126','train, rest x126'])
   assert.throws(()=>R.normalize({...state.settings,rotation:{anchor:'2026-12-08',pattern}}),/2 to 126|using both/);
});

test('named drafts keep active reminder settings, skips and snoozes until independently saved',()=>{
 const state=selected();
 state.action={date:'2026-12-07',used:1,skipped:false,until:123};
 const day={...state.settings,start:'09:00',end:'12:00',tone:'direct',pauseThrough:'2026-12-08'};
 const active=structuredClone(state);
 let next=R.savePreset(null,' Day shift ',day);
 assert.deepEqual(state,active);
 assert.deepEqual(Object.keys(next),['presets']);
 assert.equal(next.presets[0].name,'Day shift');
 const stored=R.findPreset(next,'Day shift');
 assert.equal(stored.schedule.start,'09:00');
 for(const k of ['enabled','tone','pauseThrough','maxSnoozes','snoozeMinutes','action'])assert.ok(!Object.hasOwn(stored.schedule,k),k);
 assert.throws(()=>R.savePreset(next,'day SHIFT',day),/already saved/);
 next=R.savePreset(next,'Night shift',{...day,start:'22:00',end:'02:00'});
 assert.equal(R.findPreset(next,'Night shift').schedule.end,'02:00');
 assert.equal(R.updateSettings(state,{...day,tone:'gentle'}).presets,undefined);
 assert.equal(R.act(state,{scheduled:'2026-12-07',used:0,canSnooze:true,snoozeMinutes:15},at(2026,12,7,23),true).presets,undefined);
 const removed=R.removePreset(next,'Night shift');
 assert.deepEqual(state,active);
 assert.deepEqual(removed.presets.map(p=>p.name),['Day shift']);
 assert.throws(()=>R.removePreset(next,'Missing'),/not found/);
 assert.throws(()=>R.savePreset(next,'Bad preset',{...day,days:[]}),/at least one/);
});

test('Coach can list saved reminder drafts without claiming they are active',()=>{
 const day=selected().settings;
 const state=R.savePreset(null,'Night shift',day);
 const before=structuredClone(state);
 const q='List my saved workout reminder schedules';
 assert.match(R.presetReadback(q,state),/Night shift \(22:00 to 02:00 local time, overnight\)/);
 assert.match(R.presetReadback(q,state),/doesn’t change/);
 assert.match(R.presetReadback(q,null),/No reminder schedule presets/);
 assert.equal(R.presetReadback('Change my saved reminder schedule',state),null);
 for(const ask of ['Show me my saved reminder schedules','Coach, what are my reminder presets?','What workout reminder presets do I have?','Do I have any saved reminder schedules?','What reminder schedules have I saved?','Can you list my saved reminder presets, please?',"What're my saved workout reminder schedules"])
  assert.match(R.presetReadback(ask,state),/Night shift/,ask);
 for(const ask of ['Show my reminders','What time is my reminder?','Delete my reminder presets','Save my reminder schedule as Night shift'])
  assert.equal(R.presetReadback(ask,state),null,ask);
 assert.deepEqual(state,before);
});

test('preset backup merges only valid named schedules and preserves local names and window details',()=>{
 const schedule=selected().settings;
 const local=R.savePreset(null,'Night shift',schedule);
 let other=R.savePreset(null,'NIGHT SHIFT',{...schedule,start:'09:00',end:'11:00'});
 other=R.savePreset(other,'Weekend',{...schedule,days:[0,6]});
 const merge=R.mergePresetBackup(local,other);
 assert.deepEqual({added:merge.added,kept:merge.kept,full:merge.full},{added:1,kept:1,full:0});
 assert.deepEqual(merge.next.presets,[local.presets[0],other.presets[1]]);
 const invalid={presets:[{name:'Broken',schedule:{...schedule,mode:'unknown'}}]};
 assert.throws(()=>R.mergePresetBackup(local,invalid),/Invalid reminder presets/);
 let full=local;for(let i=1;i<8;i++)full=R.savePreset(full,'Local '+i,schedule);
 assert.equal(R.mergePresetBackup(full,other).full,1);
});

test('backup restore never silently drops malformed or duplicate local reminder schedules',()=>{
 const schedule=selected().settings, valid=R.savePreset(null,'Night shift',schedule), entry=valid.presets[0];
 const incoming=R.savePreset(null,'Weekend',schedule);
 for(const local of [{presets:[entry,{name:'Broken',schedule:{}}]},{presets:[entry,{...entry,name:'NIGHT SHIFT'}]},{presets:[entry,...Array.from({length:8},(_,i)=>({...entry,name:'Extra '+i}))]},{}]){
   const before=JSON.stringify(local);
   assert.throws(()=>R.mergePresetBackup(local,incoming),/Existing reminder presets need review/);
   assert.equal(JSON.stringify(local),before);
 }
 assert.equal(R.mergePresetBackup(null,incoming).added,1);
 assert.equal(R.mergePresetBackup({presets:[]},incoming).added,1);
});

test('saving or removing a reminder schedule never silently drops damaged existing presets',()=>{
 const schedule=selected().settings, valid=R.savePreset(null,'Night shift',schedule), entry=valid.presets[0];
 for(const local of [{presets:[entry,{name:'Broken',schedule:{}}]},{presets:[entry,{...entry,name:'NIGHT SHIFT'}]},
   {presets:[entry,...Array.from({length:8},(_,i)=>({...entry,name:'Extra '+i}))]},{}]){
   const before=JSON.stringify(local);
   assert.throws(()=>R.savePreset(local,'Weekend',schedule),/Existing reminder presets need review/);
   assert.throws(()=>R.removePreset(local,'Night shift'),/Existing reminder presets need review/);
   assert.equal(JSON.stringify(local),before);
 }
 assert.equal(R.savePreset({presets:[]},'Weekend',schedule).presets.length,1);
 assert.deepEqual(R.removePreset(valid,'Night shift'),{presets:[]});
});

test('a reviewed reminder update replaces only the exact saved copy',()=>{
 const overnight=selected().settings, day={...overnight,start:'08:00',end:'11:00'};
 const original=R.savePreset(R.savePreset(null,'Night',overnight),'Day',day);
 const before=JSON.stringify(original);
 const next=R.replacePreset(original,'Day',{...day,start:'09:00',tone:'direct',pauseThrough:'2026-12-10'});
 assert.equal(JSON.stringify(original),before);
 assert.deepEqual(next.presets[0],original.presets[0]);
 assert.equal(next.presets[1].schedule.start,'09:00');
 assert.equal(next.presets[1].schedule.end,'11:00');
 assert.equal(next.presets[1].schedule.tone,undefined);
 assert.equal(next.presets[1].schedule.pauseThrough,undefined);
 assert.throws(()=>R.replacePreset(original,'day',day),/not found/);
 assert.throws(()=>R.replacePreset(original,'Day',day),/already matches/);
 assert.throws(()=>R.replacePreset(original,'Day',{...day,start:'11:00'}),/different valid times/);
 const damaged={presets:[...original.presets,{name:'Broken',schedule:{}}]};
 assert.throws(()=>R.replacePreset(damaged,'Day',day),/Existing reminder presets need review/);
});

// Phone notifications (owner report 2026-12-18: reminders never arrived while the app was closed).
test('upcoming reminder times for phone notifications follow the schedule, quiet hours, snooze, skips and logged workouts', () => {
  const R = require('../public/workout-reminders.js');
  const base = {enabled:true,mode:'custom',days:[1,3,5],start:'18:00',end:'22:00',quietFrom:'',quietUntil:'',snoozeMinutes:30,maxSnoozes:2};
  const mon = new Date(2027,0,4,12,0), hm = t => new Date(t).toTimeString().slice(0,5);
  const list = R.upcoming({settings:base}, mon, {days:8});
  assert.deepEqual(list.map(x => x.date), ['2027-01-04','2027-01-06','2027-01-08','2027-01-11']);
  assert.ok(list.every(x => hm(x.at) === '18:00'));
  assert.deepEqual(R.upcoming({settings:base}, new Date(2027,0,4,19,0), {days:3}).map(x => x.date), ['2027-01-06'], 'a window already open is not re-sent');
  assert.equal(hm(R.upcoming({settings:{...base,quietFrom:'17:00',quietUntil:'19:00'}}, mon, {days:1})[0].at), '19:00');
  assert.deepEqual(R.upcoming({settings:{...base,quietFrom:'17:00',quietUntil:'23:00'}}, mon, {days:1}), [], 'quiet hours covering the window send nothing');
  assert.deepEqual(R.upcoming({settings:base}, mon, {days:3, starts:[mon.getTime() - 3600e3]}).map(x => x.date), ['2027-01-06'], 'already trained today');
  assert.deepEqual(R.upcoming({settings:base}, mon, {days:3, completedDates:['2027-01-04']}).map(x => x.date), ['2027-01-06']);
  assert.deepEqual(R.upcoming({settings:base, action:{date:'2027-01-04', skipped:true}}, mon, {days:3}).map(x => x.date), ['2027-01-06']);
  const snoozed = R.upcoming({settings:base, action:{date:'2027-01-04', used:1, until:new Date(2027,0,4,19,30).getTime()}}, new Date(2027,0,4,19,0), {days:1});
  assert.equal(hm(snoozed[0].at), '19:30');
  assert.deepEqual(R.upcoming({settings:{...base,pauseThrough:'2027-01-06'}}, mon, {days:5}).map(x => x.date), ['2027-01-08']);
  assert.deepEqual(R.upcoming({settings:base}, mon, {days:5, isRest:d => d === '2027-01-06'}).map(x => x.date), ['2027-01-04','2027-01-08']);
  const prog = R.upcoming({settings:{...base,mode:'program'}}, mon, {days:7, isPlanned:d => d.getDay() === 2});
  assert.deepEqual(prog.map(x => x.date), ['2027-01-05']);
  assert.deepEqual(R.upcoming({settings:{...base,enabled:false}}, mon), []);
  assert.deepEqual(R.upcoming({settings:base}, mon, {paused:true}), []);
});

// Run the actual iPhone bridge implementation against controlled notification APIs.
const nativeRemindersSource=require('node:fs').readFileSync(require('node:path').join(__dirname,'../mobile/App.tsx'),'utf8');
function nativeReminderFixture(options={}){
  const now=Date.UTC(2026,11,26,12),pending=new Map([['rest-unrelated',{id:'rest-unrelated'}]]);
  const scheduleCalls=[],cancelCalls=[],blocked=[],receipts=[];
  const api={
    SchedulableTriggerInputTypes:{DATE:'date'},
    async getAllScheduledNotificationsAsync(){
      if(options.failRead)throw Error('read failed');
      return [...pending.keys()].map(identifier=>({identifier}));
    },
    async cancelScheduledNotificationAsync(id){
      cancelCalls.push(id);
      if(options.failCancel)throw Error('cancel failed');
      pending.delete(id);
    },
    async getPermissionsAsync(){
      if(options.failPermission)throw Error('permission failed');
      return {granted:!options.denied,canAskAgain:false};
    },
    async scheduleNotificationAsync(item){
      scheduleCalls.push(item);
      if(options.blockFirst&&scheduleCalls.length===1)await new Promise(resolve=>blocked.push(resolve));
      if(options.failSchedule===item.identifier)throw Error('schedule failed');
      pending.set(item.identifier,item);
      return item.identifier;
    }
  };
  const start=nativeRemindersSource.indexOf('// Workout reminders as phone notifications');
  const end=nativeRemindersSource.indexOf('// Owner device checks:',start);
  const bridgeStart=nativeRemindersSource.indexOf("case 'workoutReminders':");
  const bridge=nativeRemindersSource.slice(bridgeStart,nativeRemindersSource.indexOf("case 'watchCoachVoiceClear':",bridgeStart));
  const script=require('node:module').stripTypeScriptTypes(nativeRemindersSource.slice(start,end)+'\nasync function dispatch(m){const e={nativeEvent:{url:APP_URL}};switch(m.type){'+bridge+'}}');
  const DateFake=class extends Date{static now(){return now;}};
  const fixture=require('node:vm').runInNewContext(script+'\n({scheduleWorkoutReminders,dispatch})',{
    Date:DateFake,Notifications:api,APP_URL:'https://fixture.invalid/',ready:{current:true},
    emitGuided:(name,value)=>receipts.push({name,value}),
  });
  const item=(date,title)=>({id:'workout-reminder-'+date,at:Date.parse(date+'T12:00:00.000Z'),title,body:'Training window'});
  return {...fixture,pending,scheduleCalls,cancelCalls,blocked,receipts,item};
}
const drainReminders=()=>new Promise(resolve=>setImmediate(resolve));
test('overlapping native reminder changes cannot restore the earlier schedule after the later one',async()=>{
  const f=nativeReminderFixture({blockFirst:true});
  const first=f.scheduleWorkoutReminders([f.item('2026-12-27','Old')]);
  await drainReminders();
  assert.equal(f.blocked.length,1);
  const second=f.scheduleWorkoutReminders([f.item('2026-12-28','New')]);
  await drainReminders();
  f.blocked[0]();
  await Promise.all([first,second]);
  assert.deepEqual([...f.pending.keys()],['rest-unrelated','workout-reminder-2026-12-28']);
});
test('failed OS reminder deletion never claims reminders are disabled; a subsequent sync retries',async()=>{
  const opts={};const f=nativeReminderFixture(opts);
  assert.equal((await f.scheduleWorkoutReminders([f.item('2026-12-27','Old')])).ok,true);
  opts.failCancel=true;
  const failed=await f.scheduleWorkoutReminders([]);
  assert.equal(failed.ok,false);
  assert.equal(f.pending.size,2);
  opts.failCancel=false;
  const retried=await f.scheduleWorkoutReminders([]);
  assert.equal(retried.ok,true);
  assert.deepEqual([...f.pending.keys()],['rest-unrelated']);
});
test('unable to read OS notification inventory refuses a new schedule without claiming success',async()=>{
  const f=nativeReminderFixture({failRead:true});
  const failed=await f.scheduleWorkoutReminders([f.item('2026-12-27','New')]);
  assert.equal(failed.ok,false);
  assert.equal(f.scheduleCalls.length,0);
});
test('an OS permission-check exception returns a failed reminder receipt instead of leaving the bridge waiting',async()=>{
  const f=nativeReminderFixture({failPermission:true});
  const failed=await f.scheduleWorkoutReminders([f.item('2026-12-27','New')]);
  assert.equal(failed.ok,false);
  assert.equal(f.scheduleCalls.length,0);
});


test('the latest of 25 rapid native reminder edits wins and only its receipt is emitted',async()=>{
  const f=nativeReminderFixture({blockFirst:true});
  const work=[f.dispatch({type:'workoutReminders',items:[f.item('2026-12-27','first')]})];
  await drainReminders();
  for(let i=1;i<25;i++)work.push(f.dispatch({type:'workoutReminders',items:[f.item('2026-12-28','revision '+i)]}));
  f.blocked[0]();
  await Promise.all(work);
  assert.equal(f.scheduleCalls.length,2,'skip the obsolete queued schedules');
  assert.equal(f.pending.get('workout-reminder-2026-12-28').content.title,'revision 24');
  assert.deepEqual([...f.pending.keys()],['rest-unrelated','workout-reminder-2026-12-28']);
  assert.equal(f.receipts.length,1);
  assert.equal(f.receipts[0].value.ok,true);
  assert.equal(f.receipts[0].value.count,1);
});
test('native notification permission denial and partial scheduling are accurately reported',async()=>{
  const denied=nativeReminderFixture({denied:true});
  const result=await denied.scheduleWorkoutReminders([denied.item('2026-12-27','Routine')]);
  assert.equal(result.ok,false);
  assert.equal(result.cause,'notifications-denied');
  const partial=nativeReminderFixture({failSchedule:'workout-reminder-2026-12-28'});
  const other=await partial.scheduleWorkoutReminders([partial.item('2026-12-27','One'),partial.item('2026-12-28','Two')]);
  assert.equal(other.ok,false);
  assert.equal(other.count,1);
  assert.equal(other.cause,'some-not-scheduled');
  assert.equal(partial.pending.size,2);
});
