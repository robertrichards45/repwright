const test=require('node:test'),assert=require('node:assert/strict');const P=require('../public/workout-phases');
const workout=(done=false)=>({exercises:[{kind:'strength',sets:[{t:'n',done}]}]});
test('strength, cardio, general and recovery suggestions are distinct; no guessed load',()=>{for(const c of ['upper','lower','full','cardio','general','recovery']){const p=P.plan('warmup',c,workout());assert.ok(p.steps.length>=2);assert.equal(p.warning,null);assert.equal(p.minutes,5);}assert.match(P.plan('warmup','upper').steps[1],/confirmed working weight/);assert.match(P.plan('warmup','cardio').steps[1],/easy pace/);assert.match(P.plan('cooldown','cardio').steps[0],/ease the pace/);});
test('warning symptoms stop suggestions, restrictions and low readiness preserve easy effort',()=>{const w={...workout(),readiness:{level:'urgent'}};assert.equal(P.plan('warmup','upper',w).steps.length,0);assert.throws(()=>P.change(w,{phase:'warmup',action:'performed',minutes:5,category:'upper'}));assert.ok(P.plan('warmup','full',workout(),['knee']).restricted);assert.ok(P.plan('cooldown','full',{...workout(),readiness:{level:'reduce'}}).restricted);assert.ok(P.plan('cooldown','full',{exercises:[{skipped:'pain'}]}).warning);});
test('phase order and active timers; existing typed warmup sets do not count as working sets',()=>{assert.equal(P.canChange(workout(),'cooldown'),false);assert.equal(P.canChange(workout(true),'warmup'),false);assert.equal(P.canChange(workout(true),'cooldown'),true);assert.equal(P.canChange({...workout(true),interval:{}},'cooldown'),false);assert.equal(P.canChange({exercises:[{kind:'strength',sets:[{t:'w',done:true}]}]},'warmup'),true);assert.equal(P.hasWork({exercises:[{kind:'cardio',sets:[{min:'3'}]}]}),true);});
test('warm-up phase timer is exposed only for cardio sessions',()=>{
 assert.equal(P.phaseTimerAllowed(workout(),'warmup','upper'),false);
 assert.equal(P.phaseTimerAllowed({exercises:[{kind:'cardio',sets:[{min:'10'}]}]},'warmup','cardio'),true);
 assert.equal(P.phaseTimerAllowed({exercises:[{kind:'strength',sets:[{t:'n'}]}],phaseActivities:{version:1,warmup:'spin-bike-steady'}},'warmup','full'),true,'an explicit cardio warm-up works in a mixed session');
 assert.equal(P.phaseTimerAllowed({exercises:[{kind:'strength',sets:[{t:'n'}]}],phaseItems:{version:1,warmup:[{kind:'cardio',sets:[{min:'5'}]}]}},'warmup','full'),false,'saved cardio warm-up rows use their exact row timer, not a whole-phase timer');
 assert.equal(P.phaseTimerAllowed({exercises:[{kind:'strength',sets:[{t:'n'}]}],authoredWarmup:{version:1,steps:[{kind:'warmup',name:'Bike',type:'cardio'}]}},'warmup','full'),true,'an authored cardio warm-up works in a mixed session');
 assert.equal(P.phaseTimerAllowed({exercises:[{kind:'strength',sets:[{t:'n'}]}]},'warmup','full'),false,'generated strength guidance stays timerless');
 assert.equal(P.phaseTimerAllowed({exercises:[{kind:'strength',sets:[{t:'n'}]}]},'cooldown','upper'),true);
});
test('only explicit actual duration recorded; no mutation or automatic completion',()=>{const w=workout();for(const minutes of ['',0,-1,Infinity,'5 min','2x',61])assert.throws(()=>P.change(w,{phase:'warmup',action:'performed',minutes,category:'upper'}));assert.deepEqual(P.summary(w),[]);const x=P.change(w,{phase:'warmup',action:'performed',minutes:'4.5',category:'upper'},100);assert.deepEqual(x,{version:1,warmup:{status:'performed',category:'upper',minutes:4.5,at:100}});assert.equal(w.prePost,undefined);assert.equal(w.exercises[0].sets[0].done,false);});
test('skip and undo preserve unrelated data; duplicate records rejected',()=>{let w=workout();w.prePost=P.change(w,{phase:'warmup',action:'skipped',category:'general'},100);assert.deepEqual(P.summary(w),['Warm-up: skipped']);assert.throws(()=>P.change(w,{phase:'warmup',action:'performed',category:'general',minutes:5}));w.prePost=P.change(w,{phase:'warmup',action:'undo'});assert.deepEqual(P.summary(w),[]);w.exercises[0].sets[0].done=true;w.prePost=P.change(w,{phase:'cooldown',action:'performed',minutes:3,category:'upper'},200);assert.deepEqual(P.summary(w),['Cool-down: 3 min (reported performed)']);});
test('untrusted backup phase fields cannot inject markup or false records',()=>{const w={...workout(),prePost:{version:1,warmup:{status:'performed',category:'<script>',minutes:5,at:1},cooldown:{status:'performed',category:'general',minutes:'5',at:1}}};assert.deepEqual(P.summary(w),[]);assert.doesNotMatch(P.render(w,'<script>'),/<script>/);});

test('phase timer is optional, bounded, pauseable, persisted and never auto-completes',()=>{
 let w=workout();w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'start',minutes:'5'},1000);
 assert.equal(P.timerView(w,61000).left,240);assert.deepEqual(P.summary(w),[]);
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'pause'},61000);
 assert.equal(P.timerView(w,601000).elapsed,60);
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'resume'},601000);
 assert.equal(P.timerView(w,1001000).elapsed,300);assert.deepEqual(P.summary(w),[]);
 const restored=JSON.parse(JSON.stringify(w));assert.equal(P.timerView(restored,2001000).left,0);
 restored.phaseTimer=P.timerChange(restored,{phase:'warmup',action:'review'},2001000);
 assert.equal(restored.phaseTimer.status,'review');assert.equal(restored.phaseTimer.elapsed,300);
 assert.deepEqual(P.summary(restored),[]);
});
test('phase timer rejects invalid duration, overlaps, and stale or unsafe phase; discard remains possible',()=>{
 const w=workout();for(const minutes of [0,16,'1.5','x',null])assert.throws(()=>P.timerChange(w,{phase:'warmup',action:'start',minutes},1000));
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'start',minutes:2},1000);
 assert.throws(()=>P.timerChange(w,{phase:'warmup',action:'start',minutes:2},1000));
 w.exercises[0].sets[0].done=true;assert.throws(()=>P.timerChange(w,{phase:'warmup',action:'review'},2000));
 assert.equal(P.timerChange(w,{phase:'warmup',action:'discard'},2000),null);
 assert.equal(P.timer({...w,phaseTimer:{...w.phaseTimer,target:Infinity}}),null);
});
test('clock rollback never creates negative time; timer control does not mutate workout',()=>{
 const w=workout();w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'start',minutes:1},10000);const before=JSON.stringify(w);
 assert.equal(P.timerView(w,5000).elapsed,0);assert.equal(P.timerView(w,900000).left,0);assert.equal(JSON.stringify(w),before);
});

const rampEx=(w,u='lb',extra={})=>({kind:'strength',sets:[{t:'n',w,u,done:false}],...extra});
test('barbell ramp uses confirmed working unit and achievable non-fatiguing loads, never historical targets',()=>{
 const p=P.barbellRamp(rampEx('225'),'bb+rk',45,[45,25,10,5,2.5]);
 assert.equal(p.reason,'ok');assert.deepEqual(p.sets.map(z=>z.w),[45,100,145,180]);assert.ok(p.sets.every(z=>z.u==='lb'&&z.w<225));
 const k=P.barbellRamp(rampEx('100','kg'),'bb+rk',45,[45,25,10,5,2.5]);assert.ok(k.sets.length>1&&k.sets.every(z=>z.u==='kg'&&z.w<100));
 assert.deepEqual(P.barbellRamp(rampEx(''),'bb',45,[45]).sets,[]);assert.equal(P.barbellRamp(rampEx('225','?'),'bb',45,[45]).reason,'target');
});
test('ramp does not invent dumbbell machine or ambiguous equipment loads or replace completed work',()=>{
 for(const equipment of ['db','mc','bb|db','sm',''])assert.equal(P.barbellRamp(rampEx(225),equipment,45,[45]).reason,'manual');
 for(const extra of [{sides:true},{timed:true},{assisted:true}])assert.equal(P.barbellRamp(rampEx(225,'lb',extra),'bb',45,[45]).reason,'manual');
 assert.equal(P.barbellRamp(rampEx(225,'lb',{sets:[{t:'n',w:225,u:'lb',done:true}]}),'bb',45,[45]).reason,'started');
 assert.equal(P.barbellRamp(rampEx(35),'bb',45,[45]).reason,'light');
 assert.equal(P.barbellRamp(rampEx(225),'bb',0,[45]).reason,'equipment');
 assert.deepEqual(P.barbellRamp(rampEx(225),'bb',45,[]).sets,[{w:45,u:'lb',r:8}]);
});

