const test=require("node:test"),assert=require("node:assert/strict");
const R=require("../public/restaurants");
test("every chain has an official source, a read date, and complete published rows with flags",()=>{
  for(const c of R.CHAINS){
    assert.match(c.source,/^https:\/\/www\.[a-z-]+\.com\//);assert.match(c.retrieved,/^\d{4}-\d{2}-\d{2}$/);
    for(const r of c.items){
      assert.equal(r.length,11,r[0]);for(const v of r.slice(3,10))assert.ok(typeof v==="number"&&v>=0,r[0]);
      assert.match(r[10],/^(m|v)s?$/,r[0]);
      const macro=r[4]*9+r[5]*4+r[6]*4;assert.ok(Math.abs(macro-r[3])<=Math.max(30,r[3]*.15),`${r[0]}: ${macro} vs ${r[3]}`);
    }
  }
});
test("menu search finds items by words, ignoring the chain's own name",()=>{
  const r=R.search("chick fil a grilled nuggets");assert.ok(r.length>=3);assert.ok(r.every(i=>/grilled nuggets/i.test(i.name)));
  const g=r.find(i=>i.name==="Grilled Nuggets, 8 ct");assert.deepEqual([g.cal,g.protein,g.sodium],[130,25,440]);assert.equal(g.retrieved,"2026-12-18");
});
test("order ideas fit the calories left, never suggest sharing sizes, and respect diets",()=>{
  const a=R.orderIdeas("chick-fil-a",{cal:600,protein:50},{});
  assert.equal(a.ideas.length,3);assert.ok(a.ideas.every(x=>x.cal<=600&&!x.parts.some(p=>p.sharing)));
  const veg=R.orderIdeas("chick-fil-a",{cal:800},{diet:"vegetarian"});
  assert.ok(veg.ideas.length&&veg.ideas.every(x=>x.parts.every(p=>p.meatless)),JSON.stringify(veg.ideas.map(x=>x.parts.map(p=>p.name))));
  assert.deepEqual(R.orderIdeas("chick-fil-a",{},{diet:"vegan"}).ideas,[]);
  assert.ok(!R.orderIdeas("chick-fil-a",{},{avoid:"nuggets"}).ideas.some(x=>x.parts.some(p=>/nugget/i.test(p.name))));
  assert.equal(R.orderIdeas("chick-fil-a",{cal:50},{}).overBudget,true);
  assert.equal(R.orderIdeas("nowhere",{},{}),null);
});
test("Taco Bell rows match the official table and vegetarian ideas use only (V) items",()=>{
  const c=R.CHAINS.find(x=>x.id==="taco-bell");assert.ok(c&&c.items.length>=30);
  assert.equal(c.source,"https://www.tacobell.com/nutrition/info");assert.equal(c.retrieved,"2026-12-19");
  const cw=R.search("taco bell crunchwrap supreme").find(i=>i.name==="Crunchwrap Supreme");
  assert.deepEqual([cw.cal,cw.fat,cw.carbs,cw.protein,cw.sodium],[530,20,74,15,1210]);
  const veg=R.orderIdeas("taco-bell",{cal:700},{diet:"vegetarian"});
  assert.ok(veg.ideas.length&&veg.ideas.every(x=>x.parts.every(p=>p.meatless)));
  assert.deepEqual(R.parseRestaurantQuestion("what should I get at Taco Bell"),{chain:"taco-bell"});
});
test("Coach restaurant questions: known chain, a chain not added yet, or nothing",()=>{
  assert.deepEqual(R.parseRestaurantQuestion("What can I order at Chick-fil-A?"),{chain:"chick-fil-a"});
  assert.deepEqual(R.parseRestaurantQuestion("what should I eat at McDonald's"),{pending:"McDonald's"});
  assert.equal(R.parseRestaurantQuestion("what can I order at Joe's diner"),null);
  assert.equal(R.parseRestaurantQuestion("I had chick fil a nuggets"),null);
});
