const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { evaluateOperations } = require("../owner-ops-monitor");

test("evaluateOperations flags critical AI pause and cap warnings", () => {
  const healthy = evaluateOperations({ dailyRequests: 10, dailyLimit: 100, providerHealthy: true, aiPaused: false });
  assert.strictEqual(healthy.status, "healthy");
  assert.strictEqual(healthy.exceptionCount, 0);

  const paused = evaluateOperations({ dailyRequests: 96, dailyLimit: 100, providerHealthy: true, aiPaused: true });
  assert.strictEqual(paused.status, "action_required");
  assert.ok(paused.alerts.some(a => a.id === "ai_paused"));
  assert.ok(paused.alerts.some(a => a.id === "daily_req_crit"));
});

test("owner diagnostics includes opsStatus and account delete enforces auth", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "br-ops-"));
  const port = 19600 + Math.floor(Math.random() * 300);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      RW_DIAGNOSTICS_DIR: tmpDir,
      RW_COACH_MEMORY_FILE: path.join(tmpDir, "fixture-memory.sqlite"),
      RW_OWNER_KEY: "test-owner-secret-key-1234567890",
      APP_PASSCODE: "test-app-passcode-123456",
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 50 && !out.includes("BeyondRep on"); i++) {
      await new Promise(r => setTimeout(r, 100));
    }
    const base = `http://127.0.0.1:${port}`;

    // Unauthorized owner diagnostics
    const unauthOwner = await fetch(base + "/api/owner/diagnostics");
    assert.strictEqual(unauthOwner.status, 401);
    await unauthOwner.arrayBuffer();

    // Authorized owner diagnostics returns opsStatus
    const authOwner = await fetch(base + "/api/owner/diagnostics", {
      headers: { "x-owner-key": "test-owner-secret-key-1234567890" },
    });
    assert.strictEqual(authOwner.status, 200);
    const diagBody = await authOwner.json();
    assert.ok(diagBody.opsStatus, "opsStatus should be present");
    assert.ok(["healthy", "attention", "action_required"].includes(diagBody.opsStatus.status));
    assert.ok(Array.isArray(diagBody.opsStatus.alerts));

    // Unauthenticated account delete -> 401
    const unauthDel = await fetch(base + "/api/account/delete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    assert.strictEqual(unauthDel.status, 401);
    await unauthDel.arrayBuffer();

    const remove = (cookie, confirm = "DELETE", pass) => fetch(base + "/api/account/delete", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...(pass ? {"x-rw-pass":pass} : {}) },
      body: JSON.stringify({ confirm }),
    });
    const shared = await remove("", "DELETE", "test-app-passcode-123456");
    assert.equal(shared.status, 401);
    assert.equal(shared.headers.get("set-cookie"), null);
    const register = async suffix => {
      const r = await fetch(base + "/api/coach-memory/auth/register", {
        method:"POST", headers:{"content-type":"application/json"},
        body:JSON.stringify({email:`fixture-${suffix}@example.com`,password:"fixture-password-614"}),
      });
      assert.equal(r.status, 201);
      const cookie = r.headers.get("set-cookie").split(";")[0];
      const body = await r.json();
      return {cookie, id: body.account.id};
    };
    const a = await register("a"), b = await register("b");
    const accountA = a.cookie, accountB = b.cookie;
    for (const account of [a,b]) {
      const saved = await fetch(base + "/api/coach-memory/memories", {method:"POST",
        headers:{"content-type":"application/json",cookie:account.cookie},
        body:JSON.stringify({text:"Fixture preference",category:"preference",operationId:`fixture-${account.id}`})});
      assert.equal(saved.status, 200);
      await saved.arrayBuffer();
    }
    const sessionStatus = async cookie => {
      const r = await fetch(base + "/api/coach-memory/snapshot", {headers:{cookie}});
      await r.arrayBuffer();
      return r.status;
    };
    assert.equal((await remove(accountA, "NOPE")).status, 400);
    assert.equal(await sessionStatus(accountA), 200);
    const result = await remove(accountA);
    assert.equal(result.status, 200);
    const deleted = await result.json();
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.purge.coachMemoryPurged, true);
    assert.equal(deleted.purge.tombstoneRecorded, true);
    assert.equal(await sessionStatus(accountA), 401);
    assert.equal(await sessionStatus(accountB), 200);
    const {DatabaseSync} = require("node:sqlite");
    const check = new DatabaseSync(path.join(tmpDir, "fixture-memory.sqlite"), {readOnly:true});
    try {
      for (const table of ["memories","conversations","messages","active_chat","receipts","sync_meta"]) {
        assert.equal(check.prepare(`SELECT count(*) AS n FROM ${table} WHERE owner=?`).get(`acct:${a.id}`).n, 0, table);
      }
      assert.equal(check.prepare("SELECT count(*) AS n FROM memories WHERE owner=?").get(`acct:${b.id}`).n, 1);
    } finally { check.close(); }
  } finally {
    child.kill();
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", resolve);
      setTimeout(resolve, 500);
    });
    for (let attempt = 0; attempt < 5; attempt++) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); break; }
      catch (error) { if (error.code !== "EPERM" && error.code !== "EBUSY") throw error; await new Promise(resolve => setTimeout(resolve, 100)); }
    }
  }
});