test('Coach phase operations share timer ordering and still require actual completed minutes',()=>{
 const w=workout();
 assert.match(P.coachStatus(w,'warmup','guide','upper'),/comfortably light load/);
 assert.match(P.coachStatus(w,'cooldown','status','upper'),/after working sets/);
 const start=P.changeFields(w,{phase:'warmup',action:'timer',mode:'start',minutes:5},1000);
 assert.equal(start.phaseTimer.target,300);
 w.phaseTimer=start.phaseTimer;
 assert.throws(()=>P.changeFields(w,{phase:'warmup',action:'performed',minutes:4,category:'upper'},3000),/Review elapsed/);
 assert.match(P.coachStatus(w,'warmup','status','upper',[],61000),/240 seconds/);
 w.phaseTimer=P.changeFields(w,{phase:'warmup',action:'timer',mode:'review'},61000).phaseTimer;
 const done=P.changeFields(w,{phase:'warmup',action:'performed',minutes:2,category:'upper'},62000);
 assert.equal(done.prePost.warmup.minutes,2);assert.equal(done.phaseTimer,null);
 assert.equal(P.records(w).warmup,undefined);
});

test('phase completion cue is keyed to an eligible timer and never creates a record',()=>{
 const w={...workout(),id:'plan-a'};
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'start',minutes:1},1000);
 assert.equal(P.timerReached(w,P.timerView(w,60500)),null);
 const completed=P.timerReached(w,P.timerView(w,61000));
 assert.match(completed.message,/Warm-up time reached/);
 assert.deepEqual(P.timerReached(w,P.timerView(w,180000)),completed);
 assert.equal(P.timerReached({...w,readiness:{level:'urgent'}},P.timerView(w,61000)),null);
 assert.equal(P.records(w).warmup,undefined);
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'review'},61500);
 assert.equal(P.timerReached(w,P.timerView(w,62000)),null);
});

test('planned-day preview is optional, sanitized and shares mixed-workout cues without recording activity',()=>{
 const day={name:'<script>unsafe</script>',items:[{kind:'main',sets:3},{kind:'cardio',sets:1}]},before=JSON.stringify(day);
 const preview=P.renderPlannedDay(day,['reported limitation']);
 assert.match(preview,/confirmed working weight/);
 assert.match(preview,/Do not start with a hard interval/);
 assert.match(preview,/ease the pace/);
 assert.match(preview,/reported limitations/);
 assert.match(preview,/Saved phase times contribute to the workout estimate/);
 assert.doesNotMatch(preview,/<script>|reported limitation<\/li>/);
 assert.equal(JSON.stringify(day),before);
 assert.equal(P.renderPlannedDay({items:[{kind:'warmup'}]}),'');
 assert.doesNotMatch(P.plan('warmup','general',{exercises:[{kind:'strength'},{kind:'cardio',skipped:'busy'}]}).steps.join(' '),/hard interval/);
 assert.equal(P.plan('cooldown','general',{exercises:[{kind:'cardio'}],readiness:{level:'urgent'}}).steps.length,0);
});

test('optional authored targets are bounded and never become performed phase data',()=>{
 const targets=P.readTargets({warmup:' 7 ',cooldown:'4'});
 assert.deepEqual(targets,{version:1,warmup:7,cooldown:4});
 assert.equal(P.readTargets({warmup:'',cooldown:' '}),null);
 for(const bad of ['0','16','4.5','1e1','+3','-1','8min','abc'])assert.throws(()=>P.readTargets({warmup:bad}),/whole number/);
 const w={...workout(),phaseTargets:targets};
 assert.deepEqual(P.summary(w),[]);
 assert.deepEqual(P.targetSummary(w),['Warm-up target: 7 min (optional)','Cool-down target: 4 min (optional)']);
 assert.deepEqual(P.historySummary(w),['Warm-up: Planned 7 min · not logged','Cool-down: Planned 4 min · not logged']);
 w.prePost=P.change(w,{phase:'warmup',action:'performed',minutes:2.5,category:'upper'},1);
 assert.deepEqual(P.summary(w),['Warm-up: 2.5 min (reported performed)']);
 assert.deepEqual(P.historySummary(w),['Warm-up: Planned 7 min · 2.5 min (reported performed)','Cool-down: Planned 4 min · not logged']);
 assert.equal(P.scheduledTargets({phaseTargets:{version:1,warmup:'7',cooldown:-4}}),null);
 assert.equal(P.scheduledTargets({phaseTargets:{version:2,warmup:7}}),null);
 assert.doesNotMatch(P.render({...w,prePost:null,readiness:{level:'urgent'}},'full'),/Start warm-up timer/);
});


test('legacy warm-up notes appear inside preparations as escaped reference, not another timer or activity',()=>{
  const note='<b>Rehearse with an empty bar</b>', targets={version:1,warmup:7,cooldown:4};
  const day={name:'Strength',items:[{kind:'warmup',note},{kind:'strength'}],phaseTargets:targets};
  for(const markup of [P.renderPlannedDay(day),P.render({...workout(),warmupNote:note,phaseTargets:targets},'upper')]){
    assert.match(markup,/aria-label="Plan warm-up note"/);
    assert.match(markup,/&lt;b&gt;Rehearse with an empty bar&lt;\/b&gt;/);
    assert.doesNotMatch(markup,/<b>Rehearse with an empty bar<\/b>/);
    assert.match(markup,/Optional planned target: 7 min/);
    assert.doesNotMatch(markup,/· 10 min|reported performed/);
    assert.match(markup,/does not set a timer or record activity/);
  }
  assert.doesNotMatch(P.render({...workout(),warmupNote:note,readiness:{level:'urgent'}},'upper'),/Plan warm-up note/);
});

test('Guided Coach orders optional planned phases, preserves note privacy, and never logs them',()=>{
  const w=workout(), next={e:w.exercises[0]};
  // BR3-28.01: without a planned warm-up the default is an optional general offer; with the offer off, nothing.
  assert.equal(P.nextGuidedCue(w,next,Date.now(),{offerGeneral:false}),null);
  assert.equal(P.nextGuidedCue(w,next).general,true);
  w.warmupNote='Private movements <custom note>';
  const note=P.nextGuidedCue(w,next);
  assert.equal(note.phase,'warmup');
  assert.equal(note.showNote,true);
  assert.doesNotMatch(note.message,/Private|custom note/);
  assert.match(P.render(w,'general',[],true),/Private movements &lt;custom note&gt;/);
  w.phaseTargets={version:1,warmup:7,cooldown:4};
  assert.match(P.nextGuidedCue(w,next).message,/optional target is 7 minutes/);
  w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'start',minutes:7},1000);
  assert.match(P.nextGuidedCue(w,next,2000).message,/timer is running/);
  assert.match(P.nextGuidedCue(w,next,421000).message,/only what you actually did/);
  assert.equal(w.prePost,undefined);
  delete w.phaseTimer;
  w.prePost=P.change(w,{phase:'warmup',action:'skipped',category:'general'},2000);
  assert.equal(P.nextGuidedCue(w,next),null);
  w.exercises[0].sets[0].done=true;
  assert.match(P.nextGuidedCue(w,null).message,/cool-down.*4 minutes/);
  assert.deepEqual(Object.keys(P.records(w)),['warmup']);
  w.readiness={level:'urgent'};
  assert.match(P.nextGuidedCue(w,null).message,/Stop exercising/);
  w.interval={};
  assert.equal(P.nextGuidedCue(w,null),null);
});

