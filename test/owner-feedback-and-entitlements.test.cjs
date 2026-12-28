const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const R = require("../public/problem-report");

test("Owner feedback triage and Lifetime Elite grant/revoke lifecycle", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "br-ent-"));
  const feedbackFile = path.join(tmpDir, "feedback.jsonl");
  const port = 19700 + Math.floor(Math.random() * 200);
  const ownerKey = "owner-key-secret-1234567890";
  const pass = "app-passcode-secret-123456";

  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      RW_DIAGNOSTICS_DIR: tmpDir,
      RW_FEEDBACK_FILE: feedbackFile,
      GITHUB_TOKEN:"", RW_REPAIR_DISPATCH_TOKEN:"", RW_BEYONDREP_REPAIR_DISPATCH_TOKEN:"",
      RW_AUTONOMOUS_PROJECT_ID:"beyondrep", RW_AUTONOMOUS_REPAIR_DISPATCH:"0",
      RW_OWNER_KEY: ownerKey,
      APP_PASSCODE: pass,
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 100 && !out.includes("BeyondRep on"); i++) {
      await new Promise(r => setTimeout(r, 100));
    }
    const base = `http://127.0.0.1:${port}`;

    // 1. Submit feedback as customer
    const report = R.build({ category: "audio", description: "Timer cue stayed quiet after phone call" });
    const fbRes = await fetch(base + "/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
    });
    assert.strictEqual(fbRes.status, 200);
    await fbRes.arrayBuffer();

    // 2. Unauthorized owner feedback fails 401
    const unauthFb = await fetch(base + "/api/owner/feedback");
    assert.strictEqual(unauthFb.status, 401);
    await unauthFb.arrayBuffer();

    const deniedDiag=await fetch(base+"/api/owner/diagnostics");
    assert.strictEqual(deniedDiag.status,401);
    await deniedDiag.arrayBuffer();
    const authorizedDiag=await fetch(base+"/api/owner/diagnostics",{headers:{"x-owner-key":ownerKey}});
    assert.strictEqual(authorizedDiag.status,200);
    const diag=await authorizedDiag.json();
    assert.ok(diag.opsStatus.alerts.some(a=>a.id==="support_backlog"));
    assert.ok(diag.opsStatus.alerts.some(a=>a.id==="monitor_coverage"));
    assert.strictEqual(diag.requestCounter.scope,"process_utc_day");

    // 3. Owner lists feedback & marks resolved
    const listFb = await fetch(base + "/api/owner/feedback", { headers: { "x-owner-key": ownerKey } });
    assert.strictEqual(listFb.status, 200);
    const listBody = await listFb.json();
    assert.strictEqual(listBody.items.length, 1);
    assert.strictEqual(listBody.items[0].id, report.id);
    assert.strictEqual(listBody.items[0].status, "open");

    // A private support report needs an independently written, owner-approved
    // reproduction. Posting the report itself must never launch an agent.
    const receipt=listBody.items[0].receivedId;
    const summary="Start a timer, interrupt playback and check that the cue resumes.";
    const queue=async (extra={},auth=true)=>{
      const res=await fetch(base+"/api/owner/feedback/repair", {method:"POST",
        headers:{"content-type":"application/json",...(auth?{"x-owner-key":ownerKey}:{})},
        body:JSON.stringify({receipt,summary,confirmed:true,...extra})});
      return {status:res.status,body:await res.json()};
    };
    const panel=async()=> (await fetch(base+"/api/owner/command-center",{headers:{"x-owner-key":ownerKey}})).json();
    const first=await panel();
    assert.equal(first.repairs.jobs.some(j=>j.id==="support."+receipt),false);
    assert.equal((await queue({},false)).status,401);
    assert.equal((await queue({receipt:report.id})).status,404);
    assert.equal((await queue({confirmed:false})).status,400);
    assert.equal((await queue({summary:report.description})).status,400);
    assert.equal((await queue({summary:"Contact tester@example.org about the timer"})).status,400);
    const requests=await Promise.all([queue(),queue()]);
    assert.deepEqual(requests.map(r=>r.status),[200,200]);
    assert.deepEqual(requests.map(r=>r.body.duplicate).sort(),[false,true]);
    const after=await panel();
    const jobs=after.repairs.jobs.filter(j=>j.id==="support."+receipt);
    assert.equal(jobs.length,1);
    assert.ok(jobs[0].confirmedAt);
    assert.equal(jobs[0].rootCause,summary);
    assert.equal(jobs[0].occurrences,1);
    assert.equal(jobs[0].state,"investigating");
    assert.equal(jobs[0].issueNumber,null);
    assert.ok(!JSON.stringify(jobs).includes(report.description));
    assert.equal(after.support.items[0].status,"open");
    const updFb = await fetch(base + "/api/owner/feedback/status", {
      method: "POST",
      headers: { "content-type": "application/json", "x-owner-key": ownerKey },
      body: JSON.stringify({ id: report.id, status: "resolved", note: "Fixed in PR #982" }),
    });
    assert.strictEqual(updFb.status, 200);
    await updFb.arrayBuffer();
    assert.equal((await queue()).status,409);

    const listFb2 = await fetch(base + "/api/owner/feedback?status=resolved", { headers: { "x-owner-key": ownerKey } });
    const listBody2 = await listFb2.json();
    assert.strictEqual(listBody2.items.length, 1);
    assert.strictEqual(listBody2.items[0].ownerNote, "Fixed in PR #982");

    const afterResolution=await fetch(base+"/api/owner/diagnostics",{headers:{"x-owner-key":ownerKey}});
    assert.strictEqual(afterResolution.status,200);
    const updatedDiag=await afterResolution.json();
    assert.ok(!updatedDiag.opsStatus.alerts.some(a=>a.id==="support_backlog"));

    // 4. Entitlements lifecycle: unauthenticated -> 401
    const unauthEnt = await fetch(base + "/api/entitlements");
    assert.strictEqual(unauthEnt.status, 401);
    await unauthEnt.arrayBuffer();

    // Authenticated initially free
    const ent1 = await fetch(base + "/api/entitlements", { headers: { "x-rw-pass": pass } });
    assert.strictEqual(ent1.status, 200);
    const e1 = await ent1.json();
    assert.strictEqual(e1.tier, "free");
    const subject = e1.subject;

    // Owner grants Lifetime Elite
    const grantRes = await fetch(base + "/api/owner/entitlements/grant", {
      method: "POST",
      headers: { "content-type": "application/json", "x-owner-key": ownerKey },
      body: JSON.stringify({ subject, reason: "Founding tester beta" }),
    });
    assert.strictEqual(grantRes.status, 200);
    await grantRes.arrayBuffer();

    const ent2 = await fetch(base + "/api/entitlements", { headers: { "x-rw-pass": pass } });
    const e2 = await ent2.json();
    assert.strictEqual(e2.tier, "elite");
    assert.strictEqual(e2.source, "complimentary");

    // Owner revokes Lifetime Elite
    const revRes = await fetch(base + "/api/owner/entitlements/revoke", {
      method: "POST",
      headers: { "content-type": "application/json", "x-owner-key": ownerKey },
      body: JSON.stringify({ subject, reason: "Beta ended" }),
    });
    assert.strictEqual(revRes.status, 200);
    await revRes.arrayBuffer();

    const ent3 = await fetch(base + "/api/entitlements", { headers: { "x-rw-pass": pass } });
    const e3 = await ent3.json();
    assert.strictEqual(e3.tier, "free");

    // Owner summary & audit log
    const sumRes = await fetch(base + "/api/owner/entitlements", { headers: { "x-owner-key": ownerKey } });
    const sumBody = await sumRes.json();
    assert.strictEqual(sumBody.activeLifetimeCount, 0);
    assert.ok(sumBody.audit.some(a => a.action === "grant_lifetime_elite"));
    assert.ok(sumBody.audit.some(a => a.action === "revoke_grant"));
  } finally {
    const exited = new Promise(r => child.once("exit", r));
    child.kill();
    await exited;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test("Support shows the linked repair state, while Auto Repair only shows a private review count",()=>{
  const context={window:{RWReport:R}};
  require("node:vm").runInNewContext(fs.readFileSync(require.resolve("../public/owner-command-center.js"),"utf8"),context);
  const ticket={status:"open",category:"command",description:"Customer text <details>",receivedId:"receipt",id:"r-private"};
  const commandCenter={support:{items:[ticket,{...ticket,category:"idea",receivedId:"idea"},{...ticket,category:"subscription",receivedId:"billing"}]},
    repairs:{jobs:[],summary:{}}};
  const render=tab=>context.window.RWOwnerCommandCenter.render({ownerOpsExtra:{commandCenter},state:{tab}});
  assert.match(render("repairs"),/1 recent support report/);
  assert.doesNotMatch(render("repairs"),/Customer text/);
  assert.match(render("support"),/Customer text &lt;details&gt;/);
  assert.match(render("support"),/data-owner-fb-repair="receipt"/);
  assert.doesNotMatch(render("support"),/data-owner-fb-repair="(idea|billing)"/);
  commandCenter.repairs.jobs.push({id:"support.receipt",state:"investigating",issueNumber:123});
  assert.match(render("support"),/investigating #123/);
  assert.doesNotMatch(render("support"),/data-owner-fb-repair/);
  assert.doesNotMatch(render("repairs"),/recent support report/);
});

test("a confirmed support job survives a restart and dispatches once through ordinary triage",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"br-support-queue-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const {createRepairPipeline}=require("../repair-manager");
  const calls=[],github={configured:true,createIssue:async()=>({ok:true,issueNumber:987}),
    dispatchWorkflow:async input=>{calls.push(input);return {ok:true,runId:"mock-987"};}};
  const jobId="support.03d85f2e-d649-47fe-a639-6f107ddd4dda";
  const description="Select a weekday across a calendar boundary and verify its date.";
  const queue=createRepairPipeline(dir,{github});
  const initial=await queue.submitDeveloperIssue({jobId,title:"Schedule review",category:"coach",description,confirmed:true},{autoDispatch:false});
  assert.equal(initial.dispatched,false);
  assert.equal(calls.length,0);
  const next=createRepairPipeline(dir,{github});
  assert.equal((await next.dispatchPendingRepairs()).dispatchedCount,1);
  assert.equal((await next.dispatchPendingRepairs()).dispatchedCount,0);
  assert.equal(calls.length,1);
  assert.equal(calls[0].inputs.job_id,jobId);
  assert.equal(calls[0].inputs.root_cause,description);
});
