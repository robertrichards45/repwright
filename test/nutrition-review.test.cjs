const test=require('node:test'),assert=require('node:assert/strict');const N=require('../public/nutrition-review'),B=require('../public/body-measurements');const today='2026-12-07',dates=N.daysBefore(today);const input=()=>({today,age:30,eligible:true,goal:'cut',food:{},completeDates:[],body:[],targets:{cal:2200,protein:150},workoutDates:[]});
test('barcode decoder bundle is installed and served locally',()=>{const fs=require('node:fs'),path=require('node:path');const bundle=path.join(__dirname,'..','node_modules','@zxing','browser','umd','zxing-browser.min.js');assert.equal(fs.existsSync(bundle),true);assert.match(fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8'),/zxing-browser\.min\.js/);});
test('local calendar window excludes today and survives month/year rollover',()=>{assert.deepEqual(N.daysBefore('2027-01-02').slice(0,3),['2027-01-01','2026-12-31','2026-12-30']);assert.throws(()=>N.daysBefore('2026-02-30'));});
test('no inferred completeness from food entries or missing days',()=>{const i=input();i.food[dates[0]]=[{cal:2000,protein:120,carbs:200,fat:80}];let r=N.review(i);assert.equal(r.loggedDays,1);assert.equal(r.confirmedDays,0);assert.equal(r.comparisons.cal.average,null);i.completeDates=[dates[0],dates[1]];r=N.review(i);assert.equal(r.confirmedDays,1);assert.equal(r.comparisons.cal.average,null);});
test('three explicitly selected days with recorded values, estimates remain estimates',()=>{const i=input();for(const [j,d] of dates.slice(0,3).entries())i.food[d]=[{cal:2000+j*100,protein:140+j*10,carbs:200,fat:80,src:'AI estimate'}];i.completeDates=dates.slice(0,3);const r=N.review(i);assert.equal(r.comparisons.cal.average,2100);assert.equal(r.comparisons.cal.difference,-100);assert.equal(r.comparisons.protein.average,150);assert.equal(r.days[0].estimated,1);assert.equal(r.autoChange,false);assert.match(r.limitation,/estimated/);});
test('legacy zero, omitted or invalid fields cannot masquerade as complete nutrients',()=>{const i=input();for(const d of dates.slice(0,3))i.food[d]=[{cal:2200,protein:0,carbs:200,fat:null}];i.completeDates=dates.slice(0,3);const r=N.review(i);assert.equal(r.comparisons.cal.average,2200);assert.equal(r.comparisons.protein.average,null);assert.equal(r.days[0].unknown.protein,1);assert.equal(r.days[0].unknown.fat,1);});
test('weight and fat independent, matching methods only, no causal claim',()=>{const i=input();i.body=B.mergeDay([],'2026-12-01',{weight:{value:210,unit:'lb',method:'scale'},bodyFatPct:{value:24,unit:'%',method:'bia'}},today);i.body=B.mergeDay(i.body,today,{weight:{value:207,unit:'lb',method:'scale'},bodyFatPct:{value:23,unit:'%',method:'bia'}},today);i.workoutDates=[dates[0],dates[0],today];const r=N.review(i);assert.equal(r.weight.change,-3);assert.equal(r.bodyFat.change,-1);assert.equal(r.workoutCount,2);assert.match(N.renderResult(r),/-1 percentage points/);assert.match(r.limitation,/cannot establish/);});
test('minors, unknown ages and unsuitable circumstances are restricted',()=>{for(const patch of [{age:17},{age:null},{age:NaN},{eligible:false}]){const r=N.review({...input(),...patch});assert.equal(r.status,'restricted');assert.equal(r.comparisons,undefined);}});
test('review is read-only and goal-specific without new calorie prescriptions',()=>{for(const goal of ['bulk','cut','maintenance','recomp','performance','general']){const i={...input(),goal},copy=JSON.stringify(i),r=N.review(i);assert.equal(r.goal,goal);assert.ok(r.note);assert.equal(r.autoChange,false);assert.equal(JSON.stringify(i),copy);}assert.throws(()=>N.review({...input(),completeDates:[today]}));});

test('longer nutrition views count only the selected window and make coverage explicit',()=>{
 const i=input(),far='2026-11-18';
 i.food[far]=[{cal:2200,protein:150,carbs:200,fat:80}];
 i.workoutDates=[far,today,dates[0]];
 assert.equal(N.review(i).loggedDays,0);
 assert.equal(N.review({...i,windowDays:14}).workoutCount,1);
 const r=N.review({...i,windowDays:28,completeDates:[far]});
 assert.equal(r.windowDays,28);assert.equal(r.loggedDays,1);assert.equal(r.workoutCount,2);
 assert.equal(r.comparisons.cal.average,null);
 assert.match(N.renderResult(r),/1\/28 days have food entries/);
 assert.match(N.renderResult(r),/shown separately/);
 assert.throws(()=>N.review({...i,windowDays:29}),/supported review window/);
 assert.throws(()=>N.review({...i,windowDays:14,completeDates:[far]}),/within the review window/);
});

test("meal-time readback does not use invalid or mismatched outline metadata",()=>{
  const {mealTimeAnswer,savedMealTimes}=require("../public/nutrition-review");
  const mealOutline=[["first","second","third"],["third","first","second"]];
  const mealOutlineTimes={outlineKey:JSON.stringify(mealOutline),slots:["22:00","01:15","", "13:00"]};
  const state={mealOutline,mealOutlineTimes};
  assert.deepEqual(savedMealTimes(state),["22:00","01:15","","","",""]);
  assert.match(mealTimeAnswer("What are my saved meal times?",state),/meal 1 at 22:00; meal 2 at 01:15.*aren’t reminders/);
  assert.match(mealTimeAnswer("When is meal two?",state),/01:15 local time/);
  assert.match(mealTimeAnswer("When is meal four?",state),/no time saved/);
  assert.match(mealTimeAnswer("What are my saved meal times?",{...state,mealOutline:[["other","plan"]]}),/no meal times saved/);
  assert.equal(mealTimeAnswer("When should I eat today?",state),null);
  assert.equal(mealTimeAnswer("Change meal two to noon",state),null);
  for(const q of ["When's my second meal?","What time is my 2nd meal","Coach, when do I eat meal 2?","What time do I have meal #2?","when is meal number two"])
    assert.match(mealTimeAnswer(q,state),/Meal 2 is set for 01:15/,q);
  assert.match(mealTimeAnswer("What time's my first meal?",state),/Meal 1 is set for 22:00/);
  assert.match(mealTimeAnswer("When is my fifth meal?",state),/no time saved for meal 5/);
  for(const q of ["What time are my meals?","When do I eat my meals?","Show me my meal schedule","Can you tell me my meal times, please?","What's my meal schedule?"])
    assert.match(mealTimeAnswer(q,state),/meal 1 at 22:00; meal 2 at 01:15/,q);
  for(const q of ["When is my next meal?","When should I eat my second meal?","Move my second meal to noon","What should my first meal be?","When is meal seven?"])
    assert.equal(mealTimeAnswer(q,state),null,q);
});

test("pantry ideas distinguish exact ingredients from things still needed",()=>{
  const {pantryMealIdeas}=require("../public/nutrition-review");
  const allowed=[["chicken","Chicken and rice","chicken, rice, spinach"],["veg","Vegetables and rice","rice, spinach"],
    ["nuts","Roasted nut bowl","peanuts"]];
  const ideas=pantryMealIdeas(allowed,"chicken breast, Rice, pea");
  assert.deepEqual(ideas[0],{name:"Chicken and rice",have:["chicken","rice"],missing:["spinach"]});
  assert.deepEqual(ideas[1],{name:"Vegetables and rice",have:["rice"],missing:["spinach"]});
  assert.equal(ideas.some(row=>row.name.includes("nut")),false);
  assert.deepEqual(pantryMealIdeas(allowed,"chicken sausage"),[]);
  assert.deepEqual(pantryMealIdeas(allowed,"chicken breast, rice",{onlyOnHand:true}),[]);
  assert.deepEqual(pantryMealIdeas(allowed,"rice, spinach",{onlyOnHand:true}),
    [{name:"Vegetables and rice",have:["rice","spinach"],missing:[]}]);
});

test('food export preserves original column order and recorded decimals, blanks missing nutrients, and carries safe intake metadata',()=>{
  const diary={
    '2026-12-08':[{name:'Turkey wrap',cal:120.375,carbs:0,fat:null,src:'Photo estimate',coachIntake:{version:1,meal:'lunch',quantity:1.25},privateWorkoutNote:'not in the food export'}],
    '2026-12-07':[{name:'Coffee, black',cal:0,protein:' 0.000 ',carbs:'1.234560001',fat:'.75'}],
    '2026-12-06':[{name:'Yogurt',cal:Infinity,protein:true,carbs:'0x20',fat:'5g',src:'Manual'}]
  };
  const copy=structuredClone(diary);
  const rows=N.foodCsvRows(diary);
  assert.deepEqual(rows,[
    ['Date','Food','Calories','Protein (g)','Carbs (g)','Fat (g)','Source','Meal','Saved portions'],
    ['2026-12-06','Yogurt','','','','','Manual','',''],
    ['2026-12-07','Coffee, black',0,'0.000','1.234560001','.75','','',''],
    ['2026-12-08','Turkey wrap',120.375,'',0,'','Photo estimate','Lunch',1.25]
  ]);
  assert.deepEqual(diary,copy);
});

test('food export omits meal and portion when stored metadata is unsupported or invalid',()=>{
  const invalid=[
    null,{version:2,meal:'lunch',quantity:1},{version:1,meal:'__proto__',quantity:1},
    {version:1,meal:'snack',quantity:'1'},{version:1,meal:'dinner',quantity:0},
    {version:1,meal:'dinner',quantity:21},{version:1,meal:'dinner',quantity:NaN},
    {version:1,meal:'breakfast',quantity:Infinity}
  ];
  const rows=N.foodCsvRows({'2026-12-09':invalid.map(coachIntake=>({name:'Food',cal:-5,protein:'',carbs:' ',fat:{},coachIntake})),privateWorkoutNotes:[{name:'not a food day'}]});
  assert.equal(rows.length,invalid.length+1);
  for(const row of rows.slice(1))assert.deepEqual(row,['2026-12-09','Food','','','','','','','']);
  assert.equal(N.foodCsvRows(null).length,1);
});

test('Coach parses only explicit today food-log facts, including natural paraphrases',()=>{
  const examples={
    cal:["How many calories did I log today?","What’s my logged calorie total so far today?",
      "Could you please tell me today's recorded calories?","How many calories are in my food log today?"],
    protein:["How much protein did I log today?","Show my logged protein today",
      "What have I recorded for protein today?","How many grams of protein are logged today?"],
    carbs:["Today, how many grams of carbs have I recorded?","Show my logged carbohydrates today",
      "What carbs do I have logged today?","How much carbohydrate did I log today?"],
    fat:["What’s my recorded fat today?","Can you show me today’s logged fat?",
      "How many grams of fat did I log today?","What dietary fat have I logged for today?"],
    macros:["What are today’s logged macros?","Show me my macros for today in my food diary",
      "Give me my logged macro breakdown so far today"],
    count:["How many food entries have I logged today?","Show my food log count today",
      "How many foods did I record today?","Today, how many food log entries have I logged?"],
  };
  for(const [metric,questions] of Object.entries(examples))
    for(const question of questions) assert.equal(N.parseFoodLogReadback(question),metric,question);
  for(const question of ["How much protein is left today?","What are my macros today?","How much fat have I eaten today?",
    "Set my logged fat target today","How can I reach my protein today?","How many calories should I log today?",
    "What are today's logged macros if I skip dinner?","My logged food yesterday","What protein did I log this week?",
    "How many calories did I burn today?","What body fat did I record today?","What nutrition settings did I log today?",
    "How many food entries did I log today and yesterday?","Did I log oats today?","How much protein did Lucy log today?",
    "Show my logged protein today plus a meal plan","How many meals did I log today?","Logged. Protein today","today,"])
    assert.equal(N.parseFoodLogReadback(question),null,question);
});

test('Coach food tally keeps exact protein and count language without private diary labels',()=>{
  const items=[{name:'PRIVATE BREAKFAST',protein:42.1,cal:450,src:'AI estimate (reviewed)'},
    {name:'PRIVATE DINNER',fat:3,protein:0,src:'plain manual record',calFromMacros:true,cal:160}];
  assert.equal(N.formatFoodLogReadback('protein',items),
    'Recorded protein today: 42.1 g from 1 of 2 saved food entries. 1 entry has no confirmed protein amount. 1 food entry is an estimate.');
  assert.equal(N.formatFoodLogReadback('count',items),'You have 2 food entries logged today on this device.');
  assert.equal(N.formatFoodLogReadback('count',[items[0]]),'You have 1 food entry logged today on this device.');
  assert.equal(N.formatFoodLogReadback('protein',[items[1]]),'You have 1 food entry logged today, but no reliable protein amount is recorded.');
  assert.equal(N.formatFoodLogReadback('cal',items),
    'Recorded calories today: 610 kcal from 2 of 2 saved food entries. 1 food entry is an estimate. Some logged calories were calculated from recorded macros.');
  assert.equal(N.formatFoodLogReadback('macros',items),
    'Recorded macros today: protein 42.1 g from 1 of 2 saved food entries; carbs not recorded; fat 3 g from 1 of 2 saved food entries. 1 food entry is an estimate.');
  assert.equal(N.formatFoodLogReadback('carbs',[]),'You haven’t logged any food today on this device.');
  assert.equal(N.formatFoodLogReadback('cal',null),'I couldn’t read the saved food log. Open Nutrition to review its entries.');
  assert.equal(N.formatFoodLogReadback('cal',[[]]),'I couldn’t read the saved food log. Open Nutrition to review its entries.');
  assert.equal(N.formatFoodLogReadback('goals',items),null);
  for(const metric of ['protein','cal','fat','carbs','macros','count'])
    assert.doesNotMatch(N.formatFoodLogReadback(metric,items),/PRIVATE|plain manual record|AI estimate \(reviewed\)/);
});

test('only directly reviewed numeric zeros count as known, preserving unknown legacy or copied rows',()=>{
  const recent=[
    {protein:0,cal:0,src:'photo estimate (reviewed)'},
    {protein:0,carbs:0,src:'Open Food Facts (reviewed)'},
    {protein:0,carbs:0,src:'Open Food Facts (reviewed)',coachIntake:{version:1,meal:'lunch',quantity:1}},
    {protein:0,carbs:'0',src:'manual'},
    {protein:'0',fat:0,src:'AI estimate (reviewed) for lunch'},
  ];
  assert.equal(N.dayFacts(recent).unknown.protein,5,'weekly facts retain previous zero handling');
  assert.equal(N.dayFacts(recent,{includeReviewedZero:true}).unknown.protein,3);
  assert.match(N.formatFoodLogReadback('protein',recent),/Recorded protein today: 0 g from 2 of 5 saved food entries\. 3 entries have no confirmed protein amount\./);
  assert.match(N.formatFoodLogReadback('carbs',recent),/0 g from 1 of 5/);
  assert.match(N.formatFoodLogReadback('cal',[recent[0]]),/Recorded calories today: 0 kcal from 1 of 1 saved food entries\. 1 food entry is an estimate\./);
  assert.match(N.formatFoodLogReadback('fat',recent),/no reliable fat amount is recorded/);
  assert.match(N.formatFoodLogReadback('macros',recent),/fat not recorded/);
  assert.match(N.formatFoodLogReadback('protein',[{protein:0.001,src:'manual'}]),/0\.001 g/);
  assert.match(N.formatFoodLogReadback('fat',[{fat:0.00013,src:'manual'}]),/<0\.001 g/);
});

test('one bounded JPEG preserves all meal views in distinct white letterboxes',async()=>{
 const {readFileSync}=require('node:fs'),{runInNewContext}=require('node:vm');
 const source=readFileSync(require.resolve('../public/nutrition-review.js'),'utf8');
 const calls=[],closed=[];
 const cvs={getContext:()=>ctx,toBlob:(done,type,quality)=>{
   calls.push(['encode',cvs.width,cvs.height,type,quality]);
   done(new Blob(['composite'],{type}));
 }};
 const ctx={fillRect:(...args)=>calls.push(['fill',ctx.fillStyle,...args]),
   drawImage:(bitmap,...args)=>calls.push(['draw',bitmap.id,...args])};
 const sizes=new Map();
 const image=(id,w,h)=>{const file=new Blob([id],{type:'image/jpeg'});sizes.set(file,{id,w,h});return file;};
 const views=[image('portrait',360,960),image('wide',1000,430),image('square',480,480)];
 const sample={Blob,document:{createElement:kind=>{assert.equal(kind,'canvas');return cvs;}},
   createImageBitmap:async file=>{
     const original=sizes.get(file);
     if(!original)throw Error('fixture decode failure');
     const {id,w,h}=original;
     return {id,width:w,height:h,close:()=>closed.push(id)};
   }};
 runInNewContext(source,sample);
 const compose=sample.RWNutritionReview.composeMealPhotoViews;
 await assert.rejects(compose([views[0]]),/two or three/);
 await assert.rejects(compose([views[0],new Blob(['wrong'],{type:'image/png'})]),/normalized/);
 for(const count of [2,3]){
   calls.length=closed.length=0;
   const result=await compose(views.slice(0,count));
   assert.equal(result.type,'image/jpeg');
   assert.deepEqual(calls[0],['fill','#fff',0,0,1024,1024]);
   assert.deepEqual(calls.at(-1),['encode',1024,1024,'image/jpeg',0.82]);
   const draws=calls.slice(1,-1);
   assert.equal(draws.length,count);
   assert.deepEqual(closed,views.slice(0,count).map(file=>sizes.get(file).id));
   for(const [i,[,id,x,y,w,h]] of draws.entries()){
     const original=sizes.get(views[i]);
     assert.equal(id,original.id);
     assert.ok(x>0&&y>0&&x+w<1024&&y+h<1024);
     assert.ok(Math.abs(w/h-original.w/original.h)<1e-9);
   }
   const [, ,x1,y1,w1,h1]=draws[0], [,,x2]=draws[1];
   assert.ok(x1+w1<x2);
   if(count===3)assert.ok(y1+h1<draws[2][3]);
   assert.equal(cvs.width,0);assert.equal(cvs.height,0);
 }
 closed.length=0;
 await assert.rejects(compose([views[0], new Blob(['invalid'],{type:'image/jpeg'})]),/fixture decode failure/);
 assert.deepEqual(closed,['portrait']);
 assert.equal(cvs.width,0);
});

test('meal clip accepts only a finite positive duration through the exact 45-second boundary',()=>{
 for(const duration of [undefined,null,"30",0,-1,NaN,Infinity,45.0001,60])
   assert.equal(N.validMealClipDuration(duration),false,String(duration));
 for(const duration of [.01,1,30,45])
   assert.equal(N.validMealClipDuration(duration),true,String(duration));
});

function mealClipFixture(videoFields={}){
 const {readFileSync}=require('node:fs'),{runInNewContext}=require('node:vm');
 const calls=[],events=new Map();
 const video=Object.assign({duration:45,currentTime:20,readyState:2,seeking:false,videoWidth:3840,videoHeight:2160,
   addEventListener:(type,listener)=>events.set(type,listener),
   removeEventListener:(type,listener)=>{if(events.get(type)===listener)events.delete(type);}},videoFields);
 Object.defineProperty(video,"src",{get(){assert.fail('frame helper must not inspect or fetch the video source');}});
 let finish;
 const canvas={getContext:(type,{alpha})=>{assert.equal(type,'2d');assert.equal(alpha,false);return {
   drawImage(source,...dest){assert.equal(source,video);calls.push(['draw',...dest]);}
 }},toBlob(callback,type,quality){calls.push(['encode',canvas.width,canvas.height,type,quality]);finish=callback;}};
 const context={document:{createElement:kind=>{assert.equal(kind,'canvas');return canvas;}},
   fetch:()=>assert.fail('frame capture is local')};
 runInNewContext(readFileSync(require.resolve('../public/nutrition-review.js'),'utf8'),context);
 return {video,canvas,calls,events,capture:()=>context.RWNutritionReview.mealClipFrame(video),
   deliver:(jpeg=new Blob(['selected frame'],{type:'image/jpeg'}))=>finish(jpeg)};
}

test('one bounded local JPEG uses the exact decoded frame and releases the canvas',async()=>{
 for(const [size,dest] of [[[3840,2160],[1024,576]],[[480,720],[480,720]],[[1080,1920],[576,1024]]]){
   const f=mealClipFixture({videoWidth:size[0],videoHeight:size[1]});
   const result=f.capture();f.deliver();
   assert.equal((await result).type,'image/jpeg');
   assert.deepEqual(f.calls,[['draw',0,0,...dest],['encode',...dest,'image/jpeg',0.82]]);
   assert.equal(f.canvas.width,0);assert.equal(f.canvas.height,0);assert.equal(f.events.size,0);
 }
});

test('invalid and stale meal frames fail closed even if a seek returns to the same time',async()=>{
 for(const [fields,error] of [[{duration:45.01},/45 seconds/],[{readyState:1},/Pause on/],
   [{videoHeight:0},/Pause on/],[{seeking:true},/Pause on/],[{currentTime:Infinity},/Pause on/],
   [{currentTime:46},/Pause on/]]){
   const f=mealClipFixture(fields);
   await assert.rejects(f.capture(),error);assert.deepEqual(f.calls,[]);
 }
 for(const mutate of [
   f=>{f.video.currentTime=20.5;},
   f=>{f.video.duration=44;},
   f=>{f.video.seeking=true;},
   f=>{f.events.get('seeking')();}, // browser may already have returned to original position on callback
   f=>{f.events.get('play')();}
 ]){
   const f=mealClipFixture();
   const pending=f.capture();mutate(f);f.deliver();
   await assert.rejects(pending,/frame changed/);
   assert.equal(f.canvas.width,0);assert.equal(f.events.size,0);
 }
 for(const invalid of [null,new Blob(['text'],{type:'text/plain'}),
   new Blob([new Uint8Array(1024*1024+1)],{type:'image/jpeg'})]){
   const f=mealClipFixture(), pending=f.capture();f.deliver(invalid);
   await assert.rejects(pending,/Couldn’t capture/);
   assert.equal(f.events.size,0);
 }
});

test('combined meal preview releases its canvas even when context creation fails',async()=>{
 const {readFileSync}=require('node:fs'),{runInNewContext}=require('node:vm');
 const source=readFileSync(require.resolve('../public/nutrition-review.js'),'utf8');
 for(const getContext of [()=>null,()=>{throw Error('context unavailable');}]){
   const canvas={getContext};
   const context={Blob,document:{createElement:()=>canvas}};
   runInNewContext(source,context);
   const photos=[new Blob(['one'],{type:'image/jpeg'}),new Blob(['two'],{type:'image/jpeg'})];
   await assert.rejects(context.RWNutritionReview.composeMealPhotoViews(photos),/combined meal preview|context unavailable/);
   assert.equal(canvas.width,0);
   assert.equal(canvas.height,0);
 }
});
test('combined meal preview rejects oversized, missing and invalid encoded output locally',async()=>{
 const {readFileSync}=require('node:fs'),{runInNewContext}=require('node:vm');
 const source=readFileSync(require.resolve('../public/nutrition-review.js'),'utf8');
 for(const encoded of [null,new Blob(['wrong'],{type:'text/plain'}),new Blob([],{type:'image/jpeg'}),
   new Blob([new Uint8Array(1024*1024+1)],{type:'image/jpeg'})]){
   const closed=[];
   const canvas={getContext:()=>({fillRect(){},drawImage(){}}),toBlob:done=>done(encoded)};
   const context={Blob,document:{createElement:()=>canvas},
     createImageBitmap:async()=>({width:10,height:10,close:()=>closed.push(true)})};
   runInNewContext(source,context);
   const photos=[new Blob(['one'],{type:'image/jpeg'}),new Blob(['two'],{type:'image/jpeg'})];
   await assert.rejects(context.RWNutritionReview.composeMealPhotoViews(photos),/combined meal preview/);
   assert.deepEqual(closed,[true,true]);
   assert.equal(canvas.width,0);assert.equal(canvas.height,0);
 }
});


test('review includes explicitly reviewed numeric zero but never assumes legacy or copied zeros',()=>{
 const i=input();i.completeDates=dates.slice(0,4);
 i.food[dates[0]]=[{cal:0,protein:0,src:'Photo estimate (reviewed)'}];
 i.food[dates[1]]=[{cal:1800,protein:100,src:'manual'}];
 i.food[dates[2]]=[{cal:2100,protein:140,src:'manual'}];
 i.food[dates[3]]=[{cal:0,protein:0,src:'Open Food Facts (reviewed)',coachIntake:{version:1,meal:'lunch',quantity:1}}];
 const r=N.review(i);
 assert.equal(r.comparisons.cal.days,3);
 assert.equal(r.comparisons.cal.average,1300);
 assert.equal(r.comparisons.protein.average,80);
 assert.equal(r.comparisons.protein.excludedDays,1);
 assert.match(N.renderResult(r),/3 of 4 marked-complete days/);
 assert.match(N.renderResult(r),/1 excluded/);
});
test('review rejects overflowing daily totals and preserves independent nutrient coverage',()=>{
 const i=input();i.completeDates=dates.slice(0,4);
 for(const d of dates.slice(0,3))i.food[d]=[{cal:2000,protein:150}];
 i.food[dates[3]]=[{cal:Number.MAX_VALUE,protein:75},{cal:Number.MAX_VALUE,protein:75}];
 const r=N.review(i);
 assert.equal(r.comparisons.cal.days,3);
 assert.equal(r.comparisons.cal.average,2000);
 assert.equal(r.comparisons.cal.excludedDays,1);
 assert.equal(r.comparisons.protein.days,4);
 assert.equal(r.comparisons.protein.average,150);
 assert.doesNotMatch(N.renderResult(r),/Infinity|NaN/);
});
test('review averaging cannot overflow across individually finite days and exposes insufficient evidence',()=>{
 const i=input();i.completeDates=dates.slice(0,3);
 for(const d of i.completeDates)i.food[d]=[{cal:Number.MAX_VALUE,protein:0}];
 const r=N.review(i);
 assert.equal(r.comparisons.cal.average,Number.MAX_VALUE);
 assert.equal(r.comparisons.protein.average,null);
 assert.equal(r.comparisons.protein.excludedDays,3);
 assert.match(N.renderResult(r),/at least 3 required/);
 assert.doesNotMatch(N.renderResult(r),/Infinity|NaN/);
});

test("barcode nutrition preserves real zero without treating malformed values as measured", () => {
  const {productDetails} = require("../barcode");
  const code = "9876543210128";
  const project = (calories, protein, carbs, fat) => productDetails(code,{status:1,product:{
    product_name:"Synthetic label",serving_size:"25 g",nutriments:{
      "energy-kcal_100g":calories,proteins_100g:protein,carbohydrates_100g:carbs,fat_100g:fat
    }
  }});
  for (const value of [undefined,null,"","   ",false,true,[],["0"],{},Infinity,NaN,-1,"-1","0x10","2e2","12g","1,5",".","9".repeat(400)]) {
    assert.deepEqual(project(120,value,value,value)?.nutrition,{cal:120},String(value));
    assert.equal(project(value,5,8,1),null,String(value));
  }
  assert.deepEqual(project(0,"  0  ",0," 2.50 ")?.nutrition,{cal:0,protein:0,carbs:0,fat:2.5});
  assert.deepEqual(project(" 0 ",".5","1",1.125)?.nutrition,{cal:0,protein:0.5,carbs:1,fat:1.125});
});

test("barcode package serving normalization avoids double scaling for 94.2 g ramen", () => {
  const {productDetails} = require("../barcode");
  const nutriments = {"energy-kcal_100g":430/94.2*100, "energy-kcal_serving":430,
    proteins_100g:10, proteins_serving:10, carbohydrates_100g:54, carbohydrates_serving:54,
    fat_100g:19, fat_serving:19};
  const project = (serving_size, n=nutriments) => productDetails("070662096314", {status:1,product:{serving_size,nutriments:n}});
  const result = project("1 package (94.2 g)");
  for (const factor of [0.5,1,2]) {
    for (const [key, expected] of Object.entries({cal:430,protein:10,carbs:54,fat:19})) {
      assert.ok(Math.abs(result.nutrition[key]*94.2*factor/100-expected*factor)<1e-9, key);
    }
  }
  assert.equal(project("unknown").nutrition.protein,10);
  assert.equal(project("1 package (94.2 g)", {...nutriments,proteins_serving:0}).nutrition.protein,0);
  assert.equal(project("1 package (94.2 g)", {...nutriments,proteins_serving:null}).nutrition.protein,10);
});


// grok/nutrition-integrity-batch-1: synthetic Open Food Facts payloads only; no network.
test("barcode nutrition withholds physically impossible per-100 g values instead of presenting them as label facts", () => {
  const {productDetails} = require("../barcode");
  const project = (nutriments, serving_size = "") => productDetails("9876543210128", {status:1, product:{product_name:"Synthetic label", serving_size, nutriments}});
  // A single nutrient cannot weigh more than the 100 g it is measured in.
  let r = project({"energy-kcal_100g":380, proteins_100g:250, carbohydrates_100g:40, fat_100g:5});
  assert.deepEqual(r.nutrition, {cal:380, carbs:40, fat:5});
  assert.deepEqual(r.withheld, ["protein"]);
  // Energy cannot exceed pure fat (about 9 kcal per gram); kJ typed into the kcal field is the usual cause.
  r = project({"energy-kcal_100g":1590, proteins_100g:8, carbohydrates_100g:70, fat_100g:6});
  assert.equal(r, null, "no usable energy means the product is not offered as a scanned entry");
  // Protein + carbs + fat cannot exceed the food's weight; which field is wrong is unknown, so none is presented.
  r = project({"energy-kcal_100g":400, proteins_100g:60, carbohydrates_100g:70, fat_100g:10});
  assert.deepEqual(r.nutrition, {cal:400});
  assert.deepEqual(r.withheld, ["protein","carbs","fat"]);
  // A per-package value normalized against a much smaller serving weight is caught the same way.
  r = project({"energy-kcal_serving":430, proteins_serving:10, carbohydrates_serving:54, fat_serving:19}, "15 g");
  assert.equal(r, null);
  // Real extremes stay intact: oil, sugar and zero-calorie products.
  assert.deepEqual(project({"energy-kcal_100g":884, proteins_100g:0, carbohydrates_100g:0, fat_100g:100}).nutrition, {cal:884, protein:0, carbs:0, fat:100});
  assert.deepEqual(project({"energy-kcal_100g":387, proteins_100g:0, carbohydrates_100g:100, fat_100g:0}).nutrition, {cal:387, protein:0, carbs:100, fat:0});
  assert.equal(project({"energy-kcal_100g":0, proteins_100g:0, carbohydrates_100g:0, fat_100g:0}).withheld, undefined);
  // Dense liquids are listed per 100 ml, so honey or syrup can exceed 100 g of carbohydrate per 100 ml.
  assert.deepEqual(project({"energy-kcal_100g":430, proteins_100g:0.4, carbohydrates_100g:115, fat_100g:0}, "1 tbsp (21 ml)").nutrition, {cal:430, protein:0.4, carbs:115, fat:0});
  assert.deepEqual(project({"energy-kcal_100g":430, proteins_100g:0.4, carbohydrates_100g:115, fat_100g:0}, "1 tbsp (21 g)").withheld, ["carbs"]);
});

test("concurrent barcode lookups for one product share a single Open Food Facts request", async () => {
  const {lookup} = require("../barcode");
  let calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const request = async () => { calls++; await gate; return {ok:true, status:200, json:async () => ({status:1, product:{product_name:"Synthetic bar", serving_size:"40 g", nutriments:{"energy-kcal_100g":400, proteins_100g:20, carbohydrates_100g:50, fat_100g:12}}})}; };
  const code = "00000000000017";
  const pending = [lookup(code, request), lookup(code, request), lookup(code, request)];
  release();
  const results = await Promise.all(pending);
  assert.equal(calls, 1);
  for (const r of results) assert.deepEqual(r.nutrition, {cal:400, protein:20, carbs:50, fat:12});
  assert.deepEqual(await lookup(code, request), results[0]);
  assert.equal(calls, 1, "a cached product is not requested again");
  // A failed request is not cached and does not block a later retry.
  let failing = 0;
  const flaky = async () => { failing++; if (failing === 1) return {ok:false, status:503}; return request(); };
  const other = "00000000000024";
  await assert.rejects(Promise.all([lookup(other, flaky), lookup(other, flaky)]), /unavailable/);
  assert.equal(failing, 1);
  assert.equal((await lookup(other, flaky)).name, "Synthetic bar");
  assert.equal(failing, 2);
});

test("quick-add foods state whether listed values are cooked or raw when the difference matters", () => {
  const {readFileSync} = require("node:fs"), {runInNewContext} = require("node:vm");
  const window = {};
  runInNewContext(readFileSync(require.resolve("../public/data.js"), "utf8").replace("window.RW = window.RW || {};", "var RW = window.RW = {};"), {window});
  const foods = new Map(window.RW.FOODS.map(row => [row[0], row.slice(1)]));
  // USDA FoodData Central: 1 cup boiled broccoli (156 g) is about 55 kcal; 1 cup raw chopped (91 g) is about 31 kcal.
  assert.equal(foods.has("Broccoli (1 cup)"), false, "an unlabeled cup of broccoli would credit raw broccoli with cooked values");
  assert.deepEqual([...foods.get("Broccoli, cooked (1 cup)")], [55,4,11,1]);
  for (const [name, values] of foods) assert.ok(values.length === 4 && values.every(v => Number.isFinite(v) && v >= 0), name);
});

test('a saved meal portion scales only recorded amounts and retains zero',()=>{
  const {savedMealPortion}=require('../public/nutrition-review');
  const meal=[{id:'old-id',name:'Soup',cal:180,protein:0,carbs:null,fat:'2.5',barcode:'fixture'}];
  const original=JSON.stringify(meal);
  assert.deepEqual(savedMealPortion(meal,0.5),[{name:'Soup · 0.5 saved portions',src:'Saved meal',cal:90,protein:0,fat:1.3}]);
  assert.equal(savedMealPortion(meal,1)[0].barcode,'fixture');
  assert.equal(savedMealPortion(meal,1)[0].id,undefined);
  assert.equal(savedMealPortion(meal,0),null);
  assert.equal(savedMealPortion(meal,20),null);
  assert.equal(JSON.stringify(meal),original);
});
