const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const app=fs.readFileSync(require('node:path').join(__dirname,'../public/app.js'),'utf8').replace(/\r\n/g,'\n');
function harness(perform){
  const source=app.slice(app.indexOf('let coachToolQueue=null;'), app.indexOf('// Hybrid model routing'));
  const ctx=vm.createContext({Date,Set,COACH_TOOL_NAMES:new Set(['timer']),pendingCoachChange:()=>ctx.review,coachChangeQuestion:null,
    coachPost:async()=>{},
    coachExecuteUnifiedTool:async(_tool,c)=>{await perform(c.action||c.text,ctx);return {ok:true};}});
  vm.runInContext(source+'\nfunction stopQueued(){coachToolQueue=null;}\nfunction queued(){return coachToolQueue?.rest.length??0;}',ctx);
  return ctx;
}
const command=text=>({tool:'timer',action:text});
test('clarification-only replies get one evidence-first recovery round through unified tools',async()=>{
  let request=null;
  const start=app.indexOf('async function coachFirstPassRecovery(');
  const end=app.indexOf('// The schedule tool call in a reply',start);
  const ctx=vm.createContext({
    window:{RWProactive:{needsFirstPassRecovery:(q,text)=>q==='build a sustainable plan'&&text.endsWith('?')}},
    coachSystem:()=> 'evidence-first system',
    aiCall:async body=>{request=body;return {text:'A bounded first pass with the known constraints.'};},
  });
  vm.runInContext(app.slice(start,end)+'\n',ctx);
  const result=await ctx.coachFirstPassRecovery('build a sustainable plan',[{role:'user',content:'build a sustainable plan'}],'What days are you available?', 'standard');
  assert.equal(result.text,'A bounded first pass with the known constraints.');
  assert.equal(request.task,'coach');
  assert.equal(request.tier,'strong');
  assert.equal(request.unifiedTools,true);
  assert.match(request.messages.at(-1).content,/bounded, actionable coaching/);
});
test('model actions wait for an auto-saved change receipt before running the next action',async()=>{
  const calls=[], ctx=harness(async(text,runner)=>{
    calls.push('start '+text);
    if(text==='first')await runner.coachRunToolNext();
    calls.push('finish '+text);
  });
  await ctx.coachRunToolActions([command('first'),command('second')]);
  assert.deepEqual(calls,['start first','finish first','start second','finish second']);
});
test('sustained Coach action batches of 5, 10, 15, 25, 50 and 100 are retained and drained in order',async()=>{
  const calls=[],ctx=harness(async(text)=>{calls.push(text);});
  for(const count of [5,10,15,25,50,100]){
    const expected=Array.from({length:count},(_,i)=>`batch-${count}-${i}`);
    await ctx.coachRunToolActions(expected.map(command));
    assert.deepEqual(calls.splice(0),expected);
  }
  assert.equal(ctx.queued(),0);
});
test('an interrupted tool queue cannot run its next action after the in-flight write resolves',async()=>{
  const calls=[], ctx=harness(async(text,runner)=>{calls.push(text);runner.stopQueued();});
  await ctx.coachRunToolActions([command('first'),command('stale')]);
  assert.deepEqual(calls,['first']);
});
test('the next action waits for a pending review and resumes once on approval',async()=>{
  const calls=[], ctx=harness(async(text,runner)=>{calls.push(text);if(text==='first')runner.review=true;});
  await ctx.coachRunToolActions([command('first'),command('next')]);
  assert.deepEqual(calls,['first']);assert.equal(ctx.queued(),1);
  ctx.review=false;await ctx.coachRunToolNext();await ctx.coachRunToolNext();
  assert.deepEqual(calls,['first','next']);assert.equal(ctx.queued(),0);
});

function readHarness(input) {
  const start=app.indexOf('async function coachReadTools(');
  const source=app.slice(start, app.indexOf('async function coachToolFoodLog(',start));
  return vm.createContext(input);
}
test('read tools start together, keep provider context ordered, and isolate a failed read',async()=>{
  const started=[];
  let finish;
  const ctx=readHarness({COACH_READS:{one:()=>{started.push('one');return new Promise(resolve=>{finish=resolve;});},
    two:()=>{started.push('two');throw Error('private store failure');}}});
  vm.runInContext(app.slice(app.indexOf('async function coachReadTools('),app.indexOf('async function coachToolFoodLog(')),ctx);
  const pending=ctx.coachReadTools([{tool:'read',name:'one'},{tool:'read',name:'two'}]);
  assert.deepEqual(started,['one','two']);finish({count:1});
  const result=await pending;
  assert.match(result,/^one\(\{\}\): \{"count":1\}\ntwo\(\{\}\): \{"error":"couldn't read that"\}$/);
});
test('a completed on-device receipt takes no timer delay; unknown commands are not re-sent',async()=>{
  const ctx=readHarness({CHAT:[],coachReplay:false,coachBusy:false,coachToolRun:null,setTimeout:()=>{throw Error('unexpected delay');},
    document:{querySelector:()=>null}});
  ctx.askUnwatched=async words=>{
    if(words==='local')ctx.CHAT.push({role:'assistant',content:'Saved.'});
    else ctx.coachToolRun.cloud=true;
  };
  vm.runInContext(app.slice(app.indexOf('async function coachReadTools('),app.indexOf('async function coachToolFoodLog(')),ctx);
  assert.equal((await ctx.coachRunCommand('local')).ok,true);
  assert.equal((await ctx.coachRunCommand('unknown')).ok,false);
  assert.equal(ctx.coachToolRun,null);
});
test('a cleared conversation cannot receive the old command reply',async()=>{
  const ctx=readHarness({CHAT:[],coachReplay:false,coachBusy:false,coachToolRun:null,setTimeout:()=>{throw Error('unexpected delay');},
    document:{querySelector:()=>null}});
  ctx.askUnwatched=async()=>{ctx.CHAT=[];};
  vm.runInContext(app.slice(app.indexOf('async function coachReadTools('),app.indexOf('async function coachToolFoodLog(')),ctx);
  assert.equal((await ctx.coachRunCommand('old')).abandoned,true);
});

test('courtesy never authorizes a Coach write but explicit conversational approvals still work',()=>{
  const guided=require('../public/guided-coach.js');
  const ctx=vm.createContext();
  vm.runInContext(app.slice(app.indexOf('function coachReviewCourtesy('),app.indexOf('function recentRestNoWriteReply(')),ctx);
  for(const text of ['thanks','thank you','ok thanks','great','perfect','cool thanks coach','got it','please'])
    assert.equal(ctx.coachApprovalDirection(text,guided.parse(text)),null,text);
  for(const text of ['yes','yes please','yes thanks','sounds good','ok do it','go ahead'])
    assert.equal(ctx.coachApprovalDirection(text,guided.parse(text)),'confirm',text);
  for(const text of ['no thanks','cancel','not now'])
    assert.equal(ctx.coachApprovalDirection(text,guided.parse(text)),'cancel',text);
});

test('behavioral E2E: askCloudCoach executes read -> follow-up unifiedTools -> compound timer/workout tools with persisted readback',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const kv=new Map();
  kv.set('chat:owner',[]);
  kv.set('state',{activeProgram:'p1'});
  kv.set('active',{id:'w1',name:'Upper A',restEnd:0,restFor:'',exercises:[{name:'Bench press',sets:[{done:false}]}]});
  let failActiveReadback=false;
  const RWDB={
    guardsActiveWriteLease:true,
    compareAndPutActive:async(expected,next,{lease})=>{
      if(JSON.stringify(kv.get("active"))!==expected||!lease())return false;
      kv.set("active",JSON.parse(JSON.stringify(next)));return true;
    },
    get:async(store,k)=>{
      if(store==='kv'&&k==='active'&&failActiveReadback)return {id:'w1',name:'Upper A',restEnd:0,restPausedMs:0};
      const v=kv.get(k);
      return v===undefined?null:JSON.parse(JSON.stringify(v));
    },
    put:async(store,k,val)=>{kv.set(k,JSON.parse(JSON.stringify(val)));return val;},
    compareAndPutCoachChat:async(expectedJson,next,key)=>{
      const cur=kv.get(key)||[];
      if(JSON.stringify(cur)!==expectedJson)return {saved:false,current:cur};
      kv.set(key,JSON.parse(JSON.stringify(next)));
      return {saved:true,current:next};
    },
  };

  const aiRequests=[];
  const nativeMsgs=[];
  const toasts=[];
  const drafts=[];
  const startAsk=app.indexOf('async function coachReadTools(');
  const endAsk=app.indexOf('function openWorkoutEditor(');
  const startExec=app.indexOf('async function coachExecuteUnifiedTool(');
  const endExec=app.indexOf('const COACH_READS');
  assert.ok(startExec>=0&&endExec>startExec&&startAsk>=0&&endAsk>startAsk);
  const execSlice=app.slice(startExec,endExec);
  const askSlice=app.slice(startAsk,endAsk);

  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,setTimeout,clearTimeout,
    window:{RWCoachUnifiedTools,__rwProposal:null,RW_NATIVE:{},RWMemory:null,RWMemoryClient:null},
    document:{createElement:()=>({className:'',innerHTML:''}),querySelector:()=>null},
    navigator:{},
    location:{hash:'#today'},
    RWDB,
    CHAT:kv.get('chat:owner'),
    ACTIVE:kv.get('active'),
    S:kv.get('state'),
    PROGS:{p1:{id:'p1',name:'Strength Base'},p2:{id:'p2',name:'Hypertrophy 4-Day'}},
    restEnd:0,restFor:'',guidedWrite:false,restControlWrite:false,workoutPhaseWrite:false,
    equipmentTodayWrite:false,finishingWorkout:false,intervalClockWrite:false,activeSyncBase:null,
    guidedWorkoutKey:w=>w?JSON.stringify(w):null,waitForLocalActiveWrites:async()=>{},
    queueOtherWindowRefresh:()=>{},invalidateRestCompletion:()=>{},
    coachBusy:false,coachToolRun:null,coachReplay:false,coachForceChangeProtocol:false,
    coachAiTodayPending:null,coachAskingQ:'',coachChangeQuestion:null,
    COACH_CLAIMED_CHANGE:/\b(changed|updated|saved)\b/i,
    COACH_CLAIMED_CHANGE_SENTENCES:/\b(?:saved|updated)\b[^.?!]*[.?!]?/gi,
    COACH_READS:{
      today:async()=>({workout:ctx.ACTIVE.name,exercises:ctx.ACTIVE.exercises.length}),
      program:async()=>({active:ctx.PROGS[ctx.S.activeProgram]?.name}),
    },
    COACH_SETTING_KEYS:{},
    COACH_TOOL_NAMES:new Set(['read','command','food_log','setting','nutrition_target','hydration','reminders','gym','autonomy','batch','timer','workout','navigate','music','memory']),
    coachChatKey:()=>'chat:owner',
    coachRecentRedFlag:()=>false,
    coachSystem:()=>'system',
    coachCloudChange:text=>({content:text||'',change:null}),
    pendingCoachChange:()=>null,
    coachPost:async(_who,msg)=>{ctx.CHAT.push({role:'assistant',content:msg});kv.set('chat:owner',JSON.parse(JSON.stringify(ctx.CHAT)));},
    saveActive:async()=>{kv.set('active',JSON.parse(JSON.stringify(ctx.ACTIVE)));},
    saveState:async()=>{kv.set('state',JSON.parse(JSON.stringify(ctx.S)));},
    activateSavedProgramId:id=>{ctx.S.activeProgram=id;},
    prog:()=>ctx.PROGS[ctx.S.activeProgram],
    routeName:()=>ctx.location.hash.slice(1),
    route:()=>ctx.location.hash.slice(1),
    coachChangeHandlers:new Map(),
    render:()=>{},
    native:m=>nativeMsgs.push(m),
    toast:m=>toasts.push(m),
    coachDraftStore:q=>drafts.push(q),
    $:()=>null,
    askUnwatched:async text=>{
      if(text==='undo that'){
        ctx.ACTIVE.exercises[0].sets[0].done=false;
        kv.set('active',JSON.parse(JSON.stringify(ctx.ACTIVE)));
        ctx.CHAT.push({role:'assistant',content:'Undid the last set and saved.'});
      }
    },
    aiCall:async payload=>{
      aiRequests.push(payload);
      if(aiRequests.length===1){
        return {text:'```beyondrep-tools\n[{"tool":"read","name":"today"}]\n```'};
      }
      return {text:'Starting your 90s rest timer and switching next program.\n```beyondrep-tools\n[{"tool":"timer","action":"start_rest","seconds":90},{"tool":"workout","action":"switch_program","reason":"Hypertrophy"}]\n```'};
    },
  });
  vm.runInContext(execSlice+'\n'+askSlice,ctx);

  // 1. Full multi-turn read -> follow-up unifiedTools:true -> compound timer + workout execution + readback
  await ctx.askCloudCoach('Check today, start a 90s rest timer, and switch to Hypertrophy');
  assert.deepEqual(toasts,[]);
  assert.equal(aiRequests.length,2);
  assert.equal(aiRequests[0].unifiedTools,true);
  assert.equal(aiRequests[1].unifiedTools,true);
  assert.match(aiRequests[1].messages.at(-1).content,/APP DATA.*"workout":"Upper A"/s);
  assert.ok(kv.get('active').restEnd>Date.now());
  assert.equal(kv.get('state').activeProgram,'p2');
  assert.equal(nativeMsgs.some(m=>m.type==='restStart'&&m.seconds===90),true);
  assert.ok(ctx.CHAT.some(m=>/Started a 90-second rest timer/.test(m.content)));
  assert.ok(ctx.CHAT.some(m=>/Switched active program to "Hypertrophy 4-Day"/.test(m.content)));

  // 2. Timer lifecycle: extend, pause, resume, reset
  const ext=await ctx.coachExecuteUnifiedTool('timer',{action:'extend',seconds:30});
  assert.equal(ext.ok,true);assert.equal(ext.saved,true);
  const paused=await ctx.coachExecuteUnifiedTool('timer',{action:'pause'});
  assert.equal(paused.ok,true);assert.ok(kv.get('active').restPausedMs>0);
  const resumed=await ctx.coachExecuteUnifiedTool('timer',{action:'resume'});
  assert.equal(resumed.ok,true);assert.ok(kv.get('active').restEnd>Date.now());
  const reset=await ctx.coachExecuteUnifiedTool('timer',{action:'reset'});
  assert.equal(reset.ok,true);assert.equal(kv.get('active').restEnd,0);

  // 3. Unverified storage readback fails closed
  failActiveReadback=true;
  const failedTimer=await ctx.coachExecuteUnifiedTool('timer',{action:'start_rest',seconds:60});
  assert.equal(failedTimer.ok,false);
  assert.equal(failedTimer.saved,false);
  assert.match(failedTimer.text,/Couldn't verify/);
  failActiveReadback=false;
  ctx.ACTIVE=JSON.parse(JSON.stringify(kv.get('active')));
  const originalGet=RWDB.get;
  const originalActive=JSON.stringify(ctx.ACTIVE);
  const pendingNative=nativeMsgs.length;
  RWDB.get=async (store,key)=>key==='active'?null:originalGet(store,key);
  const missingReset=await ctx.coachExecuteUnifiedTool('timer',{action:'reset'});
  assert.equal(missingReset.ok,false,'missing durable readback cannot confirm a reset');
  assert.equal(missingReset.saved,false);
  assert.equal(JSON.stringify(ctx.ACTIVE),originalActive,'an unverified reset cannot rewrite the visible workout');
  assert.equal(nativeMsgs.length,pendingNative,'an unverified reset cannot cancel audio');
  kv.set('active',JSON.parse(originalActive));
  RWDB.get=async (store,key)=>key==='active'?{id:'other-workout',restEnd:Date.now()+90_000}:originalGet(store,key);
  const other=await ctx.coachExecuteUnifiedTool('timer',{action:'start_rest',seconds:60});
  assert.equal(other.saved,false,'a different workout timer cannot confirm our write');
  assert.equal(JSON.stringify(ctx.ACTIVE),originalActive);
  assert.equal(nativeMsgs.length,pendingNative);
  RWDB.get=originalGet;

  // 4. Concurrent / duplicate tab update guard restores draft without calling AI
  const priorLen=aiRequests.length;
  kv.set('chat:owner',[...ctx.CHAT,{role:'assistant',content:'Answered in another tab'}]);
  await ctx.askCloudCoach('Duplicate tab test');
  assert.equal(aiRequests.length,priorLen);
  assert.equal(drafts.at(-1),'Duplicate tab test');
  assert.match(toasts.at(-1),/another tab/i);

  // 5. Workout pause/resume/undo, navigate, and music status with persisted readback
  const pausedW=await ctx.coachExecuteUnifiedTool('workout',{action:'pause'});
  assert.equal(pausedW.ok,true);assert.equal(pausedW.saved,true);assert.ok(kv.get('active').pausedAt>0);
  const resumedW=await ctx.coachExecuteUnifiedTool('workout',{action:'resume'});
  assert.equal(resumedW.ok,true);assert.equal(resumedW.saved,true);assert.equal(kv.get('active').pausedAt,undefined);
  ctx.coachUndoTurn=async()=>{ctx.ACTIVE.exercises[0].sets[0].done=false;kv.set('active',ctx.ACTIVE);ctx.CHAT.push({role:'assistant',content:'Undone: Bench press, set 1 is unfinished again.'});};
  ctx.ACTIVE.exercises[0].sets[0].done=true;
  const undoneW=await ctx.coachExecuteUnifiedTool('workout',{action:'undo'});
  assert.equal(undoneW.ok,true);assert.equal(undoneW.saved,true);assert.equal(kv.get('active').exercises[0].sets[0].done,false);
  const nav=await ctx.coachExecuteUnifiedTool('navigate',{screen:'library'});
  assert.equal(nav.ok,true);assert.equal(ctx.location.hash,'#library');
  const mus=await ctx.coachExecuteUnifiedTool('music',{action:'status'});
  assert.equal(mus.ok,true);
});

