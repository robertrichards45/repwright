"use strict";
const {test}=require("node:test"), a=require("node:assert/strict");
const G=require("../coach-live-smoke-budget");
const commit="d".repeat(40);
const auth={approved:true, verifiedRef:"refs/heads/main", runId:"1234",actualCommit:commit,expectedCommit:commit,attempts:0};
const question={task:"coach",tier:"standard",system:"Synthetic workout only",messages:[{role:"user",content:"What weight did we agree on for lateral raises?"}]};
test("live fixture admits at most four bounded fixed-rate text attempts",()=>{
  for (let attempts=0;attempts<4;attempts++){
    const result=G.admitSmoke(question,{...auth,attempts});
    a.equal(result.ok,true);a.equal(result.model,"gpt-6-luna");a.equal(result.payload.maxTokens,512);
    a.ok((attempts+1)*result.reservedMicros<=1000000);
  }
  a.equal(G.admitSmoke(question,{...auth,attempts:4}).reason,"attempt_cap");
});
test("live fixture rejects unsigned/unapproved input, wrong commit and all other work",()=>{
  for(const fields of [{approved:false},{verifiedRef:"refs/tags/real-ai-x"},{runId:""},{actualCommit:"a".repeat(40)}])
    a.equal(G.admitSmoke(question,{...auth,...fields}).ok,false);
  for(const change of [{task:"video"},{tier:"strong"},{tools:[{}]},{messages:[{role:"user",content:[{image:"fake"}]}]}])
    a.equal(G.admitSmoke({...question,...change},auth).reason,"text_only");
  a.equal(G.admitSmoke({...question,system:"🏋".repeat(4000)},auth).reason,"too_large");
});

test("reservations are one-shot and survive independent processes and errors",t=>{
  const fs=require("node:fs"),dir=fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(),"br-smoke-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  a.equal(G.reserveAttempt(dir,{commit,ordinal:0}).ok,true);
  a.equal(G.reserveAttempt(dir,{commit,ordinal:0}).reason,"already_reserved");
  a.equal(G.reserveAttempt(dir,{commit,ordinal:4}).reason,"invalid_reservation");
  a.equal(G.reserveAttempt(dir+"/missing",{commit,ordinal:1}).reason,"storage_unavailable");
  const child=require("node:child_process").spawnSync(process.execPath,["-e",
    `process.stdout.write(require(${JSON.stringify(require.resolve("../coach-live-smoke-budget"))}).reserveAttempt(${JSON.stringify(dir)},{commit:${JSON.stringify(commit)},ordinal:0}).reason)`
  ],{encoding:"utf8"});
  a.equal(child.status,0);a.equal(child.stdout,"already_reserved");
});
