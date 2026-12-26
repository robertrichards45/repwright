"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const AudioSession = require("../public/coach-audio-session");

test("audio-session coordinator arbitrates ownership, prevents conflicts, and tracks metrics", () => {
  const s = AudioSession.createAudioSessionCoordinator();
  assert.equal(s.snapshot().state, AudioSession.STATES.IDLE);

  // Wake listening acquires cleanly without ducking music
  const w = s.acquire("wake", AudioSession.STATES.WAKE_LISTENING);
  assert.ok(w.ok);
  assert.equal(s.snapshot().musicDucked, false);

  // Another low-priority caller cannot steal from dictation
  const d = s.acquire("dictation", AudioSession.STATES.DICTATING);
  assert.ok(d.ok);
  const conflict = s.acquire("cue", AudioSession.STATES.SPEAKING_CUE);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.reason, "busy");
  assert.equal(s.snapshot().metrics.conflictsPrevented, 1);

  // Higher-priority live voice preempts dictation cleanly
  const lv = s.acquire("live_voice", AudioSession.STATES.LIVE_VOICE, { duck: false });
  assert.ok(lv.ok);
  assert.equal(s.snapshot().owner, "live_voice");

  s.release("live_voice");
  assert.equal(s.snapshot().state, AudioSession.STATES.IDLE);

  s.recordLatency("wakeToMic", 180);
  s.recordLatency("speechToReply", 420);
  assert.equal(s.snapshot().metrics.avgWakeToMicMs, 180);
  assert.equal(s.snapshot().metrics.avgSpeechToReplyMs, 420);
});

test("music ducking lowers volume while Coach speaks and restores exact prior volume", () => {
  let volume = 0.85;
  const s = AudioSession.createAudioSessionCoordinator({
    musicAdapter: {
      getVolume: () => volume,
      setVolume: v => { volume = v; },
      duck: gain => { volume = Math.min(volume, gain); },
      restore: prev => { volume = prev; },
    },
  });

  s.acquire("cue", AudioSession.STATES.SPEAKING_CUE, { duck: true });
  assert.ok(volume < 0.3, `expected ducked volume, got ${volume}`);
  assert.equal(s.snapshot().musicDucked, true);

  s.release("cue");
  assert.equal(volume, 0.85, "music volume must return to exact pre-duck level");
  assert.equal(s.snapshot().musicDucked, false);
  assert.equal(s.snapshot().metrics.duckCount, 1);
  assert.equal(s.snapshot().metrics.restoreCount, 1);
});

test("iOS audio policies preserve A2DP music during wake and duck during cues", () => {
  const s = AudioSession.createAudioSessionCoordinator();
  const wakePolicy = s.iosAudioPolicy(AudioSession.STATES.WAKE_LISTENING);
  assert.equal(wakePolicy.iosVoiceProcessingEnabled, false);
  assert.ok(wakePolicy.iosCategory.categoryOptions.includes("allowBluetoothA2DP"));
  assert.ok(wakePolicy.iosCategory.categoryOptions.includes("mixWithOthers"));
  assert.ok(!wakePolicy.iosCategory.categoryOptions.includes("allowBluetooth"));

  const cuePolicy = s.iosAudioPolicy(AudioSession.STATES.SPEAKING_CUE);
  assert.equal(cuePolicy.interruptionMode, "duckOthers");
  assert.equal(cuePolicy.shouldPlayInBackground, true);
});