test('saved warm-up readback is explicit, bounded, read-only and respects readiness',()=>{
 const w={...workout(),warmupNote:"Easy march.\nThen light rehearsal."};
 const before=structuredClone(w);
 assert.equal(P.savedWarmupStatus(w,'upper'),'Your saved warm-up note says: Easy march. Then light rehearsal.');
 assert.doesNotMatch(P.nextGuidedCue(w,{e:w.exercises[0],si:0}).message,/Easy march/);
 assert.doesNotMatch(P.coachStatus(w,'warmup','guide','upper'),/Easy march/);
 assert.deepEqual(w,before);
 assert.match(P.savedWarmupStatus({...w,warmupNote:"long ".repeat(60)},'upper'),/too long/);
 assert.match(P.savedWarmupStatus({...w,warmupNote:" "},'upper'),/no warm-up note saved/);
 assert.match(P.savedWarmupStatus({...w,readiness:{level:"urgent"}},'upper'),/Stop exercising/);
 assert.match(P.savedWarmupStatus(w,'upper',['injury fixture']),/reported limitations/);
 assert.match(P.savedWarmupStatus({...workout(true),warmupNote:w.warmupNote},'upper'),/before your working sets/);
});

test('listed legacy preparation survives without assigning an inferred timer or claiming actual work',()=>{
 const day={items:[{kind:'warmup',ex:'Easy bike spin',reps:'6 min',load:'Easy'},
  {kind:'warmup',ex:'Light practice sets',sets:2,reps:'5 reps'},{kind:'strength',ex:'Working movement'}]};
 const note=P.listedWarmup(day);
 assert.match(note,/Easy bike spin: 6 min/);
 assert.match(note,/Light practice sets: 2 sets · 5 reps/);
 assert.doesNotMatch(note,/Working movement/);
 assert.equal(P.scheduledTargets(day),null);
 assert.equal(P.scheduledWarmup(day).steps[0].duration,"6 min","explicit legacy units survive without creating a timer");
 assert.equal(note.split("6 min").length,2,"the display does not duplicate the legacy duration");
 const live={...workout(),warmupNote:note};
 assert.equal(P.nextGuidedCue(live,{e:{name:'Working movement'}}).phase,'warmup');
 assert.equal(P.timer(live),null);
 assert.deepEqual(P.records(live),{});
 assert.match(P.renderPlannedDay(day),/Easy bike spin/);
});

test('Coach names only catalog movements in contextual phase steps without inferring a load',()=>{
 const prior=globalThis.RW;
 try {
   globalThis.RW={EX_RAW:[['Barbell bench press'],['Elliptical — intervals']]};
   const first={exId:'barbell-bench-press',name:'Private equipment note',kind:'strength',sets:[{t:'n',done:false}]};
   const cardio={exId:'elliptical-intervals',kind:'cardio',sets:[{t:'n',min:''}]};
   const w={exercises:[first,cardio],phaseTargets:{version:1,warmup:5,cooldown:5}};
   assert.match(P.coachStatus(w,'warmup','guide','full'),/Barbell bench press/);
   assert.match(P.nextGuidedCue(w,{e:first,si:0}).message,/Barbell bench press/);
   assert.match(P.renderPlannedDay({items:[{kind:'main',exId:first.exId},{kind:'cardio',exId:cardio.exId}]}),/Barbell bench press/);
   assert.doesNotMatch(P.coachStatus(w,'warmup','guide','full'),/Private equipment note|\d+ lb/);
   cardio.sets[0].min='5';
   first.sets[0].done=true;
   assert.match(P.coachStatus(w,'cooldown','guide','full'),/Elliptical — intervals/);
   assert.match(P.nextGuidedCue(w,null).message,/Elliptical — intervals/);
   const liftingOnly={...w,exercises:[first,{...cardio,sets:[{t:'n',min:''}]}]};
   assert.doesNotMatch(P.coachStatus(liftingOnly,'cooldown','guide','full'),/Elliptical — intervals/);
   assert.doesNotMatch(P.coachStatus({...w,readiness:{level:'urgent'}},'cooldown','guide','full'),/Elliptical/);
 } finally {globalThis.RW=prior;}
});

test('Guided Coach offers an unplanned cool-down only after working sets end',()=>{
 const w=workout(true), before=structuredClone(w);
 const cue=P.nextGuidedCue(w,null);
 assert.equal(cue.phase,'cooldown');
 assert.equal(cue.general,true);
 assert.match(cue.message,/Optional cool-down.*finish your workout/);
 assert.deepEqual(w,before);
 assert.equal(P.nextGuidedCue(workout(),null),null);
 assert.equal(P.nextGuidedCue({...w,interval:{}},null),null);
 assert.equal(P.nextGuidedCue(w,{e:w.exercises[0]}),null);
 const recorded={...w,prePost:P.change(w,{phase:'cooldown',action:'skipped',category:'general'},10)};
 assert.equal(P.nextGuidedCue(recorded,null),null);
 const timer={...w,phaseTimer:P.timerChange(w,{phase:'cooldown',action:'start',minutes:5},10)};
 assert.match(P.nextGuidedCue(timer,null,11).message,/timer is running/);
 assert.match(P.nextGuidedCue({...w,readiness:{level:'urgent'}},null).message,/Stop exercising/);
});

test('one-workout opening activity is bounded and skipped when it no longer fits',()=>{
 const w={...workout(true),phaseActivities:{version:1,cooldown:'spin-bike-steady'}};
 assert.match(P.nextGuidedCue(w,null).message,/stationary bike.*ease down/);
 assert.doesNotMatch(P.nextGuidedCue(w,null,100,{canUseActivity:()=>false}).message,/stationary bike/);
 assert.doesNotMatch(P.nextGuidedCue({...w,readiness:{level:'reduce'}},null).message,/stationary bike/);
 assert.doesNotMatch(P.plan('cooldown','general',w,['constraint']).steps.join(' '),/stationary bike/);
 assert.equal(P.phaseActivity({phaseActivities:{version:1,cooldown:'private free text'}},'cooldown'),null);
 const parse=require('../public/coach-actions.js').parseActivePhaseActivity;
 assert.deepEqual(parse("Change today's warm-up opening activity to easy rowing machine"),{phase:'warmup',activity:'rowing-machine-steady'});
 assert.equal(parse("Change the warm-up opening activity to rowing next week"),null);
 assert.deepEqual(parse("Change today's warm-up opening activity to row and bike"),{phase:'warmup',activity:null});
});

test('upcoming day carries a bounded activity and ignores it if the equipment no longer fits',()=>{
 const phaseActivities=P.readActivities({warmup:'rowing machine',cooldown:''});
 const day={name:'Tuesday',items:[{kind:'strength',exId:'barbell-bench-press'}],phaseActivities};
 assert.equal(P.scheduledActivities(day).warmup,'rowing-machine-steady');
 assert.match(P.renderPlannedDay(day,[],'general',()=>true),/easy pace on the rowing machine/);
 assert.doesNotMatch(P.renderPlannedDay(day,[],'general',()=>false),/rowing machine/);
 assert.throws(()=>P.readActivities({warmup:'unknown',cooldown:''}),/Use stationary bike/);
 const C=require('../public/coach-actions.js');
 const request=C.parseFuturePhaseActivity("Set Tuesday's warm-up opening activity to easy rowing machine going forward");
 const program={weeksTotal:3,blocks:[{weeks:[1,2,3],days:[{...day,dow:2,phaseActivities:null},{...day,dow:5,phaseActivities:null}]}]};
 const planned=C.planFuturePhaseTarget(program,{...request,firstWeek:2,activityLabel:P.activityLabel});
 assert.equal(planned.count,2);
 assert.equal(planned.next.blocks[0].days[0].phaseActivities,null);
 assert.equal(planned.next.blocks[1].days[0].phaseActivities.warmup,'rowing-machine-steady');
 assert.equal(planned.next.blocks[1].days[1].phaseActivities,null);
 assert.equal(program.blocks[0].days[0].phaseActivities,null);
});

test('manual phase controls only list compatible new choices and allow reverting',()=>{
 const markup=P.activityFields({warmup:'rowing-machine-steady'}, id=>id==='spin-bike-steady','warmup');
 assert.match(markup,/aria-label="Warm-up opening activity"/);
 assert.doesNotMatch(markup,/Cool-down opening activity/);
 assert.match(markup,/stationary bike/);
 assert.match(markup,/rowing machine \(not available\)/);
 assert.doesNotMatch(markup,/elliptical/);
 assert.match(markup,/Coach suggestion/);
});

