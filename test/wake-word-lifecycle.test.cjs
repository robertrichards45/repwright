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

  assert.match(guidedNative, /allowBluetooth.*allowBluetoothA2DP.*mixWithOthers/);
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
