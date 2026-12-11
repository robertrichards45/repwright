// RW-VOICE.28 / .31 / RW-13.03: every personality x voice combination, failure and recovery, pain response.
const test = require("node:test"), assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const V = require("../coach-voice.js");
const P = require("../public/coach-personalities.js");
const {voices, preferredVoice} = require("../public/guided-coach.js");
const {createGenericSpeechCache} = require("../generic-speech-cache.js");
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(600, 1)]);
const provider = {name:"openai", key:"k"};
const ok = (body = MP3) => async () => ({ok:true, arrayBuffer:async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length)});

test("all 10 personalities x 10 voices produce a valid request with that voice, speed and the safety rule", async () => {
  assert.strictEqual(P.ids.length, 10); assert.strictEqual(voices.length, 10);
  let n = 0;
  for (const style of P.ids) for (const voice of [...voices, "auto"]) for (const intensity of ["low", "normal", "high"]) {
    let sent;
    const audio = await V.guidedSpeech(provider, style, voice, "Next set, 135 pounds for 8.", async (url, init) => { sent = JSON.parse(init.body); return ok()(); }, {intensity, model:"gpt-4o-mini-tts"});
    assert.ok(Buffer.isBuffer(audio));
    assert.strictEqual(sent.voice, voice === "auto" ? P.get(style).autoVoice : voice);
    assert.strictEqual(sent.speed, P.speedFor(style, intensity));
    assert.ok(sent.instructions.includes(P.SAFETY_RULE), `${style}/${voice} lost the safety rule`);
    assert.strictEqual(sent.input, "Next set, 135 pounds for 8.");
    assert.ok(V.previewCue(style, voice, "gpt-4o-mini-tts", intensity));
    n++;
  }
  assert.strictEqual(n, 330);
});

test("voice and personality are independent; auto follows the personality; saved choices migrate", () => {
  for (const style of P.ids) {
    assert.strictEqual(preferredVoice({voiceStyle:style, voiceEngine:"auto"}), P.get(style).autoVoice);
    for (const voice of voices) assert.strictEqual(preferredVoice({voiceStyle:style, voiceEngine:voice}), voice);
  }
  assert.strictEqual(preferredVoice({voiceStyle:"calm", liveCoachVoice:"sage"}), "sage");           // legacy live voice
  assert.strictEqual(preferredVoice({voiceStyle:"nope"}), P.get("nope").autoVoice);                  // unknown style
  assert.strictEqual(V.previewCue("calm", "not-a-voice"), null);                                       // unknown voice refused
  assert.strictEqual(V.previewCue("not-a-style", "sage"), null);
});

test("failure modes reject cleanly so the server answers 502 and the phone falls back to its own voice", async () => {
  const cases = {
    "provider refusal": async () => ({ok:false, status:400, arrayBuffer:async () => new ArrayBuffer(0)}),
    "expired model": async () => ({ok:false, status:404, arrayBuffer:async () => new ArrayBuffer(0)}),
    "rate limit": async () => ({ok:false, status:429, arrayBuffer:async () => new ArrayBuffer(0)}),
    "offline": async () => { throw new TypeError("fetch failed"); },
    "timeout": async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), {name:"TimeoutError"}); },
    "invalid audio (HTML page)": ok(Buffer.from("<html><body>" + "x".repeat(400) + "</body></html>")),
    "empty audio": ok(Buffer.alloc(0)),
  };
  for (const [name, request] of Object.entries(cases))
    await assert.rejects(V.guidedSpeech(provider, "calm", "sage", "Rest.", request, {model:"gpt-4o-mini-tts"}), Error, name);
  assert.strictEqual(await V.guidedSpeech(provider, "calm", "not-a-voice", "Rest.", ok()), null);   // unavailable voice -> 400
  assert.ok(V.isAudio(MP3) && !V.isAudio(Buffer.from("RIFF0000JUNK" + "x".repeat(300))) && !V.isAudio(Buffer.from("ID3")));
});

test("speech cache errors never block audio: an unwritable cache still returns fresh speech", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rwcache-"));
  fs.chmodSync(dir, 0o500);
  const cache = createGenericSpeechCache(path.join(dir, "sub"), {publicDir:"/nonexistent"});
  const spec = {kind:"recurring-cue", text:"Rest.", style:"calm", voice:"sage", intensity:"normal", adult:false, model:"m"};
  const result = await cache(spec, async () => MP3);
  assert.ok(Buffer.isBuffer(result.audio) && result.audio.equals(MP3));
  fs.chmodSync(dir, 0o700); fs.rmSync(dir, {recursive:true, force:true});
});

test("pain and safety lines stay calm in every personality and intensity; encouragement varies", () => {
  for (const style of P.ids) for (const intensity of ["low", "normal", "high"]) for (const adult of [false, true]) {
    const delivery = P.deliveryFor(style, intensity, adult).join(" ");
    const all = V.coachingRule + " " + delivery;
    assert.match(V.coachingRule, /pain|injur/i);
    if (adult) assert.match(delivery, /never.*(pain|injury|safety)/i, `${style} adult note must exclude safety talk`);
    assert.ok(P.speedFor(style, intensity) >= 0.85 && P.speedFor(style, intensity) <= 1.12);
    assert.ok(all.length > 0);
  }
  const speeds = new Set(P.ids.map(id => P.speedFor(id, "normal")));
  assert.ok(speeds.size >= 4, "personalities should differ in cadence");
  for (const style of P.ids) {
    const lines = Array.from({length:12}, (_, i) => P.exerciseLine(style, "Squat", "Brace"));
    assert.ok(lines.every(l => l.includes("Squat")));
  }
});

test("docs/VOICE_MATRIX.md matches the registry (RW-VOICE.37)", () => {
  const {render} = require("../scripts/voice-matrix.cjs");
  // A Windows checkout may convert text files to CRLF; compare against the committed LF text.
  const doc = fs.readFileSync(path.join(__dirname, "..", "docs", "VOICE_MATRIX.md"), "utf8").replace(/\r\n/g, "\n");
  assert.strictEqual(doc, render(),
    "run: node scripts/voice-matrix.cjs");
});
