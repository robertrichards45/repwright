"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const W = require("../public/wearable-health-adapter");

test("wearable health adapter normalizes metrics with explicit provenance and bounds", () => {
  const summary = W.summarizeWearableHealth({
    heartRate: 142,
    restingHeartRate: 54,
    hrvMs: 68,
    steps: 8420,
    sleepHours: 7.5,
    activeKcal: 420,
    source: "apple_watch",
    provenance: W.PROVENANCE.MEASURED,
  });
  assert.equal(summary.available, true);
  assert.equal(summary.hasWearableData, true);
  assert.equal(summary.metrics.heartRate.value, 142);
  assert.equal(summary.metrics.heartRate.provenance, "measured");
  assert.equal(summary.metrics.heartRate.medicalDiagnosis, false);

  // Out-of-bounds / bogus readings are rejected cleanly
  assert.equal(W.normalizeMetric("heartRate", 400), null);
  assert.equal(W.normalizeMetric("sleepHours", -2), null);

  // Users without wearable devices get clean empty summary
  const empty = W.summarizeWearableHealth({});
  assert.equal(empty.available, false);
  assert.equal(empty.hasWearableData, false);
});

test("extensible wearable provider registry supports registering adapters", () => {
  assert.equal(W.registerWearableProvider("garmin_test", { readSummary: () => ({}) }), true);
  assert.ok(W.listWearableProviders().includes("garmin_test"));
});

test("watch set-key reconciliation prevents duplicate logging and detects stale keys", () => {
  const active = {
    id: "wk-1",
    exercises: [
      {
        uid: "ex1",
        name: "Bench press",
        sets: [
          { id: "s1", t: "n", w: "185", r: "8", done: true },
          { id: "s2", t: "n", w: "185", r: "8", done: false },
        ],
      },
    ],
  };
  assert.equal(W.reconcileWatchSetKey(active, "ex1:s1").reason, "already_logged");
  const ok = W.reconcileWatchSetKey(active, "ex1:s2:abc");
  assert.equal(ok.ok, true);
  assert.equal(ok.ei, 0);
  assert.equal(ok.si, 1);
  assert.equal(W.reconcileWatchSetKey(active, "ex99:s1").reason, "exercise_missing");
});

test("workout checkpointing restores active session and blocks duplicate completion", () => {
  const workout = {
    id: "wk-42",
    name: "Upper A",
    start: 1000,
    exercises: [{ uid: "e1", sets: [{ id: "s1", done: true, w: "135", r: "10" }, { id: "s2", done: false, w: "135", r: "10" }] }],
  };
  const cp = W.checkpointWorkoutSnapshot(workout, { restEnd: 5000, now: 2000 });
  assert.equal(cp.completedSets, 1);
  assert.equal(cp.restEnd, 5000);

  const restored = W.restoreWorkoutSnapshot(cp, ["wk-other"]);
  assert.equal(restored.ok, true);
  assert.equal(restored.workout.id, "wk-42");
  assert.equal(restored.restEnd, 5000);

  // Duplicate completion blocked if session already committed to History
  const dup = W.restoreWorkoutSnapshot(cp, ["wk-42"]);
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, "already_completed");
});
