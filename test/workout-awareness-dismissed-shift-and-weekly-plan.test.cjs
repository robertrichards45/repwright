"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const W = require("../public/workout-awareness.js");
const CI = require("../public/coach-intelligence.js");

const ymdFn = d => d.toISOString().slice(0, 10);
const addDaysFn = (d, n) => new Date(d.getTime() + n * 86400000);

function makePlan() {
  return {
    id: "p1",
    name: "Upper/Lower",
    days: {
      1: { dow: 1, name: "Upper A", items: [{ exId: "bench", n: "Barbell bench press", sets: 3, reps: "8" }] },
      2: { dow: 2, name: "Lower A", items: [{ exId: "squat", n: "Back squat", sets: 3, reps: "5" }] },
      5: { dow: 5, name: "Upper B", items: [{ exId: "row", n: "Seated cable row", sets: 3, reps: "10" }] },
    },
    plannedOn(p, d) {
      const day = p.days[d.getDay()] || null;
      return day ? { day, done: false, moved: false } : { day: null, done: false, moved: false };
    },
  };
}

test("buildAwareness honors S.missedDismissed and planActivatedOn so Coach stops nagging about dismissed or pre-activation days", () => {
  const plan = makePlan();
  // Thursday 2026-12-24; Monday of that week is 2026-12-21 (Mon dow=1, Tue dow=2)
  const today = new Date("2026-12-24T12:00:00Z");
  const aw = W.buildAwareness({
    program: plan,
    sessions: [],
    todayDate: today,
    ymdFn,
    addDaysFn,
    plannedOnFn: plan.plannedOn,
    missedDismissed: { "2026-12-21": [2] }, // Tuesday dismissed
    planActivatedOn: "2026-12-22",          // Plan activated Tuesday -> Monday wasn't active yet
    lookbackDays: 6,
  });
  assert.equal(aw.outstanding.length, 0, "Neither pre-activation Monday nor dismissed Tuesday should be outstanding");
});

test("buildAwareness honors sessionDayFn for night-shift post-midnight workouts", () => {
  const plan = makePlan();
  // Wednesday 2026-12-23; athlete trained Monday's Upper A at 01:30 AM Tuesday (logical workout day = 2026-12-21)
  const today = new Date("2026-12-23T12:00:00Z");
  const shiftSession = {
    id: "s-night",
    dow: 1,
    programId: "p1",
    start: new Date("2026-12-22T01:30:00Z").getTime(),
    end: new Date("2026-12-22T02:15:00Z").getTime(),
    name: "Upper A",
    exercises: [{ exId: "bench", name: "Barbell bench press", sets: [{ r: "8", done: true }, { r: "8", done: true }, { r: "8", done: true }] }],
  };
  const aw = W.buildAwareness({
    program: plan,
    sessions: [shiftSession],
    todayDate: today,
    ymdFn,
    addDaysFn,
    plannedOnFn: plan.plannedOn,
    sessionDayFn: () => "2026-12-21",
    planActivatedOn: "2026-12-21",
    lookbackDays: 3,
  });
  assert.equal(aw.days.find(d => d.date === "2026-12-21").status, "completed");
  assert.equal(aw.days.find(d => d.date === "2026-12-22").status, "missed");
});

test("summaryForCoach.outstanding feeds planWeeklyRecovery directly with valid name, day, dow, and lower-body focus", () => {
  const plan = makePlan();
  // Wednesday 2026-12-23; Tuesday Lower A was missed, Monday Upper A was completed
  const today = new Date("2026-12-23T12:00:00Z");
  const monDone = {
    id: "s-mon",
    dow: 1,
    programId: "p1",
    start: new Date("2026-12-21T16:00:00Z").getTime(),
    end: new Date("2026-12-21T16:45:00Z").getTime(),
    name: "Upper A",
    exercises: [{ exId: "bench", name: "Barbell bench press", sets: [{ r: "8", done: true }, { r: "8", done: true }, { r: "8", done: true }] }],
  };
  const aw = W.buildAwareness({
    program: plan,
    sessions: [monDone],
    todayDate: today,
    ymdFn,
    addDaysFn,
    plannedOnFn: plan.plannedOn,
    planActivatedOn: "2026-12-21",
    lookbackDays: 3,
  });
  assert.equal(aw.summaryForCoach.outstanding.length, 1);
  const missed = aw.summaryForCoach.outstanding[0];
  assert.equal(missed.missedWorkout, "Lower A");
  assert.equal(missed.weekday, "Tuesday");
  assert.equal(missed.dow, 2);

  // Feeds planWeeklyRecovery cleanly without "undefined" or misclassifying Lower A as upper!
  const recovery = CI.planWeeklyRecovery({
    plannedDays: Object.values(plan.days),
    missedWorkouts: aw.summaryForCoach.outstanding,
    todayDow: 3,
  });
  assert.equal(recovery.ok, true);
  assert.equal(recovery.strategy, "shift_to_open_rest_day");
  assert.equal(recovery.operations[0].from, "Tuesday");
  assert.doesNotMatch(recovery.explanation, /undefined/);
  assert.match(recovery.explanation, /Lower A.*lower/i);
});
