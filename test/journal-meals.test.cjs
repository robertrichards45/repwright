const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const app = require("node:fs").readFileSync(require.resolve("../public/app.js"),"utf8");

test("food journal keeps meal disclosures independent and scoped to the current day and account",()=>{
  const ctx = {fuelDate:"today",ymd:()=>"today",coachChatKey:()=>"a",esc:s=>s};
  const panel={hidden:true};
  ctx.document={getElementById:id=>id==="journal-meal-0"?panel:null};
  vm.runInNewContext(app.slice(app.indexOf("// Keep meal disclosures"),app.indexOf("VIEWS.fuel =")),ctx);
  const meal=(key,i=0)=>ctx.journalMeal({key,label:key,rows:[{f:"egg",i:7}],cal:80,protein:6},i,(f,n)=>f+n);
  const button={getAttribute:()=>"journal-meal-0",closest:()=>({dataset:{meal:"breakfast"}}),setAttribute:(k,v)=>{button[k]=v}};
  assert.match(meal("breakfast"),/80 kcal · 6 g protein[\s\S]*fuelAddTo[\s\S]*hidden>egg7/);
  ctx.toggleJournalMeal(button);
  assert.equal(button["aria-expanded"],"true");
  assert.match(meal("breakfast"),/aria-expanded="true"/);
  assert.match(meal("custom",1),/aria-expanded="false"/);
  ctx.toggleJournalMeal(button);
  assert.equal(panel.hidden,true);
  ctx.toggleJournalMeal(button);
  ctx.coachChatKey=()=>"b";
  assert.match(meal("breakfast"),/aria-expanded="false"/);
  ctx.toggleJournalMeal(button);
  ctx.toggleJournalMeal(button);
  ctx.fuelDate="earlier";
  assert.match(meal("breakfast"),/aria-expanded="false"[\s\S]*copyMealToday/);
});