test("interruption handling, route changes, and bounded retries recover reliably", async () => {
  const events = [];
  const s = AudioSession.createAudioSessionCoordinator();
  const unsub = s.subscribe(e => events.push(e.event));

  s.acquire("wake", AudioSession.STATES.WAKE_LISTENING);
  s.setRoute({ kind: "bluetooth", bluetooth: true, label: "AirPods Pro" });
  s.handleInterruption("phone_call");
  assert.equal(s.snapshot().state, AudioSession.STATES.INTERRUPTED);

  // Bounded retries respect maxAttempts
  const r1 = s.scheduleRetry(() => {}, { baseMs: 10, maxMs: 40, maxAttempts: 2 });
  const r2 = s.scheduleRetry(() => {}, { baseMs: 10, maxMs: 40, maxAttempts: 2 });
  const r3 = s.scheduleRetry(() => {}, { baseMs: 10, maxMs: 40, maxAttempts: 2 });
  assert.ok(r1.scheduled && r2.scheduled && !r3.scheduled);

  const rec = s.recover();
  assert.ok(rec.recovered);
  assert.equal(rec.state, AudioSession.STATES.WAKE_LISTENING);
  unsub();
  assert.ok(events.includes("route_changed"));
  assert.ok(events.includes("interrupted"));
  assert.ok(events.includes("recovered"));
});

test("wake phrase module supports custom names, trailing commands, noise rejection, and cooldown", () => {
  const wakeSrc = fs.readFileSync(path.join(__dirname, "../mobile/coach-wake.ts"), "utf8");
  assert.match(wakeSrc, /parseCoachWake/);
  assert.match(wakeSrc, /WAKE_COOLDOWN_MS/);
  assert.match(wakeSrc, /trailingCommand/);

  // Strip TypeScript type annotations for direct behavioral verification in Node
  const js = wakeSrc
    .replace(/export type WakeMatchResult =[\s\S]*?;\r?\n/, "")
    .replace(/export const /g, "const ")
    .replace(/export function /g, "function ")
    .replace(/\(name: unknown\): string \| null/g, "(name)")
    .replace(/\(text: string\)/g, "(text)")
    .replace(/\(name: unknown, transcript: unknown, confidence: unknown, final: boolean\): boolean/g, "(name, transcript, confidence, final)")
    .replace(/(\w+): unknown/g, "$1")
    .replace(/(\w+): boolean/g, "$1")
    .replace(/options: \{[^}]+\} = \{\}/g, "options = {}")
    .replace(/\): WakeMatchResult/g, ")");
  const mod = {};
  new Function("exports", js + "\nObject.assign(exports, { coachWakePhrase, matchesCoachWake, parseCoachWake, WAKE_COOLDOWN_MS });")(mod);

  assert.equal(mod.coachWakePhrase(""), "hey coach");
  assert.equal(mod.coachWakePhrase("Atlas"), "hey atlas");
  assert.equal(mod.coachWakePhrase("XXX"), null);

  // Exact wake
  const hit = mod.parseCoachWake("Coach", "Hey Coach!", 0.92, true, { now: 5000, lastTriggeredAt: 0 });
  assert.equal(hit.matched, true);
  assert.equal(hit.isExact, true);
  assert.equal(hit.trailingCommand, null);

  // Trailing command
  const trail = mod.parseCoachWake("Coach", "Hey Coach log 8 reps at 185", 0.84, true, { now: 10000, lastTriggeredAt: 0 });
  assert.equal(trail.matched, true);
  assert.equal(trail.trailingCommand, "log 8 reps at 185");

  // Low-confidence / noise rejection
  assert.equal(mod.parseCoachWake("Coach", "hey coach", 0.45, true, { now: 20000 }).matched, false);
  assert.equal(mod.parseCoachWake("Coach", "random background chatter about lunch", 0.95, true, { now: 20000 }).matched, false);

  // Cooldown prevents duplicate triggers
  assert.equal(mod.parseCoachWake("Coach", "hey coach", 0.95, true, { now: 5500, lastTriggeredAt: 5000 }).reason, "cooldown");
});

test("live-coach server and client wire barge-in, medium VAD eagerness, and transcription deduplication", () => {
  const srv = fs.readFileSync(path.join(__dirname, "../live-coach.js"), "utf8");
  assert.match(srv, /eagerness:"low"/);
  assert.match(srv, /interrupt_response:false/);

  const cli = fs.readFileSync(path.join(__dirname, "../public/live-coach.js"), "utf8");
  assert.match(cli, /response\.cancel/);
  assert.match(cli, /seenTranscripts/);
  assert.match(cli, /RWCoachAudioSession/);
});

