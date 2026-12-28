"use strict";
// What a paying customer depends on: Apple's reviewer can buy, a paid purchase is never lost, renewals keep access,
// and one person's subscription never lands on someone else's account.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { generateKeyPairSync, createSign } = require("node:crypto");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const V = require("../subscription-verifier");
const { createEntitlementStore } = require("../entitlement-store");
const Sub = require("../public/subscriptions");

const DAY = 86400_000, BUNDLE = "com.robert.repwright";
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = publicKey.export({ type: "spki", format: "pem" });
const b64 = v => Buffer.from(v).toString("base64url");
function sign(payload) {
  const input = `${b64(JSON.stringify({ alg: "ES256" }))}.${b64(JSON.stringify(payload))}`;
  return `${input}.${createSign("SHA256").update(input).sign(privateKey).toString("base64url")}`;
}
const tx = (id, extra = {}) => ({ bundleId: BUNDLE, environment: "Production", productId: "com.beyondrep.pro.monthly", transactionId: id,
  originalTransactionId: "orig_1", purchaseDate: Date.now() - 1000, expiresDate: Date.now() + 30 * DAY, ...extra });
const note = (type, t, extra = {}) => ({ signedPayload: sign({ notificationType: type, subtype: extra.subtype,
  data: { ...(t ? { signedTransactionInfo: sign(t) } : {}), ...(extra.renewal ? { signedRenewalInfo: sign(extra.renewal) } : {}) } }) });
const opts = { trustedPublicKeyPem: pem, allowPublicKeyOverride: true, expectedBundleId: BUNDLE };

test("App Review's sandbox purchases verify in production, and the environment is kept", () => {
  const prev = { ...process.env };
  try {
    delete process.env.RW_APPLE_ALLOWED_ENVS;
    process.env.NODE_ENV = "production";
    const r = V.verifyTransactionPayload({ signedTransactionInfo: sign(tx("tx_sandbox", { environment: "Sandbox" })) }, opts);
    assert.equal(r.ok, true);
    assert.equal(r.environment, "Sandbox");
    assert.equal(V.verifyTransactionPayload({ signedTransactionInfo: sign(tx("tx_xcode", { environment: "Xcode" })) }, opts).ok, false);
  } finally { process.env.NODE_ENV = prev.NODE_ENV || ""; if (!prev.NODE_ENV) delete process.env.NODE_ENV; }
});

test("sandbox purchases never count as paying subscribers", () => {
  const store = createEntitlementStore("");
  store.recordPurchase({ subject: "acct_a", tier: "pro", transactionId: "tx_s", environment: "Sandbox", expiresAtMs: Date.now() + DAY });
  assert.equal(store.resolveForAccount("acct_a").tier, "pro");
  assert.equal(store.listSummary().activeSubscriptionCount, 0);
});

test("genuine Apple notices that change nobody's access are acknowledged; unsigned ones are not", () => {
  for (const type of ["TEST", "DID_CHANGE_RENEWAL_STATUS", "PRICE_INCREASE", "SOMETHING_NEW"]) {
    const r = V.parseAppleServerNotification(note(type), opts);
    assert.equal(r.ok, true, type); assert.equal(r.ignored, true, type);
  }
  assert.equal(V.parseAppleServerNotification({ signedPayload: "a.b.c" }, opts).ok, false);
  assert.equal(V.parseAppleServerNotification(note("OFFER_REDEEMED", tx("tx_offer")), opts).tier, "pro");
});

test("Apple's grace period keeps access; without one the period just ends", () => {
  const ended = tx("tx_g", { expiresDate: Date.now() - 1000 }), graceEnd = Date.now() + 10 * DAY;
  const g = V.parseAppleServerNotification(note("DID_FAIL_TO_RENEW", ended, { subtype: "GRACE_PERIOD",
    renewal: { originalTransactionId: "orig_1", gracePeriodExpiresDate: graceEnd } }), opts);
  assert.deepEqual([g.active, g.tier, g.expiresAtMs, g.status], [true, "pro", graceEnd, "grace_period"]);
  const plain = V.parseAppleServerNotification(note("DID_FAIL_TO_RENEW", ended), opts);
  assert.deepEqual([plain.active, plain.status], [false, "expired"]);
});

