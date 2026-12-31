// Regression tests for the remaining Dec 30 TestFlight diagnostic findings:
// 1. Guided voice delivery: transient realtimeSpeech disconnect / ElevenLabs 502 / legacy TTS 502 retries once
// 2. Guided voice cache miss: cacheOnly 404 returns null before recording voice diagnostics
// 3. Startup watchdog: hidden/backgrounded boot defers "slow" failure panel until foreground, and slow launches that reach app-ready record startup.slow (not startup.failed)
// 4. Startup speed: load() parallelizes independent IndexedDB reads via Promise.all
// 5. Suspected app freezes: freeze watchdog resets baseline on visibilitychange/pageshow/focus so iOS background sleep never triggers a false app.freeze
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
const { guidedSpeech } = require("../coach-voice");

test("guidedSpeech retries once on transient Realtime WebSocket early close and returns valid WAV", async () => {
  let attempts = 0;
  const connect = () => {
    attempts++;
    const listeners = new Map();
    const emit = (type, ev = {}) => (listeners.get(type) || []).forEach(fn => fn(ev));
    const socket = {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      send(raw) {
        const msg = JSON.parse(raw);
        if (attempts === 1) {
          // Simulate transient network drop right after open/session.update
          setImmediate(() => emit("close"));
          return;
        }
        if (msg.type === "session.update") {
          setImmediate(() => emit("message", { data: JSON.stringify({ type: "session.updated" }) }));
        } else if (msg.type === "response.create") {
          setImmediate(() => {
            emit("message", { data: JSON.stringify({ type: "response.created", response: { id: "r1" } }) });
            emit("message", { data: JSON.stringify({ type: "response.output_audio.delta", response_id: "r1", delta: Buffer.alloc(64, 1).toString("base64") }) });
            emit("message", { data: JSON.stringify({ type: "response.done", response: { id: "r1", status: "completed" } }) });
          });
        }
      },
      close() {},
    };
    setImmediate(() => emit("open"));
    return socket;
  };
  const audio = await guidedSpeech({ key: "fixture" }, "motivational", "marin", "Rest is over. Next set.", fetch, {
    connect,
    retryDelayMs: 0,
  });
  assert.equal(attempts, 2, "must retry once on transient realtime speech disconnect");
  assert.equal(audio.subarray(0, 4).toString("latin1"), "RIFF");
});

test("guidedSpeech retries once on transient ElevenLabs 502 and legacy TTS 503, without retrying 400", async () => {
  const mp3 = Buffer.from("ID3" + "x".repeat(32));

  // ElevenLabs transient 502 -> 200
  let elevenCalls = 0;
  const elevenProvider = {
    name: "elevenlabs",
    key: "fixture",
    model: "eleven_v4",
    outputFormat: "mp3_44100_128",
    voiceIds: { motivational: "voice_abc123" },
    defaultVoice: "voice_abc123",
    baseUrl: "https://api.elevenlabs.io/v1/text-to-speech",
  };
  const elevenAudio = await guidedSpeech(elevenProvider, "motivational", "auto", "Nice set.", async () => {
    elevenCalls++;
    if (elevenCalls === 1) return { ok: false, status: 502 };
    return { ok: true, status: 200, arrayBuffer: async () => mp3 };
  }, { retryDelayMs: 0 });
  assert.equal(elevenCalls, 2);
  assert.equal(elevenAudio.subarray(0, 3).toString("latin1"), "ID3");

  // Legacy TTS transient 503 -> 200
  let legacyCalls = 0;
  const legacyAudio = await guidedSpeech({ key: "fixture" }, "calm", "sage", "Breathe steady.", async () => {
    legacyCalls++;
    if (legacyCalls === 1) return { ok: false, status: 503 };
    return { ok: true, status: 200, arrayBuffer: async () => mp3 };
  }, { model: "gpt-4o-mini-tts", retryDelayMs: 0 });
  assert.equal(legacyCalls, 2);
  assert.equal(legacyAudio.subarray(0, 3).toString("latin1"), "ID3");

  // Non-transient 400 does NOT retry
  let badCalls = 0;
  await assert.rejects(
    guidedSpeech(elevenProvider, "motivational", "auto", "Nice set.", async () => {
      badCalls++;
      return { ok: false, status: 400 };
    }, { retryDelayMs: 0 })
  );
  assert.equal(badCalls, 1, "must not retry 400");
});

