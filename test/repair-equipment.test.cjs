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
test("bad repair plans leave the source and regression tests untouched",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"repair-validate-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const regressionTest="test/new.test.cjs";
 const src="module.exports = {n: 1};";
 fs.writeFileSync(path.join(dir,"coach-memory-store.js"),src);
 for(const args of [["init","-q"],["add","."]])execFileSync("git",args,{cwd:dir});
 const valid="const test=require('node:test'),assert=require('node:assert/strict'); test('value',()=>assert.equal(require('../coach-memory-store').n,2));";
 for(const [search,body,reason] of [
   ["",valid,/empty search/],["unmatched text",valid,/matched 0 times/],
   ["n: 1","describe('missing import',()=>{});"+valid,/unbound describe/]
 ]){
   const run=createOpenAIPatchStrategy({apiKey:"fixture",fetchFn:async()=>({ok:true,json:async()=>({output_text:JSON.stringify({
     apply:true,regressionTest,operations:[{path:"coach-memory-store.js",search,replace:"n: 2"},{path:regressionTest,search:"",replace:body}]
   })})})});
   const result=await run({repoRoot:dir,job:{feature:"memory"},safeRepoPath});
   assert.equal(result.ok,false);assert.match(result.error,reason);
   assert.equal(fs.readFileSync(path.join(dir,"coach-memory-store.js"),"utf8"),src);
   assert.equal(fs.existsSync(path.join(dir,regressionTest)),false);
 }
});

test("bounded excerpts keep interior matches, late markers and module API together",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"repair-anchors-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const gap=" ".repeat(16000);
 const source=gap+"first_target"+gap+"memory ".repeat(35)+gap+"session_last"+gap+"const api={importantExport};"+gap;
 fs.writeFileSync(path.join(dir,"coach-memory-store.js"),source);
 for(const args of [["init","-q"],["add","."]])execFileSync("git",args,{cwd:dir});
 let prompt="";
 const run=createOpenAIPatchStrategy({apiKey:"fixture",fetchFn:async(_,options)=>{
  prompt=JSON.parse(options.body).input;
  return {ok:true,json:async()=>({output_text:JSON.stringify({apply:false})})};
 }});
 await run({repoRoot:dir,job:{feature:"memory",code:"first_target"},safeRepoPath});
 const excerpt=prompt.split("FILE coach-memory-store.js\n")[1];
 assert.ok(excerpt?.includes("first_target"));
 assert.ok(excerpt.includes("session_last"));
 assert.ok(excerpt.includes("const api={importantExport}"));
 assert.ok(excerpt.length<=6500);
});
