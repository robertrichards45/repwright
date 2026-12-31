"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");

// --- 1. Between-sets coaching (restBrief) ---
const { restBrief } = require("../public/coach-audio-session");

function makeRangeEx({ targetReps = "8-10", unit = "lb", weight = "135", sets } = {}) {
  return {
    kind: "strength",
    name: "Bench press",
    exId: "bench",
    uid: "b1",
    target: { reps: targetReps },
    sets,
  };
}

test("restBrief suggests concrete load step on easy top-of-range rep-range set", () => {
  const e = makeRangeEx({
    targetReps: "8-10",
    sets: [
      { id: "s1", t: "n", done: true, at: 1, w: "135", u: "lb", r: "10", feedback: { effort: "easy" } },
      { id: "s2", t: "n", done: false, w: "135", u: "lb", r: "8-10" },
    ],
  });
  const line = restBrief({ next: { e, si: 1 }, previous: e.sets[0], exercise: e, loadStep: 5 });
  assert.match(line, /\b5 pounds\b/i, `expected +5 lb cue, got: ${line}`);
  assert.doesNotMatch(line, /smallest increase/i);

  const eKg = makeRangeEx({
    targetReps: "8-10",
    sets: [
      { id: "s1", t: "n", done: true, at: 1, w: "60", u: "kg", r: "10", rpe: 6 },
      { id: "s2", t: "n", done: false, w: "60", u: "kg", r: "8-10" },
    ],
  });
  const lineKg = restBrief({ next: { e: eKg, si: 1 }, previous: eKg.sets[0], exercise: eKg });
  assert.match(lineKg, /\b2\.5 kilograms\b/i, `expected +2.5 kg cue, got: ${lineKg}`);
});

test("restBrief reacts to exceeding target reps by 2+ and respects equipment cap", () => {
  const e = makeRangeEx({
    targetReps: "8-10",
    sets: [
      { id: "s1", t: "n", done: true, at: 1, w: "135", u: "lb", r: "12" },
      { id: "s2", t: "n", done: false, w: "135", u: "lb", r: "8-10" },
    ],
  });
  const up = restBrief({ next: { e, si: 1 }, previous: e.sets[0], exercise: e, canIncrease: true, loadStep: 5 });
  assert.match(up, /\b5 pounds\b/i, `expected increase cue on exceeded reps, got: ${up}`);

  const capped = restBrief({ next: { e, si: 1 }, previous: e.sets[0], exercise: e, canIncrease: false, loadStep: 5 });
  assert.doesNotMatch(capped, /\b5 pounds\b/i);
  assert.match(capped, /tempo|rep|stay/i, `expected capped guidance, got: ${capped}`);
});

test("restBrief reacts constructively when Set 1 misses rep target low by 2+", () => {
  const e = makeRangeEx({
    targetReps: "8-10",
    sets: [
      { id: "s1", t: "n", done: true, at: 1, w: "185", u: "lb", r: "5" },
      { id: "s2", t: "n", done: false, w: "185", u: "lb", r: "8-10" },
    ],
  });
  const line = restBrief({ next: { e, si: 1 }, previous: e.sets[0], exercise: e });
  const reaction = line.split(". ").slice(2).join(". ");
  assert.match(reaction, /short|under|minute|rest|lighter/i, `expected miss-target coaching, got: ${line}`);
});

