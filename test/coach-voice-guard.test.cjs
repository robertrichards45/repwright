"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const VG = require("../public/coach-voice-guard");

test("usableVoiceTranscript filters filler/noise and accepts real speech", () => {
  for (const bad of ["", "   ", "uh", "um...", "Hmm.", "[music]", "(applause)", "Thank you for watching!"]) {
    assert.equal(VG.usableVoiceTranscript(bad), false, `Expected unusable: ${bad}`);
  }
  for (const good of ["Start a 90 second rest timer", "185 for 8", "Move Friday's workout to today"]) {
    assert.equal(VG.usableVoiceTranscript(good), true, `Expected usable: ${good}`);
  }
});

test("isPlaybackEcho and bargeInIsReal distinguish Coach echo from real user interruptions", () => {
  const coachLine = "Starting your ninety second rest timer now. Keep breathing steady.";
  assert.equal(VG.isPlaybackEcho("ninety second rest timer now", coachLine), true);
  assert.equal(VG.isPlaybackEcho("make that two minutes instead", coachLine), false);

  assert.equal(VG.bargeInIsReal("stop", coachLine, false), true);
  assert.equal(VG.bargeInIsReal("wait hold on", coachLine, false), true);
  assert.equal(VG.bargeInIsReal("ninety second rest timer", coachLine, true), false);
  assert.equal(VG.bargeInIsReal("actually switch to incline press", coachLine, false), true);
  assert.equal(VG.bargeInIsReal("music", coachLine, true), false, "a one-word noise transcript is not a barge-in");
  assert.equal(VG.bargeInIsReal("actually switch lifts", coachLine, true), true, "a fresh multi-word request is a barge-in");
});

test("NoiseGate opens on speech above threshold with prefix frames and adapts floor", () => {
  const gate = new VG.NoiseGate(0.02, 3, 500, 2);
  const quiet = new Float32Array([0.001, -0.001, 0.001, -0.001]);
  const loud = new Float32Array([0.1, -0.1, 0.1, -0.1]);

  assert.deepEqual(gate.process(quiet, 1000), []);
  assert.deepEqual(gate.process(quiet, 1020), []);
  const opened = gate.process(loud, 1040);
  assert.equal(opened.length, 3); // 2 prefix frames + current loud frame
  assert.equal(gate.process(quiet, 1200).length, 1); // still within holdMs=500
  assert.equal(gate.process(quiet, 1600).length, 0); // closed again
});

test("ToolCallLedger enforces fail-closed idempotency, replay, conflict, and capacity", () => {
  const ledger = new VG.ToolCallLedger(2);
  assert.deepEqual(ledger.claim("", "beyondrep_timer"), { kind: "rejected", result: "Invalid tool call identity." });

  assert.deepEqual(ledger.claim("call_1", "beyondrep_timer"), { kind: "new" });
  assert.equal(ledger.claim("call_1", "beyondrep_timer").kind, "rejected"); // in-flight duplicate
  assert.equal(ledger.claim("call_1", "beyondrep_workout").kind, "rejected"); // conflicting name

  ledger.finish("call_1", { say: "Started 90s rest.", saved: true });
  assert.deepEqual(ledger.claim("call_1", "beyondrep_timer"), {
    kind: "replay",
    result: { say: "Started 90s rest.", saved: true },
  });

  assert.deepEqual(ledger.claim("call_2", "beyondrep_workout"), { kind: "new" });
  assert.equal(ledger.claim("call_3", "beyondrep_read").kind, "rejected"); // max=2 reached
});

test("ActionQueue retains sustained Coach changes through a 100-action burst and reports saturation", () => {
  const queue = new VG.ActionQueue(128);
  let accepted = 0;
  for (const count of [5, 10, 15, 25, 50, 100]) {
    const batch = Array.from({length:count}, (_, i) => ({id:`${count}-${i}`}));
    for (const item of batch) if (queue.push(item)) accepted++;
  }
  assert.equal(queue.length, 128);
  assert.equal(queue.enqueued, 128);
  assert.equal(accepted, 128);
  assert.equal(queue.rejected, 77);
  while (queue.length) queue.shift();
  assert.equal(queue.length, 0);
});