test('coachRunToolNext clears queue and posts safe error if an action throws',async()=>{
  const posted=[];
  const ctx=vm.createContext({
    Date,Set,
    COACH_TOOL_NAMES:new Set(['timer']),
    pendingCoachChange:()=>null,
    coachChangeQuestion:null,
    coachPost:async(_w,m)=>posted.push(m),
    coachExecuteUnifiedTool:async(_tool,c)=>{
      if(c.action==='boom')throw new Error('storage exploded');
      posted.push('ran '+c.action);
      return {ok:true};
    },
  });
  const source=app.slice(app.indexOf('let coachToolQueue=null;'), app.indexOf('// Hybrid model routing'));
  vm.runInContext(source+'\nfunction getQueue(){return coachToolQueue;}',ctx);
  await ctx.coachRunToolActions([{tool:'timer',action:'boom'},{tool:'timer',action:'status'}]);
  assert.equal(ctx.getQueue(),null);
  assert.equal(posted.length,1);
  assert.match(posted[0],/error running that step/i);
});

test('behavioral E2E: body, schedule, set, nutrition, and profile structured tools validate, execute, and verify directly without coachRunCommand',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const RWCoachActions=require('../public/coach-actions.js');
  const kv=new Map();
  kv.set('state',{activeProgram:'p1',profile:{goals:['general'],daysPerWeek:4,sessionMin:45},settings:{units:'lb'}});
  kv.set('active',{id:'w1',name:'Upper A',exercises:[{uid:'e1',name:'Bench press',sets:[{id:'s1',done:false,w:'185',r:'8'}]}]});
  const directCalls=[];
  const RWDB={
    get:async(_s,k)=>kv.has(k)?JSON.parse(JSON.stringify(kv.get(k))):null,
    put:async(_s,k,v)=>{kv.set(k,JSON.parse(JSON.stringify(v)));return v;},
    compareAndPutActive:async(_exp,draft)=>{kv.set('active',JSON.parse(JSON.stringify(draft)));return true;},
  };
  const startExec=app.indexOf('async function coachExecuteUnifiedTool(');
  const endExec=app.indexOf('const COACH_READS');
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},
    RW:{FITNESS_GOALS:{strength:'Get stronger',general:'General health'}},
    RWCoachActions,
    RWBody:{fields:{weight:['Weight','lb']}},
    RWDB,ACTIVE:kv.get('active'),S:kv.get('state'),PROGS:{p1:{id:'p1',name:'Base'}},
    COACH_READS:{body:async()=>({weightLb:182})},
    guidedWorkoutKey:a=>a?.id||'active',
    guidedSwapGuard:()=>true,
    nextOpenSet:()=>({ei:0,e:kv.get('active').exercises[0]}),
    pendingCoachChange:()=>({status:'pending'}),
    render:()=>{},saveActive:async()=>{},saveState:async()=>{},pushWatchSummary:()=>{},
    coachBodyMeasurement:async(_q,r)=>{directCalls.push('body:'+r.key);},
    coachMissedWorkout:async()=>{directCalls.push('schedule:missed');},
    coachSavedPortionIntake:async(_q,r)=>{directCalls.push('nutrition:'+r.name);},
    coachProfileFields:async(_q,r)=>{directCalls.push('profile:'+r.goal);},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(startExec,endExec),ctx);

  const b=await ctx.coachExecuteUnifiedTool('body',{action:'log',metric:'weight',value:182.5,unit:'lb'});
  assert.equal(b.ok,true);assert.equal(b.pending,true);
  const sch=await ctx.coachExecuteUnifiedTool('schedule',{action:'missed',choice:'skip'});
  assert.equal(sch.ok,true);
  const st=await ctx.coachExecuteUnifiedTool('set',{action:'log',reps:8,weight:185,unit:'lb',exercise:'Bench press'});
  assert.equal(st.ok,true);assert.equal(st.saved,true);
  const nut=await ctx.coachExecuteUnifiedTool('nutrition',{action:'log_saved',foodName:'Oatmeal',meal:'breakfast'});
  assert.equal(nut.ok,true);assert.equal(nut.pending,true);
  const prof=await ctx.coachExecuteUnifiedTool('profile',{goal:'strength',avoidAdd:'lunges'});
  assert.equal(prof.ok,true);assert.equal(prof.pending,true);
  assert.equal(directCalls.length,4);
});

test('owner gym workflows: structured body, schedule, workout_edit, profile, timer, and pause/resume bypass coachRunCommand',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const RWCoachActions=require('../public/coach-actions.js');
  const kv=new Map();
  const active={id:'w1',name:'Upper A',restEnd:0,exercises:[{name:'Bench press',sets:[{done:false,w:'185',r:'8'}]}]};
  const progObj={id:'p1',name:'Base',blocks:[{weeks:[1],days:[{dow:1,name:'Push',items:[{exId:'bench',n:'Bench press',sets:3,reps:'8'}]},{dow:5,name:'Cardio',items:[{exId:'bike',n:'Stationary bike',sets:1,reps:'20 min'}]}]}]};
  kv.set('state',{activeProgram:'p1',profile:{goals:['hypertrophy'],avoid:''}});
  kv.set('active',active);
  const directCalls=[], ranCommands=[];
  const RWDB={
    get:async(_s,k)=>kv.has(k)?JSON.parse(JSON.stringify(kv.get(k))):null,
    put:async(_s,k,v)=>{kv.set(k,JSON.parse(JSON.stringify(v)));return v;},
  };
  const startExec=app.indexOf('async function coachExecuteUnifiedTool(');
  const endExec=app.indexOf('const COACH_READS');
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},
    RW:{FITNESS_GOALS:{strength:'Strength',hypertrophy:'Hypertrophy'}},
    RWBody:{fields:{weight:['Body weight']}},
    RWCoachActions,
    EX:[{id:'bench',n:'Bench press'},{id:'db_bench',n:'Dumbbell bench press'}],
    coachCloudPlanChange:(proposal)=>{directCalls.push(['program_change',proposal]);return {change:{id:'review',title:'Review program change'},content:''};},
    coachPost:async()=>{},
    RWDB,ACTIVE:active,S:kv.get('state'),PROGS:{p1:progObj},
    prog:()=>progObj,curWeek:()=>1,trainingDate:()=>new Date('2026-12-21T12:00:00Z'),
    pendingCoachChange:()=>({id:'rev-1'}),
    coachBodyMeasurement:async(_q,r)=>{directCalls.push(['body',r]);},
    coachRunScheduleRoute:async(route)=>{directCalls.push(['schedule',route]);},
    coachProfileFields:async(_q,req)=>{directCalls.push(['profile',req]);},
    offerActiveP:async(_q,p)=>{directCalls.push(['workout_edit',p]);},
    buildTodayChanges:(w,ops,summary,_q,title)=>({ops,summary,title,draft:w,diff:ops.map(o=>o.op+' '+(o.target||o.exercise))}),
    coachTodayOpsFromAi:ops=>ops,
    render:()=>{},
    saveActive:async()=>{kv.set('active',JSON.parse(JSON.stringify(active)));},
    saveState:async()=>{},
    coachRunCommand:async txt=>{ranCommands.push(txt);return {ok:true,posted:[{content:txt}]};},
  });
  vm.runInContext(app.slice(startExec,endExec),ctx);

  const b=await ctx.coachExecuteUnifiedTool('body',{action:'log',metric:'weight',value:183,unit:'lb'});
  assert.equal(b.ok,true);assert.equal(b.pending,true);
  const sch=await ctx.coachExecuteUnifiedTool('schedule',{action:'move_day',fromDay:'Friday',toDay:'Saturday',scope:'week'});
  assert.equal(sch.ok,true);assert.equal(sch.pending,true);
  assert.equal(directCalls.at(-1)[1].request.scope,'week');
  const swap=await ctx.coachExecuteUnifiedTool('schedule',{action:'swap_days',fromDay:'Friday',toDay:'Saturday',scope:'program'});
  assert.equal(swap.ok,true);
  assert.equal(directCalls.at(-1)[1].request.scope,'program');
  assert.equal(directCalls.at(-1)[1].request.swap,true);
  const unclear=await ctx.coachExecuteUnifiedTool('schedule',{action:'move_day',fromDay:'Friday',toDay:'Saturday'});
  assert.equal(unclear.ok,true);
  assert.equal(directCalls.at(-1)[1].request.scope,null);
  const noTarget=await ctx.coachExecuteUnifiedTool('schedule',{action:'move_day',fromDay:'Friday'});
  assert.equal(noTarget.ok,false);
  const we=await ctx.coachExecuteUnifiedTool('workout_edit',{scope:'today',operations:[{op:'replace',target:'Bench press',replacement:'Dumbbell bench press'}]});
  assert.equal(we.ok,true);assert.equal(we.pending,true);
  const pr=await ctx.coachExecuteUnifiedTool('profile',{goal:'strength'});
  assert.equal(pr.ok,true);assert.equal(pr.pending,true);
  const pPause=await ctx.coachExecuteUnifiedTool('workout',{action:'pause'});
  assert.equal(pPause.ok,true);assert.equal(pPause.saved,true);
  const pResume=await ctx.coachExecuteUnifiedTool('workout',{action:'resume'});
  assert.equal(pResume.ok,true);assert.equal(pResume.saved,true);

  assert.equal(ranCommands.length,0,'Direct structured handlers must not synthesize English coachRunCommand strings');
  assert.deepEqual(directCalls.map(x=>x[0]),['body','schedule','schedule','schedule','workout_edit','profile']);
  const weProg=await ctx.coachExecuteUnifiedTool('workout_edit',{scope:'program',operations:[{op:'swap',exercise:'Bench press',to:'Dumbbell bench press'}]});
  assert.equal(weProg.ok,true,'Program-wide lift swap reaches the guarded plan review');
  assert.equal(weProg.saved,false);
  assert.equal(weProg.pending,true);
  assert.equal(directCalls.at(-1)[1].operations[0].op,'replace');
  assert.equal(directCalls.at(-1)[1].scope,'program');

});

