const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
test("a forgotten password is reset with the recovery code, once, and signs other devices out", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-recover-")), port = 21300 + Math.floor(Math.random() * 300), file = path.join(dir, "acct", "coach.sqlite");
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {stdio:["ignore", "pipe", "ignore"], env:{...process.env, PORT:String(port), RW_COACH_MEMORY_FILE:file, RW_DIAGNOSTICS_DIR:path.join(dir, "diag")}});
  let out = ""; child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 80 && !out.includes("BeyondRep on"); i++) await new Promise(r => setTimeout(r, 100));
    const call = async (p, body, cookie) => { const r = await fetch(`http://127.0.0.1:${port}/api/coach-memory/${p}`, {method:body ? "POST" : "GET", headers:{...(cookie ? {cookie} : {}), ...(body ? {"content-type":"application/json"} : {})}, ...(body ? {body:JSON.stringify(body)} : {})}); return {status:r.status, data:await r.json(), cookie:r.headers.get("set-cookie")?.split(";")[0]}; };
    const email = "forgot@example.com", made = await call("auth/register", {email, password:"first-pass-1"}), code = made.data.recoveryCode;
    assert.match(code, /^[2-9A-Z]{5}(-[2-9A-Z]{4}){3}$/);
    assert.equal((await call("auth/reset", {email, code, password:"short"})).status, 400);
    assert.equal((await call("auth/reset", {email, code:"AAAAA-AAAA-AAAA-AAAA", password:"second-pass-2"})).status, 401);
    const other = await call("auth/reset", {email:"nobody@example.com", code, password:"second-pass-2"});
    assert.equal(other.status, 401); assert.equal(other.data.error, "That email and recovery code don't match.", "doesn't reveal which emails have accounts");
    const reset = await call("auth/reset", {email:" Forgot@Example.com ", code:code.toLowerCase().replaceAll("-", " "), password:"second-pass-2"});
    assert.equal(reset.status, 200); assert.notEqual(reset.data.recoveryCode, code); assert.equal(reset.data.account.id, made.data.account.id);
    assert.equal((await call("session", null, made.cookie)).data.signedIn, false, "the old session ended");
    assert.equal((await call("session", null, reset.cookie)).data.signedIn, true);
    assert.equal((await call("auth/login", {email, password:"first-pass-1"})).status, 401);
    assert.equal((await call("auth/login", {email, password:"second-pass-2"})).status, 200);
    assert.equal((await call("auth/reset", {email, code, password:"third-pass-3"})).status, 401, "a used code is dead");
    assert.equal((await call("auth/recovery-code", {password:"second-pass-2"})).status, 401, "needs a signed-in session");
    assert.equal((await call("auth/recovery-code", {password:"wrong-pass-9"}, reset.cookie)).status, 401, "needs the password again");
    const fresh = await call("auth/recovery-code", {password:"second-pass-2"}, reset.cookie);
    assert.equal(fresh.status, 200); assert.equal((await call("auth/reset", {email, code:reset.data.recoveryCode, password:"third-pass-3"})).status, 401, "a new code ends the old one");
    const db = new DatabaseSync(file, {readOnly:true}), stored = JSON.stringify(db.prepare("SELECT * FROM recovery_codes").all()); db.close();
    assert.ok(!stored.includes(fresh.data.recoveryCode) && !stored.includes(fresh.data.recoveryCode.replaceAll("-", "")), "only a hash is stored");
    for (let i = 0; i < 8; i++) await call("auth/reset", {email, code:"BBBBB-BBBB-BBBB-BBBB", password:"third-pass-3"});
    assert.equal((await call("auth/reset", {email, code:fresh.data.recoveryCode, password:"third-pass-3"})).status, 429);
    assert.equal((await call("auth/login", {email, password:"second-pass-2"})).status, 200, "someone guessing codes can't lock the owner out of signing in");
  } finally { child.kill(); }
});
