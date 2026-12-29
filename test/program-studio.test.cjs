const assert=require("node:assert/strict");
const test=require("node:test");
const studio=require("../public/program-studio");
const progression=require("../public/progression");

const move=(id,extra={})=>({ex:id,exId:id,kind:"main",sets:3,reps:"6-8",rest:120,...extra});
const workout=(dow,items,name="Training")=>({dow,name,items});
const plan=(days,weeksTotal=4)=>({id:"plan",weeksTotal,blocks:[{name:"Build",weeks:[1,2,3,4].slice(0,weeksTotal),days}]});
const dayAt=(plan,week,dow)=>studio.schedule(plan).find(row=>row[0]===week)?.[1].days.find(day=>day.dow===dow);
const rebuildOptions={
  eligible:(week,dow)=>week!==1||dow!==1,
  isLocked:(_program,week,dow,index=null)=>(week===2&&dow===1&&index===null)||(week===2&&dow===5&&index===2),
  fits:()=>true,duration:day=>day.items.length*10,limit:40
};

test("regeneration preserves past and locked workouts and retains exact duplicate and grouped exercise targets",()=>{
  const main=move("bench",{sets:4}), paired=move("row",{group:"pair"}), locked=move("bench",{sets:2,group:"pair"});
  const current=plan([workout(1,[main]),workout(5,[main,paired,locked,move("curl")])]);
  const candidate=plan([workout(1,[move("squat")],"Lower"),workout(5,[move("hinge"),move("bench"),move("press")],"Full body")]);
  const result=studio.rebuild(current,candidate,rebuildOptions);
  const next={...current,blocks:result.blocks};
  assert.deepEqual(dayAt(next,1,1),dayAt(current,1,1));
  assert.deepEqual(dayAt(next,2,1),dayAt(current,2,1));
  assert.deepEqual(dayAt(next,2,5).items,[main,paired,locked,move("hinge")]);
  assert.deepEqual(dayAt(next,3,1),dayAt(candidate,3,1));
  assert.equal(result.lockedDays,1);
  assert.equal(result.lockedRows,3);
  assert.equal(result.held,1);
  assert.equal(current.blocks[0].days[1].items.length,4);
});

test("regeneration reports missing scheduled weekdays and refuses invented or out-of-fit workouts",()=>{
  const current=plan([workout(1,[move("bench")])]);
  assert.throws(()=>studio.rebuild(current,plan([workout(5,[move("squat")])]),{...rebuildOptions,eligible:()=>true}),/missing/);
  assert.throws(()=>studio.rebuild(current,plan([workout(1,[move("squat")])]),{...rebuildOptions,fits:()=>false}),/restrictions/);
  const result=studio.rebuild(current,plan([workout(1,[move("squat")])]),{...rebuildOptions,eligible:()=>true,isLocked:()=>true,fits:()=>false});
  assert.equal(result.warnings.length,4);
  assert.equal(result.details.length,0);
});

const now=Date.parse("2026-12-13T15:00:00Z");
const bench=move("bench",{load:"135 lb"});
const makeLog=(offset,{rpe=7,unit="lb",weight=135,reps=8,tempo,feedback}={})=>{
  const start=now-offset*86400000;
  return {id:`log-${offset}`,programId:"plan",start,readiness:tempo,
    exercises:[{exId:"bench",kind:"strength",target:{sets:3,reps:"6-8"},feedback,
      sets:Array.from({length:3},()=>({done:true,t:"n",r:reps,w:weight,u:unit,rpe}))}]};
};
const opts={
  now,eligible:week=>week>1,isLocked:(_p,week)=>week===2,fits:()=>true,ordinary:()=>true,basisFor:()=>"",
  evidence:progression.weeklyEvidence,concern:()=>false,propose:last=>({weight:last.weight+5,unit:last.unit}),withinLimit:()=>true
};

test("adaptation increases future matched sessions only after two verified sets of evidence",()=>{
  const program=plan([workout(1,[bench])]), logs=[makeLog(1),makeLog(5)];
  assert.equal(studio.hasReviewEvidence(program,logs,now),true);
  const result=studio.adapt(program,logs,opts);
  assert.equal(result.details.length,2);
  assert.deepEqual(result.details.map(row=>row.week),[3,4]);
  const next={...program,blocks:result.blocks};
  assert.equal(dayAt(next,2,1).items[0].load,"135 lb");
  assert.equal(dayAt(next,3,1).items[0].load,"140 lb");
  assert.equal(dayAt(next,3,1).items[0].setTargets.rows[0].w,"140");
  assert.equal(studio.adapt({...next,revisions:[{label:studio.ADAPT_LABEL,at:now}]},logs,opts).details.length,0);
  assert.equal(studio.hasReviewEvidence({...next,revisions:[{label:studio.ADAPT_LABEL,at:now}]},logs,now),false);
  assert.equal(studio.adapt(program,logs,{...opts,withinLimit:()=>false}).details.length,0);
  assert.equal(studio.adapt(program,[makeLog(1),makeLog(5,{weight:140})],opts).details.length,0);
});