test('phase walkthrough reorders only unique optional steps after the easy opening',()=>{
 const steps=['Easy first','Light rehearsal','Optional mobility'];
 assert.deepEqual(P.stepSequence(steps,[0,2,1]).map(x=>x.text),['Easy first','Optional mobility','Light rehearsal']);
 for(const bad of [[1,0,2],[0,2,2],[0,9,2],[0,1],null])
   assert.deepEqual(P.stepSequence(steps,bad).map(x=>x.text),steps);
});

test('a saved phase order must match the canonical cues and never changes the opening or warning',()=>{
 const strength={kind:'strength',exId:'barbell-bench-press'},cardio={kind:'cardio',exId:'spin-bike-steady'};
 const phaseStepOrder={version:1,warmup:['opening','cardio','lift']};
 const w={exercises:[strength,cardio],phaseStepOrder};
 assert.deepEqual(P.plan('warmup','general',w).stepKeys,['opening','cardio','lift']);
 assert.deepEqual(P.plan('warmup','general',{...w,exercises:[strength]}).stepKeys,['opening','lift']);
 assert.deepEqual(P.plan('warmup','general',w,['restricted fixture']).stepKeys,['opening','lift','cardio','caution']);
 assert.deepEqual(P.plan('warmup','general',{...w,phaseStepOrder:{version:1,warmup:['lift','opening','cardio']}}).stepKeys,['opening','lift','cardio']);
 assert.equal(P.phaseStepOrder(['opening','lift','cardio'],['opening','lift','fake']),null);
});

test('a phase routine keeps exact activity order and minutes without changing time or logging work',()=>{
 const rows=[{id:'rowing-machine-steady',minutes:'4'},{id:'spin-bike-steady',minutes:'3'}];
 const valid=P.readRoutine('warmup',rows);
 const w={id:'routine',exercises:[],phaseTargets:{version:1,warmup:5},phaseRoutines:{version:1,warmup:valid}};
 const info=P.plan('warmup','general',w);
 assert.deepEqual(info.routine,[{id:'rowing-machine-steady',minutes:4},{id:'spin-bike-steady',minutes:3}]);
 assert.match(info.steps[0],/4 min on the rowing machine/);
 assert.match(info.steps[1],/3 min on the stationary bike/);
 assert.match(P.nextGuidedCue(w,{}).message,/4 min on the rowing machine, then 3 min on the stationary bike/);
 assert.equal(P.scheduledTargets(w).warmup,5);
 assert.equal(P.timerView(w),null);
 assert.deepEqual(P.records(w),{});
 assert.equal(P.plan('warmup','general',w,[],id=>id!=='rowing-machine-steady').routine,null);
 assert.equal(P.plan('warmup','general',{...w,readiness:{level:'reduce'}}).routine,null);
 assert.equal(P.plan('warmup','general',w,['test restriction']).routine,null);
 assert.equal(P.plan('warmup','general',{...w,readiness:{level:'urgent'}}).routine,undefined);
 assert.equal(P.readRoutine('warmup',[{id:'',minutes:''}]),null);
 for(const invalid of [[rows[0]],[rows[0],rows[0]],[rows[0],{id:'spin-bike-steady',minutes:'12'}],
   [rows[0],{id:'bad',minutes:'3'}],[rows[0],{id:'spin-bike-steady',minutes:'3.5'}]]) {
   assert.throws(()=>P.readRoutine('warmup',invalid));
 }
 assert.throws(()=>P.readRoutine('warmup',rows,()=>false));
});

test('Guided and Train tell the athlete how to resolve a stale warm-up timer before cool-down',()=>{
 const w=workout(), start=1000, now=90000;
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'start',minutes:1},start);
 w.exercises[0].sets[0].done=true;
 const snapshot=structuredClone(w);
 assert.match(P.render(w,'general'),/Discard warm-up timer/);
 const cue=P.nextGuidedCue(w,null,now);
 assert.equal(cue.phase,'cooldown');
 assert.match(cue.message,/warm-up timer has ended but hasn’t been cleared.*discard/i);
 assert.match(P.coachStatus(w,'cooldown','status','general',[],now),/discard.*timer/i);
 assert.match(P.coachStatus(w,'warmup','status','general',[],now),/discard.*timer/i);
 assert.doesNotMatch(cue.message,/start cool-down/i);
 assert.throws(()=>P.timerChange(w,{phase:'cooldown',action:'start',minutes:1},now));
 assert.deepEqual(w,snapshot);
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'discard'},now);
 assert.match(P.nextGuidedCue(w,null,now).message,/start cool-down/i);
 assert.deepEqual(P.records(w),{});
});

test('a completion view cannot outlive a discarded, paused or replaced phase timer',()=>{
 const w=workout(), now=61000;
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'start',minutes:1},1000);
 const expired=P.timerView(w,now);
 assert.ok(P.timerReached(w,expired));
 const missing={...w,phaseTimer:P.timerChange(w,{phase:'warmup',action:'discard'},now)};
 const paused={...w,phaseTimer:P.timerChange(w,{phase:'warmup',action:'pause'},now-1000)};
 const restarted={...missing,phaseTimer:P.timerChange(missing,{phase:'warmup',action:'start',minutes:1},now+1)};
 for(const updated of [missing,paused,restarted])assert.equal(P.timerReached(updated,expired),null);
 assert.ok(P.timerReached(restarted,P.timerView(restarted,now+60001)));
 assert.deepEqual(P.records(w),{});
});

const timedRoutine = () => ({...workout(),phaseRoutines:{version:1,warmup:[
  {id:"spin-bike-steady",minutes:2},{id:"elliptical-steady",minutes:3}],
  cooldown:[{id:"rowing-machine-steady",minutes:4},{id:"elliptical-steady",minutes:2}]}});
const localStep = (w,lease,index=0,options={}) => P.phaseStepTimerTarget(w,{phase:"warmup",lease,index,canUseActivity:()=>true,...options});

test("a paused guide step preserves exact remaining time and cannot ring or transfer to another exact step",()=>{
  const workout=timedRoutine(), lease=Symbol("open guide"), epoch=100000;
  const target=localStep(workout,lease,1), original=P.startPhaseStepTimer(target,epoch);
  const elapsed=15555, paused=P.changePhaseStepTimer(original,target,"pause",epoch+elapsed);
  assert.equal(paused.pausedMs,180000-elapsed);
  const later=epoch+240000;
  assert.deepEqual(P.phaseStepTimerView(paused,target,later),{left:165,reached:false,paused:true});
  assert.equal(P.phaseStepTimerReached(paused,target,later),false);
  assert.equal(P.changePhaseStepTimer(paused,target,"pause",later),null);
  assert.equal(P.changePhaseStepTimer(paused,localStep(workout,lease), "resume",later),null);
  assert.equal(P.changePhaseStepTimer(paused,localStep({...workout},lease,1),"resume",later),null);
  assert.equal(P.changePhaseStepTimer(original,target,"pause",epoch+180000),null);
  const resumed=P.changePhaseStepTimer(paused,target,"resume",later);
  assert.equal(resumed.deadline,later+180000-elapsed);
  assert.equal(P.changePhaseStepTimer(resumed,target,"resume",later),null);
  assert.equal(P.phaseStepTimerReached(resumed,target,resumed.deadline-1),false);
  assert.equal(P.phaseStepTimerReached(resumed,target,resumed.deadline),true);
});

test("an opt-in guide countdown uses an absolute deadline on a usable saved step, without recording or advancing",()=>{
  const w=timedRoutine(), before=structuredClone(w), lease=Symbol("open guide");
  const target=localStep(w,lease,1);
  assert.equal(target.seconds,180);
  assert.equal(target.id,"elliptical-steady");
  assert.ok(Object.isFrozen(target));
  const epoch=5_000;
  const t=P.startPhaseStepTimer(target,epoch);
  assert.ok(Object.isFrozen(t));
  assert.deepEqual(P.phaseStepTimerView(t,target,epoch),{left:180,reached:false});
  assert.deepEqual(P.phaseStepTimerView(t,localStep(w,lease,1),epoch+179999),{left:1,reached:false});
  assert.deepEqual(P.phaseStepTimerView(t,localStep(w,lease,1),epoch+180001),{left:0,reached:true});
  assert.ok(P.phaseStepTimerReached(t,target,epoch+180001));
  assert.equal(P.phaseStepTimerReached(t,target,epoch+185001),false,"a background-delayed callback cannot chime");
  assert.equal(P.phaseStepTimerReached(t,target,epoch+185001,60000),false,"callers cannot opt into stale alarms");
  assert.deepEqual(P.phaseStepTimerView(t,target,epoch+600000),{left:0,reached:true});
  assert.equal(P.phaseStepTimerView(t,target,epoch-1),null,"a clock rollback cannot prolong a guide");
  assert.deepEqual(w,before);
  assert.equal(P.timer(w),null);
  assert.deepEqual(P.records(w),{});
});