test('schedule rest_days, shift_days and deload go to their reviewed handlers without English commands',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const calls=[], ranCommands=[];
  let review=null;
  const startExec=app.indexOf('async function coachExecuteUnifiedTool(');
  const endExec=app.indexOf('const COACH_READS');
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},RWDB:{get:async()=>null,put:async()=>null},ACTIVE:null,S:{},PROGS:{},CHAT:[],
    prog:()=>({id:'p1',blocks:[]}),render:()=>{},pendingCoachChange:()=>review,
    coachTrainingDays:async(q,r)=>{calls.push(['trainingDays',q,r]);review={id:'r1'};},
    coachScheduleShift:async(q,r)=>{calls.push(['shift',q,r]);review={id:'r2'};},
    coachDeload:async(q,r)=>{calls.push(['deload',q,r]);review={id:'r3'};},
    coachDeloadEvery:async(q,r)=>{calls.push(['deloadEvery',q,r]);ctx.CHAT.push({content:'Every 20th week of your program has already passed. Nothing changed.'});},
    coachRunCommand:async txt=>{ranCommands.push(txt);return {ok:true};},
  });
  vm.runInContext(app.slice(startExec,endExec),ctx);
  const rest=await ctx.coachExecuteUnifiedTool('schedule',{action:'rest_days',days:['Wednesday','Sunday']});
  assert.equal(rest.ok,true);assert.equal(rest.pending,true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),['trainingDays',null,{dows:[1,2,4,5,6],rest:[3,0]}]);
  const shift=await ctx.coachExecuteUnifiedTool('schedule',{action:'shift_days',count:-1});
  assert.equal(shift.ok,true);assert.deepEqual(JSON.parse(JSON.stringify(calls[1])),['shift',null,{shift:-1}]);
  const week=await ctx.coachExecuteUnifiedTool('schedule',{action:'deload',week:'6'});
  assert.equal(week.ok,true);assert.deepEqual(JSON.parse(JSON.stringify(calls[2])),['deload',null,{week:6}]);
  const every=await ctx.coachExecuteUnifiedTool('schedule',{action:'deload',every:20});
  assert.equal(every.ok,false,'a refusal is not reported as a prepared change');
  assert.match(every.text,/already passed/);
  assert.equal(ranCommands.length,0);
});

test('the active-workout adapter reads the structured reorder positions', () => {
  const start = app.indexOf('function coachTodayOpsFromAi(ops){');
  const end = app.indexOf('\n}\n', start) + 3;
  const ctx = vm.createContext({String, Number, Object, RWCoachActions:{}, S:{settings:{units:'lb'}}});
  vm.runInContext(app.slice(start, end), ctx);
  const read = op => JSON.parse(JSON.stringify(ctx.coachTodayOpsFromAi([op])));
  assert.deepEqual(read({op:'reorder', exercise:'Curl', where:'last'}), [{op:'move_last', exercise:'Curl', why:''}]);
  assert.deepEqual(read({op:'reorder', exercise:'Curl', where:'before', other:'Row'}), [{op:'order', exercise:'Curl', other:'Row', before:true, why:''}]);
  assert.deepEqual(read({op:'reorder', exercise:'Curl', where:'swap', other:'Row'}), [{op:'order', exercise:'Curl', other:'Row', why:''}]);
  assert.deepEqual(read({op:'reorder', exercise:'Curl', where:'after', other:'Row'}), [{op:'?'}]);
  assert.deepEqual(read({op:'reorder', exercise:'Curl', where:'first'}), [{op:'?'}]);
  assert.deepEqual(read({op:'order', exercise:'Curl', other:'Row'}), [{op:'order', exercise:'Curl', other:'Row', before:true, why:''}], 'the older shape still means before');
});

test('nutrition copy_day and clear_day go straight to the reviewed whole-day diary handlers, and an empty day comes back as a refusal',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  assert.equal(RWCoachUnifiedTools.validateToolCall('beyondrep_nutrition',{action:'copy_day'}).ok,true);
  assert.equal(RWCoachUnifiedTools.validateToolCall('beyondrep_nutrition',{action:'clear_day',date:'yesterday'}).ok,true);
  assert.equal(RWCoachUnifiedTools.validateToolCall('beyondrep_nutrition',{action:'clear_day',date:'2026-01-02'}).ok,false);
  assert.equal(RWCoachUnifiedTools.validateToolCall('beyondrep_nutrition',{action:'copy_day',date:'yesterday'}).ok,false);
  const today=new Date().toISOString().slice(0,10);
  const meals=new Map([[today,[{id:'m1',name:'Oatmeal',cal:300}]]]);
  const calls=[];let pending=null;const CHAT=[];
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},RWCoachActions:require('../public/coach-actions.js'),
    S:{settings:{nutritionOn:true}},CHAT,
    RWDB:{get:async(_s,k)=>meals.has(k)?JSON.parse(JSON.stringify(meals.get(k))):null},
    ymd:d=>d.toISOString().slice(0,10),addDays:(d,n)=>new Date(d.getTime()+n*86400000),
    pendingCoachChange:()=>pending,render:()=>{},
    coachFoodDayCopy:async()=>{calls.push('copy');pending={id:'copy'};},
    coachFoodDayClear:async(_q,bulk,list)=>{calls.push(`clear:${bulk.day}:${list.length}`);pending={id:'clear'};},
    coachPost:async(_q,text)=>{CHAT.push({role:'assistant',content:text});},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const copy=await ctx.coachExecuteUnifiedTool('nutrition',{action:'copy_day'});
  assert.equal(copy.ok,true);assert.equal(copy.pending,true);
  const clear=await ctx.coachExecuteUnifiedTool('nutrition',{action:'clear_day',date:'today'});
  assert.equal(clear.ok,true);assert.deepEqual(calls,['copy','clear:today:1']);
  const empty=await ctx.coachExecuteUnifiedTool('nutrition',{action:'clear_day',date:'yesterday'});
  assert.equal(empty.ok,false);assert.match(empty.text,/Yesterday’s food diary has nothing to clear/);
  assert.deepEqual(calls,['copy','clear:today:1']);
});

test('gym equipment_limit goes straight to the reviewed equipment-limit flow with the scope the user named',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const v=(a)=>RWCoachUnifiedTools.validateToolCall('beyondrep_gym',{action:'equipment_limit',...a});
  assert.equal(v({exercise:'leg press',limit:300,unit:'lb'}).ok,true);
  assert.equal(v({exercise:'leg press',limit:0}).ok,false);
  assert.equal(v({limit:300}).ok,false);
  assert.equal(v({exercise:'leg press',limit:300,unit:'stone'}).ok,false);
  assert.equal(v({exercise:'leg press',limit:300,scope:'forever'}).ok,false);
  const calls=[];let pending=null;const CHAT=[];
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT,
    pendingCoachChange:()=>pending,render:()=>{},
    coachEquipmentCap:async(_q,cap)=>{calls.push(cap);if(cap.cap>1000)CHAT.push({role:'assistant',content:'Give the exact equipment limit. Nothing changed.'});else pending={id:calls.length};},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const today=await ctx.coachExecuteUnifiedTool('gym',{action:'equipment_limit',exercise:'leg press',limit:300,unit:'lb',scope:'workout'});
  assert.equal(today.ok,true);assert.equal(today.pending,true);
  const gym=await ctx.coachExecuteUnifiedTool('gym',{action:'equipment_limit',exercise:'dumbbells',limit:50,unit:'lb',scope:'gym',gymName:'Home Gym'});
  assert.equal(gym.ok,true);
  const open=await ctx.coachExecuteUnifiedTool('gym',{action:'equipment_limit',exercise:'cable stack',limit:90,home:true});
  assert.equal(open.ok,true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[
    {exercise:'leg press',cap:300,unit:'lb',home:false,capScope:'active'},
    {exercise:'dumbbells',cap:50,unit:'lb',home:false,capScope:'gym',gymName:'Home Gym'},
    {exercise:'cable stack',cap:90,unit:null,home:true}]);
  const refused=await ctx.coachExecuteUnifiedTool('gym',{action:'equipment_limit',exercise:'leg press',limit:1500,unit:'lb'});
  assert.equal(refused.ok,false);assert.match(refused.text,/Nothing changed/);
});

test('set correct_history goes straight to the reviewed history planner with the day, set and values the user named',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const v=a=>RWCoachUnifiedTools.validateToolCall('beyondrep_set',{action:'correct_history',...a});
  assert.equal(v({date:'yesterday',exercise:'bench',lastSet:true,weight:185,reps:8}).ok,true);
  assert.equal(v({date:'monday',renameTo:'Leg Day'}).ok,true);
  assert.equal(v({date:'2026-01-02',exercise:'bench',setIndex:1,reps:8}).ok,true,'a calendar date names the day too');
  assert.equal(v({date:'Jan 2',exercise:'bench',setIndex:1,reps:8}).ok,false);
  assert.equal(v({date:'yesterday',exercise:'bench',reps:8}).ok,false,'needs a set');
  assert.equal(v({date:'yesterday',exercise:'bench',setIndex:2}).ok,false,'needs a value');
  assert.equal(v({date:'yesterday',setIndex:2,reps:8}).ok,false,'needs an exercise');
  const requests=[];let pending=null;const CHAT=[];
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT,ACTIVE:null,
    pendingCoachChange:()=>pending,render:()=>{},coachChangeQuestion:null,
    coachHistory:async(_q,r)=>{requests.push(r);if(r.exercise==='rows'){CHAT.push({role:'assistant',content:'I couldn’t find a completed workout on that day. Which date was it?'});}else pending={id:requests.length};},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const fix=await ctx.coachExecuteUnifiedTool('set',{action:'correct_history',date:'yesterday',exercise:'bench',lastSet:true,weight:185,reps:8});
  assert.equal(fix.ok,true);assert.equal(fix.pending,true);
  assert.equal((await ctx.coachExecuteUnifiedTool('set',{action:'correct_history',date:'monday',exercise:'squat',setIndex:3,reps:8})).ok,true);
  assert.equal((await ctx.coachExecuteUnifiedTool('set',{action:'correct_history',date:'last',exercise:'curls',removeExercise:true})).ok,true);
  assert.equal((await ctx.coachExecuteUnifiedTool('set',{action:'correct_history',date:'today',renameTo:'Leg Day'})).ok,true);
  assert.deepEqual(JSON.parse(JSON.stringify(requests)),[
    {daysAgo:1,exercise:'bench',set:-1,weight:185,unit:null,reps:8},
    {weekday:1,exercise:'squat',set:3,reps:8},
    {last:true,exercise:'curls',removeExercise:true},
    {daysAgo:0,renameTo:'Leg Day'}]);
  const none=await ctx.coachExecuteUnifiedTool('set',{action:'correct_history',date:'friday',exercise:'rows',setIndex:1,reps:10});
  assert.equal(none.ok,false);assert.match(none.text,/Which date was it/);
});

