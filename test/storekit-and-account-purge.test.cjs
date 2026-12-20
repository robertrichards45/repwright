const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("subscription verification, Apple webhook, and permanent account deletion tombstone", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "br-sub-"));
  const port = 19750 + Math.floor(Math.random() * 200);
  const pass = "test-sub-passcode-123456";
  const hookSecret = "test-apple-webhook-secret-999";

  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      RW_DIAGNOSTICS_DIR: tmpDir,
      APP_PASSCODE: pass,
      RW_APPLE_WEBHOOK_SECRET: hookSecret,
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

    // 1. Unauthenticated verify -> 401
    const unauth = await fetch(base + "/api/subscriptions/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId: "com.beyondrep.pro.monthly", transactionId: "tx_12345" }),
    });
    assert.strictEqual(unauth.status, 401);
    await unauth.arrayBuffer();

    // 2. Valid verify -> pro active
    const okSub = await fetch(base + "/api/subscriptions/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": pass },
      body: JSON.stringify({
        productId: "com.beyondrep.pro.monthly",
        transactionId: "tx_123456",
        inAppOwnershipType: "FAMILY_SHARED",
      }),
    });
    assert.strictEqual(okSub.status, 200);
    const subBody = await okSub.json();
    assert.strictEqual(subBody.tier, "pro");
    assert.strictEqual(subBody.status, "active");
    assert.strictEqual(subBody.familyShared, true);

    // 3. Apple webhook requires secret & parses REVOKE
    const unauthHook = await fetch(base + "/api/subscriptions/apple-webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notificationType: "REVOKE", transaction: { productId: "com.beyondrep.pro.monthly", transactionId: "tx_123456" } }),
    });
    assert.strictEqual(unauthHook.status, 401);
    await unauthHook.arrayBuffer();

    const revokeHook = await fetch(base + "/api/subscriptions/apple-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-apple-webhook-secret": hookSecret },
      body: JSON.stringify({ notificationType: "REVOKE", transaction: { productId: "com.beyondrep.pro.monthly", transactionId: "tx_123456" } }),
    });
    assert.strictEqual(revokeHook.status, 200);
    const hookBody = await revokeHook.json();
    assert.strictEqual(hookBody.status, "revoked");
    assert.strictEqual(hookBody.tier, "free");

    // 4. Permanent account deletion purges backend state & records tombstone
    const delRes = await fetch(base + "/api/account/delete", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": pass },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    assert.strictEqual(delRes.status, 200);
    const delBody = await delRes.json();
    assert.strictEqual(delBody.purge.entitlementsPurged, true);
    assert.strictEqual(delBody.purge.tombstoneRecorded, true);

    // Tombstone persisted on disk
    assert.ok(fs.existsSync(path.join(tmpDir, "account-tombstones.json")));

    // Deleted account cannot re-verify or restore
    const afterDel = await fetch(base + "/api/subscriptions/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": pass },
      body: JSON.stringify({ productId: "com.beyondrep.pro.monthly", transactionId: "tx_999999" }),
    });
    assert.strictEqual(afterDel.status, 410);
    await afterDel.arrayBuffer();
  } finally {
    const exited = new Promise(r => child.once("exit", r));
    child.kill();
    await exited;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
