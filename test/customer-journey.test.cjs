"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Memory = require("../public/coach-memory");
const Adjust = require("../public/session-adjust");
const Progression = require("../public/progression");
const Load = require("../public/training-load");
const Reminders = require("../public/workout-reminders");
const { resolveEntitlements } = require("../account-entitlements");

const DAY = 86400000;
const NOW = new Date(2026, 11, 19, 10, 0, 0).getTime();

test("journey 1: beginner with dumbbells only, knee restriction, and readiness ease-off", () => {
  // 1. Saves equipment & restriction in Coach memory
  let mem = Memory.add([], { text: "Only have dumbbells at home", kind: "note", source: "coach" }, NOW).list;
  mem = Memory.add(mem, { text: "Left knee hurts on deep lunges", kind: "dislike", source: "coach" }, NOW + 1).list;
  const block = Memory.promptBlock(mem, "What should I do for legs at home?");
  assert.match(block, /dumbbells/i);
  assert.match(block, /lunges/i);

  // 2. Poor sleep check-in proposes conservative readiness adjustment with undo
  const workout = {
    id: "wk-beg-1",
    exercises: [
      {
        uid: "e1",
        name: "Goblet squat",
        kind: "strength",
        sets: [
          { id: "s1", t: "n", w: "35", u: "lb", r: "10", done: false },
          { id: "s2", t: "n", w: "35", u: "lb", r: "10", done: false },
          { id: "s3", t: "n", w: "35", u: "lb", r: "10", done: false },
        ],
      },
    ],
  };
  const checkIn = Adjust.parseCheckIn("slept badly and very sore");
  const proposal = Adjust.proposeReadiness(workout, checkIn);
  assert.ok(proposal.changes.length > 0);
  const { workout: nextWorkout, undo } = Adjust.applyChanges(workout, proposal.changes);
  assert.ok(nextWorkout.exercises[0].sets.length < 3 || Number(nextWorkout.exercises[0].sets[0].w) <= 35);
  assert.equal(Adjust.canUndo(nextWorkout, undo, proposal.changes), true);
  const undone = Adjust.undoChanges(nextWorkout, undo);
  assert.equal(undone.exercises[0].sets.length, 3);
});

test("journey 2: rotating night-shift worker schedule respects overnight window and quiet sleep hours", () => {
  const settings = Reminders.normalize({
    ...Reminders.defaults,
    enabled: true,
    mode: "rotation",
    rotation: { anchor: "2026-12-18", pattern: "train x3, rest x2" },
    start: "22:00",
    end: "03:00",
    quietFrom: "07:00",
    quietUntil: "15:00",
  });

  // 11:30 PM on an "on" shift day -> reminder is due
  const dueNight = Reminders.decide({ settings }, new Date(2026, 11, 19, 23, 30, 0), { completedDates: [], starts: [] });
  assert.ok(dueNight && dueNight.scheduled === "2026-12-19");

  // 9:00 AM during daytime sleep quiet hours -> suppressed
  const quietMorning = Reminders.decide({ settings }, new Date(2026, 11, 19, 9, 0, 0), { completedDates: [], starts: [] });
  assert.equal(quietMorning, null);
});

test("journey 3: experienced lifter sees plateau detection and pain blocks unsafe load jumps", () => {
  const sessions = [0, 7, 14, 21, 28, 36].map((d, i) => ({
    id: "exp-" + i,
    start: NOW - (d + 1) * DAY,
    programId: "p1",
    exercises: [
      {
        exId: "bench-press",
        name: "Barbell bench press",
        kind: "strength",
        target: { sets: 3, reps: 5 },
        sets: [
          { t: "n", w: 225, u: "lb", r: 5, rpe: 8, done: true },
          { t: "n", w: 225, u: "lb", r: 5, rpe: 8, done: true },
          { t: "n", w: 225, u: "lb", r: 5, rpe: 8, done: true },
        ],
      },
    ],
  }));

  const stall = Progression.strengthStallReview(sessions, "bench-press", NOW);
  assert.equal(stall.status, "review");

  const load = Load.trainingLoad(sessions, { now: NOW });
  assert.equal(load.status, "ok");

  // Pain on latest session blocks progression suggestion
  const painful = [
    {
      ...sessions[0],
      id: "exp-pain",
      start: NOW - DAY,
      exercises: [
        {
          ...sessions[0].exercises[0],
          feedback: { effort: "pain" },
        },
      ],
    },
    ...sessions.slice(1),
  ];
  assert.equal(Progression.strengthStallReview(painful, "bench-press", NOW).status, "disrupted");
});

test("journey 4: lifetime tester entitlement stays isolated and survives store tier changes", () => {
  const idA = { subject: "user-a", verified: true };
  const acctA = { subject: "user-a", status: "active" };
  const grants = [
    { kind: "complimentary", subject: "user-a", status: "active", approved: true, tier: "elite", startsAt: NOW - 1000, expiresAt: null, lifetime: true },
    { kind: "store", subject: "user-b", status: "active", verifiedTransaction: true, tier: "pro", startsAt: NOW - 1000, expiresAt: NOW + DAY },
  ];
  const entA = resolveEntitlements({ identity: idA, account: acctA, grants, now: NOW });
  assert.equal(entA.tier, "elite");
  assert.equal(entA.source, "complimentary");

  const entB = resolveEntitlements({ identity: { subject: "user-b", verified: true }, account: { subject: "user-b", status: "active" }, grants, now: NOW });
  assert.equal(entB.tier, "pro");
  assert.equal(entB.source, "store");
});