test("boot-guard defers slow startup panel while document is hidden instead of recording startup-failure", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/boot-guard.js"), "utf8");
  const listeners = new Map();
  const timers = [];
  const doc = {
    hidden: true,
    body: { append() {}, appendChild() {} },
    createElement() { return { style: {}, setAttribute() {}, append() {}, addEventListener() {}, querySelector() { return null; }, remove() {} }; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  const win = {
    location: { href: "https://beyondrep.app/", origin: "https://beyondrep.app", reload() {} },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
    },
  };
  const store = new Map();
  runInNewContext(src, {
    window: win,
    document: doc,
    location: win.location,
    navigator: { onLine: true },
    performance: { now: () => 16000, getEntriesByType: () => [] },
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    requestAnimationFrame: () => 1,
    setTimeout: (cb, ms) => { timers.push({ cb, ms }); return timers.length; },
    clearTimeout: () => {},
    Event: class { constructor(type) { this.type = type; } },
    URL,
  });
  // Fire the 15s watchdog while the app is backgrounded/hidden
  const watchdog = timers.find(t => t.ms >= 10000);
  assert.ok(watchdog, "boot-guard must schedule startup watchdog");
  watchdog.cb();
  const events = win.__brLaunch.current().events;
  assert.equal(
    events.some(e => e.e === "startup-failure"),
    false,
    "backgrounded/hidden launch must not record startup-failure when watchdog fires"
  );
});

test("app.js handles slow-but-ready launches as startup.slow, parallelizes load(), guards app.freeze against background sleep, and skips cacheOnly 404 voice diagnostics", () => {
  const appSrc = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const guidedSrc = fs.readFileSync(path.join(__dirname, "../public/guided-session.js"), "utf8");

  // 1. reportLaunchProblems: slow launch that finished (ready present) must not record startup.failed
  const rlpStart = appSrc.indexOf("function reportLaunchProblems()");
  const rlpEnd = appSrc.indexOf("function launchTimingsHtml()");
  assert.ok(rlpStart > 0 && rlpEnd > rlpStart);
  const rlpBody = appSrc.slice(rlpStart, rlpEnd);
  assert.match(rlpBody, /fail\.reason\s*!==\s*"slow"|!ready/, "slow launch that reached app-ready must report startup.slow, not startup.failed");

  // 2. load(): parallelizes independent IndexedDB reads via Promise.all
  const loadStart = appSrc.indexOf("async function load()");
  const loadEnd = appSrc.indexOf("async function setExerciseName");
  assert.ok(loadStart > 0 && loadEnd > loadStart);
  const loadBody = appSrc.slice(loadStart, loadEnd);
  assert.match(loadBody, /Promise\.all\(\[/, "load() must parallelize independent IndexedDB reads");

  // 3. diagStart(): freeze watchdog resets baseline on visibilitychange / pageshow / focus
  const dsStart = appSrc.indexOf("async function diagStart()");
  const dsEnd = appSrc.indexOf("let diagCoachTurn = null;");
  assert.ok(dsStart > 0 && dsEnd > dsStart);
  const dsBody = appSrc.slice(dsStart, dsEnd);
  assert.match(dsBody, /resetFreezeClock|last\s*=\s*performance\.now\(\)/, "freeze watchdog must reset baseline on visibility/foreground resume");
  assert.match(dsBody, /pageshow/, "freeze watchdog must reset baseline on pageshow");

  // 4. guided-session.js fetchVoice: returns null on cacheOnly 404 before RWRecordVoiceDiagnostics
  const fvStart = guidedSrc.indexOf("async function fetchVoice(");
  const fvEnd = guidedSrc.indexOf("async function say(");
  assert.ok(fvStart > 0 && fvEnd > fvStart);
  const fvBody = guidedSrc.slice(fvStart, fvEnd);
  assert.ok(
    fvBody.indexOf("if (cacheOnly && response.status===404) return null;") < fvBody.indexOf("RWRecordVoiceDiagnostics"),
    "cacheOnly 404 cache miss must exit before RWRecordVoiceDiagnostics"
  );
});
