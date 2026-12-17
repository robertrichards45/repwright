// Owner-approved test credential: only its SHA-256 is configured; it opens the AI routes like the app passcode,
// short or wrong values are refused, and it has its own daily cap. The app passcode keeps working.
const test = require("node:test");
const assert = require("node:assert");
const {spawn} = require("node:child_process");
const {createHash} = require("node:crypto");
const path = require("node:path");

test("a hashed test credential unlocks the AI routes within its own cap; the app passcode is unchanged", async () => {
  const port = 18600 + Math.floor(Math.random() * 300);
  const credential = "t".repeat(20) + "est-credential-for-unit-tests-only";
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env:{...process.env, PORT:String(port), APP_PASSCODE:"pw", OPENAI_API_KEY:"sk-test-not-real", RW_DISABLED_FEATURES:"live-voice,cloud-voice",
      TEST_PASSCODE_SHA256:createHash("sha256").update(credential).digest("hex"), TEST_AI_DAILY_REQUESTS:"2",
      HTTPS_PROXY:"http://127.0.0.1:9", HTTP_PROXY:"http://127.0.0.1:9"}, stdio:"ignore"});
  try {
    const base = `http://127.0.0.1:${port}`;
    let health;
    for (let i = 0; i < 50 && !health; i++) { try { health = await (await fetch(base + "/api/health")).json(); } catch { await new Promise(r => setTimeout(r, 100)); } }
    assert.ok(health, "server started");
    assert.ok(!JSON.stringify(health).includes(createHash("sha256").update(credential).digest("hex")), "health never shows the hash");
    // A switched-off feature answers 503 only after the passcode check, so it shows whether the credential was accepted.
    const call = pass => fetch(base + "/api/voice", {method:"POST", headers:{"content-type":"application/json", "x-rw-pass":pass, "x-rw-provider":"openai"}, body:JSON.stringify({text:"Hi"})});
    assert.strictEqual((await call("wrong")).status, 401);
    assert.strictEqual((await call(credential.slice(0, 20))).status, 401, "a short prefix is refused");
    assert.strictEqual((await call(credential + "x")).status, 401);
    assert.strictEqual((await call("pw")).status, 503, "the app passcode still works");
    assert.strictEqual((await call(credential)).status, 503, "the test credential is accepted");
    assert.strictEqual((await call(credential)).status, 503);
    assert.strictEqual((await call(credential)).status, 429, "its own daily cap");
    assert.strictEqual((await call("pw")).status, 503, "the cap never affects the app passcode");
  } finally { child.kill(); }
});