test("restBrief rotates phrasing across consecutive hard sets and rep drops without repeating", () => {
  const recentCues = [];
  const lines = [];
  for (let i = 0; i < 3; i++) {
    const e = makeRangeEx({
      targetReps: "8",
      sets: [
        { id: "p", t: "n", done: true, at: 1, w: "135", u: "lb", r: "8", rpe: 8 },
        { id: "c", t: "n", done: true, at: 2, w: "135", u: "lb", r: "8", rpe: 9.5 },
        { id: "n", t: "n", done: false, w: "135", u: "lb", r: "8" },
      ],
    });
    const full = restBrief({ next: { e, si: 2 }, previous: e.sets[1], exercise: e, recentCues });
    const reaction = full.split(". ").slice(2).join(". ");
    lines.push(reaction);
  }
  assert.equal(new Set(lines).size, 3, `expected 3 distinct hard-set reactions, got: ${JSON.stringify(lines)}`);

  const dropHistory = [];
  const dropLines = [];
  for (let i = 0; i < 3; i++) {
    const e = makeRangeEx({
      targetReps: "8",
      sets: [
        { id: "p", t: "n", done: true, at: 1, w: "135", u: "lb", r: "8" },
        { id: "c", t: "n", done: true, at: 2, w: "135", u: "lb", r: "6" },
        { id: "n", t: "n", done: false, w: "135", u: "lb", r: "8" },
      ],
    });
    const full = restBrief({ next: { e, si: 2 }, previous: e.sets[1], exercise: e, recentCues: dropHistory });
    dropLines.push(full.split(". ").slice(2).join(". "));
  }
  assert.equal(new Set(dropLines).size, 3, `expected 3 distinct rep-drop reactions, got: ${JSON.stringify(dropLines)}`);
});

test("restBrief stays quiet when consecutive sets are in a steady rep-range rhythm", () => {
  const e = makeRangeEx({
    targetReps: "8-10",
    sets: [
      { id: "s1", t: "n", done: true, at: 1, w: "135", u: "lb", r: "9" },
      { id: "s2", t: "n", done: true, at: 2, w: "135", u: "lb", r: "8" },
      { id: "s3", t: "n", done: false, w: "135", u: "lb", r: "8-10" },
    ],
  });
  const line = restBrief({ next: { e, si: 2 }, previous: e.sets[1], exercise: e });
  assert.equal(line, "Rest is over. Bench press, set 3, 135 pounds for 8 to 10 reps.");
});

test("restBrief preserves safety, quiet, and overCap invariants", () => {
  const e = makeRangeEx({
    targetReps: "8-10",
    sets: [
      { id: "s1", t: "n", done: true, at: 1, w: "135", u: "lb", r: "12", feedback: { effort: "pain" } },
      { id: "s2", t: "n", done: false, w: "135", u: "lb", r: "8-10" },
    ],
  });
  assert.match(restBrief({ next: { e, si: 1 }, previous: e.sets[0], exercise: e }), /stop/i);
  assert.match(restBrief({ next: { e, si: 1 }, previous: e.sets[0], exercise: e, quiet: true }), /stop/i);

  const clean = makeRangeEx({
    targetReps: "8-10",
    sets: [
      { id: "s1", t: "n", done: true, at: 1, w: "135", u: "lb", r: "12", feedback: { effort: "easy" } },
      { id: "s2", t: "n", done: false, w: "135", u: "lb", r: "8-10" },
    ],
  });
  assert.equal(restBrief({ next: { e: clean, si: 1 }, previous: clean.sets[0], exercise: clean, quiet: true }), "Rest is over.");
  const capped = restBrief({ next: { e: clean, si: 1 }, previous: clean.sets[0], exercise: clean, overCap: true });
  assert.match(capped, /equipment limit/i);
  assert.doesNotMatch(capped, /135|pounds|increase/i);
});

// --- 2. Diagnostics codes & privacy ---
const D = require("../public/diagnostics");

test("diagnostics registers voice/audio codes and strips private fields", () => {
  for (const code of [
    "voice.response_failed",
    "voice.no_response",
    "audio.route_changed",
    "audio.interrupted",
    "audio.conflict",
  ]) {
    assert.ok(D.CODES[code], `missing diagnostic code: ${code}`);
    const ev = D.sanitize({
      code,
      op: "live-coach.response",
      outcome: "failed",
      cause: "rate_limit",
      detail: "User said \"my shoulder hurts\" near AirPods Pro Bob",
      transcript: "secret speech",
      deviceName: "Robert's AirPods",
      playlist: "Gym Mix",
    });
    assert.equal(ev.code, code, `${code} must not downgrade to app.unknown`);
    assert.equal(ev.transcript, undefined);
    assert.equal(ev.deviceName, undefined);
    assert.equal(ev.playlist, undefined);
    assert.doesNotMatch(ev.detail || "", /shoulder hurts/i);
  }
});

