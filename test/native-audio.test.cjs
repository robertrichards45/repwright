// Owner report 2026-12-28: music still cutting out. Root cause: four parts of the app took turns setting the iPhone's
// one audio session (the wake mic, the native cue player, WebKit for the page's own sounds, the rest sound), and each
// switch reconfigured the audio hardware and looked like a route change that restarted the mic. Now, when the iPhone
// app says it owns audio (RW_NATIVE.audioOwner), the page plays nothing itself: native-audio.js hands every sound to
// the app. These tests pin that hand-off; the native side is pinned by the source checks at the end.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "public", "native-audio.js"), "utf8");

function page({ owner = true } = {}) {
  const posted = [];
  class Target { constructor() { this.l = {}; } addEventListener(t, f) { (this.l[t] ||= []).push(f); } removeEventListener() {}
    dispatchEvent(e) { (this.l[e.type] || []).forEach(f => f(e)); this["on" + e.type]?.(e); return true; } }
  const win = new Target();
  class Utterance extends Target { constructor(text) { super(); this.text = text; this.rate = 1; this.pitch = 1; this.volume = 1; } }
  class Media extends Target { constructor(src = "") { super(); this.src = src; this.currentSrc = src; this.tagName = "AUDIO"; this.controls = false; }
    play() { posted.push({ type: "pagePlay" }); return Promise.resolve(); } pause() { posted.push({ type: "pagePause" }); } }
  Object.assign(win, {
    RW_NATIVE: { platform: "ios", audioOwner: owner },
    ReactNativeWebView: { postMessage: m => posted.push(JSON.parse(m)) },
    speechSynthesis: { speak: () => posted.push({ type: "webkitSpeak" }), getVoices: () => [] },
    HTMLMediaElement: Media,
    OfflineAudioContext: class { decodeAudioData() { return Promise.resolve({ duration: 1.25 }); } },
  });
  const reply = (ok = true) => { const last = posted.at(-1); win.dispatchEvent({ type: "rw-native-audio", detail: { id: last.id, ok } }); };
  const ctx = { window: win, globalThis: win, Event: class { constructor(type) { this.type = type; } }, setTimeout, clearTimeout,
    performance: { now: () => Date.now() }, btoa: s => Buffer.from(s, "binary").toString("base64"),
    fetch: async () => ({ blob: async () => ({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) }), Uint8Array, ArrayBuffer, String, Number, Math, Map, Promise, Object };
  vm.runInNewContext(SRC, ctx);
  return { win, posted, reply, Utterance, Media };
}
const tick = () => new Promise(r => setTimeout(r, 5));

test("a clip stopped while it is still loading never starts, and a clip the app couldn't play is reported as unheard", async () => {
  const { win, posted, reply, Media } = page();
  const clip = new Media("blob:https://app/late");
  const playing = clip.play(); clip.pause(); await playing; await tick();
  assert.ok(!posted.some(m => m.type === "audioClip"), "no clip after its stop");
  const ctx = new win.RWNativeAudio.AudioContext();
  const source = ctx.createBufferSource(); source.buffer = await ctx.decodeAudioData(new Uint8Array([7]).buffer);
  let ended; source.onended = e => { ended = e; };
  source.start(); await tick(); reply(false); await tick();
  assert.equal(ended.rwFailed, true);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8"), /source\.onended=event=>finish\(valid\(\)&&event\?\.rwFailed!==true\);/,
    "the workout prompt treats a failed clip as not played");
});

test("without the app's audio owner the page is untouched", () => {
  const { win } = page({ owner: false });
  assert.equal(win.RWNativeAudio.active, false);
  win.speechSynthesis.speak({ text: "hi" });
});

test("timer tones from the Web Audio stand-in are played by the app, mixed (never lowering the music)", async () => {
  const { win, posted, reply } = page();
  const ctx = new win.RWNativeAudio.AudioContext();
  assert.equal(ctx.state, "running");
  const o = ctx.createOscillator(), g = ctx.createGain(), now = ctx.currentTime;
  o.frequency.value = 660; g.gain.setValueAtTime(0.2, now);
  o.connect(g); g.connect(ctx.destination);
  let ended = false; o.onended = () => { ended = true; };
  o.start(now); o.stop(now + 0.3);
  const msg = posted.at(-1);
  assert.equal(msg.type, "audioTone"); assert.equal(msg.frequency, 660); assert.ok(Math.abs(msg.volume - 0.2) < 1e-9);
  assert.ok(msg.seconds > 0.25 && msg.seconds < 0.35);
  reply(); await tick(); assert.equal(ended, true);
});

test("a decoded Coach clip plays through the app and lowers the music while it plays", async () => {
  const { win, posted, reply } = page();
  const ctx = new win.RWNativeAudio.AudioContext();
  const buffer = await ctx.decodeAudioData(new Uint8Array([9, 9, 9, 9]).buffer);
  assert.equal(buffer.duration, 1.25, "the length comes from an offline decoder (plays nothing)");
  const source = ctx.createBufferSource(); source.buffer = buffer; source.connect(ctx.destination);
  let ended = false; source.onended = () => { ended = true; };
  source.start(); await tick();
  const msg = posted.at(-1);
  assert.equal(msg.type, "audioClip"); assert.equal(msg.duck, true); assert.equal(msg.audio, Buffer.from([9, 9, 9, 9]).toString("base64"));
  reply(); await tick(); assert.equal(ended, true);
});