test('schedule travel and easier_today ask through the same reviewed questions, and a running workout keeps today as planned',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const v=a=>RWCoachUnifiedTools.validateToolCall('beyondrep_schedule',a);
  assert.equal(v({action:'travel',travelWhen:'next-week'}).ok,true);
  assert.equal(v({action:'travel',travelWhen:'days',travelDays:3}).ok,true);
  assert.equal(v({action:'travel'}).ok,false);
  assert.equal(v({action:'travel',travelWhen:'days',travelDays:40}).ok,false);
  assert.equal(v({action:'easier_today',feeling:['poor_sleep','sore']}).ok,true);
  assert.equal(v({action:'easier_today',feeling:['hungover']}).ok,false);
  const calls=[];const CHAT=[];
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT,ACTIVE:null,coachChangeQuestion:null,
    pendingCoachChange:()=>null,render:()=>{},
    coachTravel:async(_q,r)=>{calls.push(['travel',r]);ctx.coachChangeQuestion={kind:'travel'};CHAT.push({role:'assistant',content:'Got it, traveling next week.'});},
    coachEasierToday:async(_q,f)=>{calls.push(['easier',f]);ctx.coachChangeQuestion={kind:'easierToday'};CHAT.push({role:'assistant',content:'Let’s keep it easier.'});},
    coachPost:async(_q,t)=>{CHAT.push({role:'assistant',content:t});},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const trip=await ctx.coachExecuteUnifiedTool('schedule',{action:'travel',travelWhen:'days',travelDays:3});
  assert.equal(trip.ok,true);assert.equal(trip.question,true);
  const easy=await ctx.coachExecuteUnifiedTool('schedule',{action:'easier_today',feeling:['poor_sleep','low_energy','sore']});
  assert.equal(easy.ok,true);assert.equal(easy.question,true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['travel',{when:'days',days:3}],['easier',{sleep:'poor',energy:'low',soreness:'some'}]]);
  ctx.ACTIVE={id:'w1'};
  const busy=await ctx.coachExecuteUnifiedTool('schedule',{action:'easier_today',feeling:['sore']});
  assert.equal(busy.ok,false);assert.match(busy.text,/workout in progress/);assert.equal(calls.length,2);
});

test('workout undo reports what Coach really did: an undone change is saved, nothing to undo is not',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const CHAT=[];let next='';
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT,ACTIVE:null,
    pendingCoachChange:()=>null,render:()=>{},prog:()=>null,
    coachUndoTurn:async()=>{if(next)CHAT.push({role:'assistant',content:next});},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  next='Undone. Your plan is back the way it was.';
  const undone=await ctx.coachExecuteUnifiedTool('workout',{action:'undo'});
  assert.equal(undone.ok,true);assert.equal(undone.saved,true);assert.match(undone.text,/^Undone/);
  next='I don’t have a recent Coach change to undo. Earlier plan versions are in Plan, under Edit history. Nothing changed.';
  const none=await ctx.coachExecuteUnifiedTool('workout',{action:'undo'});
  assert.equal(none.ok,false);assert.equal(none.saved,false);assert.match(none.text,/Nothing changed/);
  next='Nothing was undone. The plan changed since.';
  assert.equal((await ctx.coachExecuteUnifiedTool('workout',{action:'undo'})).ok,false);
  next='';
  const silent=await ctx.coachExecuteUnifiedTool('workout',{action:'undo'});
  assert.equal(silent.ok,false);assert.equal(silent.text,'Nothing was undone.');
});

test('hydration undo says it undid only when there was an entry and storage no longer has it',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js'),H=require('../public/hydration.js');
  const day='2026-12-22';let failSave=false;
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools,RWHydration:H},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT:[],ACTIVE:null,
    WATER:H.add(H.clean({}),day,500,'w1',1),trainingDay:()=>day,waterMetric:()=>true,render:()=>{},pendingCoachChange:()=>null,
    changeWater:async change=>{const next=change(ctx.WATER);if(!failSave)ctx.WATER=next;},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  failSave=true;
  const unsaved=await ctx.coachExecuteUnifiedTool('hydration',{action:'undo'});
  assert.equal(unsaved.ok,false);assert.match(unsaved.text,/Couldn't verify/);
  failSave=false;
  const undone=await ctx.coachExecuteUnifiedTool('hydration',{action:'undo'});
  assert.equal(undone.ok,true);assert.equal(undone.saved,true);assert.match(undone.text,/Undid the last water entry/);
  const empty=await ctx.coachExecuteUnifiedTool('hydration',{action:'undo'});
  assert.equal(empty.ok,false);assert.equal(empty.saved,false);assert.match(empty.text,/no water logged today/);
});

test('hydration status reads today\'s total and target, and Coach can change or reset the daily water target',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js'),H=require('../public/hydration.js');
  const day='2026-12-22';let failSave=false;
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools,RWHydration:H},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT:[],ACTIVE:null,
    WATER:H.add(H.clean({}),day,500,'w1',1),trainingDay:()=>day,waterMetric:()=>true,render:()=>{},pendingCoachChange:()=>null,
    changeWater:async change=>{const next=change(ctx.WATER);if(!failSave)ctx.WATER=next;},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const status=await ctx.coachExecuteUnifiedTool('hydration',{action:'status'});
  assert.equal(status.text,'Hydration today: 500 ml of 2 L target.');
  failSave=true;
  const unsaved=await ctx.coachExecuteUnifiedTool('hydration',{action:'set_target',amount:100,unit:'oz'});
  assert.equal(unsaved.ok,false);assert.match(unsaved.text,/Couldn't verify the water target/);
  failSave=false;
  const set=await ctx.coachExecuteUnifiedTool('hydration',{action:'set_target',amount:100,unit:'oz'});
  assert.equal(set.ok,true);assert.equal(set.saved,true);assert.equal(set.text,'Your daily water target is now 100 fl oz.');
  assert.equal(ctx.WATER.targetMl,Math.round(100*H.ML_PER_FLOZ));
  const same=await ctx.coachExecuteUnifiedTool('hydration',{action:'set_target',amount:100,unit:'oz'});
  assert.equal(same.saved,false);assert.match(same.text,/already 100 fl oz\. Nothing changed/);
  const tooLow=await ctx.coachExecuteUnifiedTool('hydration',{action:'set_target',amount:100,unit:'ml'});
  assert.equal(tooLow.ok,false);assert.match(tooLow.text,/between 250 ml and 10 litres\. Nothing changed/);
  assert.equal(ctx.WATER.targetMl,Math.round(100*H.ML_PER_FLOZ));
  const reset=await ctx.coachExecuteUnifiedTool('hydration',{action:'reset_target'});
  assert.equal(reset.ok,true);assert.equal(reset.saved,true);assert.equal(reset.text,'Your daily water target is back to the default, 2 L.');
  assert.equal(ctx.WATER.targetMl,null);
  assert.equal(RWCoachUnifiedTools.validateToolCall('beyondrep_hydration',{action:'set_target'}).ok,false);
});

test('hydration edit_last corrects today\'s newest water entry, keeps its time, and verifies storage',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js'),H=require('../public/hydration.js');
  const day='2026-12-22';let failSave=false;
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools,RWHydration:H},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT:[],ACTIVE:null,
    WATER:H.add(H.add(H.clean({}),day,250,'w1',1),day,Math.round(16*H.ML_PER_FLOZ),'w2',2),trainingDay:()=>day,waterMetric:()=>false,render:()=>{},pendingCoachChange:()=>null,
    changeWater:async change=>{const next=change(ctx.WATER);if(!failSave)ctx.WATER=next;},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  failSave=true;
  const unsaved=await ctx.coachExecuteUnifiedTool('hydration',{action:'edit_last',amount:12,unit:'oz'});
  assert.equal(unsaved.ok,false);assert.match(unsaved.text,/Couldn't verify the water correction/);
  failSave=false;
  const fixed=await ctx.coachExecuteUnifiedTool('hydration',{action:'edit_last',amount:12,unit:'oz'});
  assert.equal(fixed.ok,true);assert.equal(fixed.saved,true);assert.equal(fixed.text,'Changed your last water entry from 16 fl oz to 12 fl oz.');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.WATER.days[day])),[{id:'w1',ml:250,at:1},{id:'w2',ml:Math.round(12*H.ML_PER_FLOZ),at:2}]);
  const same=await ctx.coachExecuteUnifiedTool('hydration',{action:'edit_last',amount:12,unit:'oz'});
  assert.equal(same.saved,false);assert.match(same.text,/already 12 fl oz\. Nothing changed/);
  const tooBig=await ctx.coachExecuteUnifiedTool('hydration',{action:'edit_last',amount:4000,unit:'ml'});
  assert.equal(tooBig.ok,false);assert.match(tooBig.text,/up to 3 litres.*Nothing changed/);
  ctx.WATER=H.clean({});
  const empty=await ctx.coachExecuteUnifiedTool('hydration',{action:'edit_last',amount:12,unit:'oz'});
  assert.equal(empty.ok,false);assert.match(empty.text,/no water logged today to correct/);
  assert.equal(RWCoachUnifiedTools.validateToolCall('beyondrep_hydration',{action:'edit_last'}).ok,false);
});

test('profile tool only accepts the profile\'s own goal, experience, equipment and limit keys, and its review shows their names',async()=>{
  const U=require('../public/coach-unified-tools.js');
  for(const args of [{goal:'hypertrophy'},{experience:'beginner'},{equipment:['dumbbells']},{limitations:['back']}])
    assert.equal(U.validateToolCall('beyondrep_profile',args).ok,false,JSON.stringify(args));
  assert.match(U.validateToolCall('beyondrep_profile',{equipment:['db','dumbbells']}).error,/Unknown equipment "dumbbells"/);
  const ok=U.validateToolCall('beyondrep_profile',{goal:'muscle',experience:'new',equipment:['db','db','bb'],limitations:['knee']});
  assert.equal(ok.ok,true);assert.deepEqual(ok.call.equipment,['db','bb']);assert.equal(ok.call.experience,'new');
  for(const said of ['fat loss','fat_loss','Fat-Loss'])assert.equal(U.validateToolCall('beyondrep_profile',{goal:said}).call.goal,'fatloss',said);
  assert.equal(U.validateToolCall('beyondrep_profile',{experience:'Intermediate'}).call.experience,'intermediate');

  const offers=[];let stored=null;
  const S={profile:{goals:['general'],experience:'intermediate',equipment:['bw'],limits:[]},settings:{units:'lb'}};
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U},RWCoachActions:{...require('../public/coach-actions.js'),planProfileChange:()=>null},S,CHAT:[],ACTIVE:null,
    RW:{FITNESS_GOALS:{muscle:'Build muscle'},TRAINING_LEVELS:{new:'Beginner',intermediate:'Intermediate'},EQUIP:{db:'Dumbbells',bb:'Barbell',bw:'Bodyweight only'}},
    FITNESS_LIMITS:{knee:'Knee stress'},render:()=>{},pendingCoachChange:()=>offers.length?offers.at(-1):null,
    coachProfileFields:async()=>{},
    offerCoachChange:async(_q,review,apply)=>{offers.push({review,apply});},
    RWDB:{putStatePreservingBody:async state=>{stored=state;},get:async()=>stored},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const bad=await ctx.coachExecuteUnifiedTool('profile',{experience:'pro athlete'});
  assert.equal(bad.ok,false);assert.equal(offers.length,0);
  const res=await ctx.coachExecuteUnifiedTool('profile',{experience:'new',equipment:['db','bb'],limitations:['knee']});
  assert.equal(res.ok,true);assert.equal(res.pending,true);
  assert.deepEqual(JSON.parse(JSON.stringify(offers[0].review.rows)),[
    {label:'Experience',before:'Intermediate',after:'Beginner'},
    {label:'Equipment',before:'Bodyweight only',after:'Dumbbells, Barbell'},
    {label:'Movement limits',before:'None',after:'Knee stress'},
  ]);
  const saved=await offers[0].apply();
  assert.equal(saved.ok,true);
  assert.equal(stored.profile.experience,'new');assert.deepEqual(stored.profile.equipment,['db','bb']);assert.deepEqual(stored.profile.limits,['knee']);
});

test('profile tool sets a goal weight in pounds within the Profile range, and its review shows it in the person\'s units',async()=>{
  const U=require('../public/coach-unified-tools.js');
  assert.equal(U.validateToolCall('beyondrep_profile',{goalWeight:180,goalWeightUnit:'lb'}).call.goalWeightLb,180);
  assert.equal(U.validateToolCall('beyondrep_profile',{goalWeight:80,goalWeightUnit:'kg'}).call.goalWeightLb,176.4);
  for(const args of [{goalWeight:5,goalWeightUnit:'lb'},{goalWeight:2000,goalWeightUnit:'lb'},{goalWeight:180}])
    assert.equal(U.validateToolCall('beyondrep_profile',args).ok,false,JSON.stringify(args));
  const offers=[];let stored=null;
  const S={profile:{goals:['general'],goalWeightLb:200},settings:{units:'kg'}};
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U},RWCoachActions:{...require('../public/coach-actions.js'),planProfileChange:()=>null},S,CHAT:[],ACTIVE:null,
    RW:{FITNESS_GOALS:{general:'General health and fitness'},TRAINING_LEVELS:{},EQUIP:{}},FITNESS_LIMITS:{},
    render:()=>{},pendingCoachChange:()=>offers.length?offers.at(-1):null,coachProfileFields:async()=>{},
    offerCoachChange:async(_q,review,apply)=>{offers.push({review,apply});},
    RWDB:{putStatePreservingBody:async state=>{stored=state;},get:async()=>stored},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const res=await ctx.coachExecuteUnifiedTool('profile',{goalWeight:80,goalWeightUnit:'kg'});
  assert.equal(res.ok,true);assert.equal(res.pending,true);
  assert.deepEqual(JSON.parse(JSON.stringify(offers[0].review.rows)),[{label:'Goal weight',before:'90.7 kg',after:'80 kg'}]);
  assert.equal((await offers[0].apply()).ok,true);
  assert.equal(stored.profile.goalWeightLb,176.4);
});

