"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const N=require("../public/nutrition-core.js"), MP=require("../public/meal-plan-builder.js");
const tableName=new Map(N.table.map(f=>[f.n,f])), table=n=>tableName.get(n);
const targets={cal:2200,protein:150,carbs:250,fat:67};
test("two weeks of actual portions sum every day, preserve units and count meals only once",()=>{
  const days=Array.from({length:14},()=>({meals:[{items:[
    {name:"Chicken breast, cooked",amount:3.5,unit:"oz"},
    {name:"Chicken breast, cooked",amount:1.5,unit:"oz"},
    {name:"White rice, cooked",amount:1.25,unit:"cup"},
    {name:"Egg",amount:2,unit:"each"}
  ]},{items:[{name:"White rice, cooked",amount:.5,unit:"cup"},{name:"White rice, cooked",amount:2,unit:"oz"}]}]}));
  const items=N.portionGroceryList(days).flatMap(g=>g.items);
  for(const [item,unit,amount,count] of [["Chicken breast, cooked","oz",70,14],["White rice, cooked","cup",24.5,28],["White rice, cooked","oz",28,14],["Egg","each",28,14]]){
    assert.deepEqual(items.find(x=>x.item===item&&x.unit===unit),{item,unit,amount,count});
  }
  const txt=N.groceryDocument({groups:N.portionGroceryList(days),title:"Grocery list — portioned meals",days:14,meals:28,note:"Cooked weights"});
  assert.match(txt,/14 days · 28 planned meals/);assert.match(txt,/Chicken breast, cooked — 70 oz \(14 meals\)/);
  assert.match(txt,/White rice, cooked — 24\.5 cup/);
});
test("fourteen-day recipe outlines count all repeated meals without inventing amounts",()=>{
  const groups=N.groceryList(Array(14).fill(["chicken","rice","olive oil"]));
  assert.equal(groups.flatMap(g=>g.items).find(i=>i.item==="rice").count,14);
  assert.match(N.groceryDocument({groups,title:"Recipe outline",days:14,meals:14,note:"Portions not specified"}),/rice \(14 meals\)/);
});
test("14 day portion plans have 14 ordered days and repeat the right carb-cycle variant",()=>{
  const plan=MP.buildPlan(targets,{days:14,count:3,seed:3,table});
  const rows=MP.schedulePortions(plan,{days:14,startDow:3,targets});
  assert.equal(rows.length,14);assert.ok(MP.validPortionDays(rows,14,3,table,{}));
  const cycle=MP.carbCycle(targets,[{dow:1,sets:15},{dow:4,sets:10}]);
  assert.equal(cycle.ok,true);
  const variants=MP.buildPlan(cycle,{days:14,count:3,seed:9,table});
  const ordered=MP.schedulePortions(variants,{days:14,startDow:3,cycle,targets});
  assert.deepEqual(ordered.map(d=>d.kind),Array.from({length:14},(_,i)=>cycle.byDow[(3+i)%7]));
  assert.ok(MP.validPortionDays(ordered,14,3,table,{}));
  const name=ordered[0].meals[0].items[0].name;
  assert.equal(MP.validPortionDays(ordered,14,3,table,{avoid:[name]}),false);
  assert.equal(MP.validPortionDays(ordered.slice(0,13),14,3,table,{}),false);
});
test("printable PDF has correct multipage cross references and escapes item text",()=>{
  const text=Array.from({length:100},(_,i)=>"Item "+i+" (2 cups) — check").join("\n");
  const pdf=N.groceryPdf(text);
  assert.match(pdf,/^%PDF-1\.4/); assert.match(pdf,/\/Count 3/);assert.match(pdf,/Item 99 \\\(2 cups\\\) - check/);
  const at=Number(pdf.match(/startxref\n(\d+)/)[1]);assert.equal(pdf.slice(at,at+4),"xref");
  const lines=pdf.slice(at).split("\n");const count=Number(lines[1].split(" ")[1]);
  for(let i=1;i<count;i++){const offset=Number(lines[i+2].split(" ")[0]);assert.ok(pdf.slice(offset).startsWith(i+" 0 obj\n"));}
});
