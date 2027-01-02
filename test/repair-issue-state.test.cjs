const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createRepairPipeline, createGitHubRepairAdapter } = require("../repair-manager");

for (const state of ["closed", "unknown", "open"]) {
  test("repair queue checks GitHub before retrying a " + state + " issue", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repair-state-"));
    t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
    const calls = [];
    const github = createGitHubRepairAdapter({token:"test", repo:"fixtures/example", fetchFn:async(url,{method})=>{
      calls.push(method);
      if (method === "GET") {
        assert.match(url,/\/issues\/1308$/);
        if (state === "unknown") throw new Error("temporary lookup failure");
        return {ok:true,status:200,json:async()=>({number:1308,state})};
      }
      return {ok:true,status:204,json:async()=>({})};
    }});
    const pipe = createRepairPipeline(dir,{github});
    const result = await pipe.submitDeveloperIssue({title:"Workout regression",description:"A confirmed workout problem",category:"coach",autonomous:true,confirmed:true},{autoDispatch:false});
    const file = path.join(dir,"repair-pipeline.json"), saved = JSON.parse(fs.readFileSync(file));
    Object.assign(saved.jobs[result.jobId], {state:"failed",issueNumber:1308,attempts:1});
    fs.writeFileSync(file,JSON.stringify(saved));
    const fresh=createRepairPipeline(dir,{github});
    const retry=await fresh.dispatchPendingRepairs();
    assert.equal(retry.dispatchedCount,state==="open"?1:0);
    assert.deepEqual(calls,state==="open"?["GET","DELETE","POST"]:["GET"]);
    const current=JSON.parse(fs.readFileSync(file)).jobs[result.jobId];
    assert.equal(current.attempts,state==="open"?2:1);
    assert.equal(current.state,state==="closed"?"historical_only":state==="open"?"repair_dispatched":"failed");
    if(state==="closed")assert.equal((await createRepairPipeline(dir,{github}).dispatchPendingRepairs()).attempted,0);
  });
}

test("failure labels on closed reports and PRs do not populate the retry list",async()=>{
  const gh=createGitHubRepairAdapter({token:"test",repo:"fixtures/example",fetchFn:async url=>{
    assert.match(url,/issues\?state=open&/);
    return {ok:true,status:200,json:async()=>[{number:1,state:"closed"},{number:2,state:"open",pull_request:{}},{number:3,state:"open"}]};
  }});
  assert.deepEqual((await gh.listFailedRepairIssues()).map(i=>i.number),[3]);
});