test("navigation, a changed routine, or a replaced guide/workout invalidates the old step countdown",()=>{
  const w=timedRoutine(),lease={},target=localStep(w,lease);
  const t=P.startPhaseStepTimer(target,0);
  for(const other of [null,localStep(w,{},0),localStep(w,lease,1),localStep(structuredClone(w),lease,0)]){
    assert.equal(P.phaseStepTimerView(t,other,120000),null);
    assert.equal(P.phaseStepTimerReached(t,other,120000),false);
  }
  w.phaseRoutines.warmup[1].minutes=4;
  assert.equal(P.phaseStepTimerView(t,localStep(w,lease),120000),null,"the entire saved routine remains leased");
  w.phaseRoutines.warmup[1].minutes=3;
  const nextTarget=localStep(w,lease,1),next=P.startPhaseStepTimer(nextTarget,120000);
  assert.equal(P.phaseStepTimerReached(t,nextTarget,120000),false);
  assert.deepEqual(P.phaseStepTimerView(next,nextTarget,120000),{left:180,reached:false});
});

test("default guide steps, unavailable gear, recorded phases, readiness and the whole-phase timer do not offer a guide countdown",()=>{
  const lease=Symbol(), w=timedRoutine();
  assert.equal(localStep(workout(),lease),null,"generic suggestions do not infer a duration");
  assert.equal(localStep(w,lease,2),null,"only saved routine entries, not supplementary advice");
  assert.equal(localStep(w,lease,0,{canUseActivity:undefined}),null,"equipment eligibility must be explicit");
  assert.equal(localStep(w,lease,0,{canUseActivity:id=>id!=="elliptical-steady"}),null);
  assert.equal(localStep(w,lease,0,{limits:["knee"]}),null);
  assert.equal(localStep({...w,readiness:{level:"reduce"}},lease),null);
  assert.equal(localStep({...w,readiness:{level:"urgent"}},lease),null);
  assert.equal(localStep({...w,interval:{}},lease),null);
  assert.equal(localStep({...w,exercises:[{sets:[{t:"n",done:true}]}]},lease),null);
  assert.equal(localStep({...w,prePost:{version:1,warmup:{status:"skipped",category:"general",at:123}}},lease),null);
  assert.equal(localStep({...w,phaseTimer:P.timerChange(w,{phase:"warmup",action:"start",minutes:1},0)},lease),null);
  assert.equal(P.startPhaseStepTimer(localStep(w,lease),NaN),null);
  assert.equal(P.startPhaseStepTimer(null,0),null);
});

test("authored warm-up rows keep each planned field and ordering through written steps, without acting on any target",()=>{
 const planDay={name:"Imported upper day",items:[
   {kind:"warmup",ex:"Easy rowing",type:"Cardio",sets:1,reps:"easy pace",durationSeconds:180,load:"Level 3",note:"Build gradually"},
   {kind:"strength",ex:"Do not treat main lift as preparation",sets:4,reps:"8"},
   {kind:"warmup",ex:"Empty-bar practice",type:"Rehearsal",sets:"2",reps:"5 reps",load:"45 lb",note:"Pause between sets"}]};
 const original=structuredClone(planDay);
 const authored=P.scheduledWarmup(planDay);
 assert.deepEqual(authored,{version:1,steps:[
   {kind:"warmup",name:"Easy rowing",type:"Cardio",sets:1,reps:"easy pace",load:"Level 3",duration:"180 sec",note:"Build gradually"},
   {kind:"warmup",name:"Empty-bar practice",type:"Rehearsal",sets:2,reps:"5 reps",load:"45 lb",duration:"",note:"Pause between sets"}]});
 assert.equal(P.listedWarmup(planDay),"Easy rowing: Build gradually / Empty-bar practice: Pause between sets",
   "typed/share legacy projection does not gain richer authored fields");
 const live={...workout(),authoredWarmup:authored,warmupNote:P.listedWarmup(planDay),phaseStepOrder:{version:1,warmup:["opening","lift"]}};
 const written=P.plan("warmup","upper",live);
 assert.deepEqual(written.authoredWarmup,authored);
 assert.deepEqual(written.steps,[
   "Easy rowing: Cardio · 1 set · easy pace · Level 3 · 180 sec — Build gradually",
   "Empty-bar practice: Rehearsal · 2 sets · 5 reps · 45 lb — Pause between sets"]);
 const activeMarkup=P.render(live,"upper");
 assert.match(activeMarkup,/<section class="stack" aria-label="Plan warm-up note"><ul class="small"><li>Easy rowing: Cardio/);
 assert.equal(activeMarkup.split("Build gradually").length,2,"the written step is visible once, not duplicated as a note");
 assert.deepEqual(written.stepKeys,["opening","authored-1"]);
 assert.equal(written.routine,null);
 assert.equal(written.minutes,null);
 assert.equal(P.phaseStepTimerTarget(live,{phase:"warmup",lease:Symbol(),index:0,canUseActivity:()=>true}),null);
 assert.equal(P.timer(live),null);
 assert.deepEqual(P.records(live),{});
 assert.equal(P.scheduledTargets(live),null,"the authored duration does not set a whole-phase timer target");
 assert.deepEqual(planDay,original);
});

test("authored warm-up snapshot is bounded, strictly revalidated, and rendered as text instead of markup",()=>{
 const script='<img src="bad" onerror="run()">';
 const row={kind:"warmup",ex:"private \u202ename",type:" x\n y ",
   sets:"140",reps:"x".repeat(160),load:{value:125},duration:5,note:script+"\u0000"+"W".repeat(400),unknown:"discard"};
 const day={name:"Imported",items:[row,...Array.from({length:16},()=>({kind:"warmup",ex:"Other"})),{kind:"strength",ex:"Working"}]};
 const saved=P.scheduledWarmup(day);
 assert.equal(saved.steps.length,8);
 assert.equal(saved.steps[0].name,"private name");
 assert.equal(saved.steps[0].type,"x y");
 assert.equal(saved.steps[0].sets,null);
 assert.equal(saved.steps[0].reps.length,90);
 assert.equal(saved.steps[0].load,"");
 assert.equal(saved.steps[0].duration,"","bare minutes vs seconds are not guessed");
 assert.equal(saved.steps[0].note.length,280);
 assert.ok(!Object.hasOwn(saved.steps[0],"unknown"));
 assert.equal(P.authoredWarmup({authoredWarmup:{version:3,steps:saved.steps}}),null);
 assert.equal(P.authoredWarmup({authoredWarmup:{version:1,steps:[{kind:"strength",name:"wrong phase"}]}}),null);
 for(const markup of [P.renderPlannedDay(day),P.render({...workout(),authoredWarmup:saved},'upper')]){
   assert.match(markup,/&lt;img src=/);
   assert.doesNotMatch(markup,/<img src="bad"/);
 }
});

