const test=require("node:test"),assert=require("node:assert/strict");
const N=require("../public/nutrition-core");
const names=r=>r.items.map(i=>i.name);
test("the directive example is read food by food with amounts",()=>{
  const r=N.parseMeal("I had two scrambled eggs, three pieces of bacon, two slices of toast and a cup of coffee.");
  assert.equal(r.complete,true);
  assert.deepEqual(names(r),["Scrambled egg (2)","Bacon (3 slices)","Toast, white (2 slices)","Coffee, black (1 cup)"]);
  assert.equal(r.items.reduce((s,i)=>s+i.cal,0),144+129+150+2);
  assert.match(r.items[0].assumptions.join(),/butter or oil not included/);
  assert.match(r.items[3].assumptions.join(),/black/);
});
test("mixed dishes and unknown foods are never guessed",()=>{
  for(const t of ["Chicken sandwich","steak burrito","mac and cheese","pb and j","a bowl of pho"]){
    const r=N.parseMeal(t);assert.equal(r.complete,false,t);assert.equal(r.items.length,0,t);assert.equal(r.unresolved.length,1,t);
  }
  const partial=N.parseMeal("2 eggs and a chicken sandwich");
  assert.deepEqual(names(partial),["Egg (2)"]);assert.deepEqual(partial.unresolved,["a chicken sandwich"]);
});
test("units convert: grams, ounces, cups, tablespoons, fluid ounces, cans",()=>{
  const r=N.parseMeal("200g chicken breast, 1 1/2 cups rice, 2 tbsp peanut butter, 16 oz water, a can of coke");
  assert.equal(r.complete,true);
  const [chicken,rice,pb,water,soda]=r.items;
  assert.equal(chicken.protein,Math.round(200/28.35*8.8*10)/10);
  assert.equal(rice.cal,Math.round(1.5*205));
  assert.equal(pb.cal,190);assert.equal(water.cal,0);assert.equal(soda.cal,140);
});
test("defaults are labeled as assumptions and lower the confidence",()=>{
  const [yogurt]=N.parseMeal("greek yogurt").items;
  assert.equal(yogurt.confidence,"medium");assert.match(yogurt.assumptions[0],/assumed 3\/4 cup/);
  const [eggs]=N.parseMeal("2 eggs").items;assert.equal(eggs.confidence,"high");assert.deepEqual(eggs.assumptions,[]);
});
test("number words, fractions and sizes",()=>{
  assert.deepEqual(names(N.parseMeal("two and a half cups of milk")),["Milk, 2% (2 1/2 cups)"]);
  assert.deepEqual(names(N.parseMeal("half an avocado")),["Avocado (1/2)"]);
  assert.equal(N.parseMeal("a large banana").items[0].cal,131);
  assert.equal(N.parseMeal("a couple of eggs").items[0].confidence,"medium");
  assert.deepEqual(names(N.parseMeal("a glass of whole milk")),["Whole milk (1 glass)"]);
  assert.deepEqual(names(N.parseMeal("coffee with half and half")),["Coffee, black (1 cup)","Half-and-half (1 tbsp)"]);
});
test("absurd amounts and units that don't fit the food are left for review",()=>{
  assert.equal(N.parseMeal("200 eggs").complete,false);
  assert.equal(N.parseMeal("3 cups of bacon").complete,false);
});
test("ring math never invents a target or a negative remaining",()=>{
  assert.deepEqual(N.ring(1500,2000),{pct:.75,remaining:500,over:0,hasTarget:true});
  assert.deepEqual(N.ring(2300,2000),{pct:1,remaining:0,over:300,hasTarget:true});
  assert.equal(N.ring(500,0).hasTarget,false);
  assert.deepEqual(N.macroSplit({protein:100,carbs:200,fat:50}),{protein:24,carbs:48,fat:27});
  assert.equal(N.macroSplit({protein:0,carbs:0,fat:0}),null);
});
test("recent foods: newest first, one per name, recorded calories only, within the window",()=>{
  const food={"2026-12-18":[{id:"a",name:"Oatmeal",cal:166},{id:"b",name:"Coffee",cal:2}],"2026-12-17":[{id:"c",name:"oatmeal",cal:150},{id:"d",name:"No cal"}],"2026-11-01":[{id:"e",name:"Old",cal:10}]};
  assert.deepEqual(N.recentFoods(food,"2026-12-18").map(x=>x.entry.id),["b","a"]);
});

test("Coach nutrition questions: today's remaining and logged amounts only",()=>{
  assert.deepEqual(N.parseNutritionQuestion("How much protein do I have left?"),{kind:"left",nutrient:"protein"});
  assert.deepEqual(N.parseNutritionQuestion("how many calories have I eaten today"),{kind:"eaten",nutrient:"cal"});
  assert.deepEqual(N.parseNutritionQuestion("how much water have I drunk today"),{kind:"eaten",nutrient:"water"});
  for(const t of ["how much protein should I eat","how much protein did I have yesterday","what should I eat after this workout","log 2 eggs","how much protein is in an egg"])
    assert.equal(N.parseNutritionQuestion(t),null,t);
});

