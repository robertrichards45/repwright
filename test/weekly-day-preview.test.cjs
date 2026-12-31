const test = require("node:test");
const assert = require("node:assert/strict");
const source = require("node:fs").readFileSync("public/app.js","utf8");
test("weekly Plan previews the correct day independently of Start while keeping Start visible", () => {
  const helper=source.slice(source.indexOf("function weeklyDayPreview("),source.indexOf("VIEWS.plan ="));
  const view=source.slice(source.indexOf("VIEWS.train ="),source.indexOf("  const busy = A.exercises",source.indexOf("VIEWS.train =")));
  const days=[{dow:2,name:"Back",items:[{ex:"Row",sets:3,reps:8,rest:60,note:"Pause"}]},{dow:1,name:"Cardio",items:[{ex:"Bike",sets:1,reps:"20 min"}]}];
  const deps={VIEWS:{},ACTIVE:null,prog:()=>({}),curWeek:()=>3,blockFor:()=>({days}),routeArg:()=>"",nextPlanned:()=>null,window:{},DOW:["Sun","Mon","Tue"],esc:String,ic:()=>"",estMinutes:()=>30,S:{},exerciseArt:()=>null,exOf:()=>null,restLabel:x=>x+"s"};
  const html=Function(...Object.keys(deps),helper+view+"};return VIEWS.train()")(...Object.values(deps));
  const rows=html.match(/<div class="weekly-preview-row"[\s\S]*?<\/button><\/div>/g);
  assert.equal(rows.length,2);
  assert.match(rows[0],/Bike.*20 min/s);
  assert.match(rows[1],/Row.*rest 60s.*Pause.*3 × 8/s);
  rows.forEach((row,i)=>{
    const details=row.slice(row.indexOf("<details"),row.indexOf("</details>")+10);
    assert.doesNotMatch(details,/startDay|<button/);
    assert.ok(row.includes('data-act="startDay" data-dow="'+(i+1)+'" data-wk="3"'));
  });
  assert.equal(days[0].dow,2);
});
