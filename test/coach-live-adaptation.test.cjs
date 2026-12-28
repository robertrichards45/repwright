const assert=require("node:assert/strict");
const src=require("node:fs").readFileSync(require.resolve("../public/app.js"),"utf8");
const context={SESS:[],RWProgression:{suggest:()=>[{basis:"",weight:50,unit:"lb"}]},stepFor:()=>5,exerciseReportedPain:()=>false,
 ACTIVE:{equipmentToday:{version:1,available:["db"]},exercises:[{exId:"a",name:"A",sets:[{done:true}]},{exId:"b",name:"B",sets:[]}]},
 started:e=>e.sets.some(z=>z.done),workoutEquipment:()=>["db"],sessionMinutes:es=>5*es.length,
 premiumBridge:{todayWorkout:opts=>{context.opts=opts;return {items:[{exId:"c"}]}}},
 coachPost:()=>{},coachTodayChange:(q,ops)=>{context.ops=ops}};
function get(name){
 const i=src.indexOf("function "+name+"(");
 assert.ok(i>0);
 return require("node:vm").runInNewContext("("+src.slice(src.slice(i-6,i)==="async "?i-6:i,src.indexOf("\n}",i)+2)+")",context);
}
context.recentCoachLimits=get("recentCoachLimits");
const progress=get("workoutProgressionFor"), lift={exId:"a",kind:"strength",sets:[]};
assert.equal(progress({},lift).proposed,55);
assert.equal(progress({adaptive:{feeling:"tired"}},lift),null);
context.SESS.push({start:Date.now()-5000,exercises:[{exId:"a",sets:[{done:true,rpe:9}]}]});
assert.equal(progress({},lift),null);
context.SESS[0].exercises[0].sets=[{feedback:{effort:"pain"}}];
assert.equal(progress({},lift),null);
require("node:test")("live redesign keeps started work and respects time and equipment",async()=>{
 const redesign=get("coachRedesignToday");
 await redesign("test",{minutes:12});
 assert.equal(context.ops,undefined);
 await redesign("test",{minutes:25});
 assert.equal(context.opts.minutes,20);
 assert.equal(context.opts.gear.join(),"db");
 assert.equal(context.opts.excludeIds.join(),"a");
 assert.equal(context.ops[0].exercise,"B");
 assert.equal(context.ops[1].exId,"c");
});
