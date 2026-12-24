// Owner 2026-12-23: Coach's AI access should be automatic. A phone signed in to a BeyondRep account (email or Sign in
// with Apple) gets its own private AI token with no invite code; it spends the account's allowance and stops when the
// account is deleted. These tests pin the token rules, the Apple identity check and the HTTP flow.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { generateKeyPairSync, createSign } = require("node:crypto");
const { createTesterAccess, isTesterToken } = require("../tester-access");
const { createAppleIdentity } = require("../apple-identity");
const { createCoachMemoryStore } = require("../coach-memory-store");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "br-acct-ai-"));

test("each signed-in phone gets its own token; an account keeps at most 5 phones; deleting the account stops them", () => {
  let clock = 1_800_000_000_000;
  const access = createTesterAccess(tmp(), {now:() => clock++});
  const first = access.issueForAccount("acct_abc123", "Robert", "iPhone");
  assert.equal(first.ok, true); assert.ok(isTesterToken(first.token));
  assert.deepEqual(access.testerFor(first.token), {id:first.tester.id, label:"Robert", accountId:"acct_abc123"});
  const more = [1, 2, 3, 4, 5].map(() => access.issueForAccount("acct_abc123", "Robert"));
  assert.equal(access.testerFor(first.token), null, "the oldest phone is turned off when a sixth signs in");
  assert.ok(more.every(m => access.testerFor(m.token)), "the five newest keep working");
  const other = access.issueForAccount("acct_other", "Sam");
  assert.equal(access.revokeAccount("acct_abc123"), 5);
  assert.ok(more.every(m => access.testerFor(m.token) === null), "deleting the account stops all its phones");
  assert.ok(access.testerFor(other.token), "other accounts are unaffected");
  assert.equal(access.issueForAccount("bad id!").ok, false);
  // Account rows don't use up the tester-invite slots.
  for (let i = 0; i < 210; i++) access.issueForAccount(`acct_fill${i}`);
  assert.equal(access.redeem(access.createInvite("Paige").code).ok, true);
});

function appleSigner() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {modulusLength:2048});
  const jwk = {...publicKey.export({format:"jwk"}), kid:"K1", alg:"RS256", use:"sig"};
  const sign = (claims, kid = "K1") => {
    const head = Buffer.from(JSON.stringify({alg:"RS256", kid})).toString("base64url");
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const s = createSign("RSA-SHA256"); s.update(`${head}.${body}`);
    return `${head}.${body}.${s.sign(privateKey).toString("base64url")}`;
  };
  let fetches = 0;
  const fetchImpl = async () => { fetches++; return {ok:true, json:async () => ({keys:[jwk]})}; };
  return {sign, fetchImpl, fetches:() => fetches};
}

test("Apple identity tokens are checked: signature, issuer, app, expiry and freshness", async () => {
  const t = 1_800_000_000;
  const {sign, fetchImpl, fetches} = appleSigner();
  const apple = createAppleIdentity({audiences:["com.robert.repwright"], fetchImpl, now:() => t * 1000});
  const good = {iss:"https://appleid.apple.com", aud:"com.robert.repwright", sub:"001234.abcdef.0001", iat:t - 5, exp:t + 600, email:"Rob@Example.com", email_verified:"true"};
  assert.deepEqual(await apple.verifyToken(sign(good)), {ok:true, sub:good.sub, email:"rob@example.com", emailVerified:true});
  assert.equal((await apple.verifyToken(sign({...good, aud:"com.someone.else"}))).ok, false, "another app's token");
  assert.equal((await apple.verifyToken(sign({...good, iss:"https://evil.example"}))).ok, false);
  assert.equal((await apple.verifyToken(sign({...good, exp:t - 1}))).error, "expired");
  assert.equal((await apple.verifyToken(sign({...good, iat:t - 3600}))).error, "expired", "an old token can't be replayed");
  assert.equal((await apple.verifyToken(sign(good, "UNKNOWN"))).ok, false, "unknown key");
  const tampered = sign(good).split("."); tampered[1] = Buffer.from(JSON.stringify({...good, sub:"someone.else.999"})).toString("base64url");
  assert.equal((await apple.verifyToken(tampered.join("."))).ok, false, "a changed token fails the signature");
  assert.equal((await apple.verifyToken("not-a-jwt")).ok, false);
  assert.ok(fetches() <= 3, "Apple's keys are cached");
});

