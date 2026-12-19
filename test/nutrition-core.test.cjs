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
