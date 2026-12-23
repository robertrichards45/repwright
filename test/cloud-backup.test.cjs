const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process");
const { createCloudBackupStore } = require("../cloud-backup-store");
const { add } = require("../public/backup-integrity");
const session = i => ({id:"w" + i, start:1766000000000 + i, exercises:[]});
const backup = n => add({app:"Repwright", version:1, exported:"2026-12-22T00:00:00.000Z", programs:[], sessions:Array.from({length:n}, (_, i) => session(i))});
const make = (options = {}) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-cloud-")); fs.chmodSync(dir, 0o700); return createCloudBackupStore(path.join(dir, "c.sqlite"), options); };

test("copies are separate per account, readable back exactly, and purge removes only that account", async () => {
  const s = make(), b = await backup(3);
  const a = await s.save("acct:one_1", b, {device:"iPhone<script>"}); await s.save("acct:two_2", await backup(1));
  assert.equal(a.saved.device, "iPhonescript"); assert.equal(a.saved.sessions, 3);
  assert.deepEqual(JSON.parse(await s.read("acct:one_1", a.saved.id)), b);
  assert.equal(await s.read("acct:two_2", a.saved.id), null, "another account can't read it by id");
  assert.equal(s.purgeOwner("acct:one_1"), true); assert.equal(s.list("acct:one_1").length, 0); assert.equal(s.list("acct:two_2").length, 1);
  assert.throws(() => s.list("device:x")); s.close();
});
test("a nearly empty phone never pushes out the fullest history", async () => {
  const s = make(), full = (await s.save("acct:one_1", await backup(120))).saved;
  for (let i = 0; i < 9; i++) await s.save("acct:one_1", await backup(1));
  const rows = s.list("acct:one_1");
  assert.equal(rows.length, 6); assert.ok(rows.some(r => r.id === full.id)); s.close();
});
test("damaged, unsigned, oversized-disk and signed-out uploads save nothing", async () => {
  let room = Infinity; const s = make({free:() => room}), good = await backup(2);
  assert.equal((await s.save("acct:one_1", {...good, sessions:[session(9)]})).status, 400);
  const {integrity, ...plain} = good; assert.equal((await s.save("acct:one_1", plain)).status, 400);
  assert.equal((await s.save("acct:one_1", good, {stillAllowed:() => false})).status, 401);
  room = 1000; assert.equal((await s.save("acct:one_1", good)).status, 507);
  assert.equal(s.list("acct:one_1").length, 0); s.close();
});
test("over HTTP: sign-in, account scope, isolation and account deletion", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-cloudhttp-")), port = 20300 + Math.floor(Math.random() * 300);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {stdio:["ignore", "pipe", "ignore"],
    env:{...process.env, PORT:String(port), RW_COACH_MEMORY_FILE:path.join(dir, "acct", "coach.sqlite"), RW_DIAGNOSTICS_DIR:path.join(dir, "diag")}});
  let out = ""; child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 80 && !out.includes("BeyondRep on"); i++) await new Promise(r => setTimeout(r, 100));
    const base = `http://127.0.0.1:${port}`;
    const call = async (p, {method = "GET", body, cookie, scope, headers} = {}) => { const r = await fetch(base + p, {method, headers:{...(cookie ? {cookie} : {}), ...(scope ? {"x-rw-memory-scope":scope} : {}), ...(body ? {"content-type":"application/json"} : {}), ...headers}, ...(body ? {body:JSON.stringify(body)} : {})}); return {status:r.status, data:await r.json(), cookie:r.headers.get("set-cookie")?.split(";")[0]}; };
    const join = async email => { const r = await call("/api/coach-memory/auth/register", {method:"POST", body:{email, password:"correct-horse-9"}}); return {cookie:r.cookie, scope:`acct:${r.data.account.id}`}; };
    assert.deepEqual((await call("/api/cloud-backup")).data, {enabled:true, signedIn:false});
    const b = await backup(4);
    assert.equal((await call("/api/cloud-backup", {method:"POST", body:{backup:b}})).status, 401);
    const one = await join("one@example.com"), two = await join("two@example.com");
    assert.equal((await call("/api/cloud-backup", {method:"POST", body:{backup:b}, cookie:one.cookie})).status, 409, "scope is required to write");
    assert.equal((await call("/api/cloud-backup", {method:"POST", body:{backup:b}, cookie:one.cookie, scope:two.scope})).status, 409);
    assert.equal((await call("/api/cloud-backup", {method:"POST", body:{backup:b}, ...one, headers:{"sec-fetch-site":"cross-site"}})).status, 403);
    const saved = await call("/api/cloud-backup", {method:"POST", body:{backup:b, owner:two.scope}, ...one});
    assert.equal(saved.status, 201);
    assert.equal((await call("/api/cloud-backup", two)).data.backups.length, 0);
    assert.equal((await call(`/api/cloud-backup/${saved.data.saved.id}`, two)).status, 404);
    assert.deepEqual((await call(`/api/cloud-backup/${saved.data.saved.id}`, one)).data, b);
    assert.equal((await call("/api/account/delete", {method:"POST", body:{confirm:"DELETE"}, ...one})).data.deleted, true);
    assert.equal((await call(`/api/cloud-backup/${saved.data.saved.id}`, one)).status, 401);
    const db = new (require("node:sqlite").DatabaseSync)(path.join(dir, "acct", "cloud-backups.sqlite"));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM backups").get().n, 0); db.close();
  } finally { child.kill(); }
});