test("week trend: recorded days only, today excluded from averages and hits",()=>{
  const food={"2026-12-18":[{cal:500,protein:40}],"2026-12-17":[{cal:2100,protein:150}],"2026-12-16":[{cal:1800,protein:120},{name:"no values"}],"2026-12-15":[],"2026-12-12":[{name:"only a name"}]};
  const t=N.weekTrend(food,"2026-12-18",{cal:2000,protein:150},{"2026-12-17":2500,"2026-12-16":1000},2000);
  assert.equal(t.days.length,7);assert.equal(t.days[6].today,true);
  assert.equal(t.loggedDays,2);assert.equal(t.avgCal,1950);
  assert.equal(t.proteinHit,1);assert.equal(t.proteinDays,2);assert.equal(t.waterHit,1);assert.equal(t.calInRange,2);
  assert.equal(t.days.find(d=>d.day==="2026-12-15").logged,false);
  assert.equal(t.days.find(d=>d.day==="2026-12-12").cal,null);
  const none=N.weekTrend({},"2026-12-18");assert.equal(none.avgCal,null);assert.equal(none.proteinHit,null);assert.equal(none.waterHit,null);
});

test("label reader keeps printed, possible values only and flags a panel that doesn't add up",()=>{
  const l=N.labelFromAi({name:"Protein bar",serving:"1 bar (60 g)",calories:230,protein_g:20,carbs_g:24,fat_g:8,fiber_g:"10",sugar_g:30,sodium_mg:180});
  assert.deepEqual(l.per,{cal:230,protein:20,carbs:24,fat:8,fiber:10,sodium:180});
  assert.equal(l.mismatch,false);assert.equal(l.serving,"1 bar (60 g)");
  assert.equal(N.labelFromAi({protein_g:20}),null);
  assert.equal(N.labelFromAi({calories:900,protein_g:5,carbs_g:5,fat_g:5}).mismatch,true);
  assert.deepEqual(N.scaleLabel({cal:230,protein:20,sodium:180},1.5),{cal:345,protein:30,sodium:270});
  assert.equal(N.scaleLabel({cal:1},0),null);
});

test("grocery list: each ingredient once per meal, counted across meals, grouped by aisle, no invented amounts",()=>{
  const g=N.groceryList(["lentils, quinoa, spinach, olive oil","tofu, rice, spinach, olive oil, spinach"]);
  const flat=Object.fromEntries(g.flatMap(x=>x.items.map(i=>[i.item,[x.aisle,i.count]])));
  assert.deepEqual(flat.spinach,["Produce",2]);assert.deepEqual(flat["olive oil"],["Pantry",2]);assert.deepEqual(flat.lentils,["Beans, nuts and seeds",1]);
  assert.match(N.groceryText(g),/- spinach \(2 meals\)/);assert.deepEqual(N.groceryList([]),[]);
});

test("meal ideas: computed totals, fit the calories left, and respect diet, exclusions and foods to avoid",()=>{
  const post=N.mealIdeas("post",{cal:800,protein:60},{});
  assert.equal(post.ideas.length,3);assert.ok(post.ideas.every(i=>i.cal<=900&&i.protein>0));
  const vegan=N.mealIdeas("post",{cal:900},{diet:"vegan",exclusions:["soy"]}).ideas.map(i=>i.name);
  assert.deepEqual(vegan,["Black beans and rice"]);
  const pre=N.mealIdeas("pre",{cal:300},{exclusions:["peanuts","gluten"]}).ideas.map(i=>i.name);
  assert.ok(!pre.some(n=>/peanut|oat|bagel|toast/i.test(n)),pre);
  assert.ok(!N.mealIdeas("post",{},{avoid:"chicken, eggs"}).ideas.some(i=>/chicken|egg/i.test(i.name)));
  const tight=N.mealIdeas("post",{cal:50},{});assert.equal(tight.overBudget,true);
  assert.deepEqual(N.parseMealTimingQuestion("What should I eat after this workout?"),{when:"post"});
  assert.deepEqual(N.parseMealTimingQuestion("what should i eat before my run"),{when:"pre"});
  assert.equal(N.parseMealTimingQuestion("what should I eat"),null);
});

test("favorites: toggle by name, copy recorded values only, newest first, capped",()=>{
  let f=N.toggleFavorite(null,{name:"Oatmeal",cal:166,protein:5.9,src:"manual",coachIntake:{}},"a");
  assert.deepEqual(f,[{id:"a",name:"Oatmeal",cal:166,protein:5.9}]);
  assert.equal(N.isFavorite(f,"oatmeal"),true);
  f=N.toggleFavorite(f,{name:"oatmeal ",cal:1},"b");assert.deepEqual(f,[]);
  assert.deepEqual(N.toggleFavorite([],{name:"No cal"},"c"),[]);
  let many=[];for(let i=0;i<35;i++)many=N.toggleFavorite(many,{name:"F"+i,cal:i},"x"+i);
  assert.equal(many.length,30);assert.equal(many[0].name,"F34");
});