test("repeated hard comparable work reduces only the next eligible session and pain holds recommendations",()=>{
  const program=plan([workout(1,[bench])]), logs=[makeLog(1,{rpe:9}),makeLog(4,{rpe:9})];
  const result=studio.adapt(program,logs,opts);
  assert.equal(result.details.length,1);
  assert.equal(dayAt({...program,blocks:result.blocks},3,1).items[0].sets,2);
  assert.equal(dayAt({...program,blocks:result.blocks},4,1).items[0].sets,3);
  assert.equal(studio.adapt(program,[makeLog(1,{feedback:{effort:"pain"}}),makeLog(4,{rpe:9})],opts).details.length,0);
  assert.equal(studio.adapt(program,[makeLog(1,{rpe:9}),makeLog(4,{rpe:7})],opts).details.length,0);
});

test("fresh logs of the previous applied target let an unchanged authored baseline progress again",()=>{
  const four=plan([workout(1,[bench])]);
  const program={...four,weeksTotal:6,blocks:[{...four.blocks[0],weeks:[1,2,3,4,5,6]}]};
  const first=studio.adapt(program,[makeLog(1),makeLog(5)],opts);
  const revised={...program,blocks:first.blocks,revisions:[{label:studio.ADAPT_LABEL,at:now}]};
  const later=now+21*86400000;
  const recent=(week,days)=>({
    ...makeLog(days,{weight:140}),start:later-days*86400000,wk:week,dow:1,
    exercises:makeLog(days,{weight:140}).exercises.map(exercise=>({...exercise,target:{...exercise.target,load:"140 lb"}}))
  });
  const logs=[recent(4,1),recent(3,7)];
  const laterOptions={...opts,now:later,eligible:week=>week>=5};
  const second=studio.adapt(revised,logs,laterOptions);
  assert.deepEqual(second.details.map(row=>[row.week,row.after]),[[5,"145 lb"],[6,"145 lb"]]);
  assert.equal(studio.adapt(revised,[{...logs[0],wk:2},logs[1]],laterOptions).details.length,0);
  const manual={...revised,blocks:revised.blocks.map(block=>block.weeks.includes(5)?
    {...block,days:[workout(1,[{...bench,load:"125 lb"}])]}:block)};
  assert.equal(studio.adapt(manual,logs,laterOptions).details.length,0);
});

test("steady cardio adaptation uses measured time at comparable effort and respects the session cap",()=>{
  const bike=move("bike",{kind:"cardio",sets:1,reps:"20 min",rest:0,load:"Conversational effort"});
  const program=plan([workout(1,[bike])]);
  const log=(days,effort="right",min=20)=>({id:`bike-${days}`,programId:program.id,start:now-days*86400000,
    exercises:[{exId:"bike",kind:"cardio",target:{reps:"20 min"},feedback:{effort},sets:[{t:"n",done:true,min}]}]});
  const limits={...opts,duration:day=>Number.parseInt(day.items[0].reps),timeLimit:22};
  const comfortable=[log(2),log(5)];
  const result=studio.adapt(program,comfortable,limits);
  assert.equal(result.details.length,2);
  assert.equal(dayAt({...program,blocks:result.blocks},3,1).items[0].reps,"22 min");
  assert.equal(dayAt({...program,blocks:result.blocks},3,1).items[0].load,bike.load);
  assert.equal(studio.adapt(program,comfortable,{...limits,timeLimit:21}).details.length,0);
  assert.equal(studio.adapt(program,[log(2),log(5,"right",17)],limits).details.length,0);
  assert.equal(studio.adapt(program,[log(2),log(5,"right",200)],limits).details.length,0);
  assert.equal(studio.adapt(program,[log(2),log(5,"pain")],limits).details.length,0);
  const intervalLog=log(5);
  intervalLog.exercises[0].sets[0].interval={work:1140,recovery:60};
  assert.equal(studio.adapt(program,[log(2),intervalLog],limits).details.length,0);
  assert.equal(studio.adapt(plan([workout(1,[{...bike,rest:60}])]),comfortable,limits).details.length,0);
  assert.equal(studio.adapt(program,[log(2,"hard"),log(5,"hard",18)],limits).details[0].after,"18 min");
  const extended={...program,weeksTotal:6,blocks:[{...program.blocks[0],weeks:[1,2,3,4,5,6]}]};
  const first=studio.adapt(extended,comfortable,limits);
  const revised={...extended,blocks:first.blocks,revisions:[{label:studio.ADAPT_LABEL,at:now}]};
  const later=now+21*86400000;
  const recent=(week,days)=>({...log(days,"right",22),wk:week,dow:1,start:later-days*86400000,
    exercises:log(days,"right",22).exercises.map(exercise=>({...exercise,target:{reps:"22 min",load:bike.load}}))});
  const second=studio.adapt(revised,[recent(4,1),recent(3,6)],{...limits,now:later,eligible:week=>week>=5,timeLimit:24});
  assert.deepEqual(second.details.map(row=>row.after),["24 min","24 min"]);
});