// --- 3. Live Coach never fails silently ---
function liveCoachRig({ responseTimeoutMs = 120 } = {}) {
  const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
  const answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";
  const nodes = new Map(), timers = new Map(), durations = new Map(), peers = [], diag = [], audioEvents = new Map();
  let nextTimer = 0;
  const dialog = {
    isConnected: true,
    querySelector(sel) {
      if (!nodes.has(sel)) {
        const el = {
          value: "marin",
          textContent: "",
          hidden: false,
          paused: false,
          async play() { if (el._failPlay) throw new Error("blocked"); },
          pause() { el.paused = true; },
          setAttribute() {},
          addEventListener(type, fn) {
            if (!audioEvents.has(type)) audioEvents.set(type, []);
            audioEvents.get(type).push(fn);
          },
        };
        nodes.set(sel, el);
      }
      return nodes.get(sel);
    },
  };
  class Peer {
    constructor() {
      this.channel = { sent: [], send(d) { this.sent.push(JSON.parse(d)); }, close() { this.closed = true; } };
      peers.push(this);
    }
    createDataChannel() { return this.channel; }
    addTrack() {}
    async createOffer() { return { sdp: offer }; }
    async setLocalDescription(l) { this.localDescription = l; }
    async setRemoteDescription() { this.channel.onopen(); }
    close() { this.closed = true; }
  }
  const window = Object.assign(new EventTarget(), {
    RTCPeerConnection: Peer,
    RWCoachVoiceGuard: require("../public/coach-voice-guard.js"),
    diagRecord: (code, info) => diag.push({ code, info }),
  });
  vm.runInNewContext(read("public/live-coach.js"), {
    window,
    document: { body: {}, hidden: false, addEventListener() {} },
    RTCPeerConnection: Peer,
    AbortController,
    setTimeout: (cb, ms) => { const id = ++nextTimer; durations.set(id, ms); timers.set(id, cb); return id; },
    clearTimeout: id => { durations.delete(id); timers.delete(id); },
    MutationObserver: class { observe() {} },
    navigator: {
      onLine: true,
      mediaDevices: {
        getUserMedia: async () => {
          const track = new EventTarget();
          Object.assign(track, { enabled: true, readyState: "live", stop() { this.readyState = "ended"; } });
          return { getAudioTracks: () => [track], getTracks: () => [track] };
        },
      },
    },
    fetch: async () => new Response(answer),
  });
  window.RWLiveCoach.open({
    sheet: () => dialog,
    passcode: "p",
    voice: "marin",
    context: () => "ctx",
    responseTimeoutMs,
  });
  const start = () => nodes.get("#liveCoachStart").onclick();
  const status = () => nodes.get("#liveCoachStatus").textContent;
  const emit = (type, fields = {}) => peers[0].channel.onmessage({ data: JSON.stringify({ type, ...fields }) });
  const fireTimersOf = ms => {
    for (const [id, d] of [...durations.entries()]) {
      if (d === ms && timers.has(id)) timers.get(id)();
    }
  };
  return { start, status, emit, diag, nodes, audioEvents, durations, fireTimersOf };
}