test("trend spans 30 days when asked and only 7 or 30",()=>{
  assert.equal(N.weekTrend({},"2026-12-18",{},null,0,30).days.length,30);
  assert.equal(N.weekTrend({},"2026-12-18",{},null,0,12).days.length,7);
  assert.equal(N.weekTrend({},"2026-12-18",{},null,0,30).days[0].day,"2026-11-19");
});

test("recipe estimates need every ingredient known; plural names without an amount mean the usual portion",()=>{
  const e=N.mealEstimate("lentils, quinoa, spinach, tomato, olive oil");
  assert.ok(e&&e.cal>400&&e.protein>15,JSON.stringify(e));
  assert.equal(N.mealEstimate("lentils, dragonfruit"),null);
  assert.deepEqual(N.parseMeal("eggs").items[0].assumptions,["assumed 2"]);
  assert.equal(N.parseMeal("egg").items[0].cal,72);
});

test("scaling a day toward the calorie target stays within 0.6 to 1.6 and says when that isn't enough",()=>{
  assert.deepEqual(N.scaleDay({cal:1600,protein:100},2000),{factor:1.25,cal:2000,protein:125,fits:true,direction:null});
  const short=N.scaleDay({cal:800,protein:50},2400);assert.equal(short.factor,1.6);assert.equal(short.fits,false);assert.equal(short.direction,"add");
  assert.equal(N.scaleDay({cal:3000,protein:150},1500).direction,"remove");
  assert.equal(N.scaleDay(null,2000),null);assert.equal(N.scaleDay({cal:1500,protein:1},0),null);
});
test("meal slots: time of day, first sight leaves old foods unsorted, new foods get the chosen or current meal",()=>{
  assert.deepEqual([3,4,10,11,15,16,20,21].map(N.mealForHour),["snack","breakfast","breakfast","lunch","lunch","dinner","dinner","snack"]);
  const d="2026-12-19";
  let r=N.assignMeals(null,d,["a","b"],{today:d,hour:8});
  assert.equal(r.changed,true);assert.deepEqual(r.map.days[d],{a:"",b:""});
  r=N.assignMeals(r.map,d,["a","b","c"],{today:d,hour:12});assert.equal(r.map.days[d].c,"lunch");assert.equal(r.map.days[d].a,"");
  r=N.assignMeals(r.map,d,["a","b","c","e"],{today:d,hour:12,pending:"breakfast"});assert.equal(r.map.days[d].e,"breakfast");
  assert.equal(N.assignMeals(r.map,d,["a","b","c","e"],{today:d,hour:12}).changed,false);
  const past=N.assignMeals(r.map,"2026-12-18",["x"],{today:d,hour:12});assert.equal(past.changed,false);assert.equal(past.map.days["2026-12-18"],undefined);
  const moved=N.setMeal(r.map,d,"a","dinner",d);assert.equal(moved.days[d].a,"dinner");
  assert.deepEqual(N.setMeal(r.map,d,"a","brunch",d).days[d].a,"");
  assert.deepEqual(N.cleanMealMap({days:{"2020-01-01":{a:"lunch"},bad:{a:"lunch"},[d]:{a:"lunch",b:"nope"}}},d).days,{[d]:{a:"lunch"}});
});
test("groupByMeal keeps each food's day position, subtotals each meal and can show empty meals",()=>{
  const d="2026-12-19",items=[{id:"a",cal:100,protein:10},{id:"b",cal:200,protein:5},{id:"c",cal:50,protein:null},{name:"no id",cal:20}];
  const map={v:1,days:{[d]:{a:"breakfast",b:"lunch",c:"breakfast"}}};
  const g=N.groupByMeal(items,map,d);
  assert.deepEqual(g.map(x=>[x.key,x.rows.map(r=>r.i),x.cal,x.protein]),[["breakfast",[0,2],150,10],["lunch",[1],200,5],["",[3],20,0]]);
  assert.deepEqual(N.groupByMeal([],map,d,{showEmpty:true}).map(x=>x.key),["breakfast","lunch","dinner","snack"]);
});
test("meal swaps are the closest allowed meals by calories and protein, never the same meal",()=>{
  const opts=[{id:"a",name:"A",cal:500,protein:40},{id:"b",name:"B",cal:520,protein:38},{id:"c",name:"C",cal:900,protein:10},{id:"d",name:"D",cal:480,protein:30},{id:"e",name:"E"}];
  assert.deepEqual(N.mealSwaps({id:"a",cal:500,protein:40},opts).map(o=>o.id),["b","d"]);
  assert.deepEqual(N.mealSwaps({id:"a",cal:500,protein:40},opts,5).map(o=>o.id),["b","d"],"far-off and unestimated meals are not offered");
  assert.deepEqual(N.mealSwaps(null,opts),[]);assert.deepEqual(N.mealSwaps({id:"x",cal:0,protein:0},opts),[]);
});
test("meal prep lists meals that repeat across the plan",()=>{
  assert.deepEqual(N.prepPlan([["a","b"],["a","c"],["a","b"]]),[{id:"a",count:3},{id:"b",count:2}]);
  assert.deepEqual(N.prepPlan([["a"],["b"]]),[]);assert.deepEqual(N.prepPlan(null),[]);
});