test("a lapsed subscriber can come back, and a late notice can't undo a newer period", () => {
  const store = createEntitlementStore(""), now = Date.now();
  store.recordPurchase({ subject: "acct_a", tier: "pro", transactionId: "orig_1", originalTransactionId: "orig_1", purchaseDateMs: now - 31 * DAY, expiresAtMs: now + DAY });
  store.expireByTransaction("orig_1", now - DAY);
  assert.equal(store.resolveForAccount("acct_a").tier, "free");
  const back = store.applyRenewal({ transactionId: "tx_2", originalTransactionId: "orig_1", tier: "elite", purchaseDateMs: now - 1000, expiresAtMs: now + 30 * DAY });
  assert.equal(back.ok, true);
  assert.equal(store.resolveForAccount("acct_a").tier, "elite");
  const late = store.applyRenewal({ transactionId: "orig_1", originalTransactionId: "orig_1", tier: "pro", purchaseDateMs: now - 31 * DAY, expiresAtMs: now + DAY });
  assert.equal(late.superseded, true);
  store.expireByTransaction("orig_1", now - DAY);
  assert.equal(store.resolveForAccount("acct_a").tier, "elite");
});

test("restoring on a later period still lets Apple's next renewal find the account, with one grant", () => {
  const store = createEntitlementStore(""), now = Date.now();
  store.recordPurchase({ subject: "acct_a", tier: "pro", transactionId: "tx_5", originalTransactionId: "orig_1", purchaseDateMs: now - 1000, expiresAtMs: now + DAY });
  assert.equal(store.applyRenewal({ transactionId: "tx_6", originalTransactionId: "orig_1", tier: "pro", purchaseDateMs: now, expiresAtMs: now + 30 * DAY }).ok, true);
  assert.equal(store.listSummary().grants.length, 1);
  assert.equal(store.recordPurchase({ subject: "acct_b", tier: "pro", transactionId: "tx_7", originalTransactionId: "orig_1", expiresAtMs: now + DAY }).conflict, true);
});

test("a refund ends access; subscribing again later works, and a reversed refund is honoured", () => {
  let clock = Date.now();
  const store = createEntitlementStore("", { now: () => new Date(clock) });
  store.recordPurchase({ subject: "acct_a", tier: "pro", transactionId: "orig_1", originalTransactionId: "orig_1", purchaseDateMs: clock, expiresAtMs: clock + 30 * DAY });
  store.revokeByTransaction("orig_1", "REFUND");
  assert.equal(store.resolveForAccount("acct_a").tier, "free");
  assert.equal(store.applyRenewal({ transactionId: "tx_old", originalTransactionId: "orig_1", tier: "pro", purchaseDateMs: clock - DAY, expiresAtMs: clock + DAY }).revoked, true);
  const other = createEntitlementStore("", { now: () => new Date(clock) });
  other.recordPurchase({ subject: "acct_a", tier: "pro", transactionId: "orig_1", expiresAtMs: clock + 30 * DAY });
  other.revokeByTransaction("orig_1", "REFUND"); other.reinstateTransaction("orig_1");
  assert.equal(other.applyRenewal({ transactionId: "orig_1", originalTransactionId: "orig_1", tier: "pro", expiresAtMs: clock + 30 * DAY }).entitlements.tier, "pro");
  clock += 60 * DAY;
  assert.equal(store.applyRenewal({ transactionId: "tx_new", originalTransactionId: "orig_1", tier: "pro", purchaseDateMs: clock, expiresAtMs: clock + 30 * DAY }).entitlements.tier, "pro");
});