test("the phone voice (speechSynthesis) speaks through the app, with start and end events", async () => {
  const { win, posted, reply, Utterance } = page();
  const u = new Utterance("Rest is over. Next up, bench press."); u.rate = 1.1;
  const events = []; u.onstart = () => events.push("start"); u.addEventListener("end", () => events.push("end"));
  win.speechSynthesis.speak(u);
  assert.equal(win.speechSynthesis.speaking, true);
  const msg = posted.at(-1);
  assert.equal(msg.type, "audioSpeak"); assert.equal(msg.text, u.text); assert.equal(msg.rate, 1.1); assert.equal(msg.duck, true);
  assert.ok(!posted.some(m => m.type === "webkitSpeak"), "WebKit's own speech is never used");
  reply(); await tick();
  assert.deepEqual(events, ["start", "end"]); assert.equal(win.speechSynthesis.speaking, false);
  win.speechSynthesis.speak(new Utterance("one")); win.speechSynthesis.speak(new Utterance("two"));
  assert.equal(win.speechSynthesis.pending, true);
  win.speechSynthesis.cancel();
  assert.ok(posted.some(m => m.type === "audioStop")); assert.equal(win.speechSynthesis.speaking, false);
});

test("<audio> Coach clips go to the app; music files, visible players and live streams stay page players", async () => {
  const { win, posted, reply, Media } = page();
  const clip = new Media("blob:https://app/abc");
  let done = false; clip.addEventListener("ended", () => { done = true; });
  await clip.play(); await tick();
  assert.equal(posted.at(-1).type, "audioClip"); assert.equal(posted.at(-1).duck, true);
  assert.equal(clip.paused, false);
  reply(); await tick(); assert.equal(done, true); assert.equal(clip.paused, true);
  const tone = new Media("blob:https://app/tone"); tone.__rwNoDuck = true; await tone.play(); await tick();
  assert.equal(posted.at(-1).duck, false, "a timer tone never lowers the music"); reply();
  const music = new Media("blob:https://app/song"); music.__rwMusic = true; await music.play();
  assert.equal(posted.at(-1).type, "pagePlay", "the in-app music player isn't touched");
  const studio = new Media("blob:https://app/preview"); studio.controls = true; await studio.play();
  assert.equal(posted.at(-1).type, "pagePlay");
  const live = new Media(""); live.srcObject = {}; await live.play();
  assert.equal(posted.at(-1).type, "pagePlay", "Live Coach's stream isn't touched");
});

test("native side: one session that never changes category, and self-caused route changes don't restart the mic", () => {
  const swift = fs.readFileSync(path.join(__dirname, "..", "mobile", "modules", "beyondrep-music", "ios", "BeyondRepMusicModule.swift"), "utf8");
  assert.match(swift, /static let baseOptions: AVAudioSession\.CategoryOptions = \[\.mixWithOthers, \.allowBluetoothA2DP, \.defaultToSpeaker\]/);
  assert.match(swift, /setCategory\(\.playAndRecord, mode: \.default, options: options\)/);
  assert.doesNotMatch(swift, /setCategory\(\.playback/, "the category never switches to playback");
  assert.doesNotMatch(swift, /allowBluetoothHFP|\.allowBluetooth[,\]]/, "AirPods never drop to the call profile");
  assert.match(swift, /if reason == \.categoryChange \|\| reason == \.override \|\| reason == \.routeConfigurationChange \{ return \}/);
  const guided = fs.readFileSync(path.join(__dirname, "..", "mobile", "guided-native.ts"), "utf8");
  for (const fn of ["playGuidedCue", "playCoachSoundFile"]) {
    const body = guided.slice(guided.indexOf(`export async function ${fn}`));
    // The old player's mode switch goes through queueCueMode (#1279) or setAudioModeAsync; the app's session comes first.
    const oldPlayer = Math.min(...["setAudioModeAsync", "queueCueMode"].map(k => body.indexOf(k)).filter(i => i > -1));
    assert.ok(body.indexOf("if (nativeAudioAvailable)") > -1 && body.indexOf("if (nativeAudioAvailable)") < oldPlayer,
      `${fn} uses the app's one session before the old player`);
  }
  for (const cat of guided.matchAll(/iosCategory:[\s\S]*?\}/g)) assert.match(cat[0], /'playAndRecord'[\s\S]*'mixWithOthers'/);
  const app = fs.readFileSync(path.join(__dirname, "..", "mobile", "App.tsx"), "utf8");
  assert.match(app, /audioOwner: \$\{JSON\.stringify\(nativeAudioAvailable\)\}/);
  assert.match(app, /void audioPrepare\(\);/);
  const web = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(web, /function applyMusicSafeAudioSession\(\)\{\n[^\n]*\n[^\n]*\n  if\(window\.RWNativeAudio\?\.active\)return;/);
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  assert.ok(html.indexOf('src="native-audio.js"') > -1 && html.indexOf('src="native-audio.js" defer') > -1 && html.indexOf('src="native-audio.js"') < html.indexOf('src="db.js"') && html.indexOf('src="native-audio.js"') < html.indexOf('src="app.js"'));
});
