const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const app = require("node:fs").readFileSync(require.resolve("../public/app.js"),"utf8");

test("food journal expands populated meals by default, collapses empty ones, keeps toggles independent, and preserves clean h3 headings",()=>{
  const saves=[];
  const ctx = {fuelDate:"today",ymd:()=>"today",coachChatKey:()=>"a",esc:s=>s,S:{settings:{}},saveState:()=>{saves.push(1);}};
  const panels = {"journal-meal-0":{hidden:false},"journal-meal-1":{hidden:true}};
  ctx.document={getElementById:id=>panels[id]||null};
  vm.runInNewContext(app.slice(app.indexOf("// Keep meal disclosures"),app.indexOf("VIEWS.fuel =")),ctx);
  const populated=(key,label=key,i=0)=>ctx.journalMeal({key,label,rows:[{f:"egg",i:7}],cal:80,protein:6},i,(f,n)=>f+n);
  const empty=(key,label=key,i=1)=>ctx.journalMeal({key,label,rows:[],cal:0,protein:0},i,(f,n)=>f+n);
  const btn=(id,meal)=>{const b={getAttribute:()=>id,closest:()=>({dataset:{meal}}),setAttribute:(k,v)=>{b[k]=v}};return b;};

  // Populated meals start expanded; h3 contains only the meal label (summary stays a sibling).
  const breakfastHtml = populated("breakfast","Breakfast",0);
  assert.match(breakfastHtml,/<h3><button[^>]*aria-expanded="true"[^>]*>Breakfast<\/button><\/h3>\s*<span class="small mute">80 kcal · 6 g protein<\/span>[\s\S]*fuelAddTo[\s\S]*id="journal-meal-0">egg7/);

  // Empty meals start collapsed while keeping their heading and summary visible.
  const lunchHtml = empty("lunch","Lunch",1);
  assert.match(lunchHtml,/<h3><button[^>]*aria-expanded="false"[^>]*>Lunch<\/button><\/h3>\s*<span class="small mute">Nothing yet<\/span>[\s\S]*id="journal-meal-1" hidden><p class="small mute">No foods logged for this meal\.<\/p>/);

  // Collapsing Breakfast persists across same-day re-renders without collapsing Dinner.
  const bBtn = btn("journal-meal-0","breakfast");
  ctx.toggleJournalMeal(bBtn);
  assert.equal(panels["journal-meal-0"].hidden,true);
  assert.equal(bBtn["aria-expanded"],"false");
  assert.match(populated("breakfast","Breakfast",0),/aria-expanded="false"[\s\S]*hidden>egg7/);
  assert.match(populated("dinner","Dinner",2),/aria-expanded="true"[\s\S]*id="journal-meal-2">egg7/);

  // Expanding an empty meal persists independently.
  const lBtn = btn("journal-meal-1","lunch");
  ctx.toggleJournalMeal(lBtn);
  assert.equal(panels["journal-meal-1"].hidden,false);
  assert.equal(lBtn["aria-expanded"],"true");
  assert.match(empty("lunch","Lunch",1),/aria-expanded="true"[\s\S]*id="journal-meal-1">/);

  // Each fold is saved with the athlete's settings.
  assert.equal(JSON.stringify(ctx.S.settings.journalMealOpen),JSON.stringify({breakfast:false,lunch:true}));
  assert.equal(saves.length,2);

  // Owner, 2026-12-29: a meal they folded stays folded on other days and after reopening the app (it used to reset
  // with every new day). Past populated meals still offer Copy to today.
  ctx.fuelDate="earlier";
  assert.match(populated("breakfast","Breakfast",0),/aria-expanded="false"[\s\S]*copyMealToday/);
  assert.match(populated("dinner","Dinner",2),/aria-expanded="true"/,"meals they never touched keep the default");
  const reopened={...ctx,S:{settings:{journalMealOpen:{breakfast:false}}}};
  vm.runInNewContext(app.slice(app.indexOf("// Keep meal disclosures"),app.indexOf("VIEWS.fuel =")),reopened);
  assert.match(reopened.journalMeal({key:"breakfast",label:"Breakfast",rows:[{f:"egg",i:7}],cal:80,protein:6},0,(f,n)=>f+n),/aria-expanded="false"[\s\S]*hidden>egg7/,"still folded after reopening the app");

  // Another account has its own settings, so it starts from the defaults.
  ctx.coachChatKey=()=>"b"; ctx.S={settings:{}};
  assert.match(populated("breakfast","Breakfast",0),/aria-expanded="true"/);
  assert.match(empty("lunch","Lunch",1),/aria-expanded="false"/);
});
