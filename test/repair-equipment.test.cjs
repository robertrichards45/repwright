const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {execFileSync}=require("node:child_process");
const {createOpenAIPatchStrategy,safeRepoPath}=require("../repair-agent");
test("equipment repairs include live executor and reject invalid syntax before writes",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"repair-gym-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.mkdirSync(path.join(dir,"public"));
 const app=" ".repeat(70000)+"function coachGearToday(){}";
 fs.writeFileSync(path.join(dir,"public/app.js"),app);
 fs.writeFileSync(path.join(dir,"server.js")," ".repeat(80000));
 fs.writeFileSync(path.join(dir,"public/coach-unified-tools.js")," ".repeat(65000)+"// beyondrep_gym");
 for(const args of [["init","-q"],["add","."]])execFileSync("git",args,{cwd:dir});
 const regressionTest="test/gym.test.cjs";
 const run=createOpenAIPatchStrategy({apiKey:"fixture",fetchFn:async(_,options)=>{
  const input=JSON.parse(options.body).input;
  assert.match(input,/function coachGearToday/);
  assert.match(input,/beyondrep_gym/);
  return {ok:true,json:async()=>({output_text:JSON.stringify({apply:true,regressionTest,operations:[
   {path:"public/app.js",search:"function coachGearToday(){}",replace:"const t=1; const t=2;"},
   {path:regressionTest,search:"",replace:"const test=require('node:test'),assert=require('node:assert'); test('gym',()=>assert.equal(require('../public/app.js').gym,1));"}
  ]})})};
 }});
 const result=await run({repoRoot:dir,job:{feature:"coach",rootCause:"equipment adjustment"},safeRepoPath});
 assert.equal(result.ok,false);
 assert.match(result.error,/already been declared/);
 assert.equal(fs.readFileSync(path.join(dir,"public/app.js"),"utf8"),app);
 assert.equal(fs.existsSync(path.join(dir,regressionTest)),false);
});
test("active equipment adjustment requires a fresh visible proposal",async()=>{
 const src=fs.readFileSync("public/app.js","utf8");
 const start=src.indexOf('if (c.action === "set_today_equipment"');
 const body=src.slice(start,src.indexOf('if (["create", "update", "delete", "remove_equipment_limit"]',start));
 const run=new Function("c","ACTIVE","window","document","coachGearToday","return (async()=>{"+body+"})()");
 for(const [fresh,visible,ok] of [[false,true,false],[true,false,false],[true,true,true]]){
  const proposal={workout:5,equipmentToday:{available:["db"]}},win={__rwProposal:proposal};
  const r=await run({action:"set_today_equipment",equipment:["db"]},{id:5},win,{querySelector:()=>visible},async()=>{if(fresh)win.__rwProposal={...proposal}});
  assert.equal(r.ok,ok);assert.equal(r.saved,false);assert.equal(!!r.pending,ok);
 }
});