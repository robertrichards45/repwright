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

    const updFb = await fetch(base + "/api/owner/feedback/status", {
      method: "POST",
      headers: { "content-type": "application/json", "x-owner-key": ownerKey },
      body: JSON.stringify({ id: report.id, status: "resolved", note: "Fixed in PR #982" }),
    });
    assert.strictEqual(updFb.status, 200);
    await updFb.arrayBuffer();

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
