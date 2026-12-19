// RW-VOICE.17: the server caches audio only for the fixed recurring Coach lines, never for personal text.
const test = require("node:test"), assert = require("node:assert/strict"), http = require("node:http");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

// Caching is model-independent; this fixture mocks the legacy MP3 voice, kept with RW_LEGACY_TTS=1 until its shutdown
// on Jan 6, 2027 (model-lifecycle.js). After that the server uses the Realtime voice, which this fixture can't mock yet.
const LEGACY_VOICE_GONE = Date.now() >= Date.parse("2027-01-06T00:00:00Z");
test("recurring lines are generated once per voice; other text is generated every time", {skip:LEGACY_VOICE_GONE && "needs a Realtime voice fixture (legacy voice retired)"}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-cue-"));
  fs.chmodSync(dir, 0o700);
  Object.assign(process.env, {PORT:"0", OPENAI_API_KEY:"fixture", APP_PASSCODE:"pw", RW_GENERIC_AUDIO_CACHE_DIR:dir, RW_LEGACY_TTS:"1"});
  const calls = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (String(url).includes("api.openai.com/v1/audio/speech")) {
      calls.push(JSON.parse(init.body).input);
      return new Response(Buffer.from("ID3" + "x".repeat(64)), {status:200, headers:{"content-type":"audio/mpeg"}});
    }
    return realFetch(url, init);
  };
  const origListen = http.Server.prototype.listen;
  let server;
  http.Server.prototype.listen = function(...args) { server = this; return origListen.call(this, 0, "127.0.0.1", ...args.filter(a => typeof a === "function")); };
  t.after(() => { global.fetch = realFetch; http.Server.prototype.listen = origListen; server?.close(); fs.rmSync(dir, {recursive:true, force:true}); });
  delete require.cache[require.resolve("../server.js")];
  require("../server.js");
  await new Promise(r => setTimeout(r, 200));
  const port = server.address().port;
  const say = (text,cacheOnly=false,settings={}) => new Promise((resolve, reject) => {
    const body = JSON.stringify({text, style:"motivational", voice:"auto", intensity:"normal", adult:false,cacheOnly,...settings});
    const req = http.request({host:"127.0.0.1", port, path:"/api/guided-voice", method:"POST",
      headers:{"content-type":"application/json", "x-rw-provider":"openai", "x-rw-pass":"pw", "content-length":Buffer.byteLength(body)}},
      res => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
    req.on("error", reject); req.end(body);
  });
  const recurring = require("../public/guided-coach").recurringCues[0];
  assert.equal(await say(recurring,true),404);
  assert.equal(await say("Next up, Barbell bench press, set 2. Load 135 pounds.",true),404);
  assert.equal(calls.length,0,"cold and personalized lookups never generate");
  assert.equal(await say(recurring), 200);
  assert.equal(await say(recurring,true),200);
  const resolved=require("../coach-voice").voiceFor("motivational","auto");
  const other=require("../public/guided-coach").voices.find(v=>v!==resolved);
  assert.equal(await say(recurring,true,{voice:resolved,intensity:""}),200);
  assert.equal(await say(recurring,false,{voice:resolved,intensity:"unknown-intensity"}),200);
  assert.equal(await say(recurring,false,{voice:"invalid-voice"}),400);
  assert.equal(await say(recurring,true,{voice:"invalid-voice"}),404);
  assert.equal(await say(" ".repeat(500)+recurring,true),404);
  assert.equal(await say(recurring), 200);
  assert.equal(calls.filter(c => c === recurring).length,1,"auto, explicit voice and equivalent intensity are the same render");
  assert.equal(await say(recurring,true,{voice:other}),404);
  assert.equal(await say(recurring,false,{voice:other}),200);
  assert.equal(await say(recurring,true,{intensity:"high"}),404);
  assert.equal(await say(recurring,false,{intensity:"high"}),200);
  assert.equal(await say(recurring,true,{adult:true}),404);
  assert.equal(await say(recurring,false,{adult:true}),200);
  assert.equal(await say(recurring,true,{style:"calm",voice:resolved}),404);
  assert.equal(await say(recurring,false,{style:"calm",voice:resolved}),200);
  assert.equal(await say("Next up, Barbell bench press, set 2. Load 135 pounds."), 200);
  assert.equal(await say("Next up, Barbell bench press, set 2. Load 135 pounds."), 200);
  assert.equal(calls.filter(c => c === recurring).length, 5, "distinct voice, intensity, adult policy and delivery get their own clips");
  assert.equal(calls.filter(c => c.startsWith("Next up")).length, 2, "personal lines are never cached");
  assert.equal(fs.readdirSync(dir).filter(f => f.endsWith(".audio")).length, 5, "only the recurring clips are stored");
});
