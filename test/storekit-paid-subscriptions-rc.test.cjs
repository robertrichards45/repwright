"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn, execFileSync } = require("node:child_process");
const { generateKeyPairSync, createSign } = require("node:crypto");

const {
  verifyTransactionPayload,
  parseAppleServerNotification,
} = require("../subscription-verifier");
const { createEntitlementStore } = require("../entitlement-store");
const { buildCommandCenterData } = require("../owner-business-advisor");
const Sub = require("../public/subscriptions.js");

const hasSqlite = (() => {
  try { return !!require("node:sqlite").DatabaseSync; } catch { return false; }
})();

function b64u(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function signEs256(payload, privateKey, headerExtras = {}) {
  const h = b64u(JSON.stringify({ alg: "ES256", typ: "JWT", ...headerExtras }));
  const p = b64u(JSON.stringify(payload));
  const s = createSign("SHA256");
  s.update(`${h}.${p}`);
  s.end();
  return `${h}.${p}.${b64u(s.sign(privateKey))}`;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

async function startServer(port, envExtras) {
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      PATH: process.env.PATH,
      HOME: envExtras.HOME || os.tmpdir(),
      PORT: String(port),
      RW_HOST: "127.0.0.1",
      NODE_ENV: "test",
      ...envExtras,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  proc.stdout.on("data", d => { logs += d; });
  proc.stderr.on("data", d => { logs += d; });
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw new Error(`Server exited early (${proc.exitCode}): ${logs}`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return proc;
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error(`Server on port ${port} did not start: ${logs}`);
}

function generateTestX5cChain(tmpDir) {
  const rootKey = path.join(tmpDir, "root.key");
  const rootCert = path.join(tmpDir, "root.pem");
  const leafKey = path.join(tmpDir, "leaf.key");
  const leafCsr = path.join(tmpDir, "leaf.csr");
  const leafCert = path.join(tmpDir, "leaf.pem");
  const leafExt = path.join(tmpDir, "leaf.ext");
  execFileSync("openssl", ["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", rootKey]);
  execFileSync("openssl", [
    "req", "-x509", "-new", "-key", rootKey, "-sha256", "-days", "30",
    "-subj", "/CN=Test Apple Root CA G3",
    "-addext", "basicConstraints=critical,CA:TRUE",
    "-out", rootCert,
  ]);
  execFileSync("openssl", ["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", leafKey]);
  execFileSync("openssl", ["req", "-new", "-key", leafKey, "-subj", "/CN=Test StoreKit Leaf", "-out", leafCsr]);
  fs.writeFileSync(leafExt, "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\n");
  execFileSync("openssl", [
    "x509", "-req", "-in", leafCsr, "-CA", rootCert, "-CAkey", rootKey, "-CAcreateserial",
    "-sha256", "-days", "30", "-extfile", leafExt, "-out", leafCert,
  ]);
  const rootPem = fs.readFileSync(rootCert, "utf8");
  const leafPem = fs.readFileSync(leafCert, "utf8");
  const leafKeyPem = fs.readFileSync(leafKey, "utf8");
  const toDerB64 = pem => pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  return { rootPem, leafKeyPem, x5c: [toDerB64(leafPem), toDerB64(rootPem)] };
}

test("Item 1: Production accepts verified Sandbox x5c transactions and isolates them from production revenue and entitlements", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "br-sandbox-x5c-"));
  try {
    const { rootPem, leafKeyPem, x5c } = generateTestX5cChain(tmp);
    const nowMs = Date.now();
    const sandboxJws = signEs256({
      bundleId: "com.robert.repwright",
      environment: "Sandbox",
      productId: "com.beyondrep.pro.monthly",
      transactionId: "tx_sandbox_1",
      originalTransactionId: "tx_sandbox_1",
      purchaseDate: nowMs - 1000,
      expiresDate: nowMs + 86400_000,
      inAppOwnershipType: "PURCHASED",
    }, leafKeyPem, { x5c });

    // Simulate production runtime: allowPublicKeyOverride=false, single-line escaped \n PEM supported.
    const escapedPem = rootPem.replace(/\n/g, "\\n");
    const verified = verifyTransactionPayload(
      { signedTransactionInfo: sandboxJws },
      { trustedRootCaPem: escapedPem, allowPublicKeyOverride: false, nowMs }
    );
    assert.equal(verified.ok, true, verified.error);
    assert.equal(verified.environment, "Sandbox");
    assert.equal(verified.isSandbox, true);
    assert.equal(verified.tier, "pro");

    // Store Sandbox purchase alongside a Production purchase and verify strict separation.
    const store = createEntitlementStore(path.join(tmp, "entitlements.json"), { now: () => new Date(nowMs) });
    assert.equal(store.recordPurchase({
      subject: "acct_sandbox_tester",
      tier: "pro",
      transactionId: "tx_sandbox_1",
      originalTransactionId: "tx_sandbox_1",
      productId: "com.beyondrep.pro.monthly",
      environment: "Sandbox",
      expiresAtMs: nowMs + 86400_000,
    }).ok, true);

    // Sandbox tester gets Pro access on their test account, but production-only resolution sees free.
    const testerEnt = store.resolveForAccount("acct_sandbox_tester");
    assert.equal(testerEnt.tier, "pro");
    assert.equal(testerEnt.sandbox, true);
    assert.equal(testerEnt.environment, "Sandbox");
    assert.equal(store.resolveForAccount("acct_sandbox_tester", { includeSandbox: false }).tier, "free");

    // Production revenue and production entitlement summary strictly exclude Sandbox records.
    const sum = store.listSummary();
    assert.equal(sum.activeSubscriptionCount, 0);
    assert.equal(sum.activeSandboxSubscriptionCount, 1);
    assert.equal(sum.grants.length, 0);
    assert.equal(sum.subscriptions.length, 0);
    assert.equal(sum.sandboxSubscriptions.length, 1);

    const cc = buildCommandCenterData({ entitlementsSummary: sum });
    assert.equal(cc.executive.activeSubscribers, 0);
    assert.equal(cc.financials.estimates.mrrUsd, 0);
    assert.equal(cc.subscribers.sandboxActive, 1);

    // Now add a real Production purchase and verify only Production counts toward revenue.
    assert.equal(store.recordPurchase({
      subject: "acct_real_customer",
      tier: "elite",
      transactionId: "tx_prod_1",
      originalTransactionId: "tx_prod_1",
      productId: "com.beyondrep.elite.monthly",
      environment: "Production",
      expiresAtMs: nowMs + 30 * 86400_000,
    }).ok, true);
    const sum2 = store.listSummary();
    assert.equal(sum2.activeSubscriptionCount, 1);
    assert.equal(sum2.activeSandboxSubscriptionCount, 1);
    const cc2 = buildCommandCenterData({ entitlementsSummary: sum2 });
    assert.equal(cc2.executive.activeSubscribers, 1);
    assert.equal(cc2.executive.eliteSubscribers, 1);
    assert.equal(cc2.executive.proSubscribers, 0);
    assert.equal(cc2.financials.estimates.mrrUsd, 19.99);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Items 2, 3, 4: Webhook without x-apple-webhook-secret, all ASSN V2 types, finish-ticket, and two-account isolation", { skip: !hasSqlite }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-sub-rc-http-"));
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const port = await getFreePort();
  const proc = await startServer(port, {
    HOME: dir,
    APP_PASSCODE: "shared-beta-passcode",
    RW_DIAGNOSTICS_DIR: path.join(dir, "diag"),
    RW_COACH_MEMORY_FILE: path.join(dir, "memory", "coach.sqlite"),
    RW_ENTITLEMENTS_FILE: path.join(dir, "entitlements.json"),
    RW_APPLE_JWS_PUBLIC_KEY: publicKey.export({ type: "spki", format: "pem" }),
    // Even if an old secret env var were still present, Apple never sends x-apple-webhook-secret and must succeed.
    RW_APPLE_WEBHOOK_SECRET: "legacy-ignored-secret",
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    const post = (p, body, headers = {}) => fetch(base + p, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    const register = async email => {
      const r = await post("/api/coach-memory/auth/register", { email, password: "fixture-password-123" });
      assert.equal(r.status, 201);
      const cookie = (r.headers.getSetCookie?.()[0] || r.headers.get("set-cookie")).split(";")[0];
      const data = await r.json();
      return { cookie, id: data.account.id, subject: `acct_${data.account.id}` };
    };

    const acctA = await register("acct-a@example.invalid");
    const acctB = await register("acct-b@example.invalid");

    // Account token endpoint requires signed-in session and returns distinct persistent UUIDs per account.
    assert.equal((await post("/api/subscriptions/account-token", {}, { "x-rw-pass": "shared-beta-passcode" })).status, 401);
    const tokARes = await post("/api/subscriptions/account-token", {}, { cookie: acctA.cookie });
    assert.equal(tokARes.status, 200);
    const tokenA = (await tokARes.json()).appAccountToken;
    const tokenB = (await (await post("/api/subscriptions/account-token", {}, { cookie: acctB.cookie })).json()).appAccountToken;
    assert.ok(tokenA && tokenB && tokenA !== tokenB);

    const nowMs = Date.now();
    const txJws = claims => signEs256({
      bundleId: "com.robert.repwright",
      environment: "Sandbox",
      productId: "com.beyondrep.pro.monthly",
      transactionId: "tx_a_1",
      originalTransactionId: "tx_a_1",
      purchaseDate: nowMs - 5000,
      expiresDate: nowMs + 7 * 86400_000,
      inAppOwnershipType: "PURCHASED",
      appAccountToken: tokenA,
      ...claims,
    }, privateKey);

    // 1. Account B cannot claim Account A's purchase on the same phone.
    const receiptA = txJws({});
    const hijack = await post("/api/subscriptions/verify", { signedTransactionInfo: receiptA }, { cookie: acctB.cookie });
    assert.equal(hijack.status, 403);
    assert.equal((await hijack.json()).wrongAccount, true);
    assert.equal((await (await fetch(base + "/api/entitlements", { headers: { cookie: acctB.cookie } })).json()).tier, "free");

    // 2. Account A verifies purchase -> receives single-use finishTicket ONLY after durable save.
    const verifiedA = await post("/api/subscriptions/verify", { signedTransactionInfo: receiptA }, { cookie: acctA.cookie });
    assert.equal(verifiedA.status, 200);
    const vBody = await verifiedA.json();
    assert.equal(vBody.tier, "pro");
    assert.equal(vBody.environment, "Sandbox");
    assert.equal(typeof vBody.finishTicket, "string");

    // Finish ticket validation: rejects wrong tx/token, succeeds once, rejects replay.
    assert.equal((await post("/api/subscriptions/finish-ticket", { ticket: vBody.finishTicket, transactionId: "wrong", appAccountToken: tokenA })).status, 403);
    assert.equal((await post("/api/subscriptions/finish-ticket", { ticket: vBody.finishTicket, transactionId: "tx_a_1", appAccountToken: tokenB })).status, 403);
    const finishOk = await post("/api/subscriptions/finish-ticket", { ticket: vBody.finishTicket, transactionId: "tx_a_1", appAccountToken: tokenA });
    assert.equal(finishOk.status, 200);
    assert.deepEqual(await finishOk.json(), { ok: true, finish: true });
    assert.equal((await post("/api/subscriptions/finish-ticket", { ticket: vBody.finishTicket, transactionId: "tx_a_1", appAccountToken: tokenA })).status, 403);

    // 3. ASSN V2 webhooks WITHOUT x-apple-webhook-secret header:
    const hook = payload => post("/api/subscriptions/apple-webhook", { signedPayload: signEs256(payload, privateKey) });

    // Forged/missing signedPayload still fails 403.
    assert.equal((await post("/api/subscriptions/apple-webhook", {})).status, 403);

    // TEST notification (no signedTransactionInfo) -> 200 noop
    const testNote = await hook({ notificationType: "TEST", notificationUUID: "uuid-test-1", data: { environment: "Sandbox" } });
    assert.equal(testNote.status, 200);
    assert.equal((await testNote.json()).action, "noop");

    // DID_CHANGE_RENEWAL_STATUS (AUTO_RENEW_DISABLED) -> 200, keeps Pro active until expiry!
    const cancelRenew = await hook({
      notificationType: "DID_CHANGE_RENEWAL_STATUS",
      subtype: "AUTO_RENEW_DISABLED",
      data: {
        bundleId: "com.robert.repwright",
        environment: "Sandbox",
        signedTransactionInfo: receiptA,
        signedRenewalInfo: signEs256({ autoRenewStatus: 0, originalTransactionId: "tx_a_1" }, privateKey),
      },
    });
    assert.equal(cancelRenew.status, 200);
    const entAfterCancel = await (await fetch(base + "/api/entitlements", { headers: { cookie: acctA.cookie } })).json();
    assert.equal(entAfterCancel.tier, "pro", "canceling auto-renew must NOT cut off paid access early");
    assert.equal(entAfterCancel.autoRenewStatus, false);

    // OFFER_REDEEMED (upgrade to Elite via offer) -> 200, upgrades Account A to Elite!
    const offerTx = txJws({
      productId: "com.beyondrep.elite.monthly",
      transactionId: "tx_a_offer",
      purchaseDate: nowMs - 2000,
      expiresDate: nowMs + 30 * 86400_000,
      offerType: 2,
    });
    const offerNote = await hook({
      notificationType: "OFFER_REDEEMED",
      subtype: "UPGRADE",
      data: { bundleId: "com.robert.repwright", environment: "Sandbox", signedTransactionInfo: offerTx },
    });
    assert.equal(offerNote.status, 200);
    assert.equal((await (await fetch(base + "/api/entitlements", { headers: { cookie: acctA.cookie } })).json()).tier, "elite");

    // DID_FAIL_TO_RENEW with GRACE_PERIOD -> stays active via signedRenewalInfo.gracePeriodExpiresDate!
    const graceNote = await hook({
      notificationType: "DID_FAIL_TO_RENEW",
      subtype: "GRACE_PERIOD",
      data: {
        bundleId: "com.robert.repwright",
        environment: "Sandbox",
        signedTransactionInfo: txJws({
          productId: "com.beyondrep.elite.monthly",
          transactionId: "tx_a_offer",
          purchaseDate: nowMs - 2000,
          expiresDate: nowMs - 1000,
        }),
        signedRenewalInfo: signEs256({ gracePeriodExpiresDate: nowMs + 5 * 86400_000 }, privateKey),
      },
    });
    assert.equal(graceNote.status, 200);
    assert.equal((await (await fetch(base + "/api/entitlements", { headers: { cookie: acctA.cookie } })).json()).tier, "elite");

    // EXPIRED -> drops to free WITHOUT permanently blacklisting resubscription!
    const expNote = await hook({
      notificationType: "EXPIRED",
      subtype: "VOLUNTARY",
      data: {
        bundleId: "com.robert.repwright",
        environment: "Sandbox",
        signedTransactionInfo: txJws({
          productId: "com.beyondrep.elite.monthly",
          transactionId: "tx_a_offer",
          purchaseDate: nowMs - 2000,
          expiresDate: nowMs - 500,
        }),
      },
    });
    assert.equal(expNote.status, 200);
    assert.equal((await (await fetch(base + "/api/entitlements", { headers: { cookie: acctA.cookie } })).json()).tier, "free");

    // SUBSCRIBED (RESUBSCRIBE) on same originalTransactionId succeeds after EXPIRED!
    const resubTx = txJws({
      productId: "com.beyondrep.pro.annual",
      transactionId: "tx_a_resub",
      purchaseDate: nowMs,
      expiresDate: nowMs + 365 * 86400_000,
    });
    const resubNote = await hook({
      notificationType: "SUBSCRIBED",
      subtype: "RESUBSCRIBE",
      data: { bundleId: "com.robert.repwright", environment: "Sandbox", signedTransactionInfo: resubTx },
    });
    assert.equal(resubNote.status, 200);
    assert.equal((await (await fetch(base + "/api/entitlements", { headers: { cookie: acctA.cookie } })).json()).tier, "pro");

    // REFUND -> revokes; REFUND_REVERSED -> restores!
    const refundNote = await hook({
      notificationType: "REFUND",
      data: { bundleId: "com.robert.repwright", environment: "Sandbox", signedTransactionInfo: resubTx },
    });
    assert.equal(refundNote.status, 200);
    assert.equal((await (await fetch(base + "/api/entitlements", { headers: { cookie: acctA.cookie } })).json()).tier, "free");

    const reversedNote = await hook({
      notificationType: "REFUND_REVERSED",
      data: { bundleId: "com.robert.repwright", environment: "Sandbox", signedTransactionInfo: resubTx },
    });
    assert.equal(reversedNote.status, 200);
    assert.equal((await (await fetch(base + "/api/entitlements", { headers: { cookie: acctA.cookie } })).json()).tier, "pro");

    // Valid informational / unknown future Apple V2 notification types acknowledge 200 instead of 400!
    for (const nType of ["REFUND_DECLINED", "PRICE_INCREASE", "CONSUMPTION_REQUEST", "ONE_TIME_CHARGE", "EXTERNAL_PURCHASE_TOKEN", "RENEWAL_EXTENSION", "FUTURE_APPLE_EVENT"]) {
      const ackRes = await hook({ notificationType: nType, data: { bundleId: "com.robert.repwright", environment: "Sandbox" } });
      assert.equal(ackRes.status, 200, `${nType} should acknowledge with HTTP 200`);
      assert.equal((await ackRes.json()).action, "ack");
    }

    // Webhook SUBSCRIBED arriving for Account B BEFORE client ever calls /verify binds cleanly via appAccountToken!
    const earlyB = await hook({
      notificationType: "SUBSCRIBED",
      subtype: "INITIAL_BUY",
      data: {
        bundleId: "com.robert.repwright",
        environment: "Sandbox",
        signedTransactionInfo: txJws({
          appAccountToken: tokenB,
          productId: "com.beyondrep.elite.annual",
          transactionId: "tx_b_early",
          originalTransactionId: "tx_b_early",
          expiresDate: nowMs + 365 * 86400_000,
        }),
      },
    });
    assert.equal(earlyB.status, 200);
    assert.equal((await (await fetch(base + "/api/entitlements", { headers: { cookie: acctB.cookie } })).json()).tier, "elite");
  } finally {
    if (proc.exitCode === null) {
      const exited = new Promise(r => proc.once("exit", r));
      proc.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Items 5 & 6: Localized StoreKit prices, conditional 7-day Pro trial, legal links, Manage Subscription, and no 'unlimited' AI copy", () => {
  // Trial only shown when StoreKit reports isEligibleForIntroOffer === true.
  assert.equal(Sub.formatIntroTrialText({ id: "com.beyondrep.pro.monthly", isEligibleForIntroOffer: false }), "");
  assert.equal(Sub.formatIntroTrialText({ id: "com.beyondrep.pro.monthly" }), "");
  assert.equal(
    Sub.formatIntroTrialText({
      id: "com.beyondrep.pro.monthly",
      isEligibleForIntroOffer: true,
      introOffer: { paymentMode: "freeTrial", periodUnit: "day", periodValue: 7, periodCount: 1 },
    }),
    "7 days free trial"
  );
  assert.equal(
    Sub.formatIntroTrialText({ id: "com.beyondrep.pro.annual", isEligibleForIntroOffer: true }),
    "7-day free trial"
  );

  // Localized StoreKit displayPrice renders instead of hardcoded USD.
  const eurLabel = Sub.formatStoreKitButtonLabel({
    productId: "com.beyondrep.pro.annual",
    fallbackName: "Pro (1 year)",
    storeProduct: {
      id: "com.beyondrep.pro.annual",
      displayPrice: "€59,99",
      subscriptionPeriodUnit: "year",
      subscriptionPeriodValue: 1,
      isEligibleForIntroOffer: true,
    },
  });
  assert.match(eurLabel, /€59,99\/year/);
  assert.match(eurLabel, /7-day free trial/);
  assert.doesNotMatch(eurLabel, /\$/);

  const ineligibleLabel = Sub.formatStoreKitButtonLabel({
    productId: "com.beyondrep.pro.monthly",
    fallbackName: "Pro (1 month)",
    storeProduct: {
      id: "com.beyondrep.pro.monthly",
      displayPrice: "£9.99",
      subscriptionPeriodUnit: "month",
      subscriptionPeriodValue: 1,
      isEligibleForIntroOffer: false,
    },
  });
  assert.equal(ineligibleLabel, "Pro (1 month) (£9.99/month)");
  assert.doesNotMatch(ineligibleLabel, /trial/i);

  // formatEntitlementStatus returns accurate badges including Lifetime Elite & Sandbox.
  assert.equal(Sub.formatEntitlementStatus({ tier: "elite", source: "complimentary", lifetime: true }).badge, "Lifetime Elite");
  assert.equal(Sub.formatEntitlementStatus({ tier: "pro", source: "store", environment: "Sandbox" }).badge, "Pro (Sandbox)");
  assert.equal(Sub.formatEntitlementStatus({ tier: "free" }).badge, "Essential (Free)");

  // Zero "unlimited" AI/Coach marketing claims in app copy.
  const subJs = fs.readFileSync(path.join(__dirname, "..", "public", "subscriptions.js"), "utf8");
  const learnKb = fs.readFileSync(path.join(__dirname, "..", "public", "learn-kb.js"), "utf8");
  const planLimits = fs.readFileSync(path.join(__dirname, "..", "plan-limits.js"), "utf8");
  assert.doesNotMatch(subJs, /Unlimited AI Coach/i);
  assert.doesNotMatch(learnKb, /unlimited Coach/i);
  assert.doesNotMatch(planLimits, /unlimited Coach/i);
  assert.match(Sub.AI_CAP_DISCLOSURE, /monthly AI fair-use cap/i);
  assert.match(Sub.AI_CAP_DISCLOSURE, /pause until the 1st/i);

  // Purchase view includes Terms, Privacy, Restore, Manage Subscription, and auto-renewal terms.
  const appJs = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  const view = appJs.slice(appJs.indexOf("VIEWS.subscriptions = () =>"), appJs.indexOf("VIEWS.subscriptions.after"));
  assert.match(view, /href="\/terms"/);
  assert.match(view, /href="\/privacy"/);
  assert.match(view, /id="storekitRestoreBtn"/);
  assert.match(view, /id="storekitManageBtn"/);
  assert.match(view, /autoRenewalNote/);
  assert.match(view, /aiCapNote/);

  // Checklist & server no longer require RW_APPLE_WEBHOOK_SECRET.
  const checklist = fs.readFileSync(path.join(__dirname, "..", "docs", "APP_STORE_SUBMISSION_CHECKLIST.md"), "utf8");
  const serverJs = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.doesNotMatch(serverJs, /x-apple-webhook-secret/);
  assert.match(checklist, /Do \*\*not\*\* set `RW_APPLE_WEBHOOK_SECRET`/);
});

test("Item 7: Signed-in Founding Testers keep Lifetime Elite on AI routes and RW_PURCHASES_PREVIEW_EMAILS isolates App Review", { skip: !hasSqlite }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-founding-preview-"));
  const port = await getFreePort();
  const entFile = path.join(dir, "entitlements.json");
  const proc = await startServer(port, {
    HOME: dir,
    APP_PASSCODE: "shared-beta-pass",
    OPENAI_API_KEY: "fixture-key-not-called",
    RW_DIAGNOSTICS_DIR: path.join(dir, "diag"),
    RW_COACH_MEMORY_FILE: path.join(dir, "memory", "coach.sqlite"),
    RW_ENTITLEMENTS_FILE: entFile,
    RW_OWNER_KEY: "owner-secret-key-1234",
    // Global RW_PURCHASES_OPEN stays OFF; only the App Review demo email sees purchases & plan limits!
    RW_PURCHASES_PREVIEW_EMAILS: "appreview@example.invalid",
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    const post = (p, body, headers = {}) => fetch(base + p, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    const reg = async email => {
      const r = await post("/api/coach-memory/auth/register", { email, password: "fixture-password-123" });
      assert.equal(r.status, 201);
      const cookie = (r.headers.getSetCookie?.()[0] || r.headers.get("set-cookie")).split(";")[0];
      const data = await r.json();
      return { cookie, id: data.account.id, subject: `acct_${data.account.id}` };
    };

    const reviewer = await reg("appreview@example.invalid");
    const founder = await reg("founder@example.invalid");

    // App Review sees purchasesOpen:true; regular beta tester sees purchasesOpen:false.
    const hReviewer = await (await fetch(base + "/api/health", { headers: { cookie: reviewer.cookie } })).json();
    const hFounder = await (await fetch(base + "/api/health", { headers: { cookie: founder.cookie } })).json();
    assert.equal(hReviewer.purchasesOpen, true);
    assert.equal(hFounder.purchasesOpen, false);

    // App Review (free tier) is blocked from Live Voice with HTTP 402 (before provider call).
    const reviewerLive = await post("/api/live-coach", { sdp: "v=0" }, {
      cookie: reviewer.cookie,
      "x-rw-pass": "shared-beta-pass",
      "x-rw-provider": "openai",
    });
    assert.equal(reviewerLive.status, 402);
    assert.equal((await reviewerLive.json()).reason, "plan_live_voice");

    // Grant Lifetime Elite to Founding Tester via Owner API and verify it persists & grants Elite tier.
    const grant = await post("/api/owner/entitlements/grant", {
      subject: founder.subject,
      reason: "Founding tester",
    }, { "x-owner-key": "owner-secret-key-1234" });
    assert.equal(grant.status, 200);

    const founderEnt = await (await fetch(base + "/api/entitlements", { headers: { cookie: founder.cookie } })).json();
    assert.equal(founderEnt.tier, "elite");
    assert.equal(founderEnt.lifetime, true);
    assert.equal(founderEnt.source, "complimentary");

    // Grant Lifetime Elite to App Review account too and confirm Live Voice passes plan limit check
    // (fails at SDP validation 400/502 rather than 402 plan_live_voice — proving aiSubject resolves acct_<id>!).
    await post("/api/owner/entitlements/grant", {
      subject: reviewer.subject,
      reason: "Reviewer upgrade test",
    }, { "x-owner-key": "owner-secret-key-1234" });
    const reviewerLiveAfter = await post("/api/live-coach", { sdp: "invalid-sdp" }, {
      cookie: reviewer.cookie,
      "x-rw-pass": "shared-beta-pass",
      "x-rw-provider": "openai",
    });
    assert.notEqual(reviewerLiveAfter.status, 402, "Lifetime Elite signed-in account must never hit 402 plan_live_voice");
  } finally {
    if (proc.exitCode === null) {
      const exited = new Promise(r => proc.once("exit", r));
      proc.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