test('profile tool names the fields it did not change when a goal or avoid-list review takes the call',async()=>{
  const U=require('../public/coach-unified-tools.js');
  const profileCalls=[];let pending=null;
  const S={profile:{goals:['general']},settings:{units:'lb'}};
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U},RWCoachActions:{...require('../public/coach-actions.js'),planProfileChange:()=>null},S,CHAT:[],ACTIVE:null,
    RW:{FITNESS_GOALS:{general:'General health and fitness',muscle:'Build muscle'},TRAINING_LEVELS:{},EQUIP:{}},FITNESS_LIMITS:{},EX:[],
    render:()=>{},pendingCoachChange:()=>pending,
    coachProfileFields:async(_q,r)=>{profileCalls.push(r);pending={id:profileCalls.length};},
    offerCoachChange:async()=>{throw new Error('a second review must not be opened in the same call');},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const both=await ctx.coachExecuteUnifiedTool('profile',{goal:'muscle',daysPerWeek:4,goalWeight:180,goalWeightUnit:'lb'});
  assert.equal(both.ok,true);assert.equal(both.pending,true);assert.equal(both.partial,true);
  assert.deepEqual([...both.notChanged],['daysPerWeek','goalWeight']);
  assert.match(both.text,/^Prepared goal update to Build muscle for review\. Not changed yet: daysPerWeek, goalWeight\. Send them in another call/);
  assert.deepEqual(JSON.parse(JSON.stringify(profileCalls)),[{goal:'muscle'}]);
  const alone=await ctx.coachExecuteUnifiedTool('profile',{goal:'muscle'});
  assert.equal(alone.partial,undefined);assert.equal(alone.text,'Prepared goal update to Build muscle for review.');
  const avoid=await ctx.coachExecuteUnifiedTool('profile',{avoidAdd:'burpees',experience:'new'});
  assert.equal(avoid.partial,true);assert.deepEqual([...avoid.notChanged],['experience']);assert.match(avoid.text,/Send it in another call/);
});

test('gym switch needs a name, asks when a name fits two gyms, keeps memory and storage in step; today_equipment only reads',async()=>{
  const U=require('../public/coach-unified-tools.js');
  assert.equal(U.validateToolCall('beyondrep_gym',{action:'switch'}).ok,false);
  assert.equal(U.validateToolCall('beyondrep_gym',{action:'switch',name:'Hotel Gym'}).call.gymName,'Hotel Gym');
  const gyms=[{id:'default',name:'Default Gym'},{id:'home',name:'Home Gym'},{id:'g2',name:'Home Gym Garage'},{id:'travel',name:'Travel'}];
  let failSave=false,stored={settings:{activeGymId:'default'}};
  const S={settings:{activeGymId:'default'},profile:{}};
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U,RWGymProfiles:{list:()=>gyms}},RWCoachActions:require('../public/coach-actions.js'),S,CHAT:[],ACTIVE:null,
    render:()=>{},pendingCoachChange:()=>null,
    saveState:async()=>{if(!failSave)stored={settings:{...S.settings}};},
    RWDB:{get:async()=>stored},
    coachEquipmentReadback:(scope,w)=>`read ${scope} ${w===null?'none':'w'}`,
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const read=await ctx.coachExecuteUnifiedTool('gym',{action:'today_equipment'});
  assert.equal(read.saved,false);assert.equal(read.text,'read workout none');assert.equal(S.settings.activeGymId,'default');
  const status=await ctx.coachExecuteUnifiedTool('gym',{action:'status'});
  assert.match(status.text,/^Active gym: Default Gym\./);
  const two=await ctx.coachExecuteUnifiedTool('gym',{action:'switch',gymName:'gym'});
  assert.equal(two.ok,false);assert.match(two.text,/matches Default Gym and Home Gym and Home Gym Garage\. Which one\? Nothing changed/);
  const exact=await ctx.coachExecuteUnifiedTool('gym',{action:'switch',gymName:'home gym'});
  assert.equal(exact.saved,true);assert.equal(exact.text,'Switched active gym to Home Gym.');assert.equal(stored.settings.activeGymId,'home');
  const again=await ctx.coachExecuteUnifiedTool('gym',{action:'switch',gymName:'Home Gym'});
  assert.equal(again.saved,false);assert.match(again.text,/already your active gym/);
  failSave=true;
  const unsaved=await ctx.coachExecuteUnifiedTool('gym',{action:'switch',gymName:'travel'});
  assert.equal(unsaved.ok,false);assert.equal(S.settings.activeGymId,'home');
  const empty=await ctx.coachExecuteUnifiedTool('gym',{action:'switch',gymName:''});
  assert.equal(empty.ok,false);assert.match(empty.text,/switch needs gymName/);
});

test('reminders tool: named days switch to a custom schedule, a bad window is refused, a changed window drops the old snooze',async()=>{
  const U=require('../public/coach-unified-tools.js'),R=require('../public/workout-reminders.js');
  let stored=null,putFails=false;
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT:[],ACTIVE:null,
    RWWorkoutReminders:R,render:()=>{},pendingCoachChange:()=>null,syncNativeWorkoutReminders:()=>{},
    workoutReminders:{settings:R.normalize({...R.defaults,enabled:true}),action:{date:'2026-12-22',used:1,skipped:false,until:1}},
    RWDB:{compareAndPutWorkoutReminders:async(_exp,next)=>{if(putFails)return false;stored=next;return true;}},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const status=await ctx.coachExecuteUnifiedTool('reminders',{action:'status'});
  assert.equal(status.text,"Workout reminders: on, 18:00–22:00, your plan's training days.");
  assert.deepEqual([...U.validateToolCall('beyondrep_reminders',{action:'set_days',days:['monday','Wed','5']}).call.days],[1,3,5]);
  assert.equal(U.validateToolCall('beyondrep_reminders',{action:'set_days',days:['funday']}).ok,false);
  const days=await ctx.coachExecuteUnifiedTool('reminders',{action:'set_days',days:[2,4]});
  assert.equal(days.saved,true);assert.equal(days.text,'Saved workout reminders: on, 18:00–22:00, Tue, Thu.');
  assert.equal(stored.settings.mode,'custom');assert.deepEqual([...stored.settings.days],[2,4]);
  const same=await ctx.coachExecuteUnifiedTool('reminders',{action:'set_days',days:[4,2]});
  assert.equal(same.saved,false);assert.match(same.text,/already on, 18:00–22:00, Tue, Thu\. Nothing changed/);
  const bad=await ctx.coachExecuteUnifiedTool('reminders',{action:'set_window',start:'19:00',end:'19:00'});
  assert.equal(bad.ok,false);assert.match(bad.text,/Start and cutoff must be different valid times\. Nothing changed/);
  ctx.workoutReminders={...ctx.workoutReminders,action:{date:'2026-12-22',used:1,skipped:false,until:1}};
  const moved=await ctx.coachExecuteUnifiedTool('reminders',{action:'set_window',start:'06:00',end:'08:00'});
  assert.equal(moved.saved,true);assert.equal(stored.action,null);assert.equal(stored.settings.start,'06:00');
  const empty=await ctx.coachExecuteUnifiedTool('reminders',{action:'set_days',days:[]});
  assert.equal(empty.ok,false);assert.match(empty.text,/Which days/);
  putFails=true;
  const lost=await ctx.coachExecuteUnifiedTool('reminders',{action:'disable'});
  assert.equal(lost.ok,false);assert.match(lost.text,/Nothing changed/);
});

test('batch stops after a step that leaves a review waiting, and its summary says saved, waiting and not run',async()=>{
  const U=require('../public/coach-unified-tools.js'),H=require('../public/hydration.js');
  const day='2026-12-22';let pending=null;
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U,RWHydration:H},RWCoachActions:{...require('../public/coach-actions.js'),planProfileChange:()=>null},
    S:{profile:{goals:['general']},settings:{}},CHAT:[],ACTIVE:null,coachChangeQuestion:null,
    RW:{FITNESS_GOALS:{muscle:'Build muscle'},TRAINING_LEVELS:{},EQUIP:{}},FITNESS_LIMITS:{},EX:[],
    WATER:H.clean({}),uid:(()=>{let n=0;return()=>'u'+(++n);})(),trainingDay:()=>day,waterMetric:()=>true,render:()=>{},pendingCoachChange:()=>pending,
    changeWater:async change=>{ctx.WATER=change(ctx.WATER);},
    coachProfileFields:async()=>{pending={id:1};},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const r=await ctx.coachExecuteUnifiedTool('batch',{calls:[
    {tool:'beyondrep_hydration',action:'log',amount:250,unit:'ml'},
    {tool:'beyondrep_profile',goal:'muscle'},
    {tool:'beyondrep_hydration',action:'log',amount:300,unit:'ml'},
  ]});
  assert.equal(r.ok,true);assert.equal(r.saved,true);assert.equal(r.pending,true);assert.equal(r.partial,true);
  assert.match(r.text,/^3 steps: 1 saved, 1 waiting for review, 1 not run yet\. 1\. SAVED: .* \| 2\. REVIEW: .* \| 3\. NOT RUN: Not run: waiting on the review above\.$/);
  assert.equal(H.total(ctx.WATER,day),250);
  const nine=Array.from({length:9},()=>({tool:'beyondrep_hydration',action:'status'}));
  assert.match(U.validateToolCall('beyondrep_batch',{calls:nine}).error,/1\.\.8 calls/);
});

test('autonomy set goes through the reviewed settings change, never a silent write',async()=>{
  const U=require('../public/coach-unified-tools.js');
  const calls=[];let wrote=false;
  const S={settings:{coachAutonomy:'recommend',coachAutoApply:false}};
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U},RWCoachActions:require('../public/coach-actions.js'),S,CHAT:[],ACTIVE:null,
    render:()=>{},pendingCoachChange:()=>null,saveState:async()=>{wrote=true;},
    coachAutonomyLevel:()=>S.settings.coachAutonomy,
    coachSettingsChange:async c=>{calls.push(JSON.parse(JSON.stringify(c)));return {ok:true,saved:false,pending:true,text:'Prepared for review: Coaching autonomy Recommend → Advanced.'};},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const r=await ctx.coachExecuteUnifiedTool('autonomy',{action:'set',level:'advanced'});
  assert.equal(r.pending,true);assert.equal(r.saved,false);
  assert.deepEqual(calls[0].changes,[{key:'coachAutonomy',value:'advanced'}]);
  assert.equal(wrote,false);assert.equal(S.settings.coachAutonomy,'recommend');
  const get=await ctx.coachExecuteUnifiedTool('autonomy',{action:'get'});
  assert.equal(get.text,'Coaching autonomy is set to recommend.');
});

test('memory notes keep their kind, and a temporary note needs an end date that is not past',async()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=a=>U.validateToolCall('beyondrep_memory',a);
  assert.equal(v({action:'remember',text:'No burpees',kind:'dislike'}).call.kind,'dislike');
  assert.equal(v({action:'remember',text:'Loves rowing',category:'like'}).call.kind,'like');
  assert.equal(v({action:'remember',text:'Trains mornings',category:'schedule'}).call.kind,'note');
  assert.equal(v({action:'temporary',text:'Dumbbells only'}).ok,false);
  assert.equal(v({action:'temporary',text:'Dumbbells only',until:'2020-01-01'}).ok,false);
  assert.equal(v({action:'temporary',text:'Dumbbells only',until:'2099-01-01'}).ok,true);
  assert.equal(v({action:'forget',text:'Dumbbells only',until:'2020-01-01'}).ok,true);
  const turns=[];
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT:[],ACTIVE:null,
    render:()=>{},pendingCoachChange:()=>null,
    coachMemoryTurn:async(q,text,parsed)=>{turns.push(parsed);return true;},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  await ctx.coachExecuteUnifiedTool('memory',{action:'remember',text:'No burpees',kind:'dislike'});
  assert.equal(turns[0].kind,'dislike');
  await ctx.coachExecuteUnifiedTool('memory',{action:'remember',text:'Trains mornings'});
  assert.equal(turns[1].kind,'note');
});

test('training days resolve like rest days, and an unknown or repeated day is refused instead of dropped',()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=days=>U.validateToolCall('beyondrep_schedule',{action:'training_days',days});
  assert.deepEqual(v(['Mon','Wednesdays','friday']).call.days,['monday','wednesday','friday']);
  const bad=v(['Monday','Funday','Friday']);
  assert.equal(bad.ok,false);assert.match(bad.error,/Funday/);
  assert.equal(v(['Monday','mon']).ok,false);
  assert.equal(v([]).ok,false);
  assert.equal(U.validateToolCall('beyondrep_schedule',{action:'rest_days',days:['sat','Funday']}).ok,false);
  assert.deepEqual(U.validateToolCall('beyondrep_schedule',{action:'rest_days',days:['Sat','Sundays']}).call.days,['saturday','sunday']);
});

