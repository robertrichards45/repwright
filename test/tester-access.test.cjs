// External TestFlight safeguard (owner decision: Option A, invite codes). Every installed app used to send one shared
// built-in key: anyone who extracted it could spend the owner's AI allowance, nobody could be cut off alone, and all
// testers shared one allowance. These tests pin the replacement: one-time invite codes swapped for a private token per
// tester, owner-only management, per-tester AI allowance, revocation, and retiring the shared key.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createTesterAccess, normalizeCode, isTesterToken } = require("../tester-access");
const { budgetActorId } = require("../ai-budget-store");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "br-testers-"));

test("codes are single use, expire, and only hashes are stored", () => {
  let clock = 1_800_000_000_000;
  const dir = tmp(), access = createTesterAccess(dir, {now:() => clock});
  assert.equal(access.enabled, true);
  assert.equal(access.createInvite("  ").ok, false, "a name is required");
  const made = access.createInvite("Paige <script>");
  assert.match(made.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(made.invite.label, "Paige script");
  const saved = fs.readFileSync(path.join(dir, "tester-access.json"), "utf8");
  assert.ok(!saved.includes(made.code) && !saved.includes(made.code.replace(/-/g, "")), "the code itself is never stored");
  // Windows exposes ACL-backed files with a synthetic 0666 mode; the private
  // mode assertion is meaningful on POSIX, where chmod is the access control.
  if (process.platform !== "win32")
    assert.equal((fs.statSync(path.join(dir, "tester-access.json")).mode & 0o777), 0o600);

  // Typed in lower case with spaces still works, once.
  const got = access.redeem(made.code.toLowerCase().replace(/-/g, " "));
  assert.equal(got.ok, true); assert.ok(isTesterToken(got.token));
  assert.ok(!fs.readFileSync(path.join(dir, "tester-access.json"), "utf8").includes(got.token), "the token is never stored");
  assert.equal(access.redeem(made.code).ok, false, "a used code doesn't work again");
  assert.deepEqual(access.testerFor(got.token), {id:got.tester.id, label:"Paige script"});

  const late = access.createInvite("Sam");
  clock += 15 * 864e5;
  assert.equal(access.redeem(late.code).ok, false, "codes expire after 14 days");
  assert.equal(access.list().invites.find(i => i.id === late.invite.id).status, "expired");

  const cancelled = access.createInvite("Lee");
  assert.equal(access.cancelInvite(cancelled.invite.id), true);
  assert.equal(access.redeem(cancelled.code).ok, false, "a cancelled code doesn't work");
  assert.equal(access.redeem("not-a-code").ok, false);
  assert.equal(normalizeCode("ABCD-EFGH-JKL1"), "", "1 isn't in the alphabet");
});

test("revoking one tester leaves the others working; the owner view holds no secrets", () => {
  const access = createTesterAccess(tmp());
  const a = access.redeem(access.createInvite("A").code), b = access.redeem(access.createInvite("B").code);
  assert.equal(access.revokeTester(a.tester.id), true);
  assert.equal(access.testerFor(a.token), null, "revoked token stops working");
  assert.ok(access.testerFor(b.token), "the other tester is unaffected");
  assert.equal(access.revokeTester(a.tester.id), false);
  const view = JSON.stringify(access.list());
  for (const secret of [a.token, b.token]) assert.ok(!view.includes(secret));
  assert.ok(!/"hash"/.test(view));
  assert.deepEqual(access.list().testers.map(t => [t.label, t.revoked]), [["B", false], ["A", true]]);
});

test("state survives a restart, including the retired shared key", () => {
  const dir = tmp(), first = createTesterAccess(dir);
  const t = first.redeem(first.createInvite("Kept").code);
  first.setSharedKeyRetired(true);
  const second = createTesterAccess(dir);
  assert.equal(second.sharedKeyRetired, true);
  assert.equal(second.testerFor(t.token).label, "Kept");
});

test("never stores under public/ and is off without a private folder", () => {
  const pub = path.join(__dirname, "..", "public");
  assert.equal(createTesterAccess(path.join(pub, "x"), {publicDir:pub}).enabled, false);
  assert.equal(createTesterAccess("", {}).enabled, false);
  assert.equal(createTesterAccess("relative/dir", {}).enabled, false);
  assert.equal(createTesterAccess("", {}).testerFor("rwt_" + "a".repeat(43)), null);
});

test("each tester spends their own AI allowance", () => {
  const one = budgetActorId({testerId:"aaaaaaaaaaaaaaaaaa", passHeader:"rwt_x", ip:"1.1.1.1"});
  const two = budgetActorId({testerId:"bbbbbbbbbbbbbbbbbb", passHeader:"rwt_y", ip:"1.1.1.1"});
  const sharedA = budgetActorId({passHeader:"shared", sharedKey:true, ip:"1.1.1.1"});
  assert.notEqual(one, two);
  assert.notEqual(one, sharedA);
  assert.equal(one, budgetActorId({testerId:"aaaaaaaaaaaaaaaaaa", passHeader:"rwt_other", ip:"9.9.9.9"}), "same tester, any network");
});

test("over HTTP: owner makes codes, testers redeem, revoke and retiring the shared key", async () => {
  const dir = tmp(), port = 20700 + Math.floor(Math.random() * 250);
  const OWNER = "o".repeat(40), SHARED = "s".repeat(40);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {stdio:["ignore", "pipe", "ignore"],
    env:{...process.env, PORT:String(port), RW_DIAGNOSTICS_DIR:dir, RW_OWNER_KEY:OWNER, APP_PASSCODE:"p".repeat(20),
      APP_BUILD_KEY_REPOSITORY:"owner/repo", APP_BUILD_KEY:SHARED, OPENAI_API_KEY:"sk-test-not-a-real-key", RW_TESTER_DIR:""}});
  let out = ""; child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 80 && !out.includes("BeyondRep on"); i++) await new Promise(r => setTimeout(r, 100));
    const base = `http://127.0.0.1:${port}`;
    const call = async (p, {method = "GET", body, headers = {}} = {}) => {
      const r = await fetch(base + p, {method, headers:{...(body ? {"content-type":"application/json"} : {}), ...headers}, body:body ? JSON.stringify(body) : undefined});
      let data = null; try { data = await r.json(); } catch {}
      return {status:r.status, data};
    };
    const owner = {"x-owner-key":OWNER};
    // An authorized AI call reaches the provider check (409 for a mismatched provider) instead of 401.
    const aiStatus = pass => call("/api/ai", {method:"POST", body:{task:"chat"}, headers:{"x-rw-pass":pass, "x-rw-provider":"not-the-provider"}}).then(r => r.status);

    const health = (await call("/api/health")).data;
    assert.deepEqual(health.testerInvites, {enabled:true, sharedKeyRetired:false});
    assert.equal((await call("/api/owner/testers")).status, 401, "owner key required");
    assert.equal((await call("/api/owner/testers/invite", {method:"POST", body:{label:"Paige"}})).status, 401);
    const made = await call("/api/owner/testers/invite", {method:"POST", body:{label:"Paige"}, headers:owner});
    assert.equal(made.status, 200); assert.match(made.data.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    assert.equal((await call("/api/tester/redeem", {method:"POST", body:{code:"AAAA-BBBB-CCCC"}})).status, 400, "wrong code");
    const redeemed = await call("/api/tester/redeem", {method:"POST", body:{code:made.data.code}});
    assert.equal(redeemed.status, 200); assert.equal(redeemed.data.tester.label, "Paige");
    const token = redeemed.data.token;
    assert.equal((await call("/api/tester/redeem", {method:"POST", body:{code:made.data.code}})).status, 400, "used once");
    assert.equal((await call("/api/tester/status", {headers:{"x-rw-pass":token}})).status, 200);

    assert.equal(await aiStatus(token), 409, "a tester token is accepted for AI");
    assert.equal(await aiStatus(SHARED), 409, "the shared key still works until retired");
    assert.equal(await aiStatus("rwt_" + "z".repeat(43)), 401, "an unknown token is refused");

    const listed = await call("/api/owner/testers", {headers:owner});
    assert.equal(listed.data.testers.length, 1); assert.equal(listed.data.sharedKeyConfigured, true);
    assert.ok(!JSON.stringify(listed.data).includes(token));

    // Retire the shared key: it stops working and new builds aren't given it; testers keep working.
    assert.equal((await call("/api/owner/testers/shared-key", {method:"POST", body:{retired:"yes"}, headers:owner})).status, 400);
    assert.equal((await call("/api/owner/testers/shared-key", {method:"POST", body:{retired:true}, headers:owner})).data.sharedKeyRetired, true);
    assert.equal(await aiStatus(SHARED), 401, "retired shared key is refused");
    const refused = await call("/api/ai", {method:"POST", body:{task:"chat"}, headers:{"x-rw-pass":SHARED, "x-rw-provider":"x"}});
    assert.match(refused.data.error, /invite code/);
    assert.equal(await aiStatus(token), 409, "testers are unaffected");
    assert.equal((await call("/api/health")).data.testerInvites.sharedKeyRetired, true);

    // Revoke the tester.
    assert.equal((await call("/api/owner/testers/revoke", {method:"POST", body:{id:listed.data.testers[0].id}, headers:owner})).status, 200);
    assert.equal(await aiStatus(token), 401, "a revoked tester is refused");
    assert.equal((await call("/api/tester/status", {headers:{"x-rw-pass":token}})).status, 401);

    // Guessing is rate limited per address.
    const tries = [];
    for (let i = 0; i < 6; i++) tries.push((await call("/api/tester/redeem", {method:"POST", body:{code:"AAAA-BBBB-CCCC"}})).status);
    assert.ok(tries.includes(429), `guessing gets slowed down: ${tries}`);
  } finally { child.kill(); }
});