test("Apple's public App Store chain is trusted without configuration; other Apple certificates are not", () => {
  const c = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/apple-chain.json"), "utf8"));
  const head = x5c => `${b64(JSON.stringify({ alg: "ES256", x5c }))}.${b64("{}")}.${"A".repeat(86)}`;
  const at = { nowMs: c.validAt, trustedRootCaPem: null };
  // The chain passes, so the only thing left to fail is our made-up signature.
  assert.match(V.verifyAppleJws(head([c.leaf, c.intermediate, c.root]), at).error, /signature verification/);
  assert.match(V.verifyAppleJws(head([c.intermediate, c.root]), at).error, /not an App Store signing chain/);
  assert.match(V.verifyAppleJws(head([c.leaf, c.intermediate]), at).error, /not anchored/);
});

function client(answers) {
  const sent = [], toasts = [];
  const c = Sub.createPurchaseClient({ native: m => { sent.push(m); return true; }, notify: t => toasts.push(t),
    request: async (url, body) => { const a = answers[url]; if (a === "offline") throw new Error("offline"); return typeof a === "function" ? a(body) : a; } });
  return { c, sent, toasts };
}
const ok = body => ({ ok: true, status: 200, body: { ok: true, ...body } });
const bought = { op: "purchase", ok: true, status: "purchased", transactionId: "77", signedTransactionInfo: "jws" };

test("a purchase is finished with Apple only after the server saved it", async () => {
  const good = client({ "/api/subscriptions/verify": ok({ active: true }), "/api/entitlements": ok({ tier: "pro" }) });
  await good.c.handle(bought);
  assert.deepEqual(good.sent, [{ type: "storekitFinish", transactionId: "77" }]);
  assert.deepEqual(good.toasts, ["You're on Pro."]);
  for (const answer of ["offline", { ok: false, status: 500, body: { error: "Durable purchase write failed." } }]) {
    const bad = client({ "/api/subscriptions/verify": answer });
    await bad.c.handle(bought);
    assert.deepEqual(bad.sent, []);
    assert.equal(bad.toasts.length, 1);
    assert.equal(bad.c.state.busy, false);
  }
});

test("buying needs an account, carries its token, and startup recovery stays quiet", async () => {
  const out = client({ "/api/subscriptions/account-token": { ok: false, status: 401, body: {} } });
  assert.equal(await out.c.buy("com.beyondrep.pro.monthly"), "signin");
  assert.deepEqual(out.sent, []);
  const inn = client({ "/api/subscriptions/account-token": ok({ appAccountToken: "tok" }), "/api/subscriptions/verify": ok({ active: true }), "/api/entitlements": ok({ tier: "elite" }) });
  await inn.c.buy("com.beyondrep.elite.annual");
  assert.deepEqual(inn.sent, [{ type: "storekitPurchase", productId: "com.beyondrep.elite.annual", accountToken: "tok" }]);
  await inn.c.handle({ op: "sync", ok: true, transactions: [bought, { ...bought, transactionId: "78" }] });
  assert.deepEqual(inn.sent.slice(1).map(m => m.transactionId), ["77", "78"]);
  assert.deepEqual(inn.toasts, []);
});

