// RW-P53.05: per-feature kill switches for experimental features.
const test = require("node:test");
const assert = require("node:assert");
const {spawn} = require("node:child_process");
const path = require("node:path");
const {featureSwitches} = require("../feature-switches.js");

test("parses the switch list, ignores unknown names and maps API paths", () => {
  const s = featureSwitches({RW_DISABLED_FEATURES:" Live-Voice, cloud-voice,typo ,camera,live-voice"});
  assert.deepStrictEqual(s.disabled, ["camera", "cloud-voice", "live-voice"]);
  assert.deepStrictEqual(s.unknown, ["typo"]);
  assert.strictEqual(s.blocks("/api/live-coach", {}), "live-voice");
  assert.strictEqual(s.blocks("/api/guided-voice", {}), "cloud-voice");
  assert.strictEqual(s.blocks("/api/voice", {}), "cloud-voice");
  assert.strictEqual(s.blocks("/api/ai", {images:["x"]}), null, "photo-import is not switched off here");
  assert.match(s.message("live-voice"), /turned off right now.*manual logging/);
  const p = featureSwitches({RW_DISABLED_FEATURES:"photo-import"});
  assert.strictEqual(p.blocks("/api/ai", {images:["data"]}), "photo-import");
  assert.strictEqual(p.blocks("/api/ai", {prompt:"hi"}), null, "text questions still work");
  assert.deepStrictEqual(featureSwitches({}).disabled, []);
});

test("a running server refuses switched-off features before any provider call and lists them in health", async () => {
  // Disjoint test range, outside Fetch’s blocked ports and typical ephemeral ports.
  const port = 18000 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env:{...process.env, PORT:String(port), RW_DISABLED_FEATURES:"live-voice,cloud-voice", APP_PASSCODE:"pw", OPENAI_API_KEY:"sk-test-not-real",
      HTTPS_PROXY:"http://127.0.0.1:9", HTTP_PROXY:"http://127.0.0.1:9"}, stdio:"ignore"});
  try {
    const base = `http://127.0.0.1:${port}`;
    let health;
    for (let i = 0; i < 50 && !health; i++) { try { health = await (await fetch(base + "/api/health")).json(); } catch { await new Promise(r => setTimeout(r, 100)); } }
    assert.deepStrictEqual(health.disabled, ["cloud-voice", "live-voice"]);
    const post = (p, body) => fetch(base + p, {method:"POST", headers:{"content-type":"application/json", "x-rw-pass":"pw", "x-rw-provider":health.provider || "openai"}, body:JSON.stringify(body)});
    for (const [p, body, feature] of [["/api/live-coach", {sdp:"v=0\r\nm=audio 9 x\r\n"}, "live-voice"], ["/api/guided-voice", {text:"Go"}, "cloud-voice"], ["/api/voice", {text:"Hi"}, "cloud-voice"]]) {
      const r = await post(p, body);
      assert.strictEqual(r.status, 503, p);
      const j = await r.json();
      assert.strictEqual(j.reason, "disabled"); assert.strictEqual(j.feature, feature);
    }
  } finally { child.kill(); }
});