test("the Coach intent opens a review and rejects unrelated or combined instructions",()=>{
  assert.equal(studio.intent("Could you rebuild my whole plan without changing locked exercises?"),"rebuild");
  assert.equal(studio.intent("Adjust my plan based on recent workouts."),"adapt");
  assert.equal(studio.intent("Start my workout and rebuild my plan"),null);
  // A bare "review my plan" is Coach's whole-plan review (equipment included), not the training-history studio
  // (owner, 2026-12-29); with the training part it still opens the studio.
  for(const phrase of ["Review my plan","review my program","Can you review my workout plan?","Reassess my routine"])assert.equal(studio.intent(phrase),null,phrase);
  assert.equal(studio.intent("Review my plan based on my recent workouts"),"adapt");
});

test("conversational Studio requests resolve one exact action without swallowing requested edits",()=>{
  const examples={
    rebuild:[
      "Could you redo the rest of my program while keeping all my locked workouts and exercises?",
      "Coach, please redesign all my upcoming workouts but leave my locked sessions untouched.",
      "Let’s rebuild my entire training plan without touching my locked lifts.",
      "I’d like you to rebuild the rest of my workout plan, keeping my locked days and locked exercises"
    ],
    adapt:[
      "Could you look at my last few workouts and fine-tune my training plan?",
      "Please use my training logs to adjust the plan as I improve.",
      "Review my program based on how I’ve been training.",
      "Coach, can you reassess my workout routine over time?",
      "Look at my logs and suggest changes to my training program."
    ]
  };
  for(const [intent,phrases] of Object.entries(examples))
    for(const phrase of phrases)assert.equal(studio.intent(phrase),intent,phrase);
  for(const phrase of [
    "Don't rebuild my plan",
    "Rebuild my plan except swap bench for pushups on Monday",
    "Rebuild my plan and keep Friday as a rest day",
    "Adjust my program based on recent workouts and add cycling tomorrow",
    "Look at my workout logs and cut three sets from Monday",
    "How do I rebuild my training plan?",
    "My knee hurts, redesign the rest of my plan",
    "Rebuild my program and reduce squats",
    "Redo Thursday's workout",
    "Rebuild my plan without keeping my locked exercises"
  ]) assert.equal(studio.intent(phrase),null,phrase);
});

test("a known equipment ceiling can earn one more rep within the approved range",()=>{
  const program=plan([workout(1,[bench])]);
  const logs=[makeLog(1,{reps:7}),makeLog(5,{reps:6})];
  const atCap={...opts,atEquipmentCeiling:(_item,last)=>last.weight===135};
  const result=studio.adapt(program,logs,atCap);
  const changed=dayAt({...program,blocks:result.blocks},3,1).items[0];
  assert.equal(result.details.length,2);
  assert.equal(result.details[0].after,"7 reps per set");
  assert.equal(changed.load,"135 lb");
  assert.equal(changed.reps,"6-8");
  assert.deepEqual(changed.setTargets.rows.map(row=>row.r),["7","7","7"]);
  assert.equal(studio.adapt(program,logs,opts).details.length,0);
  assert.equal(studio.adapt(program,logs,{...atCap,withinLimit:()=>false}).details.length,0);
  assert.equal(studio.adapt(program,[logs[0],makeLog(5,{reps:6,rpe:""})],atCap).details.length,0);
  assert.equal(studio.adapt(program,[logs[0],makeLog(5,{reps:5})],atCap).details.length,0);
  const later=now+14*86400000;
  const revised={...program,blocks:result.blocks,revisions:[{label:studio.ADAPT_LABEL,at:now}]};
  const fresh=logs.map((row,i)=>({...row,start:later-(i+1)*86400000,
    exercises:row.exercises.map(ex=>({...ex,sets:ex.sets.map(set=>({...set,r:7}))}))}));
  assert.equal(studio.adapt(revised,fresh,{...atCap,now:later}).details[0].after,"8 reps per set");
  assert.equal(studio.adapt(revised,logs,atCap).details.length,0);
});

