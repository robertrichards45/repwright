"use strict";
const {test}=require("node:test"), a=require("node:assert/strict");
const fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const {runSmoke}=require("../coach-live-smoke-scenarios");
test("synthetic Coach reads account A after database reopen and never exposes it to account B",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"smoke-isolated-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const sha="a".repeat(40), seen=[];
  const input={approved:true,verifiedRef:"refs/heads/main",runId:"123",actualCommit:sha,expectedCommit:sha,directory:root,
    complete:async(model,request)=>{
      a.equal(model,"gpt-6-luna");a.equal(request.maxTokens,512);
      seen.push(request.system);
      return request.system.includes("17 lb")?"We agreed on 17 lb.":"There is no saved starting weight for lateral raises.";
    }};
  const first=await runSmoke(input);
  a.deepEqual(first,{ok:true,recall:true,separate:true,attempts:2});
  a.match(seen[0],/17 lb/);a.doesNotMatch(seen[1],/17 lb/);
  a.equal((await runSmoke(input)).reason,"already_reserved");
  a.equal(seen.length,2);
  a.deepEqual(fs.readdirSync(root).sort(),[`${sha}.0.reserved`,`${sha}.1.reserved`]);
});