test("Live Coach surfaces failed, incomplete (with partial transcript), and empty responses visibly", async () => {
  const h = liveCoachRig();
  await h.start();

  // Failed response
  h.emit("input_audio_buffer.speech_started", { item_id: "i1" });
  h.emit("input_audio_buffer.speech_stopped", { item_id: "i1" });
  h.emit("response.created", { response: { id: "r1" } });
  h.emit("response.done", { response: { id: "r1", status: "failed", status_details: { error: { code: "server_error" } } } });
  assert.doesNotMatch(h.status(), /Coach is thinking/i);
  assert.match(h.status(), /couldn.t finish|ask again|log your set/i);
  assert.ok(h.diag.some(e => e.code === "voice.response_failed"), `expected voice.response_failed, got ${JSON.stringify(h.diag)}`);

  // Incomplete response with partial transcript
  h.emit("response.created", { response: { id: "r2" } });
  h.emit("output_audio_buffer.started", { response_id: "r2" });
  h.emit("response.output_audio_transcript.delta", { response_id: "r2", delta: "Keep your elbows tucked on the way down" });
  h.emit("response.done", { response: { id: "r2", status: "incomplete", status_details: { reason: "max_output_tokens" } } });
  assert.match(h.status(), /Keep your elbows tucked/);
  assert.match(h.status(), /cut short/i);

  // Completed response with zero output and zero tool calls
  h.emit("input_audio_buffer.speech_started", { item_id: "i3" });
  h.emit("input_audio_buffer.speech_stopped", { item_id: "i3" });
  h.emit("response.created", { response: { id: "r3" } });
  h.emit("response.done", { response: { id: "r3", status: "completed", output: [] } });
  assert.doesNotMatch(h.status(), /Coach is thinking/i);
  assert.match(h.status(), /didn.t answer|ask again|log your set/i);
  assert.ok(h.diag.some(e => e.code === "voice.no_response"), `expected voice.no_response, got ${JSON.stringify(h.diag)}`);
});

test("Live Coach post-speech watchdog fires when no reply arrives", async () => {
  const h = liveCoachRig({ responseTimeoutMs: 1234 });
  await h.start();
  h.emit("input_audio_buffer.speech_started", { item_id: "i1" });
  h.emit("input_audio_buffer.speech_stopped", { item_id: "i1" });
  assert.match(h.status(), /Coach is thinking/i);
  assert.ok([...h.durations.values()].includes(1234), "response watchdog should be armed after speech_stopped");
  h.fireTimersOf(1234);
  assert.doesNotMatch(h.status(), /Coach is thinking/i);
  assert.match(h.status(), /didn.t answer|ask again/i);
  assert.ok(h.diag.some(e => e.code === "voice.no_response"));
});

test("Live Coach falls back to visible transcript when audio stays stalled after recovery attempts", async () => {
  const h = liveCoachRig();
  await h.start();
  const audio = h.nodes.get("#liveCoachAudio");
  audio._failPlay = true;
  audio.paused = true;
  h.emit("response.created", { response: { id: "r1" } });
  h.emit("output_audio_buffer.started", { response_id: "r1" });
  h.emit("response.output_audio_transcript.delta", { response_id: "r1", delta: "Add five pounds on bench next set." });
  for (let i = 0; i < 2; i++) {
    for (const fn of h.audioEvents.get("pause") || []) fn();
    h.fireTimersOf(280);
  }
  await new Promise(setImmediate);
  assert.match(h.status(), /Add five pounds on bench next set\./);
  assert.match(h.status(), /Audio couldn.t play/i);
  assert.ok(h.diag.some(e => e.code === "voice.playback" && e.info?.outcome === "text_fallback"));
});