test("explicit newer routines and readiness gates take precedence over written scripts; audio/status never read them out",()=>{
 const authored=P.scheduledWarmup({items:[{kind:"warmup",ex:"Private authored lift",sets:2,reps:"5",load:"95 lb",note:"PRIVATE AUTHORED NOTE"}]});
 const live={...workout(),authoredWarmup:authored,warmupNote:"PRIVATE AUTHORED NOTE"};
 const next={e:live.exercises[0],si:0};
 assert.match(P.nextGuidedCue(live,next).message,/^Start with your planned warm-up\. .*optional written warm-up steps in Train/);
 for(const result of [P.nextGuidedCue(live,next).message,P.coachStatus(live,"warmup","guide","upper"),P.savedWarmupStatus(live,"upper")]){
   assert.doesNotMatch(result,/95 lb|PRIVATE AUTHORED NOTE|Private authored lift/);
 }
 const explicit={...live,phaseRoutines:{version:1,warmup:[
   {id:"spin-bike-steady",minutes:2},{id:"elliptical-steady",minutes:3}]}};
 const saved=P.plan("warmup","upper",explicit,[],()=>true);
 assert.equal(saved.authoredWarmup,null);
 assert.match(saved.steps[0],/2 min on the stationary bike/);
 const incompatible=P.plan("warmup","upper",explicit,[],()=>false);
 assert.equal(incompatible.routine,null);
 assert.equal(incompatible.authoredWarmup,null,"an unavailable explicit routine does not fall back to written loads");
 assert.doesNotMatch(P.render(explicit,"upper",[],false,()=>false),/95 lb|PRIVATE AUTHORED NOTE/);
 const lower={...live,readiness:{level:"reduce"}};
 const warning={...live,readiness:{level:"urgent"}};
 assert.equal(P.plan("warmup","upper",lower).authoredWarmup,null);
 assert.deepEqual(P.plan("warmup","upper",warning).steps,[]);
 assert.equal(P.plan("warmup","upper",live,["bad knee"]).authoredWarmup,null);
 for(const w of [lower,warning])assert.doesNotMatch(P.render(w,"upper"),/95 lb|PRIVATE AUTHORED NOTE/);
 assert.doesNotMatch(P.nextGuidedCue(lower,next).message,/written warm-up steps|PRIVATE AUTHORED NOTE/);
});

test('remaining phase budget uses only authored target minutes and no already logged work',()=>{
 const phaseTargets={version:1,warmup:5,cooldown:5};
 const w={...workout(),phaseTargets};
 const snapshot=JSON.stringify(w);
 assert.equal(P.phaseBudgetSeconds(w,1000),600);
 assert.equal(P.phaseBudgetSeconds({...workout(true),phaseTargets},1000),300);
 assert.equal(P.phaseBudgetSeconds({...w,interval:{}},1000),300,'an active cardio clock has started the main workout');
 assert.equal(P.phaseBudgetSeconds({...w,outdoorRun:{}},1000),300);
 assert.equal(P.phaseBudgetSeconds({...w,prePost:{version:1,warmup:{status:'performed',category:'general',at:1,minutes:4},
  cooldown:{status:'skipped',category:'general',at:2}}},1000),0);
 assert.equal(P.phaseBudgetSeconds({...w,phaseTargets:undefined,phaseRoutines:{version:1,
  warmup:[{id:'rowing-machine-steady',minutes:5}]}},1000),0);
 assert.equal(JSON.stringify(w),snapshot);
});
test('an exact active phase timer replaces, rather than adds to, that phase budget',()=>{
 const phaseTargets={version:1,warmup:5,cooldown:5};
 const t={version:1,phase:'warmup',status:'running',startedAt:1000,target:180,elapsed:30};
 const w={...workout(),phaseTargets,phaseTimer:t};
 assert.equal(P.phaseBudgetSeconds(w,61000),390,'90 seconds left on running warm-up plus five minutes cool-down');
 assert.equal(P.phaseBudgetSeconds({...w,phaseTimer:{...t,status:'paused',elapsed:90}},61000),390);
 assert.equal(P.phaseBudgetSeconds({...w,phaseTimer:{...t,status:'review',elapsed:90}},61000),300);
 assert.equal(P.phaseBudgetSeconds(w,151000),300,'a reached timer adds nothing');
 const cool={...workout(true),phaseTargets,phaseTimer:{...t,phase:'cooldown',status:'paused',elapsed:90}};
 assert.equal(P.phaseBudgetSeconds(cool,61000),90);
 assert.equal(P.phaseBudgetSeconds({...w,phaseTargets:undefined},61000),90,'a deliberately started timer needs no saved template');
});
test('unsafe, malformed, or overlapping phases cannot inflate the time estimate',()=>{
 const phaseTargets={version:1,warmup:5,cooldown:5};
 const w={...workout(),phaseTargets};
 assert.equal(P.phaseBudgetSeconds({...w,readiness:{level:'urgent'}},1000),0);
 assert.equal(P.phaseBudgetSeconds({...w,exercises:[{skipped:'pain'}]},1000),0);
 assert.equal(P.phaseBudgetSeconds({...w,exercises:{}},1000),0);
 assert.equal(P.phaseBudgetSeconds({...w,phaseTargets:{version:1,warmup:'5',cooldown:16}},1000),0);
 assert.equal(P.phaseBudgetSeconds({...w,phaseTimer:{version:1,phase:'warmup',target:Infinity}},1000),300);
 assert.equal(P.phaseBudgetSeconds(w,NaN),0);
 assert.equal(P.phaseBudgetSeconds(null,1000),0);
});

const localExerciseSteps=()=>[{id:'spin-bike-steady',minutes:3},{id:'rowing-machine-steady',minutes:2}];
test('optional exercise phases save an exact active exercise change without editing any workout/session work',()=>{
 const rows=localExerciseSteps(), canUseActivity=()=>true;
 const warmup={exerciseUid:'second',phase:'warmup',rows,canUseActivity,now:1000};
 const w={...workout(),phaseRoutines:{version:1,warmup:rows},
  exercises:[{uid:'first',kind:'strength',sets:[{id:'first-set',t:'n',done:true,at:700}]},
    {uid:'second',kind:'strength',sets:[{id:'second-warm',t:'w',done:true,at:800},{id:'second-set',t:'n',done:false}]}]};
 const original=JSON.stringify(w), result=P.exercisePhaseRoutineEdit(w,warmup);
 assert.equal(result.before,null);
 assert.deepEqual(result.after,rows);
 assert.deepEqual(result.draft,{...w,exercises:[w.exercises[0],{...w.exercises[1],exercisePhaseRoutines:{version:1,warmup:rows}}]});
 assert.equal(JSON.stringify(w),original);
 assert.deepEqual(P.exercisePhaseRoutineView(result.draft,warmup),rows);
 const reset=P.exercisePhaseRoutineEdit(result.draft,{...warmup,rows:null});
 assert.ok(P.exercisePhaseRoutineEdit(result.draft,{...warmup,rows:undefined}).invalid);
 assert.deepEqual(reset.draft,w);
 assert.ok(P.exercisePhaseRoutineEdit(w,{...warmup,phase:'cooldown'}).invalid);
 const after={...result.draft,exercises:[w.exercises[0],{...result.draft.exercises[1],
    sets:[w.exercises[1].sets[0],{...w.exercises[1].sets[1],done:true,at:950}]}]};
 assert.ok(P.exercisePhaseRoutineEdit(after,warmup).invalid);
 assert.ok(P.exercisePhaseRoutineEdit(after,{...warmup,phase:'cooldown'}).draft);
});
test('exercise phase recipes fail closed on unresolved target, readiness, options, and another timer',()=>{
 const w={exercises:[{uid:'one',kind:'strength',sets:[{id:'one-set',t:'n',done:false}]}]};
 const options={exerciseUid:'one',phase:'warmup',rows:localExerciseSteps(),canUseActivity:()=>true,now:1000};
 for(const variant of [
   {...w,readiness:{level:'reduce'}},{...w,readiness:{level:'urgent'}},{...w,phaseTimer:{}},
   {...w,interval:{}},{...w,restEnd:2000},{...w,restPausedMs:100},{...w,exercises:[...w.exercises,...w.exercises]},
   {...w,exercises:[{...w.exercises[0],group:'A'}]},{...w,exercises:[{...w.exercises[0],timed:true}]},
 ])assert.ok(P.exercisePhaseRoutineEdit(variant,options).invalid);
 for(const extra of [{limits:['reported limit']},{exerciseUid:'missing'}, {canUseActivity:null},
   {canUseActivity:id=>id==='spin-bike-steady'}, {rows:[null]}, {rows:[options.rows[0],options.rows[0]]},
 ])assert.ok(P.exercisePhaseRoutineEdit(w,{...options,...extra}).invalid);
});
test('one planned exercise can attach both recipes without changing its saved prescription or the day',()=>{
 const rows=localExerciseSteps(), item={kind:'main',exId:'barbell-bench-press',sets:3,reps:'8',rest:120,note:'keep plan note'};
 const warmup=P.exercisePhaseRoutineFields(item,{phase:'warmup',rows,canUseActivity:()=>true});
 const cooldown=P.exercisePhaseRoutineFields(warmup.next,{phase:'cooldown',rows,canUseActivity:()=>true});
 assert.deepEqual(P.scheduledExercisePhaseRoutines(cooldown.next),{version:1,warmup:rows,cooldown:rows});
 assert.deepEqual(cooldown.next,{...item,exercisePhaseRoutines:{version:1,warmup:rows,cooldown:rows}});
 assert.equal(item.exercisePhaseRoutines,undefined);
 assert.deepEqual(P.exercisePhaseRoutineFields(cooldown.next,{phase:'warmup',rows:[]}).next,
   {...item,exercisePhaseRoutines:{version:1,cooldown:rows}});
 assert.ok(P.exercisePhaseRoutineFields({...item,kind:'cardio'},{phase:'warmup',rows,canUseActivity:()=>true}).invalid);
});

