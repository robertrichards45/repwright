const test=require('node:test'),assert=require('node:assert/strict');const P=require('../public/workout-phases');
const workout=(done=false)=>({exercises:[{kind:'strength',sets:[{t:'n',done}]}]});
test('strength, cardio, general and recovery suggestions are distinct; no guessed load',()=>{for(const c of ['upper','lower','full','cardio','general','recovery']){const p=P.plan('warmup',c,workout());assert.ok(p.steps.length>=2);assert.equal(p.warning,null);assert.equal(p.minutes,5);}assert.match(P.plan('warmup','upper').steps[1],/confirmed working weight/);assert.match(P.plan('warmup','cardio').steps[1],/easy pace/);assert.match(P.plan('cooldown','cardio').steps[0],/ease the pace/);});
test('warning symptoms stop suggestions, restrictions and low readiness preserve easy effort',()=>{const w={...workout(),readiness:{level:'urgent'}};assert.equal(P.plan('warmup','upper',w).steps.length,0);assert.throws(()=>P.change(w,{phase:'warmup',action:'performed',minutes:5,category:'upper'}));assert.ok(P.plan('warmup','full',workout(),['knee']).restricted);assert.ok(P.plan('cooldown','full',{...workout(),readiness:{level:'reduce'}}).restricted);assert.ok(P.plan('cooldown','full',{exercises:[{skipped:'pain'}]}).warning);});
test('phase order and active timers; existing typed warmup sets do not count as working sets',()=>{assert.equal(P.canChange(workout(),'cooldown'),false);assert.equal(P.canChange(workout(true),'warmup'),false);assert.equal(P.canChange(workout(true),'cooldown'),true);assert.equal(P.canChange({...workout(true),interval:{}},'cooldown'),false);assert.equal(P.canChange({exercises:[{kind:'strength',sets:[{t:'w',done:true}]}]},'warmup'),true);assert.equal(P.hasWork({exercises:[{kind:'cardio',sets:[{min:'3'}]}]}),true);});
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