test("rebuild carries compatible approved strength and cardio targets on the same calendar slots",()=>{
  const approved={...bench,load:"140 lb",studioLoad:true,studioBaseline:bench.load,setTargets:{
    version:1,base:{exId:bench.exId,reps:bench.reps,load:"140 lb"},
    rows:Array.from({length:3},()=>({t:"n",w:"140",u:"lb",r:"7"}))}};
  const bike=move("bike",{kind:"cardio",sets:1,reps:"20 min",rest:0,load:"Steady"});
  const approvedBike={...bike,reps:"22 min",studioCardioBase:20};
  const current=plan([workout(1,[approved,approvedBike])]);
  const draftBench={...bench,kind:"strength",rest:150};
  const draft=plan([workout(1,[draftBench,bike,move("row")],"New split")]);
  const rebuild={...rebuildOptions,eligible:()=>true,isLocked:()=>false,
    withinLimit:()=>true,ordinary:()=>true,duration:day=>day.items.reduce((n,row)=>n+(row.kind==="cardio"?parseInt(row.reps,10):10),0),limit:42};
  const items=(candidate,options=rebuild)=>dayAt({...current,blocks:studio.rebuild(current,candidate,options).blocks},1,1).items;
  const [lift,cardio,row]=items(draft);
  assert.deepEqual(lift,{...approved,kind:"strength",rest:150});
  assert.deepEqual(cardio,approvedBike);
  assert.equal(row.exId,"row");
  assert.deepEqual(items(draft,{...rebuild,limit:40}),[lift,bike,row]);
  assert.deepEqual(items(draft,{...rebuild,withinLimit:()=>false}),[draftBench,approvedBike,row]);
  for(const replacement of [{...draftBench,reps:"4-6"},{...draftBench,sets:2},{...draftBench,load:"125 lb"},{...draftBench,group:"A"},{...draftBench,exId:"press"}]){
    assert.deepEqual(items(plan([workout(1,[replacement,bike])]))[0],replacement);
  }
  const duplicate=plan([workout(1,[draftBench,draftBench])]);
  assert.deepEqual(items(duplicate),[draftBench,draftBench]);
  const interval={...bike,rest:60};
  assert.deepEqual(items(plan([workout(1,[draftBench,interval])]))[1],interval);
  assert.equal(dayAt(current,1,1).items[0].load,"140 lb");
});