test('exercise phase step clock is bound to one reviewed lift, recipe order, phase, and lease',()=>{
 const rows=localExerciseSteps(), first={uid:'one',kind:'strength',sets:[{id:'one-set',t:'n',done:false}],
  exercisePhaseRoutines:{version:1,warmup:rows}};
 const second={...first,uid:'two',sets:[{id:'two-set',t:'n',done:false}]};
 const w={exercises:[first,second]}, lease=Symbol('exercise guide');
 const opts={exerciseUid:'one',phase:'warmup',lease,index:0,approvedRoutineKey:JSON.stringify(rows),canUseActivity:()=>true,now:1000};
 const read=(workout=w,extra={})=>P.exercisePhaseStepTimerTarget(workout,{...opts,...extra});
 const target=read(), timer=P.startPhaseStepTimer(target,1000);
 assert.ok(Object.isFrozen(target));
 assert.deepEqual(P.phaseStepTimerView(timer,read(),61000),{left:120,reached:false});
 assert.equal(P.phaseStepTimerReached(timer,read(),181000),true);
 assert.equal(P.phaseStepTimerReached(timer,read(),186001),false);
 assert.equal(P.phaseStepTimerView(timer,read(w,{exerciseUid:'two'}),61000),null);
 assert.equal(P.phaseStepTimerView(timer,read({...w}),61000),null);
 assert.equal(P.phaseStepTimerView(timer,read(w,{lease:Symbol('other')}),61000),null);
 assert.equal(P.phaseStepTimerView(timer,read(w,{index:1}),61000),null);
 assert.equal(read(w,{approvedRoutineKey:null}),null);
 assert.equal(read(w,{exerciseUid:'absent'}),null);
 first.exercisePhaseRoutines.warmup=[...rows].reverse();
 assert.equal(read(),null,'an order-only change invalidates exact approval');
 first.exercisePhaseRoutines.warmup=rows;
 w.exercises[0]={...first};
 assert.equal(P.phaseStepTimerView(timer,read(),61000),null,'a replaced lift object cannot adopt a running guide');
});
test('exercise step clock rechecks live activity fit, phase eligibility, and pending timers',()=>{
 const rows=localExerciseSteps(), exercise={uid:'one',kind:'strength',sets:[{id:'one-set',t:'n',done:false}],
  exercisePhaseRoutines:{version:1,warmup:rows,cooldown:rows}};
 const w={exercises:[exercise]};
 const opts={exerciseUid:'one',phase:'warmup',lease:{},index:0,approvedRoutineKey:JSON.stringify(rows),canUseActivity:()=>true,now:1000};
 const read=(workout=w,extra={})=>P.exercisePhaseStepTimerTarget(workout,{...opts,...extra});
 for(const state of [{interval:{}},{outdoorRun:{}},{phaseTimer:{}},{restPausedMs:50},{restEnd:1010},
  {readiness:{level:'urgent'}},{readiness:{level:'reduce'}},{exercises:[exercise,exercise]}])assert.equal(read({...w,...state}),null);
 assert.equal(read(w,{canUseActivity:null}),null);
 assert.equal(read(w,{canUseActivity:id=>id==='spin-bike-steady'}),null,'not even the first step runs if another planned step is unavailable');
 assert.equal(read(w,{phase:'cooldown'}),null);
 Object.assign(exercise.sets[0],{done:true,at:900});
 assert.equal(read(),null);
 assert.equal(read(w,{phase:'cooldown'}).seconds,180);
 delete exercise.exercisePhaseRoutines;
 assert.equal(read(w,{phase:'cooldown'}),null);
});

test('excluded, warm-up and malformed readings cannot advance the guided workout phase',()=>{
 const invalid=[{done:true,excludeFromWorkout:true,min:'5',hr:'120',dist:'2 mi'},
   {t:'w',done:true,min:'5'},{done:false,min:true},{done:false,min:Infinity},
   {done:false,hr:'0x80'},{done:false,dist:'2 private text'},{done:false,dist:'1e9'}];
 for(const row of invalid){
   const e={kind:'cardio',sets:[{t:'n',...row}]};
   const w={exercises:[e],phaseTargets:{version:1,warmup:5,cooldown:5}};
   assert.equal(P.hasWork(w),false);
   assert.equal(P.canChange(w,'cooldown'),false);
   assert.equal(P.nextGuidedCue(w,{e,si:0},1000).phase,'warmup');
 }
 for(const row of [{done:true},{min:'3.5'},{hr:120},{dist:'.5 mi'},{dist:'1.25 km'},{dist:3}]){
   const e={kind:'cardio',sets:[{t:'n',...row}]}, w={exercises:[e]};
   assert.equal(P.hasWork(w),true);
   assert.equal(P.canChange(w,'warmup'),false);
   assert.equal(P.nextGuidedCue(w,null,1000).phase,'cooldown');
 }
 assert.equal(P.hasWork({exercises:[{kind:'strength',sets:[{t:'n',done:true,excludeFromWorkout:true}]}]}),false);
});


test('skipped exercises and malformed history cannot unlock cool-down',()=>{
 const w={exercises:[null,{kind:'cardio',skipped:'busy',sets:[{min:'10',done:false}]},{kind:'strength',sets:[null]}]};
 assert.equal(P.hasWork(w),false);
 assert.equal(P.canChange(w,'cooldown'),false);
 assert.equal(P.canChange(w,'warmup'),true);
 assert.equal(P.plan('warmup','general',w).warning,null);
});
test('confirmed work remains after the unperformed remainder of an exercise is skipped',()=>{
 const w={exercises:[{kind:'strength',skipped:'busy',sets:[{t:'n',done:true,w:'135',r:'8',u:'lb'},
  {t:'n',done:false}]}]};
 assert.equal(P.hasWork(w),true);
 assert.equal(P.canChange(w,'warmup'),false);
 assert.equal(P.canChange(w,'cooldown'),true);
 assert.deepEqual(P.summary({...w,prePost:P.change(w,{phase:'cooldown',action:'performed',minutes:3,category:'general'},1500)}),
  ['Cool-down: 3 min (reported performed)']);
});
test('expired phase timers must be reviewed rather than paused',()=>{
 const w=workout();
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'start',minutes:1},1000);
 assert.equal(P.timerView(w,NaN),null);
 assert.equal(P.timerView(w,-1),null);
 assert.throws(()=>P.timerChange(w,{phase:'warmup',action:'pause'},61000),/Invalid timer action/);
 assert.equal(P.timerChange(w,{phase:'warmup',action:'review'},61000).elapsed,60);
 assert.deepEqual(P.summary(w),[]);
});

test("named planned phases pair the eligible activity with its duration and preserve optional controls",()=>{
  const saved={...workout(),warmupNote:"private coach note",phaseTargets:{version:1,warmup:5,cooldown:3},
    phaseActivities:{version:1,warmup:"spin-bike-steady",cooldown:"rowing-machine-steady"}};
  const original=JSON.stringify(saved), canUseActivity=id=>id==="spin-bike-steady"||id==="rowing-machine-steady";
  const opening=P.nextGuidedCue(saved,{},1000,{canUseActivity});
  const closing=P.nextGuidedCue({...saved,exercises:workout(true).exercises},null,1000,{canUseActivity});
  assert.match(opening.message,/^Start with your planned warm-up: stationary bike, 5 minutes\./i);
  assert.match(opening.message,/“start warm-up”.*“skip warm-up”/i);
  assert.match(closing.message,/^Your planned cool-down: rowing machine, 3 minutes\./i);
  assert.match(closing.message,/“start cool-down”.*“skip cool-down”/i);
  assert.doesNotMatch(opening.message,/private coach note/);
  assert.doesNotMatch(P.nextGuidedCue(saved,{},1000,{canUseActivity:()=>false}).message,/stationary bike/);
  assert.doesNotMatch(P.nextGuidedCue(saved,{},1000,{limits:["avoid cycling"],canUseActivity}).message,/stationary bike/);
  assert.equal(JSON.stringify(saved),original);
});

