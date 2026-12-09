const test=require('node:test'),assert=require('node:assert/strict');const N=require('../public/nutrition-review'),B=require('../public/body-measurements');const today='2026-12-07',dates=N.daysBefore(today);const input=()=>({today,age:30,eligible:true,goal:'cut',food:{},completeDates:[],body:[],targets:{cal:2200,protein:150},workoutDates:[]});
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
