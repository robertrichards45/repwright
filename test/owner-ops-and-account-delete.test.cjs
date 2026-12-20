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

test("owner diagnostics includes opsStatus and an unavailable deletion never claims success", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "br-ops-"));
  const port = 19600 + Math.floor(Math.random() * 300);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      RW_DIAGNOSTICS_DIR: tmpDir,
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

    // Missing confirm -> 400
    const badConfirm = await fetch(base + "/api/account/delete", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": "test-app-passcode-123456" },
      body: JSON.stringify({ confirm: "NOPE" }),
    });
    assert.strictEqual(badConfirm.status, 400);
    await badConfirm.arrayBuffer();

    // A valid confirmation cannot turn an unavailable purge into a success.
    const okDel = await fetch(base + "/api/account/delete", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": "test-app-passcode-123456" },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    assert.strictEqual(okDel.status, 503);
    assert.strictEqual(okDel.headers.get("set-cookie"), null);
    assert.strictEqual(okDel.headers.get("cache-control"), "no-store");
    const delBody = await okDel.json();
    assert.strictEqual(delBody.ok, false);
    assert.strictEqual(delBody.deleted, false);
  } finally {
    child.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
