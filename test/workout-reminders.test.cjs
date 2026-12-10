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


test('phone alert planning is opt-in, bounded, local and never replays an elapsed reminder',()=>{
 const state=selected({phoneAlerts:true,start:'18:00',end:'22:00',days:[1,3,5]});
 const now=at(2026,12,7,17);
 const alerts=R.phoneAlertPlan(state,now);
 assert.equal(alerts[0].id,'2026-12-07');
 assert.equal(alerts[0].at,+at(2026,12,7,18));
 assert.equal(alerts[1].id,'2026-12-09');
 assert.ok(alerts.length<=14);
 assert.deepEqual(R.phoneAlertPlan(selected(),now),[]);
 assert.deepEqual(R.phoneAlertPlan(state,now,{paused:true}),[]);
 assert.equal(R.phoneAlertPlan(state,at(2026,12,7,19))[0].id,'2026-12-09');
 assert.equal(R.phoneAlertPlan(state,now,{active:true})[0].id,'2026-12-09');
 assert.equal(R.phoneAlertPlan(state,now,{starts:[+at(2026,12,7,12)]})[0].id,'2026-12-09');
 assert.equal(R.phoneAlertPlan(state,now,{isRest:d=>d==='2026-12-07'})[0].id,'2026-12-09');
 assert.equal(R.phoneAlertPlan({...state,action:{date:'2026-12-07',skipped:true}},now)[0].id,'2026-12-09');
 assert.equal(R.phoneAlertPlan({...state,action:{date:'2026-12-07',until:+at(2026,12,7,19,30),used:1}},at(2026,12,7,19))[0].at,+at(2026,12,7,19,30));
 assert.equal(R.phoneAlertPlan(selected({...state.settings,pauseThrough:'2026-12-09'}),now)[0].id,'2026-12-11');
 assert.equal(R.phoneAlertPlan(selected({...state.settings,quietFrom:'17:00',quietUntil:'19:30'}),now)[0].at,+at(2026,12,7,19,30));
 const overnight=selected({phoneAlerts:true,start:'22:00',end:'04:00',quietFrom:'21:00',quietUntil:'00:30'});
 assert.equal(R.phoneAlertPlan(overnight,at(2026,12,7,21))[0].at,+at(2026,12,8,0,30));
 const prior={...state,action:{date:'2026-12-07',used:1}};
 assert.deepEqual(R.updateSettings(prior,{...state.settings,phoneAlerts:false}).action,prior.action);
});
test('phone alert planning follows the device zone and calendar rotations across DST',()=>{
 const previous=process.env.TZ;
 try{
  const state=selected({phoneAlerts:true,start:'18:00',end:'22:00',days:[1]});
  process.env.TZ='America/New_York';
  const now=new Date('2026-12-07T15:00:00Z');
  assert.equal(R.phoneAlertPlan(state,now)[0].at,Date.parse('2026-12-07T23:00:00Z'));
  process.env.TZ='America/Los_Angeles';
  assert.equal(R.phoneAlertPlan(state,now)[0].at,Date.parse('2026-12-08T02:00:00Z'));
  process.env.TZ='America/New_York';
  const rotation=selected({phoneAlerts:true,mode:'rotation',rotation:{anchor:'2026-03-07',pattern:'train, rest'},start:'22:00',end:'04:00',quietFrom:'23:30',quietUntil:'00:30'});
  const alerts=R.phoneAlertPlan(rotation,new Date('2026-03-07T18:00:00Z'));
  assert.equal(alerts[0].at,Date.parse('2026-03-08T03:00:00Z'));
  assert.equal(alerts[1].at,Date.parse('2026-03-10T02:00:00Z'));
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});


test('DST clock gaps use the first existing eligible minute, and repeated hours do not replay alerts',()=>{
 const previous=process.env.TZ;
 process.env.TZ='America/New_York';
 try{
  const spring=selected({phoneAlerts:true,days:[0],start:'02:30',end:'03:15'});
  const springNow=new Date('2026-03-08T05:00:00Z');
  assert.equal(R.phoneAlertPlan(spring,springNow)[0].at,Date.parse('2026-03-08T07:00:00Z'));
  const quiet=selected({...spring.settings,quietFrom:'00:00',quietUntil:'03:10'});
  assert.equal(R.phoneAlertPlan(quiet,springNow)[0].at,Date.parse('2026-03-08T07:10:00Z'));
  const nonexistent=selected({...spring.settings,start:'02:00',end:'02:45'});
  assert.equal(R.phoneAlertPlan(nonexistent,springNow)[0].id,'2026-03-15');
  const fall=selected({...spring.settings,start:'01:15',end:'01:45'});
  assert.equal(R.phoneAlertPlan(fall,new Date('2026-11-01T04:00:00Z'))[0].at,Date.parse('2026-11-01T05:15:00Z'));
  assert.equal(R.phoneAlertPlan(fall,new Date('2026-11-01T06:00:00Z'))[0].id,'2026-11-08');
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('mocked native reminder reconciliation verifies receipts, isolates rest alerts and rejects duplicate dates',async()=>{
 const fs=require('node:fs');
 const native=fs.readFileSync(require.resolve('../mobile/App.tsx'),'utf8');
 const start=native.indexOf('const WORKOUT_ALERT_PREFIX'),end=native.indexOf("// react-native-webview's class typings");
 assert.ok(start>=0&&end>start);
 // Exercise the actual scheduling function with a notification API fixture.
 // Only TypeScript annotations in this isolated function are removed.
 const source=native.slice(start,end)
  .replace('let workoutAlertQueue: Promise<unknown>','let workoutAlertQueue')
  .replace('raw: unknown, requestPermission: boolean','raw, requestPermission')
  .replace('new Map<string, number>()','new Map()')
  .replaceAll('new Set<string>()','new Set()');
 const rows=new Map([['rest-other',{identifier:'rest-other'}]]);
 let granted=false,asks=0,scheduled=0,drop=false,cancels=0;
 const notifications={
  SchedulableTriggerInputTypes:{DATE:'date'},
  getPermissionsAsync:async()=>({granted,canAskAgain:true}),
  requestPermissionsAsync:async()=>{asks++;granted=true;return {granted,canAskAgain:false};},
  getAllScheduledNotificationsAsync:async()=>[...rows.values()],
  cancelScheduledNotificationAsync:async id=>{cancels++;rows.delete(id);},
  scheduleNotificationAsync:async q=>{scheduled++;if(!drop)rows.set(q.identifier,q);return q.identifier;}
 };
 const sync=new Function('Notifications',source+'\nreturn syncWorkoutAlerts;')(notifications);
 const now=Date.now(),first={id:'2026-12-11',at:now+86400000},second={id:'2026-12-12',at:now+172800000};
 assert.equal((await sync([first],false)).status,'permission-required');assert.equal(asks,0);assert.equal(scheduled,0);
 assert.deepEqual(await sync([first],true),{status:'scheduled',count:1});assert.equal(asks,1);
 await sync([first],false);assert.equal(scheduled,1);
 assert.equal((await sync([first,{...first,at:first.at+60000}],false)).status,'invalid');
 assert.equal((await sync([{...first,id:'2026-02-30'}],false)).status,'invalid');
 assert.equal(rows.size,2);
 assert.deepEqual(await sync([second],false),{status:'scheduled',count:1});assert.equal(cancels,1);
 assert.ok(rows.has('rest-other'));
 drop=true;assert.equal((await sync([first],false)).status,'error');
 drop=false;assert.deepEqual(await sync([first],false),{status:'scheduled',count:1});
 assert.deepEqual(await sync([],false),{status:'scheduled',count:0});assert.ok(rows.has('rest-other'));
 await Promise.all([sync([first],false),sync([second],false)]);
 assert.equal(rows.size,2);assert.ok([...rows.keys()].some(k=>k.includes(second.id)));
 granted=false;assert.deepEqual(await sync([first],false),{status:'permission-required',count:0});assert.equal(rows.size,1);
});


test('native notification tap accepts only the default action for a tagged workout reminder',()=>{
 const fs=require('node:fs');
 const native=fs.readFileSync(require.resolve('../mobile/App.tsx'),'utf8');
 const start=native.indexOf('function workoutReminderTap('),end=native.indexOf('const BRIDGE =',start);
 assert.ok(start>=0&&end>start);
 const helper=native.slice(start,end).replace('response: Notifications.NotificationResponse | null','response');
 const tap=new Function('Notifications','WORKOUT_ALERT_PREFIX',helper+'\nreturn workoutReminderTap;')({DEFAULT_ACTION_IDENTIFIER:'default'},'beyondrep-workout-reminder:');
 const id='beyondrep-workout-reminder:2026-12-11:123';
 const valid={actionIdentifier:'default',notification:{request:{identifier:id,content:{data:{kind:'beyondrep-workout-reminder'}}}}};
 assert.equal(tap(valid),id);
 assert.equal(tap({...valid,actionIdentifier:'dismiss'}),null);
 for(const request of [{identifier:'rest-alert',content:{data:{kind:'beyondrep-workout-reminder'}}},{identifier:id,content:{data:{kind:'other'}}},{identifier:id,content:{}},{identifier:id}])
  assert.equal(tap({...valid,notification:{request}}),null);
 assert.equal(tap(null),null);
});
test('opening workout reminder never interrupts an active session or acts before app load',()=>{
 const fs=require('node:fs');
 const web=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
 const start=web.indexOf('function openWorkoutReminderFromPhone()'),end=web.indexOf('window.addEventListener("rw-workout-reminder-open"',start);
 assert.ok(start>=0&&end>start);
 const events=[];
 const fixture=new Function('go','toast','refreshWorkoutReminder','let appLoaded=true,ACTIVE=null;\n'+web.slice(start,end)+'\nreturn {open:openWorkoutReminderFromPhone,set:(loaded,active)=>{appLoaded=loaded;ACTIVE=active;}};')(x=>events.push(['go',x]),x=>events.push(['toast',x]),()=>events.push(['refresh']));
 fixture.open();assert.deepEqual(events,[['go','today'],['refresh']]);
 events.length=0;fixture.set(true,{id:'active'});fixture.open();
 assert.equal(events.length,1);assert.equal(events[0][0],'toast');
 events.length=0;fixture.set(false,null);fixture.open();assert.deepEqual(events,[]);
});


test('web notification bridge retries missing acknowledgements and ignores stale responses',()=>{
 const fs=require('node:fs');
 const web=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
 const start=web.indexOf('let workoutPhoneAlertKey='),end=web.indexOf('function plannedReminderDate(',start);
 assert.ok(start>=0&&end>start);
 let now=1000000,alerts=[{id:'2026-12-11',at:2000000}],send=true;
 const sent=[],events={},status={textContent:''};
 class Clock extends Date {constructor(){super(now);}static now(){return now;}}
 const window={RW_NATIVE:{workoutReminders:true},RWWorkoutReminders:{phoneAlertPlan:()=>alerts},addEventListener:(name,fn)=>events[name]=fn};
 const sync=new Function('window','RWWorkoutReminders','NATIVE','document','Date','native','$','workoutReminders','appLoaded','ACTIVE','S','SESS','plannedReminderDate','go','toast','refreshWorkoutReminder',web.slice(start,end)+'\nreturn syncWorkoutPhoneAlerts;')(window,window.RWWorkoutReminders,()=>true,{hidden:false},Clock,m=>{sent.push(m);return send;},()=>status,{settings:{enabled:true,phoneAlerts:true}},true,null,{},[],()=>true,()=>{},()=>{},()=>{});
 const ack=(index,data)=>events['rw-workout-reminders']({detail:{id:sent[index].id,...data}});
 sync();assert.equal(sent.length,1);assert.match(status.textContent,/Checking/);
 sync();assert.equal(sent.length,1);
 now+=30000;sync();assert.match(status.textContent,/timed out/);
 ack(0,{status:'scheduled',count:5});assert.match(status.textContent,/timed out/);
 events['rw-workout-reminders']({detail:{id:'',status:'scheduled',count:5}});assert.match(status.textContent,/timed out/);
 now+=59000;sync();assert.equal(sent.length,1);
 now+=1000;sync();assert.equal(sent.length,2);
 ack(1,{status:'scheduled',count:1});sync();assert.equal(sent.length,2);assert.match(status.textContent,/1 upcoming/);
 alerts=[];sync();assert.equal(sent.length,3);assert.match(status.textContent,/Checking/);
 ack(1,{status:'scheduled',count:1});assert.match(status.textContent,/Checking/);
 ack(2,{status:'permission-required'});now+=120000;sync();assert.equal(sent.length,3);assert.match(status.textContent,/not allowed/);
 sync(true,true);assert.equal(sent.length,4);assert.equal(sent[3].requestPermission,true);
 ack(3,{status:'error'});sync();assert.equal(sent.length,4);assert.match(status.textContent,/retry/);
 now+=60000;send=false;sync();assert.equal(sent.length,5);assert.match(status.textContent,/Could not contact/);
 now+=60000;send=true;sync();ack(5,{status:'scheduled',count:0});
 assert.equal(sent.length,6);assert.match(status.textContent,/No upcoming/);
});


test('opt-in phone follow-ups respect cadence, cutoff, quiet time, workout completion and manual actions',()=>{
 const state=selected({phoneAlerts:true,phoneRepeatMinutes:30,start:'18:00',end:'22:00',days:[1,3,5]});
 const now=at(2026,12,7,17),date='2026-12-07';
 const plan=(s=state,t=now,flags={})=>R.phoneAlertPlan(s,t,flags);
 const today=list=>list.filter(x=>x.id===date).map(x=>[x.at,x.slot||0]);
 const t=(h,m=0,d=7)=>+at(2026,12,d,h,m);
 assert.deepEqual(today(plan()),[[t(18),0],[t(18,30),1],[t(19),2],[t(19,30),3]]);
 assert.deepEqual(today(plan(state,at(2026,12,7,18,40))),[[t(19),2],[t(19,30),3]]);
 assert.deepEqual(today(plan(selected({...state.settings,quietFrom:'18:20',quietUntil:'19:10'}))),[[t(18),0],[t(19,30),3]]);
 assert.deepEqual(today(plan(selected({...state.settings,end:'19:00'}))),[[t(18),0],[t(18,30),1]]);
 assert.deepEqual(today(plan(state,at(2026,12,7,18,40),{starts:[t(18,10)]})),[]);
 assert.deepEqual(today(plan(state,at(2026,12,7,18,40),{active:true})),[]);
 assert.deepEqual(today(plan({...state,action:{date,skipped:true}})),[]);
 assert.deepEqual(today(plan({...state,action:{date,until:t(19,20),used:1}},at(2026,12,7,19))),[[t(19,20),0],[t(19,50),1],[t(20,20),2],[t(20,50),3]]);
 assert.deepEqual(today(plan(selected({...state.settings,start:'23:30',end:'01:00'}),at(2026,12,7,22))),[[t(23,30),0],[t(0,0,8),1],[t(0,30,8),2]]);
 assert.equal(today(plan(selected({...state.settings,phoneRepeatMinutes:0}))).length,1);
 assert.equal(plan(selected({...state.settings,days:[0,1,2,3,4,5,6]})).length,56);
 assert.throws(()=>selected({...state.settings,phoneRepeatMinutes:1}),/repeat interval/);
 const action={date,used:1,until:t(19)};
 assert.deepEqual(R.updateSettings({...state,action},{...state.settings,phoneRepeatMinutes:60}).action,action);
});
test('native repeat slots are independently validated, deduplicated and cancelled without affecting rest alarms',async()=>{
 const fs=require('node:fs');
 const native=fs.readFileSync(require.resolve('../mobile/App.tsx'),'utf8');
 const start=native.indexOf('const WORKOUT_ALERT_PREFIX'),end=native.indexOf("// react-native-webview's class typings");
 assert.ok(start>=0&&end>start);
 const source=native.slice(start,end).replace('let workoutAlertQueue: Promise<unknown>','let workoutAlertQueue').replace('raw: unknown, requestPermission: boolean','raw, requestPermission').replace('new Map<string, number>()','new Map()').replaceAll('new Set<string>()','new Set()');
 const rows=new Map([['rest-other',{identifier:'rest-other'}]]);
 let calls=0;
 const notifications={SchedulableTriggerInputTypes:{DATE:'date'},getPermissionsAsync:async()=>({granted:true,canAskAgain:true}),getAllScheduledNotificationsAsync:async()=>[...rows.values()],cancelScheduledNotificationAsync:async id=>{rows.delete(id);},scheduleNotificationAsync:async q=>{calls++;rows.set(q.identifier,q);return q.identifier;}};
 const sync=new Function('Notifications',source+'\nreturn syncWorkoutAlerts;')(notifications);
 const now=Date.now(),base={id:'2026-12-11',at:now+86400000},alerts=Array.from({length:4},(_,slot)=>({...base,slot,at:base.at+slot*1800000}));
 assert.deepEqual(await sync(alerts,false),{status:'scheduled',count:4});assert.equal(rows.size,5);
 await sync(alerts,false);assert.equal(calls,4);
 assert.equal((await sync([alerts[0],{...alerts[0],at:base.at+60000}],false)).status,'invalid');
 assert.equal((await sync([alerts[0],{...alerts[0],slot:1}],false)).status,'invalid');
 assert.equal((await sync([{...base,slot:4}],false)).status,'invalid');
 assert.deepEqual(await sync(alerts.slice(2),false),{status:'scheduled',count:2});assert.equal(rows.size,3);
 assert.deepEqual(await sync([],false),{status:'scheduled',count:0});assert.ok(rows.has('rest-other'));
 const many=Array.from({length:56},(_,i)=>({id:'2026-12-'+String(10+Math.floor(i/4)),slot:i%4,at:now+3600000+Math.floor(i/4)*86400000+(i%4)*1800000}));
 assert.deepEqual(await sync(many,false),{status:'scheduled',count:56});
 assert.equal((await sync([...many,{...base,at:now+1000}],false)).status,'invalid');assert.equal(rows.size,57);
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