test('body measurements are range-checked in the unit given, and no unit means the person\'s own body units',async()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=a=>U.validateToolCall('beyondrep_body',a);
  assert.equal(v({action:'log',metric:'waist',value:110,unit:'cm'}).ok,true);
  assert.equal(v({action:'log',metric:'waist',value:110,unit:'in'}).ok,false);
  assert.equal(v({action:'log',metric:'weight',value:30,unit:'kg'}).ok,true);
  assert.equal(v({action:'log',metric:'weight',value:30,unit:'lb'}).ok,false);
  assert.match(v({action:'log',metric:'waist',value:34,unit:'kg'}).error,/in or cm/);
  assert.equal(v({action:'log',metric:'bodyfat',value:18,unit:'lb'}).ok,false);
  const noUnit=v({action:'log',metric:'waist',value:90});
  assert.equal(noUnit.ok,true);assert.equal(noUnit.call.unit,undefined);
  const seen=[];
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{bodyLengthUnit:'cm'}},CHAT:[],ACTIVE:null,
    RWBody:require('../public/body-measurements.js'),render:()=>{},pendingCoachChange:()=>null,
    coachBodyMeasurement:async(q,r)=>{seen.push(r);},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  await ctx.coachExecuteUnifiedTool('body',{action:'log',metric:'waist',value:90});
  assert.equal(JSON.stringify(seen[0]),JSON.stringify({key:'waist',value:90,unit:'cm'}));
});

test('nutrition numbers and targets out of range are refused with the reason, never dropped',()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=a=>U.validateToolCall('beyondrep_nutrition',a);
  const t=v({action:'set_targets',calGoal:12000,proteinGoal:150});
  assert.equal(t.ok,false);assert.match(t.error,/calGoal must be a number from 500 to 10000/);
  assert.equal(v({action:'set_targets',calGoal:2200,proteinGoal:150}).call.calGoal,2200);
  assert.equal(v({action:'log_entry',foodName:'Shake',calories:'lots'}).ok,false);
  // Meals can be the person's own (#1287, e.g. "Brunch"), so the meal name is passed through as said and checked by
  // the app against their meal list, which refuses an unknown one with the list (test/coach-custom-meals-and-tool-repair).
  assert.equal(v({action:'log_entry',foodName:'Shake',calories:300,meal:'Breakfast'}).call.meal,'Breakfast');
  assert.equal(v({action:'log_entry',foodName:'Shake',calories:300,meal:'Brunch'}).call.meal,'Brunch');
  assert.equal(v({action:'log_entry',foodName:'Shake',calories:300,meal:'x'.repeat(80)}).call.meal.length<=30,true);
});

test('profile days, session length and units outside their range are refused, never dropped',()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=a=>U.validateToolCall('beyondrep_profile',a);
  assert.match(v({sessionMin:150}).error,/10 to 120/);
  assert.match(v({daysPerWeek:8,goal:'strength'}).error,/1 to 7/);
  assert.match(v({units:'stone'}).error,/lb or kg/);
  assert.equal(v({units:'KG'}).call.units,'kg');
  assert.equal(v({sessionMin:47}).call.sessionMin,45);
  assert.equal(v({daysPerWeek:4}).call.daysPerWeek,4);
});

test('water with no unit uses the person\'s own water unit, and an unknown unit is refused',async()=>{
  const U=require('../public/coach-unified-tools.js'),H=require('../public/hydration.js');
  assert.match(U.validateToolCall('beyondrep_hydration',{action:'log',amount:1,unit:'liters'}).error,/oz or ml/);
  assert.equal(U.validateToolCall('beyondrep_hydration',{action:'log',amount:500,unit:'ML'}).call.unit,'ml');
  assert.equal(U.validateToolCall('beyondrep_hydration',{action:'log',amount:500}).call.unit,undefined);
  const day='2026-12-22';let metric=true,n=0;
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools:U,RWHydration:H},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT:[],ACTIVE:null,
    WATER:H.clean({}),trainingDay:()=>day,waterMetric:()=>metric,render:()=>{},pendingCoachChange:()=>null,uid:()=>'w'+(++n),
    changeWater:async change=>{ctx.WATER=change(ctx.WATER);},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  await ctx.coachExecuteUnifiedTool('hydration',{action:'log',amount:500});
  assert.equal(ctx.WATER.days[day].at(-1).ml,500);
  metric=false;
  await ctx.coachExecuteUnifiedTool('hydration',{action:'log',amount:16});
  assert.equal(ctx.WATER.days[day].at(-1).ml,473);
});

test('a set Coach logs or corrects keeps its own unit unless one is said, and an unknown unit is refused',()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=a=>U.validateToolCall('beyondrep_set',a);
  assert.equal(v({action:'log',reps:5,weight:100}).call.unit,undefined);
  assert.equal(v({action:'log',reps:5,weight:100,unit:'KG'}).call.unit,'kg');
  assert.match(v({action:'correct',reps:5,weight:100,unit:'stone'}).error,/lb or kg/);
  assert.equal(v({action:'correct_history',date:'yesterday',exercise:'bench',lastSet:true,weight:100,unit:'Kg'}).call.unit,'kg');
  assert.match(app,/if \(c\.unit\) targetSet\.u = c\.unit;/,'a set with no unit said keeps the unit it already has');
});

test('a workout edit with too many operations or a non-operation entry is refused whole, never cut short',()=>{
  const U=require('../public/coach-unified-tools.js');
  const op={op:'remove',exercise:'Lunges'};
  const v=ops=>U.validateToolCall('beyondrep_workout_edit',{scope:'today',operations:ops});
  assert.match(v(Array.from({length:26},()=>op)).error,/at most 25/);
  assert.match(v([op,'remove curls']).error,/operation 2/);
  assert.equal(v(Array.from({length:25},()=>op)).call.operations.length,25);
});

test('a new day\'s type and exercises are taken whole or refused, never cut or dropped',()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=a=>U.validateToolCall('beyondrep_schedule',{action:'add_day',toDay:'saturday',scope:'week',...a});
  const ex={exercise:'Rower',minutes:20};
  assert.equal(v({workoutType:'Cardio',exercises:[ex]}).call.workoutType,'cardio');
  assert.match(v({workoutType:'zumba',exercises:[ex]}).error,/zumba/);
  assert.match(v({exercises:Array.from({length:21},()=>ex)}).error,/at most 20/);
  assert.match(v({exercises:[ex,'squats']}).error,/entry 2/);
  assert.equal(v({exercises:Array.from({length:20},()=>ex)}).call.exercises.length,20);
});

test('a program build with a length, day count or list the Builder can\'t take is refused, never clamped or cut',()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=a=>U.validateToolCall('beyondrep_program_build',{goal:'strength',...a});
  assert.match(v({daysPerWeek:8}).error,/daysPerWeek must be 1 to 7/);
  assert.match(v({weeks:60}).error,/weeks must be 1 to 52/);
  assert.match(v({sessionMinutes:200}).error,/sessionMinutes must be 10 to 120/);
  assert.match(v({excludeExercises:Array.from({length:17},(_,i)=>'Move '+i)}).error,/excludeExercises takes at most 16/);
  const ok=v({weeks:12,daysPerWeek:4,sessionMinutes:47,excludeExercises:['Lunges']}).call;
  assert.equal(ok.weeks,12);assert.equal(ok.daysPerWeek,4);assert.equal(ok.sessionMinutes,45);
});

test('plan edit keeps "Append" as append, and an unknown mode is refused instead of replacing the day',()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=mode=>U.validateToolCall('beyondrep_plan_edit',{scope:'week',days:[{day:'monday',mode,items:[{exercise:'Plank',sets:3,reps:'30s'}]}]});
  assert.equal(v('Append').call.days[0].mode,'append');
  assert.equal(v('replace').call.days[0].mode,undefined);
  assert.match(v('add').error,/append or replace/);
});

test('a Coach memory note saved or deleted in chat can be undone, and the undo is read back from storage',async()=>{
  const RWMemory=require('../public/coach-memory.js');
  const src=app.slice(app.indexOf('  async coachMemoryAdd(u) {'),app.indexOf('  async coachFoodEdit(u) {'));
  const store={};
  const ctx=vm.createContext({Date,Math,Number,String,Array,Object,JSON,Promise,RWMemory,window:{},
    S:{coachMemory:[{id:'n1',text:'Hates lunges',kind:'dislike',source:'coach'}]},
    saveState:async()=>{store.state={coachMemory:JSON.parse(JSON.stringify(ctx.S.coachMemory))};},
    RWDB:{get:async()=>store.state}});
  vm.runInContext('var UNDO={'+src+'};',ctx);
  const removed=await ctx.UNDO.coachMemoryAdd({type:'coachMemoryAdd',id:'n1',v:1});
  assert.equal(removed.ok,true);assert.equal(ctx.S.coachMemory.length,0);
  assert.equal((await ctx.UNDO.coachMemoryAdd({type:'coachMemoryAdd',id:'n1',v:1})).ok,false);
  const entry=JSON.stringify({id:'n1',text:'Hates lunges',kind:'dislike',source:'coach'});
  const back=await ctx.UNDO.coachMemoryRestore({type:'coachMemoryRestore',entry,v:1});
  assert.equal(back.ok,true);assert.equal(store.state.coachMemory[0].id,'n1');
  assert.equal((await ctx.UNDO.coachMemoryRestore({type:'coachMemoryRestore',entry,v:1})).ok,false);
  const U=require('../public/coach-unified-tools.js');let apply;
  const ex=vm.createContext({Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,RWMemory,
    window:{RWCoachUnifiedTools:U,RWMemory},RWCoachActions:require('../public/coach-actions.js'),S:ctx.S,CHAT:[],ACTIVE:null,
    coachLegacyNotes:()=>ctx.S.coachMemory,saveState:ctx.saveState,RWDB:ctx.RWDB,render:()=>{},pendingCoachChange:()=>null,
    offerCoachChange:async(q,review,fn)=>{apply=fn;},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');}});
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ex);
  assert.equal((await ex.coachExecuteUnifiedTool('memory',{action:'forget',text:'hates lunges'})).pending,true);
  const done=await apply();
  assert.equal(done.ok,true);assert.equal(done.undo.type,'coachMemoryRestore');
  assert.equal(JSON.parse(done.undo.entry).id,'n1');assert.equal(done.undo.v,1);assert.equal('_v' in JSON.parse(done.undo.entry),false);
});

test('a saved Coach memory note can be changed in one reviewed, undoable edit, and bad end dates are refused',async()=>{
  const U=require('../public/coach-unified-tools.js');
  const v=a=>U.validateToolCall('beyondrep_memory',a);
  assert.equal(v({action:'change',text:'lunges'}).ok,false);
  assert.equal(JSON.stringify(v({action:'change',text:'lunges',newText:'Lunges are fine again'}).call),JSON.stringify({tool:'memory',action:'change',text:'lunges',newText:'Lunges are fine again'}));
  assert.equal(v({action:'change',text:'lunges',newText:'Likes lunges',kind:'like'}).call.kind,'like');
  assert.equal(v({action:'change',text:'lunges',newText:'x',kind:'favorite'}).ok,false);
  assert.match(v({action:'remember',text:'Dumbbells only',until:'Friday'}).error,/YYYY-MM-DD/);
  const RWMemory=require('../public/coach-memory.js');
  const store={};let apply;
  const S={coachMemory:[{id:'n1',text:'Hates lunges',kind:'dislike',source:'coach'},{id:'n2',text:'Trains mornings',kind:'note',source:'coach'}]};
  const saveState=async()=>{store.state={coachMemory:JSON.parse(JSON.stringify(S.coachMemory))};};
  const ex=vm.createContext({Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,RWMemory,
    window:{RWCoachUnifiedTools:U,RWMemory},RWCoachActions:require('../public/coach-actions.js'),S,CHAT:[],ACTIVE:null,
    coachLegacyNotes:()=>S.coachMemory,saveState,RWDB:{get:async()=>store.state},render:()=>{},pendingCoachChange:()=>null,
    offerCoachChange:async(q,review,fn)=>{apply=fn;ex.review=review;},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');}});
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ex);
  const dup=await ex.coachExecuteUnifiedTool('memory',{action:'change',text:'hates lunges',newText:'Trains mornings'});
  assert.equal(dup.ok,false);
  const r=await ex.coachExecuteUnifiedTool('memory',{action:'change',text:'hates lunges',newText:'Lunges are fine again',kind:'note'});
  assert.equal(r.pending,true);assert.equal(ex.review.rows.length,2);
  const done=await apply();
  assert.equal(done.ok,true);assert.equal(store.state.coachMemory.find(e=>e.id==='n1').text,'Lunges are fine again');
  assert.equal(done.undo.type,'coachMemoryEdit');
  const src=app.slice(app.indexOf('  async coachMemoryEdit(u) {'),app.indexOf('  async coachMemoryRestore(u) {'));
  const uc=vm.createContext({JSON,Promise,RWMemory,window:{},S,saveState,RWDB:{get:async()=>store.state}});
  vm.runInContext('var UNDO={'+src+'};',uc);
  const back=await uc.UNDO.coachMemoryEdit(done.undo);
  assert.equal(back.ok,true);
  const n1=store.state.coachMemory.find(e=>e.id==='n1');
  assert.equal(n1.text,'Hates lunges');assert.equal(n1.kind,'dislike');
  assert.equal((await uc.UNDO.coachMemoryEdit(done.undo)).ok,false);
});

test('water can be logged, corrected, undone and read for an earlier day, never a future one or today by mistake',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js'),H=require('../public/hydration.js');
  const v=a=>RWCoachUnifiedTools.validateToolCall('beyondrep_hydration',a);
  assert.equal(v({action:'log',amount:16,date:'yesterday'}).ok,false);
  assert.equal(v({action:'set_target',amount:2000,date:'2026-12-21'}).ok,false);
  assert.equal(v({action:'log',amount:16,date:'2026-12-21'}).call.date,'2026-12-21');
  assert.equal('date' in v({action:'log',amount:16}).call,false);
  const today='2026-12-22',past='2026-12-21';
  const parseYmd=x=>{const [y,m,d]=String(x).split('-').map(Number);return new Date(y,m-1,d);};
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools,RWHydration:H},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{}},CHAT:[],ACTIVE:null,
    WATER:H.add(H.clean({}),today,500,'t1',1),trainingDay:()=>today,waterMetric:()=>true,render:()=>{},pendingCoachChange:()=>null,
    parseYmd,fmtDate:ms=>new Date(ms).toISOString().slice(0,10),uid:()=>'p1',
    changeWater:async change=>{ctx.WATER=change(ctx.WATER);},
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  assert.equal((await ctx.coachExecuteUnifiedTool('hydration',{action:'log',amount:300,unit:'ml',date:'2026-12-23'})).ok,false);
  assert.equal((await ctx.coachExecuteUnifiedTool('hydration',{action:'log',amount:300,unit:'ml',date:'2025-01-01'})).ok,false);
  const logged=await ctx.coachExecuteUnifiedTool('hydration',{action:'log',amount:300,unit:'ml',date:past});
  assert.equal(logged.ok,true);assert.match(logged.text,/on /);
  assert.equal(H.total(ctx.WATER,past),300);assert.equal(H.total(ctx.WATER,today),500);
  assert.equal(ctx.WATER.days[past][0].at,+parseYmd(past)+12*3600e3);
  const fixed=await ctx.coachExecuteUnifiedTool('hydration',{action:'edit_last',amount:400,unit:'ml',date:past});
  assert.equal(fixed.ok,true);assert.equal(H.total(ctx.WATER,past),400);assert.equal(H.total(ctx.WATER,today),500);
  assert.match((await ctx.coachExecuteUnifiedTool('hydration',{action:'status',date:past})).text,/400/);
  assert.equal((await ctx.coachExecuteUnifiedTool('hydration',{action:'undo',date:past})).ok,true);
  assert.equal(H.total(ctx.WATER,past),0);assert.equal(H.total(ctx.WATER,today),500);
});