// --- 4. Set-save durability (saveActive) ---
test("saveActive checkpoints immediately before IndexedDB write and retries once on transient failure", async () => {
  const app = read("public/app.js");
  const start = app.indexOf("let activeSyncBase = null, localActiveWrites = 0;");
  const end = app.indexOf("const saveFood =");
  assert.ok(start > 0 && end > start);

  // Case A: transient failure succeeds on retry
  const calls = [];
  let putAttempts = 0;
  const ctxA = vm.createContext({
    JSON, Promise, localStorage: {},
    ACTIVE: { id: "w1", exercises: [{ name: "Bench", sets: [{ id: "s1", done: true, w: "135", r: "8" }] }] },
    restEnd: 0, restFor: "", otherWindowChanged: false,
    sameJson: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    mergeEdits: (b, m) => m,
    invalidateRestCompletion() {}, render() {}, toast() {}, warnSave: e => calls.push(["warn", e.message]),
    queueMicrotask,
    setTimeout: fn => { fn(); return 0; },
    window: {
      RWWearable: { checkpointWorkoutSnapshot: (_ls, snap) => calls.push(["checkpoint", snap?.exercises?.[0]?.sets?.[0]?.done]) },
    },
    RWDB: {
      put: async (store, key, val) => {
        putAttempts++;
        calls.push(["put", putAttempts, val?.exercises?.[0]?.sets?.[0]?.done]);
        if (putAttempts === 1) throw new Error("transient idb lock");
      },
    },
  });
  const saveActiveA = vm.runInContext(app.slice(start, end) + ";saveActive", ctxA);
  await saveActiveA();
  assert.equal(putAttempts, 2, "saveActive should retry once after transient failure");
  assert.equal(calls[0][0], "checkpoint", "checkpointWorkoutSnapshot must run BEFORE IndexedDB put");
  assert.equal(calls[0][1], true);
  assert.ok(!calls.some(c => c[0] === "warn"), "should not warn when retry succeeds");

  // Case B: persistent failure still leaves checkpoint written and calls warnSave
  const callsB = [];
  const ctxB = vm.createContext({
    JSON, Promise, localStorage: {},
    ACTIVE: { id: "w2", exercises: [{ name: "Squat", sets: [{ id: "s1", done: true, w: "225", r: "5" }] }] },
    restEnd: 0, restFor: "", otherWindowChanged: false,
    sameJson: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    mergeEdits: (b, m) => m,
    invalidateRestCompletion() {}, render() {}, toast() {}, warnSave: e => callsB.push(["warn", e.message]),
    queueMicrotask,
    setTimeout: fn => { fn(); return 0; },
    window: {
      RWWearable: { checkpointWorkoutSnapshot: (_ls, snap) => callsB.push(["checkpoint", snap?.exercises?.[0]?.sets?.[0]?.w]) },
    },
    RWDB: {
      put: async () => { callsB.push(["put"]); throw new Error("quota exceeded"); },
    },
  });
  const saveActiveB = vm.runInContext(app.slice(start, end) + ";saveActive", ctxB);
  await saveActiveB();
  assert.equal(callsB[0][0], "checkpoint");
  assert.equal(callsB[0][1], "225");
  assert.equal(callsB.filter(c => c[0] === "put").length, 2);
  assert.ok(callsB.some(c => c[0] === "warn"));
});

// --- 5. Coach judgment & capability alignment ---
test("coachingReview encodes Run 1 head-coach standards for all problem areas", () => {
  const { coachingReview } = require("../public/coach-proactive");
  const all = Object.values(coachingReview).join("\n");
  assert.match(all, /1.{1,3}2.*sets?.*1.{1,3}3 reps|cap.*touch/i, "daily touch cap");
  assert.match(all, /50.{1,3}60%|light ramp/i, "returning lifter concrete re-entry");
  assert.match(all, /6.{1,3}9.*sets?|20[- ]minute/i, "realistic 20-min clock math");
  assert.match(all, /below shoulder|plane/i, "plane-specific injury workarounds");
  assert.match(all, /distinct angle|push-up|redundant/i, "distinct press swap rule");
  assert.match(all, /300.{1,3}500|anchor protein/i, "fat-loss dual nutrition+training rule");
});

test("coach-review.cjs includes RWCapabilities.prompt() and stays strictly under 12,000 bytes across all 21 cases", () => {
  const { instructions, cases } = require("../scripts/coach-review.cjs");
  const caps = require("../public/coach-capabilities").prompt();
  const full = instructions(false);
  const base = instructions(true);
  assert.ok(full.startsWith(base), "full instructions must start with baseline");
  assert.ok(full.includes(caps), "full instructions must include RWCapabilities.prompt()");
  assert.ok(!base.includes(caps), "baseline omits updated capabilities block");
  assert.match(caps, /Settings.*Reminders/i);
  assert.match(caps, /Water/i);
  assert.match(caps, /Settings.*Units/i);
  assert.match(caps, /Progress Photos/i);
  assert.match(caps, /Rest timer/i);
  for (const c of cases) {
    const body = JSON.stringify({
      task: "coach",
      messages: c.turns.map(content => ({ role: "user", content })),
      system: full + "\nSynthetic training log & profile: " + c.profile,
    });
    const bytes = Buffer.byteLength(body, "utf8");
    assert.ok(bytes <= 12000, `case ${c.id} exceeds 12,000 bytes: ${bytes}`);
  }
});
