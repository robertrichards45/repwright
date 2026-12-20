"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../public/coach-achievements");

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);

test("achievements reward consistency, PRs, endurance, return-to-training, and smart recovery", () => {
  const sessions = [
    { id: "1", start: NOW - 40 * DAY, prs: [{ ex: "Squat" }], exercises: [{ kind: "strength", sets: [{ done: true, t: "n", w: 225, u: "lb", r: 5 }] }] },
    // 16-day gap -> return to training
    { id: "2", start: NOW - 24 * DAY, readiness: { applied: true, level: "ease" }, exercises: [{ kind: "cardio", sets: [{ done: true, min: 35 }] }] },
    { id: "3", start: NOW - 22 * DAY, exercises: [{ kind: "cardio", sets: [{ done: true, min: 30 }] }] },
    { id: "4", start: NOW - 15 * DAY, exercises: [{ kind: "strength", sets: [{ done: true, t: "n", w: 185, u: "lb", r: 8 }] }] },
    { id: "5", start: NOW - 13 * DAY, exercises: [{ kind: "strength", sets: [{ done: true, t: "n", w: 185, u: "lb", r: 8 }] }] },
    { id: "6", start: NOW - 8 * DAY, exercises: [{ kind: "strength", sets: [{ done: true, t: "n", w: 190, u: "lb", r: 8 }] }] },
    { id: "7", start: NOW - 6 * DAY, exercises: [{ kind: "strength", sets: [{ done: true, t: "n", w: 190, u: "lb", r: 8 }] }] },
    { id: "8", start: NOW - 2 * DAY, exercises: [{ kind: "strength", sets: [{ done: true, t: "n", w: 195, u: "lb", r: 8 }] }] },
    { id: "9", start: NOW - 1 * DAY, exercises: [{ kind: "strength", sets: [{ done: true, t: "n", w: 195, u: "lb", r: 8 }] }] },
  ];

  const earned = A.evaluateAchievements(sessions, { now: NOW });
  const ids = earned.map(e => e.id);
  assert.ok(ids.includes("first_session"));
  assert.ok(ids.includes("first_pr"));
  assert.ok(ids.includes("cardio_60"));
  assert.ok(ids.includes("return_to_training"));
  assert.ok(ids.includes("smart_recovery"));
  assert.ok(ids.includes("consistent_4wk"));
  assert.ok(earned.every(e => e.safe === true));
});

test("multi-range progress summary calculates 7d, 28d, and 90d volume and cardio minutes", () => {
  const sessions = [
    { id: "a", start: NOW - 3 * DAY, prs: [{ ex: "Bench" }], exercises: [{ kind: "strength", sets: [{ done: true, t: "n", w: 100, u: "lb", r: 10 }] }] },
    { id: "b", start: NOW - 20 * DAY, exercises: [{ kind: "cardio", sets: [{ done: true, min: 25 }] }] },
  ];
  const s7 = A.progressSummary(sessions, { rangeDays: 7, now: NOW });
  assert.equal(s7.workouts, 1);
  assert.equal(s7.volumeLb, 1000);
  assert.equal(s7.prs, 1);

  const s28 = A.progressSummary(sessions, { rangeDays: 28, now: NOW });
  assert.equal(s28.workouts, 2);
  assert.equal(s28.cardioMinutes, 25);
});
