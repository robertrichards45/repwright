const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const { generateKeyPairSync, createSign } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function b64u(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function signEs256Jws(payload, privateKey) {
  const h = b64u(JSON.stringify({ alg: "ES256", typ: "JWT" }));
  const p = b64u(JSON.stringify(payload));
  const signer = createSign("SHA256");
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = signer.sign(privateKey);
  return `${h}.${p}.${b64u(sig)}`;
}

test("cryptographic JWS subscription verification, Apple webhook, and permanent account deletion", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pubPem = publicKey.export({ type: "spki", format: "pem" });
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
      RW_APPLE_JWS_PUBLIC_KEY: pubPem,
      RW_APPLE_BUNDLE_ID: "com.beyondrep.app",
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
    const futureMs = Date.now() + 30 * 86400_000;
    const validJws = signEs256Jws({
      bundleId: "com.beyondrep.app",
      environment: "Production",
      productId: "com.beyondrep.pro.monthly",
      transactionId: "tx_123456",
      expiresDate: futureMs,
      inAppOwnershipType: "FAMILY_SHARED",
    }, privateKey);

    // 1. Unsigned payload must fail closed (403)
    const unsigned = await fetch(base + "/api/subscriptions/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": pass },
      body: JSON.stringify({ productId: "com.beyondrep.pro.monthly", transactionId: "tx_12345" }),
    });
    assert.strictEqual(unsigned.status, 403);
    await unsigned.arrayBuffer();

    // 2. Valid signed JWS -> pro active
    const okSub = await fetch(base + "/api/subscriptions/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": pass },
      body: JSON.stringify({ signedTransactionInfo: validJws }),
    });
    assert.strictEqual(okSub.status, 200);
    const subBody = await okSub.json();
    assert.strictEqual(subBody.tier, "pro");
    assert.strictEqual(subBody.status, "active");
    assert.strictEqual(subBody.familyShared, true);

    // 3. Apple webhook requires signedPayload JWS
    const hookJws = signEs256Jws({
      notificationType: "REVOKE",
      data: { signedTransactionInfo: validJws },
    }, privateKey);
    const revokeHook = await fetch(base + "/api/subscriptions/apple-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-apple-webhook-secret": hookSecret },
      body: JSON.stringify({ signedPayload: hookJws }),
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
    assert.strictEqual(delBody.purge.coachMemoryPurged, true);
    assert.strictEqual(delBody.purge.tombstoneRecorded, true);

    // Deleted account cannot re-verify
    const afterDel = await fetch(base + "/api/subscriptions/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": pass },
      body: JSON.stringify({ signedTransactionInfo: validJws }),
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