test("Sign in with Apple opens the same account every time, links a verified email, never opens by password", () => {
  const dir = tmp();
  const store = createCoachMemoryStore(path.join(dir, "coach.sqlite"), {publicDir:path.join(__dirname, "..", "public")});
  assert.equal(store.enabled, true);
  const a = store.accountForApple({sub:"apple.sub.0001", email:"", emailVerified:false, displayName:"Robert R"});
  assert.equal(a.ok, true); assert.equal(a.created, true); assert.equal(a.account.displayName, "Robert R");
  assert.equal(store.accountForApple({sub:"apple.sub.0001"}).account.id, a.account.id, "same Apple ID, same account");
  const reg = store.registerAccount({email:"pat@example.com", password:"longpassword1"});
  const linked = store.accountForApple({sub:"apple.sub.0002", email:"PAT@example.com", emailVerified:true});
  assert.equal(linked.account.id, reg.account.id, "an Apple-verified email opens the existing account");
  const unverified = store.accountForApple({sub:"apple.sub.0003", email:"pat@example.com", emailVerified:false});
  assert.notEqual(unverified.account.id, reg.account.id, "an unverified email never opens someone's account");
  assert.equal(store.authenticateAccount({email:a.account.email, password:""}).ok, false, "Apple accounts have no usable password");
  assert.equal(store.accountForApple({sub:"x"}).ok, false);
});

test("over HTTP: a signed-in account gets AI access automatically, spends its own allowance, and loses it on delete", async () => {
  const dir = tmp(), port = 20960 + Math.floor(Math.random() * 30);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {stdio:["ignore", "pipe", "ignore"],
    env:{...process.env, PORT:String(port), RW_DIAGNOSTICS_DIR:dir, RW_OWNER_KEY:"o".repeat(40), APP_PASSCODE:"p".repeat(20),
      OPENAI_API_KEY:"sk-test-not-a-real-key", RW_TESTER_DIR:"", RW_COACH_MEMORY_FILE:path.join(dir, "mem", "coach.sqlite")}});
  let out = ""; child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 80 && !out.includes("BeyondRep on"); i++) await new Promise(r => setTimeout(r, 100));
    const base = `http://127.0.0.1:${port}`;
    const call = async (p, {method = "GET", body, headers = {}} = {}) => {
      const r = await fetch(base + p, {method, headers:{...(body ? {"content-type":"application/json"} : {}), ...headers}, body:body ? JSON.stringify(body) : undefined});
      let data = null; try { data = await r.json(); } catch {}
      return {status:r.status, data, cookie:(r.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).join("; ")};
    };
    assert.equal((await call("/api/account/ai-access", {method:"POST"})).status, 401, "signed out: no access");
    const reg = await call("/api/coach-memory/auth/register", {method:"POST", body:{email:"rob@example.com", password:"longpassword1"}});
    assert.equal(reg.status, 201); assert.ok(reg.cookie);
    const got = await call("/api/account/ai-access", {method:"POST", headers:{cookie:reg.cookie}});
    assert.equal(got.status, 200); assert.ok(isTesterToken(got.data.token));
    const aiStatus = pass => call("/api/ai", {method:"POST", body:{task:"chat"}, headers:{"x-rw-pass":pass, "x-rw-provider":"not-the-provider"}}).then(r => r.status);
    assert.equal(await aiStatus(got.data.token), 409, "the account's token is accepted for AI (reaches the provider check)");
    assert.equal((await call("/api/coach-memory/auth/apple", {method:"POST", body:{identityToken:"x.y.z"}})).status, 401, "a fake Apple token is refused");
    const del = await call("/api/account/delete", {method:"POST", body:{confirm:"DELETE"}, headers:{cookie:reg.cookie}});
    assert.equal(del.status, 200);
    assert.equal(await aiStatus(got.data.token), 401, "deleting the account stops its AI access");
  } finally { child.kill(); }
});
