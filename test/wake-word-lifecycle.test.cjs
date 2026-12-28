"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parseCoachWake, coachWakePhrase } = require("../mobile/coach-wake.ts");

const root = path.resolve(__dirname, "..");

test("parseCoachWake detects Hey Coach with trailing command and enforces cooldown", () => {
  assert.equal(coachWakePhrase("Coach"), "hey coach");
  const hit = parseCoachWake("Coach", "Hey Coach how many sets do I have left", 0.92, true, {
    lastTriggeredAt: 0,
    cooldownMs: 1500,
  });
  assert.equal(hit.matched, true);
  assert.equal(hit.trailingCommand, "how many sets do i have left");

  const dup = parseCoachWake("Coach", "Hey Coach", 0.95, true, {
    lastTriggeredAt: Date.now() - 200,
    cooldownMs: 1500,
  });
  assert.equal(dup.matched, false);
});

test("native wake-word lifecycle: Bluetooth + A2DP + mixWithOthers, status events, auto re-arm, live-coach resume, and Black Box wake.failed", () => {
  const guidedNative = fs.readFileSync(path.join(root, "mobile/guided-native.ts"), "utf8");
  const appTsx = fs.readFileSync(path.join(root, "mobile/App.tsx"), "utf8");
  const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const liveCoach = fs.readFileSync(path.join(root, "public/live-coach.js"), "utf8");

  assert.match(guidedNative, /allowBluetoothA2DP.*mixWithOthers/);
  assert.match(guidedNative, /iosVoiceProcessingEnabled:\s*false/);
  assert.match(guidedNative, /onStatus\?\.\(\{\s*status:\s*'listening'\s*\}\)/);
  assert.match(guidedNative, /onStatus\?\.\(\{\s*status:\s*'standby'/);
  assert.match(guidedNative, /onStatus\?\.\(\{\s*status:\s*'error'/);

  assert.match(appTsx, /emitGuided\('rw-coach-wake-status'/);
  assert.match(appJs, /window\.addEventListener\("rw-coach-wake-status"/);
  assert.match(appJs, /diagRecord\("wake\.failed"/);
  assert.match(appJs, /__rwWakeRearmTimer/);
  assert.match(appJs, /window\.addEventListener\("rw-coach-wake-resume"/);
  assert.match(liveCoach, /new Event\("rw-coach-wake-resume"\)/);
});

test("wake.failed Black Box events flow through repair-manager.js (issue -> dispatch -> verification -> recurrence)", async () => {
  const os = require("node:os");
  const { createRepairPipeline } = require("../repair-manager");
  const diagDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-wake-repair-"));
  try {
    const dispatches = [];
    const pipe = createRepairPipeline(diagDir, {
      github: {
        configured: true,
        async listOpenPullRequests() { return []; },
        async listBranches() { return ["main"]; },
        async createIssue({ title }) { return { ok: true, issueNumber: 1301, title }; },
        async dispatchWorkflow(payload) { dispatches.push(payload.inputs); return { ok: true, runId: "run-wake-1" }; },
      },
    });
    const wakeEv1 = {
      id: "wk-fail-1",
      code: "wake.failed",
      feature: "wake",
      severity: "error",
      class: "confirmed",
      env: "testflight",
      build: "1.5.1+cur",
      tester: "t1",
      at: Date.now() - 1000,
    };
    const wakeEv2 = { ...wakeEv1, id: "wk-fail-2", tester: "t2", at: Date.now() };
    const res = await pipe.reconcileAndDispatch([wakeEv1, wakeEv2], { currentBuild: "1.5.1+cur" });
    assert.equal(res.dispatchedCount, 1);
    assert.equal(dispatches[0].issue_code, "wake.failed");
    assert.equal(dispatches[0].feature, "wake");
  } finally {
    fs.rmSync(diagDir, { recursive: true, force: true });
  }
});

test("locked-screen spoken workout cues and music coexistence: enableBackgroundPlayback=true and playGuidedCue runs when locked", () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(root, "mobile/app.json"), "utf8"));
  const audioPlugin = appJson.expo.plugins.find(p => Array.isArray(p) && p[0] === "expo-audio");
  assert.equal(audioPlugin?.[1]?.enableBackgroundPlayback, true);
  assert.equal(audioPlugin?.[1]?.enableBackgroundRecording, false);

  const guidedNative = fs.readFileSync(path.join(root, "mobile/guided-native.ts"), "utf8");
  const playCueFn = guidedNative.slice(guidedNative.indexOf("export async function playGuidedCue"));
  assert.equal(/AppState\.currentState !== 'active'/.test(playCueFn), false);
  assert.match(playCueFn, /shouldPlayInBackground:\s*true/);
  assert.match(playCueFn, /interruptionMode:\s*'duckOthers'/);
  assert.match(playCueFn, /interruptionMode:\s*'mixWithOthers'/);
});

test("buildDeviceReport produces sanitized physical-device diagnostics covering all required subsystems", () => {
  const D = require("../public/diagnostics");
  const rep = D.buildDeviceReport({
    appVersion: "1.5.1",
    nativeBuild: "11",
    webBuild: "8881dcf",
    platform: "ios",
    audioState: "cue",
    routeKind: "bluetooth",
    bluetooth: true,
    wakeArmed: true,
    visibilityState: "hidden",
    backgroundTransitions: 2,
    nativeNotificationArmed: true,
    externalPlaying: true,
    musicInterruptions: 1,
    musicRestored: 1,
    watch: { supported: true, paired: true, installed: true, reachable: true },
    lastSaveVerified: true,
  });
  assert.equal(rep.builds.appVersion, "1.5.1");
  assert.equal(rep.audioSession.bluetooth, true);
  assert.equal(rep.watch.reachable, true);
  assert.equal(rep.timers.nativeNotificationArmed, true);
  assert.equal(rep.music.restoredCount, 1);
  assert.equal(rep.coachAndPersistence.lastSaveVerified, true);
  assert.equal(rep.anomalies.length, 0);

  const bad = D.buildDeviceReport({
    wakeEnabled: true,
    wakeArmed: false,
    audioState: "interrupted",
    musicInterruptions: 2,
    musicRestored: 1,
    lastSaveVerified: false,
    watch: { paired: true, installed: true },
    watchSyncFailed: true,
  });
  assert.ok(bad.anomalies.some(a => a.code === "wake.failed"));
  assert.ok(bad.anomalies.some(a => a.code === "voice.cutoff"));
  assert.ok(bad.anomalies.some(a => a.code === "music.interrupted"));
  assert.ok(bad.anomalies.some(a => a.code === "ui_sync.failed"));
  assert.ok(bad.anomalies.some(a => a.code === "watch.update_failed"));
  assert.ok(bad.recommendedRecovery.includes("rearm_wake"));
  assert.ok(bad.recommendedRecovery.includes("recover_audio_session"));
  assert.ok(bad.recommendedRecovery.includes("resync_watch"));
});

test("music keeps playing: the wake microphone rarely restarts and other apps' music is pushed to the page (owner report 2026-12-22)", () => {
  const guidedNative = fs.readFileSync(path.join(root, "mobile/guided-native.ts"), "utf8");
  const renew = guidedNative.match(/const WAKE_RENEW_MS = ([^;]+);/);
  assert.ok(renew, "the wake renewal interval is named");
  assert.ok(Function(`return ${renew[1]}`)() >= 5 * 60 * 1000, "the passive microphone is not restarted every minute");
  assert.match(guidedNative, /}, WAKE_RENEW_MS\);/);
  const swift = fs.readFileSync(path.join(root, "mobile/modules/beyondrep-music/ios/BeyondRepMusicModule.swift"), "utf8");
  assert.match(swift, /silenceSecondaryAudioHintNotification/);
  assert.match(swift, /routeChangeNotification/);
  assert.match(swift, /interruptionNotification/);
  assert.match(swift, /Events\("onOtherAudio",\s*"onAudioRouteChange",\s*"onAudioInterruption"\)/);
  // Owner report 2026-12-28: the one place the audio session is set, always to the same mixed setup (see native-audio.test.cjs).
  assert.equal((swift.match(/setCategory\(/g) || []).length, 1, "the audio session category is set in exactly one place");
  assert.doesNotMatch(swift, /setCategory\(\.(playback|ambient|soloAmbient)/, "never a category that stops or drops other music");
  const musicNative = fs.readFileSync(path.join(root, "mobile/music-native.ts"), "utf8");
  assert.match(musicNative, /export function onAudioRouteChange/);
  assert.match(musicNative, /export function onAudioInterruption/);
  const app = fs.readFileSync(path.join(root, "mobile/App.tsx"), "utf8");
  assert.match(app, /onOtherAudio\(other => \{ if \(ready\.current\) emitGuided\('rw-audio-probe', \{ id: 'push', other \}\); \}\)/);
  assert.match(app, /stopOtherAudio\(\)/, "the subscription is removed with the screen");
});

test("rest is over: Coach's voice is the rest notification's sound, played in-app when open (owner request 2026-12-22)", () => {
  const app = fs.readFileSync(path.join(root, "mobile/App.tsx"), "utf8");
  assert.match(app, /renderCoachSound\(restLine\(title\), `coach-rest-\$\{at\}-\$\{generation\}`, speechBudget\)/, "each rest renders its own generation of Coach's line");
  assert.match(app, /data: coachSound \? \{ kind: 'rest', coachSound \}/);
  assert.match(app, /data\?\.kind === 'rest' && typeof data\.coachSound === 'string' && AppState\.currentState === 'active'/);
  assert.match(app, /shouldPlaySound: false/, "open app: Coach plays it instead of the notification sound, no double");
  assert.match(app, /emitGuided\('rw-rest-voice'/, "the web app learns whether to skip its chime");
  const swift = fs.readFileSync(path.join(root, "mobile/modules/beyondrep-music/ios/BeyondRepMusicModule.swift"), "utf8");
  assert.match(swift, /AsyncFunction\("renderSpeechSound"\)/);
  assert.match(swift, /\^coach-\[A-Za-z0-9-\]\{1,60\}\$/, "only coach-* names");
  assert.match(swift, /appendingPathComponent\("Sounds", isDirectory: true\)/);
  assert.doesNotMatch(swift, /setCategory\(\.(playback|ambient|soloAmbient)/, "rendering Coach's line never changes the audio setup");
  const guided = fs.readFileSync(path.join(root, "mobile/guided-native.ts"), "utf8");
  assert.match(guided, /export async function playCoachSoundFile/);
  assert.match(guided, /interruptionMode: 'duckOthers'[\s\S]*interruptionMode: 'mixWithOthers'/, "music lowered, then back");
});

test("long multi-clause spoken wake commands (>160 chars) and end-to-end native audio route/interruption recovery are wired", () => {
  const wakeTs = fs.readFileSync(path.join(root, "mobile/coach-wake.ts"), "utf8");
  assert.match(wakeTs, /transcript\.length > 400/);
  assert.match(wakeTs, /trailing\.length <= 360/);
  const mobileApp = fs.readFileSync(path.join(root, "mobile/App.tsx"), "utf8");
  assert.match(mobileApp, /const stopAudioRoute = onAudioRouteChange\(/);
  assert.match(mobileApp, /emitGuided\('rw-audio-route', ev\)/);
  assert.match(mobileApp, /const stopAudioInterruption = onAudioInterruption\(/);
  assert.match(mobileApp, /emitGuided\('rw-audio-interruption', ev\)/);
  assert.match(mobileApp, /stopAudioRoute\(\); stopAudioInterruption\(\);/);
  const webApp = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  assert.match(webApp, /window\.addEventListener\?\.\("rw-audio-route"/);
  assert.match(webApp, /window\.addEventListener\?\.\("rw-audio-interruption"/);
});
