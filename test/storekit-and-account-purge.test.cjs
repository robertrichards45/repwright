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
      RW_COACH_MEMORY_FILE: path.join(tmpDir, "mem", "coach.sqlite"),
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

    // Shared app access is not authority to delete an account or tombstone purchases.
    const delRes = await fetch(base + "/api/account/delete", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": pass },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    assert.equal(delRes.status, 401);
    assert.equal(delRes.headers.get("set-cookie"), null);
    await delRes.arrayBuffer();

    const afterDel = await fetch(base + "/api/entitlements", {headers: {"x-rw-pass": pass}});
    assert.equal(afterDel.status, 200);
    await afterDel.arrayBuffer();

    // A signed-in account must use the same acct_<id> subject that account deletion purges.
    const reg = await fetch(base + "/api/coach-memory/auth/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "purchase-owner@example.com", password: "longpassword1" }),
    });
    assert.equal(reg.status, 201);
    const account = await reg.json();
    const cookie = (reg.headers.getSetCookie?.()[0] || "").split(";")[0];
    assert.ok(cookie);
    const accountJws = signEs256Jws({
      bundleId: "com.beyondrep.app", environment: "Production", productId: "com.beyondrep.pro.monthly",
      transactionId: "tx_account_owner", originalTransactionId: "tx_account_owner", expiresDate: futureMs,
    }, privateKey);
    const accountSub = await fetch(base + "/api/subscriptions/verify", {
      method: "POST", headers: { "content-type": "application/json", "x-rw-pass": pass, cookie },
      body: JSON.stringify({ signedTransactionInfo: accountJws }),
    });
    assert.equal(accountSub.status, 200);
    const accountBody = await accountSub.json();
    assert.equal(accountBody.subject, `acct_${account.account.id}`);
    const accountEnt = await fetch(base + "/api/entitlements", { headers: { "x-rw-pass": pass, cookie } });
    assert.equal((await accountEnt.json()).subject, `acct_${account.account.id}`);
    const accountDelete = await fetch(base + "/api/account/delete", {
      method: "POST", headers: { "content-type": "application/json", "x-rw-pass": pass, cookie },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    assert.equal(accountDelete.status, 200);
    const deleteBody = await accountDelete.json();
    assert.equal(deleteBody.purge.subject, `acct_${account.account.id}`);
    assert.equal(deleteBody.purge.entitlementsPurged, true);
    assert.equal(deleteBody.purge.tombstoneRecorded, true);
  } finally {
    const exited = new Promise(r => child.once("exit", r));
    child.kill();
    await exited;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
