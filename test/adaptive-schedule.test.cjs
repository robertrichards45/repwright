"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../public/adaptive-schedule");

test("logicalWorkoutDay respects configurable 4 AM rollover consistently", () => {
  const twoAm = new Date(2026, 11, 19, 2, 15, 0).getTime();
  const fiveAm = new Date(2026, 11, 19, 5, 15, 0).getTime();
  assert.equal(S.logicalWorkoutDay(twoAm, "04:00"), "2026-12-18");
  assert.equal(S.logicalWorkoutDay(fiveAm, "04:00"), "2026-12-19");
  assert.equal(S.logicalWorkoutDay(twoAm, "00:00"), "2026-12-19");
});

test("restructureWeek recovers missed sessions while preserving recovery spacing and capping overflow", () => {
  const planned = [
    { dow: 1, name: "Upper A", category: "strength", priority: 3 },
    { dow: 3, name: "Lower A", category: "strength", priority: 3 },
    { dow: 5, name: "Full Body", category: "strength", priority: 2 },
  ];
  const res = S.restructureWeek({
    plannedDays: planned,
    completedDows: [],
    currentDow: 4, // Thursday; only Thu/Fri/Sat left
    maxSessionsRemaining: 2,
  });
  assert.equal(res.schedule.length, 2);
  assert.equal(res.deferredCount, 1);
  assert.equal(res.preservedRecoverySpacing, true);
  // Heavy sessions should be spaced (Thu + Sat)
  assert.deepEqual(res.schedule.map(x => x.assignedDow), [4, 6]);
});

test("multi-goal programming constraints and multi-machine cardio segments respect preferences", () => {
  const cfg = S.validateProgrammingConstraints({
    primaryGoal: "fat_loss",
    secondaryGoals: ["muscle_growth", "endurance", "fat_loss"],
    daysPerWeek: 4,
    sessionMinutes: 40,
    age: 58,
    noOutdoor: true,
    noRunning: true,
    lowImpactOnly: true,
    multiMachine: true,
    maxSingleMachineMin: 12,
  });
  assert.deepEqual(cfg.secondaryGoals, ["muscle_growth", "endurance"]);
  assert.ok(!cfg.allowedCardioModalities.includes("outdoor_run"));
  assert.ok(!cfg.allowedCardioModalities.includes("treadmill_run"));
  assert.ok(cfg.allowedCardioModalities.includes("bike"));

  const segs = S.buildCardioSegments({
    totalMinutes: 30,
    allowedModalities: cfg.allowedCardioModalities,
    maxPerMachine: cfg.cardioPrefs.maxSingleMachineMin,
    multiMachine: true,
  });
  assert.equal(segs.length, 3);
  assert.equal(segs.reduce((a, b) => a + b.minutes, 0), 30);
});