test("named plan phases bookend the actual working exercises without changing the plan",()=>{
  const day={name:"Session",items:[{ex:"Bench press",kind:"strength"},{ex:"<b>Row</b>",kind:"strength"}],
    phaseTargets:{version:1,warmup:5,cooldown:3},
    phaseActivities:{version:1,warmup:"spin-bike-steady",cooldown:"rowing-machine-steady"}};
  const prior=JSON.stringify(day), shown=P.renderPlannedDay(day,[],"general",()=>true);
  const opening=shown.indexOf('data-planned-phase="warmup"'), first=shown.indexOf("<li>Bench press</li>");
  const second=shown.indexOf("<li>&lt;b&gt;Row&lt;/b&gt;</li>"), ending=shown.indexOf('data-planned-phase="cooldown"');
  assert.ok(opening>=0&&opening<first&&first<second&&second<ending);
  assert.match(shown,/stationary bike, 5 min.*skippable/);
  assert.match(shown,/rowing machine, 3 min.*skippable/);
  const denied=P.renderPlannedDay(day,[],"general",id=>id!=="spin-bike-steady");
  assert.doesNotMatch(denied,/data-planned-phase="warmup"/);
  assert.match(denied,/data-planned-phase="cooldown"/);
  assert.equal(JSON.stringify(day),prior);
});

test('generated phases name an eligible day machine without extending time or changing work',()=>{
 const day={items:[{exId:'elliptical-steady'},{exId:'rowing-machine-steady'}],phaseTargets:{version:1,warmup:5,cooldown:3}};
 const named=P.nameGeneratedPhases(day,['spin-bike-steady','elliptical-steady']);
 assert.deepEqual(P.scheduledActivities(named),{version:1,warmup:'elliptical-steady',cooldown:'elliptical-steady'});
 assert.equal(named.items,day.items);
 assert.equal(P.phaseBudgetSeconds(named),P.phaseBudgetSeconds(day));
 assert.equal(day.phaseActivities,undefined);
 assert.equal(P.nameGeneratedPhases(day,['private name','<svg>']),day);
 assert.equal(P.nameGeneratedPhases(day,null),day);
});
test('generated phase names do not change authored choices or invent an unbudgeted phase',()=>{
 const day={items:[{exId:'dumbbell-bench-press'}],phaseTargets:{version:1,warmup:3,cooldown:null}};
 const eligible=['rowing-machine-steady','spin-bike-steady'];
 assert.deepEqual(P.scheduledActivities(P.nameGeneratedPhases(day,eligible)),{version:1,warmup:'spin-bike-steady',cooldown:null});
 for(const fields of [{phaseActivities:{version:1,warmup:'rowing-machine-steady'}},{phaseRoutines:{version:1,warmup:[{id:'rowing-machine-steady',minutes:3}]}},{phaseTargets:null}]){
   const authored={...day,...fields};assert.equal(P.nameGeneratedPhases(authored,eligible),authored);
 }
});

test('workout cards show the verified named phase rather than a different concrete fallback',()=>{
 const selected={...workout(),phaseTargets:{version:1,warmup:5,cooldown:3},
   phaseActivities:{version:1,warmup:'elliptical-steady',cooldown:'elliptical-steady'}};
 const fallback={html:'<p>Stationary bike — alternative</p>',items:[{exId:'spin-bike-steady'}]};
 for(const phase of ['warmup','cooldown']){
   const html=P.renderCard(selected,phase,'general',[],false,()=>true,fallback);
   assert.match(html,/elliptical/i);
   assert.doesNotMatch(html,/Stationary bike — alternative/);
 }
 assert.doesNotMatch(P.renderCard(selected,'warmup','general',[],false,()=>false,fallback),/Stationary bike — alternative|elliptical/i);
 assert.match(P.renderCard(workout(),'warmup','general',[],false,()=>true,fallback),/Stationary bike — alternative/);
 // Saved limits keep the tracked rows (owner decision 2026-12-15), with the caution line above them.
 const limited=P.renderCard(workout(),'warmup','general',['knee'],false,()=>true,fallback);
 assert.match(limited,/Stationary bike — alternative/); assert.match(limited,/Respect your reported limitations/);
 const matched={html:'<p>Tracked elliptical row</p>',items:[{exId:'elliptical-steady'}]};
 assert.match(P.renderCard(selected,'warmup','general',[],false,()=>true,matched),/Tracked elliptical row/);
});

test("named schedule rows suppress only their own summary and never create a phase on a rest day",()=>{
  const day={items:[{exId:"barbell-bench-press",ex:"Bench press",kind:"strength"}],
    phaseTargets:{version:1,warmup:5,cooldown:3},
    phaseActivities:{version:1,warmup:"spin-bike-steady",cooldown:"rowing-machine-steady"}};
  const saved=JSON.stringify(day);
  const {bookends}=P.plannedPhaseOrder(day,[],"general",id=>id!=="rowing-machine-steady");
  assert.deepEqual(bookends,{warmup:{label:"Warm-up",description:"stationary bike, 5 min"}});
  assert.deepEqual(P.targetSummary(day,Object.keys(bookends)),[
    "Cool-down target: 3 min (optional)","Cool-down opening activity: rowing machine (optional)"
  ]);
  assert.equal(P.plannedPhaseOrder({...day,items:[{kind:"rest"}]}),null);
  assert.equal(JSON.stringify(day),saved);
});

test('warm-up timing is limited to actual cardio rows and exact saved durations',()=>{
 const w={...workout(),phaseTargets:{version:1,warmup:5},phaseItems:{version:1,warmup:[
   {id:'row-bike',kind:'cardio',sets:[{id:'ride',min:'2.5',done:false}]},
   {id:'row-drill',kind:'reps',sets:[{id:'r',r:'12',done:false}]},
   {id:'row-mobility',kind:'time',sets:[{id:'hold',sec:'30',done:false}]}]}};
 assert.equal(P.phaseTimerAllowed(w,'warmup','upper'),false);
 assert.equal(P.phaseTimerAllowed({...w,phaseActivities:{version:1,warmup:'spin-bike-steady'}},'warmup','upper',()=>true),true);
 assert.equal(P.phaseTimerAllowed({...w,phaseRoutines:{version:1,warmup:[{id:'spin-bike-steady',minutes:2},{id:'rowing-machine-steady',minutes:3}]}},'warmup','upper',()=>true),true);
 assert.equal(P.phaseTimerAllowed({...w,exercises:[{kind:'cardio',sets:[{done:false}]}]},'warmup','cardio'),true);
 assert.equal(P.phaseTimerAllowed({...w,phaseActivities:{version:1,warmup:'plank'}},'warmup','cardio'),false);
 assert.doesNotMatch(P.renderCard(w,'warmup','upper'),/Start warm-up timer|phaseTarget_warmup/);
 assert.throws(()=>P.startWarmupCardioRow(w,'row-drill','r',1000));
 assert.throws(()=>P.startWarmupCardioRow(w,'row-mobility','hold',1000));
 w.phaseTimer=P.startWarmupCardioRow(w,'row-bike','ride',1000);
 assert.equal(w.phaseTimer.target,150);
 assert.equal(P.timerView(w,1000).left,150);
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'pause'},31000);
 assert.equal(P.timerView(w).left,120);
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'resume'},200000);
 assert.equal(P.timerView(w,320000).left,0);
 assert.match(P.timerReached(w,P.timerView(w,320000)).message,/this row/);
 w.phaseTimer=P.timerChange(w,{phase:'warmup',action:'review'},320000);
 assert.equal(P.timer(w).itemId,'row-bike');
 assert.throws(()=>P.changeFields(w,{phase:'warmup',action:'performed',minutes:3,category:'upper'},320001),/exact cardio row/);
 assert.equal(P.timerChange(w,{phase:'warmup',action:'discard'},320001),null);
 assert.ok(w.phaseItems.warmup.every(item=>item.sets.every(row=>!row.done)));
});