test('a tool that prepares a review reports what Coach did: a new review, a saved change, a question, or the refusal',async()=>{
  const RWCoachUnifiedTools=require('../public/coach-unified-tools.js');
  const CHAT=[];let pending=null,mode='';
  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,JSON,Promise,Set,Map,RegExp,Error,
    window:{RWCoachUnifiedTools},RWCoachActions:require('../public/coach-actions.js'),S:{settings:{nutritionOn:true}},CHAT,ACTIVE:null,coachChangeQuestion:null,
    pendingCoachChange:()=>pending,render:()=>{},
    coachSavedPortionIntake:async()=>{
      if(mode==='review'){pending={id:'c1',status:'pending'};CHAT.push({role:'assistant',content:'Log the oatmeal?',change:pending});}
      else if(mode==='saved')CHAT.push({role:'assistant',content:'Saved: oatmeal logged.',change:{id:'c2',status:'saved'}});
      else if(mode==='ask'){ctx.coachChangeQuestion={kind:'portion'};CHAT.push({role:'assistant',content:'Which oatmeal portion?'});}
      else CHAT.push({role:'assistant',content:'I couldn’t find a saved portion called oatmeal. Nothing changed.'});
    },
    coachRunCommand:async()=>{throw new Error('coachRunCommand must never be called by structured tools');},
  });
  vm.runInContext(app.slice(app.indexOf('async function coachExecuteUnifiedTool('),app.indexOf('const COACH_READS')),ctx);
  const call=()=>ctx.coachExecuteUnifiedTool('nutrition',{action:'log_saved',foodName:'oatmeal',meal:'breakfast'});
  mode='refuse';const refused=await call();
  assert.equal(refused.ok,false);assert.match(refused.text,/couldn’t find a saved portion/);
  mode='ask';const asked=await call();
  assert.equal(asked.ok,true);assert.equal(asked.question,true);assert.match(asked.text,/Which oatmeal/);
  mode='saved';const saved=await call();
  assert.equal(saved.ok,true);assert.equal(saved.saved,true);
  mode='review';const review=await call();
  assert.equal(review.ok,true);assert.equal(review.pending,true);
  mode='refuse';const stillWaiting=await call();
  assert.equal(stillWaiting.ok,false,'an older review still waiting is not a new one');
});

test('COACH_READS.history and COACH_READS.exercise preserve cardio/running distance, duration, and heart rate', async () => {
  const start = app.indexOf('const COACH_READS={');
  const end = app.indexOf('\nasync function coachReadTools(', start);
  assert.ok(start > 0 && end > start);
  const now = Date.now();
  const SESS = [
    {
      start: now - 86400000,
      end: now - 86400000 + 1800000,
      name: 'Morning Run',
      exercises: [
        { exId: 'outdoor-run', name: 'Outdoor run', kind: 'cardio', sets: [{ t: 'n', min: '27', dist: '5 km', hr: '160', done: true }] },
      ],
    },
    {
      start: now - 172800000,
      end: now - 172800000 + 2400000,
      name: 'Upper',
      exercises: [
        { exId: 'barbell-bench-press', name: 'Barbell bench press', kind: 'strength', sets: [{ t: 'n', w: '185', u: 'lb', r: '8', done: true }] },
      ],
    },
  ];
  const catalog = [
    { id: 'outdoor-run', n: 'Outdoor run', kind: 'cardio' },
    { id: 'barbell-bench-press', n: 'Barbell bench press', kind: 'strength' },
  ];
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON,
    SESS, S: { settings: { units: 'lb' } },
    ymd: d => d.toISOString().slice(0, 10),
    e1rm: (w, r) => w * (1 + r / 30),
    cardioDistance: (_e, z) => (z.dist ? { label: z.dist } : null),
    coachKnownExercises: () => catalog,
    RWCoachActions: { matchExercise: (q, list) => list.find(x => x.n.toLowerCase().includes(q.toLowerCase())) || null },
  });
  vm.runInContext(app.slice(start, end) + ';this.COACH_READS=COACH_READS;', ctx);

  const hist = JSON.parse(JSON.stringify(ctx.COACH_READS.history({ days: 7 })));
  assert.equal(hist.length, 2);
  assert.deepEqual(hist[0].exercises[0].sets[0], ['27 min', '5 km', '160 bpm']);
  assert.deepEqual(hist[1].exercises[0].sets[0], ['185', 'lb', '8']);

  const runRead = JSON.parse(JSON.stringify(ctx.COACH_READS.exercise({ exercise: 'Outdoor run' })));
  assert.equal(runRead.sessions.length, 1);
  assert.match(runRead.sessions[0].sets, /27 min/);
  assert.match(runRead.sessions[0].sets, /5 km/);
  assert.match(runRead.sessions[0].sets, /160 bpm/);

  const benchRead = JSON.parse(JSON.stringify(ctx.COACH_READS.exercise({ exercise: 'Barbell bench press' })));
  assert.equal(benchRead.sessions.length, 1);
  assert.equal(benchRead.sessions[0].sets, '185x8');
  assert.ok(benchRead.bestEstMax > 200);
});

test('coachRunToolAction performs one bounded AI self-repair on recoverable tool failure and never retries safety refusals', async () => {
  // #1231's retry was merged into the reviewed one from #1294 (coachRepairToolCall(c, reason)); same behaviour.
  const start = app.indexOf('function coachPlainToolError(text){');
  const end = app.indexOf('const COACH_ACTION_QUEUE_MAX=128;', start);
  assert.ok(start >= 0 && end > start);

  let aiCalls = 0;
  const executed = [];
  const posted = [];
  const ctx = vm.createContext({
    Object, String, JSON, Array, Set, Promise,
    CHAT: [{ role: 'user', content: 'Add a cardio day on Saturday' }], coachToolRun: null, coachVisibleReply: t => String(t || ''),
    COACH_TOOL_NAMES: new Set(['workout_edit', 'plan_edit', 'settings']),
    coachAskingQ: 'Add a cardio day on Saturday',
    coachCapture: null,
    cloudCoachUsable: () => true,
    coachSystem: () => 'system',
    aiCall: async ({ messages }) => {
      aiCalls++;
      assert.match(messages.at(-1).content, /refused[^]*No active workout/); // release wording: "that call was refused and nothing changed for it: …"
      return { text: '```beyondrep-tools\n[{"tool":"plan_edit","scope":"week","days":[{"day":"Saturday","name":"Cardio"}]}]\n```' };
    },
    coachExtractTools: text => {
      const m = /```beyondrep-tools\s*([\s\S]*?)```/.exec(text);
      return { text: '', calls: m ? JSON.parse(m[1]) : [] };
    },
    coachExecuteUnifiedTool: async (tool, call) => {
      executed.push({ tool, repaired: !!call._repaired });
      if (tool === 'workout_edit') return { ok: false, saved: false, text: 'No active workout is available.' };
      if (tool === 'settings') return { ok: false, saved: false, refused: 'safety', text: 'Safety hold active.' };
      return { ok: true, saved: false, pending: true, text: 'Prepared plan edit review.' };
    },
    coachPost: async (_q, text) => posted.push(text),
    // Queue and request-log state the release's runner reads (no queue is running in this test).
    coachToolQueue: null, coachRequestLog: null, COACH_STEP_LABELS: {}, coachCallRunning: null, render: () => {}, route: () => 'coach', coachToolsFromChangeBlock: () => null, coachReadTools: async () => '', coachAnalyzeWrites: () => false, coachBusy: false,
  });
  vm.runInContext(app.slice(start, end), ctx);

  // 1. Recoverable failure self-repairs in 1 round without showing raw error
  await ctx.coachRunToolAction({ tool: 'workout_edit', ops: [] });
  assert.equal(aiCalls, 1);
  assert.deepEqual(executed, [
    { tool: 'workout_edit', repaired: false },
    { tool: 'plan_edit', repaired: false },
  ]);
  assert.equal(posted.length, 0);

  // 2. Safety refusal is NEVER retried
  await ctx.coachRunToolAction({ tool: 'settings', changes: [] });
  assert.equal(aiCalls, 1);
  assert.equal(posted.at(-1), 'Safety hold active.');
});

