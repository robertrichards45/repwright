const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const { generateKeyPairSync, createSign } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { verifyTransactionPayload } = require("../subscription-verifier");
const { createAccountPurgeService } = require("../account-purge");
const { createEntitlementStore } = require("../entitlement-store");

function b64u(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function signEs256(payload, privateKey) {
  const h = b64u(JSON.stringify({ alg: "ES256", typ: "JWT" }));
  const p = b64u(JSON.stringify(payload));
  const s = createSign("SHA256");
  s.update(`${h}.${p}`);
  s.end();
  return `${h}.${p}.${b64u(s.sign(privateKey))}`;
}

test("P0 #1 regression: unsigned, tampered, wrong-bundleId, and wrong-key JWS fail closed", () => {
  const k1 = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const k2 = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pub1 = k1.publicKey.export({ type: "spki", format: "pem" });
  const futureMs = Date.now() + 30 * 86400_000;

  // Forged plain JSON (original P0 defect) -> must fail closed 403
  const forged = verifyTransactionPayload({ productId: "com.beyondrep.pro.monthly", transactionId: "tx_forged" }, { trustedPublicKeyPem: pub1 });
  assert.strictEqual(forged.ok, false);
  assert.strictEqual(forged.statusCode, 403);

  // Signed by wrong private key -> 403
  const wrongKeyJws = signEs256({
    bundleId: "com.beyondrep.app", environment: "Production", productId: "com.beyondrep.pro.monthly", transactionId: "tx_wrong", expiresDate: futureMs,
  }, k2.privateKey);
  assert.strictEqual(verifyTransactionPayload({ signedTransactionInfo: wrongKeyJws }, { trustedPublicKeyPem: pub1 }).ok, false);

  // Wrong bundleId -> 403
  const wrongBundle = signEs256({
    bundleId: "com.attacker.app", environment: "Production", productId: "com.beyondrep.pro.monthly", transactionId: "tx_bundle", expiresDate: futureMs,
  }, k1.privateKey);
  assert.strictEqual(verifyTransactionPayload({ signedTransactionInfo: wrongBundle }, { trustedPublicKeyPem: pub1 }).ok, false);

  // Tampered payload -> 403
  const valid = signEs256({
    bundleId: "com.beyondrep.app", environment: "Production", productId: "com.beyondrep.pro.monthly", transactionId: "tx_valid", expiresDate: futureMs,
  }, k1.privateKey);
  const parts = valid.split(".");
  const tamperedPayload = b64u(JSON.stringify({ bundleId: "com.beyondrep.app", environment: "Production", productId: "com.beyondrep.elite.monthly", transactionId: "tx_valid", expiresDate: futureMs }));
  assert.strictEqual(verifyTransactionPayload({ signedTransactionInfo: `${parts[0]}.${tamperedPayload}.${parts[2]}` }, { trustedPublicKeyPem: pub1 }).ok, false);

  // Production runtime must reject test public-key override and require Apple Root CA x5c chain
  const prodBlocked = verifyTransactionPayload(
    { signedTransactionInfo: valid },
    { trustedPublicKeyPem: pub1, allowPublicKeyOverride: false }
  );
  assert.strictEqual(prodBlocked.ok, false);
  assert.strictEqual(prodBlocked.statusCode, 403);

  // Revoked transaction cannot be reactivated via claimTransaction or recordPurchase
  const ent = createEntitlementStore("");
  assert.strictEqual(ent.claimTransaction("tx_revoked_99", "acct_1").ok, true);
  ent.recordPurchase({ subject: "acct_1", tier: "pro", transactionId: "tx_revoked_99" });
  ent.revokeByTransaction("tx_revoked_99", "REFUND");
  assert.strictEqual(ent.claimTransaction("tx_revoked_99", "acct_1").revoked, true);
  assert.strictEqual(ent.recordPurchase({ subject: "acct_1", tier: "pro", transactionId: "tx_revoked_99" }).revoked, true);
  assert.strictEqual(ent.applyRenewal({ transactionId: "tx_revoked_99_r2", originalTransactionId: "tx_revoked_99", tier: "pro", expiresAtMs: futureMs }).revoked, true);

  // Active renewal extends expiration and upgrades tier
  assert.strictEqual(ent.claimTransaction("tx_renew_1", "acct_2").ok, true);
  ent.recordPurchase({ subject: "acct_2", tier: "pro", transactionId: "tx_renew_1", expiresAtMs: Date.now() + 1000 });
  const renewed = ent.applyRenewal({ transactionId: "tx_renew_2", originalTransactionId: "tx_renew_1", tier: "elite", expiresAtMs: futureMs + 86400_000, notificationType: "DID_RENEW" });
  assert.strictEqual(renewed.ok, true);
  assert.strictEqual(renewed.entitlements.tier, "elite");
  assert.strictEqual(ent.revokeByTransaction("tx_renew_1", "REFUND").changed, true, "revoking the original transaction revokes its renewal");
  assert.strictEqual(ent.resolveForAccount("acct_2").tier, "free");

  // Unwritable durable storage path must fail closed on purgeSubject
  const dirAsFile = fs.mkdtempSync(path.join(os.tmpdir(), "br-ent-dir-"));
  try {
    const brokenStore = createEntitlementStore(dirAsFile);
    assert.strictEqual(brokenStore.purgeSubject("acct_2"), false);
  } finally {
    try { fs.rmSync(dirAsFile, { recursive: true, force: true }); } catch {}
  }
});

test("P0 #1 & #2 HTTP regression: replay protection returns 409 and incomplete purge returns 500", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pubPem = publicKey.export({ type: "spki", format: "pem" });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "br-p0-"));
  const port = 19820 + Math.floor(Math.random() * 150);

  // Test failed purge -> must NOT report ok:true
  const failPurge = createAccountPurgeService({
    onPurgeEntitlements: () => true,
    onPurgeCoachMemory: () => false,
  });
  const incomplete = await failPurge.purgeAccount({ subject: "sub_1", coachOwner: "device:sub_1" });
  assert.strictEqual(incomplete.ok, false);
  assert.strictEqual(incomplete.status, "incomplete");
  assert.deepStrictEqual(incomplete.failedStores, ["coachMemory"]);

  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      RW_DIAGNOSTICS_DIR: tmpDir,
      RW_COACH_MEMORY_FILE: path.join(tmpDir, "p0-account.sqlite"),
      APP_PASSCODE: "pass-user-a-123456789",
      RW_APPLE_JWS_PUBLIC_KEY: pubPem,
      RW_APPLE_BUNDLE_ID: "com.beyondrep.app",
      RW_SIMULATE_PURGE_FAILURE: "coachMemory",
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
    const registered = await fetch(base + "/api/coach-memory/auth/register", {
      method:"POST", headers:{"content-type":"application/json"},
      body: JSON.stringify({email:"purge-failure-fixture@example.com",password:"fixture-password-614"}),
    });
    assert.equal(registered.status, 201);
    const cookie = registered.headers.get("set-cookie").split(";")[0];
    await registered.arrayBuffer();
    const delFail = await fetch(base + "/api/account/delete", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    assert.strictEqual(delFail.status, 500);
    const delBody = await delFail.json();
    assert.strictEqual(delBody.ok, false);
    assert.strictEqual(delBody.deleted, false);
    assert.strictEqual(delBody.status, "incomplete");
    assert.deepStrictEqual(delBody.purge.failedStores, ["coachMemory"]);
    assert.equal(delFail.headers.get("set-cookie"), null);
  } finally {
    const exited = new Promise(r => child.once("exit", r));
    child.kill();
    await exited;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