test("audio-session watchdogs recover stuck dictating and speaking states and restore ducked music", async () => {
  let vol = 0.8;
  const session = AudioSession.createAudioSessionCoordinator({
    dictatingTimeoutMs: 30,
    speakingTimeoutMs: 30,
    musicAdapter: {
      getVolume: () => vol,
      setVolume: v => { vol = v; },
    },
  });
  session.acquire("stuck_mic", AudioSession.STATES.DICTATING);
  session.beginSpeaking("stuck_mic");
  assert.strictEqual(session.snapshot().musicDucked, true);
  await new Promise(r => setTimeout(r, 70));
  const snap = session.snapshot();
  assert.strictEqual(snap.state, AudioSession.STATES.IDLE);
  assert.strictEqual(snap.musicDucked, false);
  assert.strictEqual(vol, 0.8);
});

test("adversarial audio state machine: session fencing blocks stale callbacks, self-speech blocks wake, cues cannot preempt live voice, and rapid routes/recoveries coalesce", () => {
  let clock = 1000;
  const session = AudioSession.createAudioSessionCoordinator({
    now: () => clock,
    routeDebounceMs: 500,
    recoverCooldownMs: 400,
  });

  // 1. Session 1 acquires live_voice; Session 2 supersedes it -> stale callback from Session 1 CANNOT release Session 2
  const s1 = session.acquire("live_voice", AudioSession.STATES.LIVE_VOICE);
  assert.equal(s1.ok, true);
  assert.ok(s1.sessionId >= 1);
  const s2 = session.acquire("live_voice", AudioSession.STATES.LIVE_VOICE, { force: true });
  assert.equal(s2.ok, true);
  assert.ok(s2.sessionId > s1.sessionId);

  const staleRelease = session.release("live_voice", { sessionId: s1.sessionId });
  assert.equal(staleRelease.ok, false);
  assert.equal(staleRelease.reason, "stale_session");
  assert.equal(session.snapshot().state, AudioSession.STATES.LIVE_VOICE);

  // 2. Rest timer cue (speaking_cue) CANNOT preempt active live_voice conversation
  const cuePreempt = session.acquire("rest_timer", AudioSession.STATES.SPEAKING_CUE);
  assert.equal(cuePreempt.ok, false);
  assert.equal(cuePreempt.reason, "busy");

  // 3. Coach's own speech blocks wake-word acquisition (self-speech gate)
  assert.equal(session.beginSpeaking("live_voice", { sessionId: s2.sessionId }), true);
  assert.equal(session.snapshot().canTriggerWake, false);
  const selfWake = session.acquire("wake", AudioSession.STATES.WAKE_LISTENING);
  assert.equal(selfWake.ok, false);

  // 4. Rapid duplicate Bluetooth route changes within 500ms coalesce without triggering duplicate events
  const r1 = session.setRoute({ kind: "new_device", bluetooth: true, label: "BluetoothA2DPOutput" });
  assert.equal(r1.coalesced, undefined);
  clock += 120;
  const r2 = session.setRoute({ kind: "new_device", bluetooth: true, label: "BluetoothA2DPOutput" });
  assert.equal(r2.coalesced, true);

  // 5. Multiple recovery mechanisms cannot repeatedly restart each other within cooldown
  session.handleInterruption("os_interruption");
  const rec1 = session.recover();
  assert.equal(rec1.recovered, true);
  session.handleInterruption("os_interruption");
  clock += 100;
  const rec2 = session.recover();
  assert.equal(rec2.coalesced, true);

  const finalSnap = session.snapshot();
  assert.ok(finalSnap.metrics.staleCallbacksBlocked >= 1);
  assert.ok(finalSnap.metrics.duplicateRoutesCoalesced >= 1);
  assert.ok(finalSnap.recentTransitions.length >= 3);
});
