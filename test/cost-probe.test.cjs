const test = require("node:test"), assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { runProbe, isProbe, LIVE_TRANSCRIBE } = require("../cost-probe");
const provider = {name:"openai", key:"sk-test", model:"gpt-6-luna"};
test("only the fixed models can be measured", async () => {
  assert.ok(isProbe({kind:"probe-live"})); assert.ok(!isProbe({kind:"voice"}));
  const never = () => { throw new Error("no call expected"); };
  for (const body of [{kind:"probe-file", model:"gpt-6.2-astra", audio:"AAAA"}, {kind:"probe-live", live:"x", model:"gpt-transcribe"}, {kind:"probe-speech", index:9}, {kind:"probe-x"}])
    await assert.rejects(runProbe(body, provider, never), {status:400});
});
test("a live probe changes only the named models in the normal Live Coach session", async () => {
  let session;
  const request = async (_url, init) => { session = JSON.parse(init.body.get("session")); return new Response("v=0\r\nm=audio 1 UDP 111\r\n"); };
  const out = await runProbe({kind:"probe-live", live:"gpt-realtime-2.1-mini", model:LIVE_TRANSCRIBE[1], sdp:"v=0\r\nm=audio 9 UDP 111\r\n", context:"x"}, provider, request);
  assert.match(out.sdp, /^v=0/); assert.equal(session.model, "gpt-realtime-2.1-mini"); assert.equal(session.audio.input.transcription.model, "gpt-transcribe");
  assert.equal(session.audio.input.turn_detection.type, "semantic_vad"); assert.ok(session.tools.length > 5);
});
test("the app passcode can't start a paid probe", async () => {
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {env:{...process.env, PORT:"20711", APP_PASSCODE:"pw", OPENAI_API_KEY:"sk-test-not-real", AI_PROVIDER:"openai"}, stdio:["ignore", "pipe", "ignore"]});
  let out = ""; child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 80 && !out.includes("BeyondRep on"); i++) await new Promise(r => setTimeout(r, 100));
    const r = await fetch("http://127.0.0.1:20711/api/model-check", {method:"POST", headers:{"content-type":"application/json", "x-rw-pass":"pw", "x-rw-provider":"openai"}, body:JSON.stringify({kind:"probe-speech", index:0})});
    assert.equal(r.status, 403);
  } finally { child.kill(); }
});