test('beyondrep_settings accepts case-insensitive enum values and normalizes them to canonical values', () => {
  const U = require('../public/coach-unified-tools');
  const res = U.validateToolCall('beyondrep_settings', {
    changes: [
      { key: 'appearance', value: 'Dark' },
      { key: 'units', value: 'LB' },
      { key: 'voiceStyle', value: 'GYMBRO' },
    ],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.call.changes, [
    { key: 'appearance', value: 'dark' },
    { key: 'units', value: 'lb' },
    { key: 'voiceStyle', value: 'gymBro' },
  ]);
  const bad = U.validateToolCall('beyondrep_settings', { changes: [{ key: 'appearance', value: 'neon-purple' }] });
  assert.equal(bad.ok, false);
});

test('long typed and voice read results keep full-source totals and only whole data records',async()=>{
  const source=app.slice(app.indexOf('async function coachReadTools('),app.indexOf('async function coachToolFoodLog('));
  const records=Array.from({length:60},(_,i)=>({name:"Meal "+i+" "+ "x".repeat(200),cal:90,protein:10}));
  const value={date:"2026-12-26",entryCount:75,omittedEntries:15,entries:records,totals:{cal:6750,protein:750},dailyTargets:{cal:2300,protein:160}};
  const ctx=readHarness({window:{RWCoachUnifiedTools:require("../public/coach-unified-tools")},COACH_READS:{nutrition:()=>value}});
  vm.runInContext(source,ctx);
  const typed=await ctx.coachReadTools([{tool:"read",name:"nutrition"}]);
  const result=JSON.parse(typed.slice(typed.indexOf(": ")+2));
  // The release's fitJson keeps summary fields and whole entries and says how many were left out.
  assert(result.omitted>0);
  assert.equal(result.totals.cal,6750);
  assert.equal(result.entryCount,75);
  assert.equal(result.omittedEntries,15);
  assert.deepEqual(result.entries,records.slice(0,result.entries.length));
  assert(typed.length<9100); // one read may use up to 9,000 characters of the release's 12,000-character message (COACH_LIMITS)
  vm.runInContext(app.slice(app.indexOf("async function coachExecuteUnifiedTool("),app.indexOf("const COACH_READS")),ctx);
  const receipt=await ctx.coachExecuteUnifiedTool("beyondrep_read",{kind:"nutrition",date:"today"});
  assert.equal(receipt.ok,true);
  assert.equal(receipt.saved,false);
  const voiceText=receipt.text;
  const voice=JSON.parse(voiceText);
  assert(voiceText.length<=4500); // whole records up to the rich-read size (#1280)
  assert.equal(voice.totals.protein,750);
  assert.equal(voice.dailyTargets.cal,2300);
  assert(voice.entries.length>0);
  const U=require("../public/coach-unified-tools");
  const history=JSON.parse(U.fitJson({sessions:records},1800));
  assert.equal(history.sessions.length+history.omitted,60);
  assert.equal(U.fitJson({count:2},1800),'{"count":2}');
  ctx.COACH_READS.nutrition=()=>({error:"Nutrition is turned off in Settings"});
  const refused=await ctx.coachExecuteUnifiedTool("beyondrep_read",{kind:"nutrition",date:"today"});
  assert.equal(refused.ok,false);
  assert.equal(refused.saved,false);
  assert.match(refused.text,/turned off/);
});

test('native reminders retry after a failed bridge post, without reposting an identical successful request',()=>{
  const sent=[];
  let available=false,fail=false,items=[{id:'workout-reminder-2026-12-28',at:1798480800000}];
  const bridge={postMessage(raw){if(fail)throw Error('bridge busy');sent.push(JSON.parse(raw));}};
  const w={RW_NATIVE:{workoutReminders:true},get ReactNativeWebView(){return available?bridge:null;}};
  const ctx=vm.createContext({window:w,appLoaded:true,S:{settings:{}},JSON,nativeWorkoutReminders:()=>items});
  const nativeStart=app.indexOf('function native(msg)');
  const nativeEnd=app.indexOf('window.addEventListener("rw-guided-result"',nativeStart);
  const syncStart=app.indexOf('function syncNativeWorkoutReminders()');
  const syncEnd=app.indexOf('function workoutReminderCard(',syncStart);
  vm.runInContext('let lastNativeReminders="";'+app.slice(nativeStart,nativeEnd)+app.slice(syncStart,syncEnd),ctx);
  ctx.syncNativeWorkoutReminders();
  assert.equal(sent.length,0);
  available=true;fail=true;
  ctx.syncNativeWorkoutReminders();
  assert.equal(sent.length,0);
  fail=false;
  ctx.syncNativeWorkoutReminders();
  assert.equal(sent.length,1,'same schedule must retry after bridge delivery fails');
  assert.deepEqual(sent[0].items,items);
  ctx.syncNativeWorkoutReminders();
  assert.equal(sent.length,1,'successful duplicate is suppressed');
  items=[];
  fail=true;
  ctx.syncNativeWorkoutReminders();
  fail=false;
  ctx.syncNativeWorkoutReminders();
  assert.equal(sent.length,2,'failed reminder cancellation must also retry');
  assert.deepEqual(sent[1].items,[]);
});

test('history reads select the requested movement before the session cap and never substitute unrelated history',()=>{
  const start=app.indexOf('const COACH_READS={'),end=app.indexOf('\nasync function coachReadTools(',start);
  const now=Date.now(),mk=(id,days,exercise,sets)=>({id,start:now-days*86400000,end:now-days*86400000+60000,name:id,exercises:[{exId:exercise,name:exercise,kind:"strength",sets}]});
  const actual={t:"n",done:true,w:"80",u:"kg",r:"5"};
  const SESS=[mk("future",-1,"bench",[actual]),...Array.from({length:30},(_,i)=>mk("other"+i,i+1,"row",[actual])),
    mk("older bench",31,"bench",[actual,{t:"n",done:false,w:"300",u:"lb",r:"10"},{t:"w",done:true,w:"45",u:"lb",r:"10"}])];
  const catalog=[{id:"bench",n:"bench"},{id:"row",n:"row"}];
  const ctx=vm.createContext({Date,SESS,S:{settings:{units:"lb"}},ymd:d=>d.toISOString().slice(0,10),
    coachKnownExercises:()=>catalog,RWCoachActions:{matchExercise:(q,list)=>list.find(x=>x.n===q)},
    cardioDistance:()=>null,coachReportedWarning:()=>false});
  vm.runInContext(app.slice(start,end)+';this.COACH_READS=COACH_READS;',ctx);
  const actualHistory=JSON.parse(JSON.stringify(ctx.COACH_READS.history({days:90,exercise:"bench"})));
  assert.deepEqual(actualHistory.map(r=>r.name),["older bench"]);
  assert.deepEqual(actualHistory[0].exercises[0].sets,[["80","kg","5"]]);
  const missing=ctx.COACH_READS.history({days:90,exercise:"nonexistent"});
  assert.match(missing.error,/exercise/i);
});
test('exercise PR read converts mixed recorded units before comparison and never invents an estimated max',()=>{
  const start=app.indexOf('const COACH_READS={'),end=app.indexOf('\nasync function coachReadTools(',start);
  const now=Date.now(),mk=(id,days,sets)=>({id,start:now-days*86400000,name:id,exercises:[{exId:"bench",name:"Bench press",kind:"strength",sets}]});
  const lb={t:"n",done:true,w:"180",u:"lb",r:"5"},kg={t:"n",done:true,w:"100",u:"kg",r:"5"};
  const bad={t:"n",done:true,w:"450",r:"5"},draft={t:"n",done:false,w:"600",u:"lb",r:"8"};
  const SESS=[mk("future",-1,[{...lb,w:"999"}]),mk("mixed",1,[lb,kg,draft,bad]),
    mk("older",2,[{...lb,w:"190"}]),mk("unknown unit",3,[bad])];
  const ctx=vm.createContext({Date,SESS,S:{settings:{units:"lb"}},ymd:d=>d.toISOString().slice(0,10),
    e1rm:(w,r)=>w*(1+r/30),KG:0.45359237,toLb:(w,u)=>u==="kg"?w/0.45359237:+w,
    coachKnownExercises:()=>[{id:"bench",n:"Bench press",kind:"strength"}],
    RWCoachActions:{matchExercise:(_q,list)=>list[0]},cardioDistance:()=>null,coachReportedWarning:()=>false});
  vm.runInContext(app.slice(start,end)+';this.COACH_READS=COACH_READS;',ctx);
  const data=JSON.parse(JSON.stringify(ctx.COACH_READS.exercise({exercise:"Bench press"})));
  assert.equal(data.sessions.length,3);
  assert.equal(data.bestEstMax,Math.round(100/0.45359237*(1+5/30)));
  assert.equal(data.bestEstMaxUnit,"lb");
  assert.equal(data.sessions[0].estMax,data.bestEstMax);
  assert.match(data.sessions[0].sets,/100 kg/);
  assert.match(data.sessions[0].sets,/unit not recorded/);
  assert(!data.sessions[0].sets.includes("600"));
  assert.equal(data.sessions[2].estMax,null);
  ctx.S.settings.units="kg";
  const metric=JSON.parse(JSON.stringify(ctx.COACH_READS.exercise({exercise:"Bench press"})));
  assert.equal(metric.bestEstMaxUnit,"kg");
  assert.equal(metric.bestEstMax,Math.round(100*(1+5/30)));
});

test('Coach reads use the production cardio distance value and distinguish running totals from round distances',()=>{
  const start=app.indexOf('const COACH_READS={'),end=app.indexOf('\nasync function coachReadTools(',start);
  const ctx=vm.createContext({Date,SESS:[{start:Date.now()-86400000,exercises:[
    {name:"Cycle",kind:"cardio",exId:"cycle",distanceMode:"cumulative",distanceUnit:"km",sets:[
      {done:true,min:"10",dist:"3.2"},{done:true,min:"10",dist:"6.1"},{done:false,min:"5",dist:"7.5"}]}]}],
    S:{settings:{units:"kg"}},ymd:d=>d.toISOString().slice(0,10),coachKnownExercises:()=>[{id:"cycle",n:"Cycle"}],
    RWCoachActions:{matchExercise:(_q,items)=>items[0]},coachReportedWarning:()=>false});
  const realDistance=app.slice(app.indexOf("function cardioDistanceMode("),app.indexOf("function cardioDistanceLog("));
  vm.runInContext(realDistance+app.slice(start,end)+';this.COACH_READS=COACH_READS;',ctx);
  const prior=JSON.stringify(ctx.SESS);
  for(const data of [ctx.COACH_READS.history({exercise:"Cycle"}),ctx.COACH_READS.exercise({exercise:"Cycle"})]){
    const json=JSON.stringify(data);
    assert.match(json,/3.2 km/);
    assert.match(json,/6.1 km/);
    assert.match(json,/cumulative/);
    assert(!json.includes("7.5 km"));
    assert(!json.includes("9.3 km"));
  }
  assert.equal(JSON.stringify(ctx.SESS),prior);
});

test('estimated maximum covers older records but never compares assisted or incompatible load conventions',()=>{
  const start=app.indexOf('const COACH_READS={'),end=app.indexOf('\nasync function coachReadTools(',start);
  const mk=(days,w,extra={})=>({start:Date.now()-days*86400000,exercises:[{exId:"press",kind:"strength",...extra,
    sets:[{done:true,t:"n",w,u:"lb",r:1}]}]});
  const ctx=vm.createContext({Date,SESS:[mk(1,555,{assisted:true}),mk(2,888,{timed:true}),mk(3,777,{skipped:"pain"}),
    ...Array.from({length:23},(_,i)=>mk(i+4,50)),mk(27,100)],S:{settings:{units:"lb"}},ymd:d=>d.toISOString().slice(0,10),
    e1rm:(w,r)=>w,coachKnownExercises:()=>[{id:"press",n:"Press"}],RWCoachActions:{matchExercise:(_q,items)=>items[0]},
    recordedLoadBasis:e=>e.loadBasis||null,coachReportedWarning:()=>false});
  vm.runInContext(app.slice(start,end)+';this.COACH_READS=COACH_READS;',ctx);
  const read=()=>ctx.COACH_READS.exercise({exercise:"Press"});
  const data=read();
  assert.equal(data.sessions.length,20);
  assert.equal(data.bestEstMax,100);
  assert.equal(data.bestEstMaxDate,new Date(ctx.SESS.at(-1).start).toISOString().slice(0,10));
  assert(data.omittedSessions>0);
  ctx.SESS=[mk(1,45,{loadBasis:"each"}),mk(2,80,{loadBasis:"total"})];
  const mixed=read();
  assert.equal(mixed.bestEstMax,null);
  assert.equal(mixed.sessions[0].loadBasis,"each");
  assert.equal(mixed.sessions[1].loadBasis,"total");
});

test("a combined history, plan and nutrition read fits a full Coach request with complete non-ASCII records",async()=>{
  // Release sizing (COACH_LIMITS): the reads of one turn share one message, each a whole JSON record with a count of
  // what was left out. (#1242 checked the same with its own request packer, which the release replaced.)
  const U=require("../public/coach-unified-tools");
  const getRecords=source=>({source,total:150,reportedWarning:true,rows:Array.from({length:150},(_,i)=>({
    id:i,name:"Session 🏋🏽 · 早上 "+i+" — "+'é'.repeat(24),amount:10+i
  }))});
  const names=["history","plan","nutrition"];
  const ctx=readHarness({window:{RWCoachUnifiedTools:U},COACH_READS:Object.fromEntries(names.map(k=>[k,()=>getRecords(k)]))});
  vm.runInContext(app.slice(app.indexOf("async function coachReadTools("),app.indexOf("async function coachToolFoodLog(")),ctx);
  const data=await ctx.coachReadTools(names.map(kind=>({tool:"read",kind})));
  assert(data.length<=U.COACH_LIMITS.message, "fits one message the server accepts whole");
  const lines=data.split("\n");
  assert.equal(lines.length,3);
  for(const [i,line] of lines.entries()){
    const parsed=JSON.parse(line.slice(line.indexOf(": ")+2));
    assert.equal(parsed.source,names[i]);
    assert.equal(parsed.total,150);
    assert.equal(parsed.reportedWarning,true);
    assert(parsed.rows.length>0);
    assert.deepEqual(parsed.rows,getRecords(names[i]).rows.slice(0,parsed.rows.length));
    assert.equal(parsed.rows.length+parsed.omitted,150);
  }
});

test("a partial history cannot present nonconsecutive sessions as the most recent pair",()=>{
  const U=require("../public/coach-unified-tools");
  const input={sessions:[{id:"latest"},{id:"middle",sets:"9x10 ".repeat(1000)},{id:"oldest"}],bestEstMax:245};
  const r=JSON.parse(U.fitJson(input,500));
  assert.equal(r.omitted,2);
  assert.deepEqual(r.sessions,[{id:"latest"}]);
  assert.equal(r.bestEstMax,245);
});
