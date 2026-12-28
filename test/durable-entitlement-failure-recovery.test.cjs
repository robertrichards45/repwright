const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const { generateKeyPairSync, createSign, createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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

async function startServer(port, envExtras) {
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: String(port), RW_HOST: "127.0.0.1", NODE_ENV: "test", ...envExtras },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) return proc;
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error(`Server on port ${port} did not become healthy`);
}

test("entitlement-store rolls back in-memory state on real filesystem write failures and recovers cleanly", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rw-ent-fail-"));
  const blockedPath = path.join(tmp, "unwritable-target");
  fs.mkdirSync(blockedPath); // directory at file path => real EISDIR write/rename failure

  try {
    const failingStore = createEntitlementStore(blockedPath);
    const futureMs = Date.now() + 30 * 86400_000;

    // 1. claimTransaction must fail closed & roll back
    const cFail = failingStore.claimTransaction("tx_fail_1", "acct_fail");
    assert.strictEqual(cFail.ok, false);
    assert.match(cFail.error, /Durable/i);

    // 2. recordPurchase must fail closed & roll back in-memory tier
    const pFail = failingStore.recordPurchase({
      subject: "acct_fail",
      tier: "pro",
      transactionId: "tx_fail_1",
      expiresAtMs: futureMs,
    });
    assert.strictEqual(pFail.ok, false);
    assert.strictEqual(failingStore.resolveForAccount("acct_fail").tier, "free");

    // 3. grantLifetimeElite must fail closed & roll back in-memory tier
    const lFail = failingStore.grantLifetimeElite({ subject: "acct_lifetime_fail", reason: "test" });
    assert.strictEqual(lFail.ok, false);
    assert.strictEqual(failingStore.resolveForAccount("acct_lifetime_fail").tier, "free");

    // 4. Writable recovery: persist, revoke, renew, restart, and verify across reload
    const goodPath = path.join(tmp, "entitlements.json");
    const store = createEntitlementStore(goodPath);
    assert.strictEqual(store.claimTransaction("tx_ok_1", "acct_ok").ok, true);
    const pOk = store.recordPurchase({
      subject: "acct_ok",
      tier: "pro",
      transactionId: "tx_ok_1",
      expiresAtMs: futureMs,
    });
    assert.strictEqual(pOk.ok, true);
    assert.strictEqual(pOk.entitlements.tier, "pro");

    // Duplicate recordPurchase is idempotent
    const pDup = store.recordPurchase({
      subject: "acct_ok",
      tier: "pro",
      transactionId: "tx_ok_1",
      expiresAtMs: futureMs,
    });
    assert.strictEqual(pDup.ok, true);
    assert.strictEqual(pDup.duplicate, true);

    // Renewal upgrades tier & persists across reload
    const renOk = store.applyRenewal({
      transactionId: "tx_ok_2",
      originalTransactionId: "tx_ok_1",
      tier: "elite",
      expiresAtMs: futureMs + 86400_000,
    });
    assert.strictEqual(renOk.ok, true);
    assert.strictEqual(renOk.entitlements.tier, "elite");

    const reloaded = createEntitlementStore(goodPath);
    assert.strictEqual(reloaded.resolveForAccount("acct_ok").tier, "elite");

    // Revoke by transaction persists across reload and blocks reactivation
    const revOk = reloaded.revokeByTransaction("tx_ok_2", "REFUND");
    assert.strictEqual(revOk.ok, true);
    const reloaded2 = createEntitlementStore(goodPath);
    assert.strictEqual(reloaded2.resolveForAccount("acct_ok").tier, "free");
    assert.strictEqual(reloaded2.claimTransaction("tx_ok_2", "acct_ok").revoked, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("server enforces durable persistence on /api/subscriptions/verify, /apple-webhook, real onPurgeSync, and StoreKit listener", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rw-srv-ent-"));
  const blockedEntPath = path.join(tmp, "blocked-entitlements");
  fs.mkdirSync(blockedEntPath);
  const diagFail = path.join(tmp, "diag-fail");
  fs.mkdirSync(diagFail);
  const diagGood = path.join(tmp, "diag-good");
  fs.mkdirSync(diagGood);

  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pubPem = keys.publicKey.export({ type: "spki", format: "pem" });
  const pass = "test-pass-durable-123";
  const subject = createHash("sha256").update(pass).digest("hex").slice(0, 32);
  const futureMs = Date.now() + 30 * 86400_000;
  const txJws = signEs256({
    bundleId: "com.robert.repwright",
    environment: "Production",
    productId: "com.beyondrep.pro.monthly",
    transactionId: "tx_srv_1",
    originalTransactionId: "tx_srv_1",
    expiresDate: futureMs,
  }, keys.privateKey);
  const webhookPayload = {
    signedPayload: signEs256({
      notificationType: "DID_RENEW",
      data: {
        signedTransactionInfo: signEs256({
          bundleId: "com.robert.repwright",
          environment: "Production",
          productId: "com.beyondrep.elite.monthly",
          transactionId: "tx_srv_2",
          originalTransactionId: "tx_srv_1",
          expiresDate: futureMs + 86400_000,
        }, keys.privateKey),
      },
    }, keys.privateKey),
  };

  let proc1 = null;
  let proc2 = null;
  let proc3 = null;
  try {
    // Phase 1: Failing entitlement persistence => 500 and free tier preserved
    const port1 = 36210;
    proc1 = await startServer(port1, {
      APP_PASSCODE: pass,
      RW_DIAGNOSTICS_DIR: diagFail,
      RW_ENTITLEMENTS_FILE: blockedEntPath,
      RW_APPLE_JWS_PUBLIC_KEY: pubPem,
      RW_APPLE_WEBHOOK_SECRET: "hook-secret",
    });
    const hdr = { "content-type": "application/json", "x-rw-pass": pass, origin: `http://127.0.0.1:${port1}` };

    const failVerify = await fetch(`http://127.0.0.1:${port1}/api/subscriptions/verify`, {
      method: "POST",
      headers: hdr,
      body: JSON.stringify({ signedTransactionInfo: txJws }),
    });
    assert.strictEqual(failVerify.status, 500);

    const entAfterFail = await (await fetch(`http://127.0.0.1:${port1}/api/entitlements`, { headers: { "x-rw-pass": pass } })).json();
    assert.strictEqual(entAfterFail.tier, "free");

    const failHook = await fetch(`http://127.0.0.1:${port1}/api/subscriptions/apple-webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-apple-webhook-secret": "hook-secret" },
      body: JSON.stringify(webhookPayload),
    });
    assert.ok(failHook.status >= 400);

    proc1.kill();
    proc1 = null;

    // Phase 2: Writable storage => verify succeeds (200), renewal upgrades to elite, survives restart
    const port2 = 36211;
    const goodEntPath = path.join(diagGood, "entitlements.json");
    proc2 = await startServer(port2, {
      APP_PASSCODE: pass,
      RW_DIAGNOSTICS_DIR: diagGood,
      RW_ENTITLEMENTS_FILE: goodEntPath,
      RW_APPLE_JWS_PUBLIC_KEY: pubPem,
      RW_APPLE_WEBHOOK_SECRET: "hook-secret",
    });
    const hdr2 = { "content-type": "application/json", "x-rw-pass": pass, origin: `http://127.0.0.1:${port2}` };

    const okVerify = await fetch(`http://127.0.0.1:${port2}/api/subscriptions/verify`, {
      method: "POST",
      headers: hdr2,
      body: JSON.stringify({ signedTransactionInfo: txJws }),
    });
    assert.strictEqual(okVerify.status, 200);

    const okHook = await fetch(`http://127.0.0.1:${port2}/api/subscriptions/apple-webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-apple-webhook-secret": "hook-secret" },
      body: JSON.stringify(webhookPayload),
    });
    assert.strictEqual(okHook.status, 200);

    // Duplicate webhook notification remains 200 & idempotent
    const dupHook = await fetch(`http://127.0.0.1:${port2}/api/subscriptions/apple-webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-apple-webhook-secret": "hook-secret" },
      body: JSON.stringify(webhookPayload),
    });
    assert.strictEqual(dupHook.status, 200);

    proc2.kill();
    proc2 = null;

    // Phase 3: Restart server => entitlement persists as elite, and real onPurgeSync deletes sync file + data
    const port3 = 36212;
    const legacySyncArtifact = path.join(diagGood, `sync-${subject}.json`);
    fs.writeFileSync(legacySyncArtifact, JSON.stringify({ subject, syncedAt: Date.now() }));
    proc3 = await startServer(port3, {
      APP_PASSCODE: pass,
      RW_DIAGNOSTICS_DIR: diagGood,
      RW_COACH_MEMORY_FILE: path.join(tmp, "purge-account.sqlite"),
      RW_ENTITLEMENTS_FILE: goodEntPath,
      RW_APPLE_JWS_PUBLIC_KEY: pubPem,
      RW_APPLE_WEBHOOK_SECRET: "hook-secret",
    });
    const entPersisted = await (await fetch(`http://127.0.0.1:${port3}/api/entitlements`, { headers: { "x-rw-pass": pass } })).json();
    assert.strictEqual(entPersisted.tier, "elite");

    const registered = await fetch(`http://127.0.0.1:${port3}/api/coach-memory/auth/register`, {
      method:"POST", headers:{"content-type":"application/json"},
      body: JSON.stringify({ email:"durable-fixture@example.com", password:"fixture-password-614" }),
    });
    assert.equal(registered.status, 201);
    const cookie = registered.headers.get("set-cookie").split(";")[0];
    const signedSubject = `acct_${(await registered.json()).account.id}`;
    const syncArtifact = path.join(diagGood, `sync-${signedSubject}.json`);
    fs.writeFileSync(syncArtifact, JSON.stringify({ subject:signedSubject, syncedAt:Date.now() }));

    const delRes = await fetch(`http://127.0.0.1:${port3}/api/account/delete`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: `http://127.0.0.1:${port3}` },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    assert.strictEqual(delRes.status, 200);
    const delBody = await delRes.json();
    assert.strictEqual(delBody.deleted, true);
    assert.strictEqual(delBody.purge?.syncPurged, true);
    assert.strictEqual(fs.existsSync(syncArtifact), false);

    // StoreKit WebView listener wiring check in public/app.js
    const appJs = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
    assert.match(appJs, /addEventListener\(["']rw-storekit-result["']/);
    assert.match(fs.readFileSync(path.join(__dirname, "..", "public", "subscriptions.js"), "utf8"), /\/api\/subscriptions\/verify/);
  } finally {
    for (const p of [proc1, proc2, proc3]) {
      if (!p) continue;
      p.kill();
      await new Promise(resolve => {
        if (p.exitCode !== null) return resolve();
        p.once("exit", resolve);
        setTimeout(resolve, 500);
      });
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      try { fs.rmSync(tmp, { recursive: true, force: true }); break; }
      catch (error) { if (error.code !== "EPERM" && error.code !== "EBUSY") throw error; await new Promise(resolve => setTimeout(resolve, 100)); }
    }
  }
});

test("withDiskLock fails closed when lock acquisition fails and protects purgeSubject", () => {
  const { createEntitlementStore } = require("../entitlement-store");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rw-ent-lock-"));
  const entFile = path.join(tmp, "entitlements.json");
  const lockFile = `${entFile}.lock`;
  try {
    const store = createEntitlementStore(entFile);
    const seeded = store.grantLifetimeElite({ subject: "acct_lock_test", actor: "owner", reason: "Seed" });
    assert.strictEqual(seeded.ok, true);

    // Simulate another process holding a fresh advisory lock
    fs.writeFileSync(lockFile, "999999");

    const blockedGrant = store.grantLifetimeElite({ subject: "acct_other", actor: "owner" });
    assert.strictEqual(blockedGrant.ok, false);
    assert.match(blockedGrant.error || "", /lock/i);

    const blockedPurge = store.purgeSubject("acct_lock_test");
    assert.strictEqual(blockedPurge, false);

    // Seeded account must remain untouched when lock could not be acquired
    assert.strictEqual(store.resolveForAccount("acct_lock_test").tier, "elite");
    assert.strictEqual(store.resolveForAccount("acct_other").tier, "free");

    // Release lock -> purgeSubject now acquires lock and succeeds
    fs.unlinkSync(lockFile);
    assert.strictEqual(store.purgeSubject("acct_lock_test"), true);
    assert.strictEqual(store.resolveForAccount("acct_lock_test").tier, "free");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