test("cancel, Ask to Buy, and empty or failed restores are told apart", async () => {
  const { c, toasts } = client({});
  await c.handle({ op: "purchase", ok: false, status: "cancelled" }); assert.deepEqual(toasts, []);
  await c.handle({ op: "purchase", ok: true, status: "pending" }); assert.match(toasts.pop(), /approval/);
  await c.handle({ op: "restore", ok: true, transactions: [] }); assert.match(toasts.pop(), /No App Store subscription/);
  await c.handle({ op: "restore", ok: false, transactions: [] }); assert.match(toasts.pop(), /didn't finish/);
});

test("prices, period and trial are Apple's own", () => {
  assert.deepEqual(Sub.describeProduct({ id: "x", displayPrice: "8,99 €", periodUnit: "month", periodValue: 1, trialUnit: "week", trialValue: 1 }),
    { id: "x", price: "8,99 €/month", trial: "7 days", terms: "7 days free, then 8,99 €/month" });
  assert.equal(Sub.describeProduct({ id: "x", displayPrice: "$1", periodUnit: "" }), null);
});

test("the plan shown is the one the person has", () => {
  const badge = e => Sub.formatEntitlementStatus(e).badge;
  assert.deepEqual([badge({}), badge({ tier: "pro", source: "store" }), badge({ tier: "elite", source: "store" }), badge({ tier: "elite", source: "complimentary" })],
    ["Essential (Free)", "Pro", "Elite", "Elite (Lifetime)"]);
});

async function serve(env, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-buy-")), port = 20400 + Math.floor(Math.random() * 400);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { stdio: "ignore",
    env: { ...process.env, PORT: String(port), RW_DIAGNOSTICS_DIR: dir, APP_PASSCODE: "shared-pass-123", RW_COACH_MEMORY_FILE: path.join(dir, "c.sqlite"), RW_APPLE_JWS_PUBLIC_KEY: pem, ...env } });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(base + "/health")).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
    await fn(base);
  } finally { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("over HTTP: accounts stay separate, renewals need no secret, and a deleted buyer can restore", async () => {
  // A leftover webhook secret must not make the server refuse Apple.
  await serve({ RW_APPLE_WEBHOOK_SECRET: "leftover" }, async base => {
    const join = async email => {
      const r = await post(base + "/api/coach-memory/auth/register", { email, password: "longpassword1" });
      assert.equal(r.status, 201);
      const cookie = r.headers.getSetCookie()[0].split(";")[0];
      const token = (await (await fetch(base + "/api/subscriptions/account-token", { headers: { cookie } })).json()).appAccountToken;
      return { cookie, token };
    };
    assert.equal((await fetch(base + "/api/subscriptions/account-token", { headers: { "x-rw-pass": "shared-pass-123" } })).status, 401);
    const a = await join("a@example.com"), b = await join("b@example.com");
    assert.match(a.token, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(a.token, b.token);
    const jws = sign(tx("orig_1", { appAccountToken: a.token }));
    const verify = (who, extra = {}) => post(base + "/api/subscriptions/verify", { signedTransactionInfo: jws, ...extra }, { cookie: who.cookie });
    assert.equal((await verify(b)).status, 409, "a quiet check on B's phone can't take A's purchase");
    assert.equal((await post(base + "/api/subscriptions/verify", { signedTransactionInfo: jws }, { "x-rw-pass": "shared-pass-123" })).status, 409);
    assert.equal((await verify(a)).status, 200);
    assert.equal((await verify(b, { restore: true })).status, 409, "nor can Restore while A holds it");

    const hook = n => post(base + "/api/subscriptions/apple-webhook", n);
    assert.equal((await hook(note("TEST"))).status, 200);
    assert.equal((await hook(note("DID_RENEW", tx("tx_2", { productId: "com.beyondrep.elite.monthly", purchaseDate: Date.now() })))).status, 200);
    const tier = async who => (await (await fetch(base + "/api/entitlements", { headers: { cookie: who.cookie } })).json()).tier;
    assert.equal(await tier(a), "elite");
    assert.equal(await tier(b), "free");

    assert.equal((await post(base + "/api/account/delete", { confirm: "DELETE" }, { cookie: a.cookie })).status, 200);
    assert.equal((await verify(b)).status, 409);
    assert.equal((await verify(b, { restore: true })).status, 200);
    assert.equal(await tier(b), "pro");
  });
});

test("in production a purchase needs an account, so the shared app key can't share it", async () => {
  await serve({ NODE_ENV: "production" }, async base => {
    const r = await post(base + "/api/subscriptions/verify", { signedTransactionInfo: sign(tx("orig_1")) }, { "x-rw-pass": "shared-pass-123" });
    assert.ok([401, 403].includes(r.status));
  });
});