test("interval progression needs two complete matching timers and explicit comfortable effort",()=>{
  const bike=move("bike",{kind:"cardio",sets:6,reps:"30 s brisk",rest:45,load:"Brisk effort you can repeat"});
  const program=plan([workout(1,[bike])]);
  const log=(days,{effort="right",second=30,complete=true,recovery=45}={})=>({
    id:"interval-"+days,programId:program.id,start:now-days*86400000,complete,
    exercises:[{exId:"bike",kind:"cardio",target:{sets:6,reps:second+" s brisk",rest:recovery,load:bike.load},
      feedback:{effort},sets:Array.from({length:6},()=>({t:"n",done:true,interval:{work:second,recovery}}))}]
  });
  const intervalOptions={...opts,verifiedIntervals:(session,exercise)=>session.complete?exercise.sets:null,
    duration:day=>day.items[0].sets*(parseInt(day.items[0].reps,10)+day.items[0].rest)/60,timeLimit:8};
  const logs=[log(1),log(6)];
  const result=studio.adapt(program,logs,intervalOptions);
  assert.equal(result.details.length,2);
  assert.equal(result.details[0].after,"32 sec work · 45 sec recovery");
  const revised={...program,blocks:result.blocks,revisions:[{label:studio.ADAPT_LABEL,at:now}]};
  const adapted=dayAt(revised,3,1).items[0];
  assert.deepEqual([adapted.sets,adapted.rest,adapted.load],[6,45,bike.load]);
  assert.equal(dayAt(revised,2,1).items[0].reps,"30 s brisk");
  assert.equal(studio.adapt(revised,logs,intervalOptions).details.length,0);
  for(const evidence of [log(6,{complete:false}),log(6,{effort:"hard"}),log(6,{effort:""}),log(6,{second:32}),log(6,{recovery:30})])
    assert.equal(studio.adapt(program,[logs[0],evidence],intervalOptions).details.length,0);
  assert.equal(studio.adapt(program,logs,{...intervalOptions,timeLimit:7.6}).details.length,0);
  const extended={...revised,weeksTotal:6,blocks:[...revised.blocks,{...program.blocks[0],weeks:[5,6]}]};
  const later=now+14*86400000;
  const fresh=[3,4].map((wk,i)=>({...log(i+1,{second:32}),wk,dow:1,start:later-(i+1)*86400000}));
  const followUp={...intervalOptions,now:later,eligible:week=>week>=5};
  assert.equal(studio.adapt(extended,fresh,followUp).details[0].after,"34 sec work · 45 sec recovery");
  assert.equal(studio.adapt(extended,[fresh[0],{...fresh[1],wk:2}],followUp).details.length,0);

  const draft=plan([workout(1,[bike],"New conditioning")]);
  const rebuild={...rebuildOptions,eligible:()=>true,isLocked:()=>false,duration:intervalOptions.duration,limit:8};
  const kept=studio.rebuild(revised,draft,rebuild);
  assert.equal(dayAt({...revised,blocks:kept.blocks},3,1).items[0].reps,"32 s brisk");
  const tooShort=studio.rebuild(revised,draft,{...rebuild,limit:7.6});
  assert.equal(dayAt({...revised,blocks:tooShort.blocks},3,1).items[0].reps,"30 s brisk");
});

test("Studio previews one extra rep at an exact ceiling from two explicit overall ratings without invented RPE",()=>{
  const program=plan([workout(1,[bench])]);
  const logs=[makeLog(1,{reps:7,rpe:"",feedback:{effort:"easy",note:"It felt easy and my form stayed steady.",stoppedEarly:false}}),
    makeLog(5,{reps:6,rpe:"",feedback:{effort:"right",note:"It felt about right.",stoppedEarly:false}})];
  const baseline=structuredClone({program,logs});
  const atCap={...opts,atEquipmentCeiling:(_item,last,basis)=>last.weight===135&&last.unit==="lb"&&basis===""};
  assert.equal(studio.adapt(program,logs,opts).details.length,0,"no registered ceiling");
  assert.equal(studio.adapt(program,logs,{...atCap,withinLimit:()=>false}).details.length,0,"failed equipment guard");
  assert.equal(studio.adapt(program,logs.map(row=>({...row,exercises:row.exercises.map(ex=>({...ex,sets:ex.sets.map(set=>({...set,r:8}))}))})),atCap).details.length,0,
    "overall ratings alone cannot increase load or exceed the rep ceiling");
  for(const [label,alter] of Object.entries({
    "neutral note only":(row,ex)=>{ex.feedback={note:"My form stayed steady."};},
    "pain":(row,ex)=>{ex.feedback={effort:"pain"};},
    "hard":(row,ex)=>{ex.feedback={effort:"hard"};},
    "high RPE":(row,ex)=>{ex.sets[0].rpe=9;},
    "moderately high RPE":(row,ex)=>{ex.sets[0].rpe=8;},
    "near failure":(row,ex)=>{ex.sets[0].rir=1;},
    "explicit set conflict":(row,ex)=>{ex.sets[0].feedback={effort:"hard"};},
    "incomplete":(row,ex)=>{ex.sets[0].done=false;},
    "incompatible gym":row=>{row.equipmentToday={gym:{id:"other"},available:["bb"]};}
  })){
    const changed=structuredClone(logs);
    alter(changed[0],changed[0].exercises[0]);
    assert.equal(studio.adapt(program,changed,atCap).details.length,0,label);
  }
  const result=studio.adapt(program,logs,atCap);
  assert.deepEqual({program,logs},baseline,"preview does not mutate the stored plan or measured History");
  assert.equal(result.details[0]?.after,"7 reps per set");
  const next=dayAt({...program,blocks:result.blocks},3,1).items[0];
  assert.equal(next.load,"135 lb");
  assert.equal(next.reps,"6-8");
  assert.deepEqual(next.setTargets.rows.map(row=>row.r),["7","7","7"]);
});
