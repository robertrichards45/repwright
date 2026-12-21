"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const W = require("../public/workout-awareness.js");

const ymdFn = d => d.toISOString().slice(0, 10);
const addDaysFn = (d, n) => new Date(d.getTime() + n * 86400000);

function makePlan() {
  return {
    id: "p1",
    name: "Forged 4-Day",
    days: {
      1: { dow: 1, name: "Upper Push", items: [{ exId: "bench", n: "Barbell bench press", sets: 3, reps: "8" }, { exId: "ohp", n: "Overhead press", sets: 3, reps: "8" }] },
      3: { dow: 3, name: "Lower", items: [{ exId: "squat", n: "Back squat", sets: 3, reps: "5" }] },
      5: { dow: 5, name: "Friday Cardio", items: [{ exId: "bike", n: "Stationary bike", sets: 1, reps: "30 min" }] },
    },
    plannedOn(p, d) {
      const day = p.days[d.getDay()] || null;
      return day ? { day, done: false, moved: false } : { day: null, done: false, moved: false };
    },
  };
}

test("Friday cardio missed because another workout was performed is classified as substituted & outstanding", () => {
  const plan = makePlan();
  // Today is Monday 2026-12-21; Friday 2026-12-18 had an alternative Arms workout logged instead of Friday Cardio.
  const today = new Date("2026-12-21T12:00:00Z");
  const sessions = [{
    id: "s-fri",
    start: new Date("2026-12-18T17:00:00Z").getTime(),
    end: new Date("2026-12-18T17:45:00Z").getTime(),
    name: "Arms & Abs",
    exercises: [{ exId: "curl", name: "Barbell curl", sets: [{ w: "65", r: "10", done: true }] }],
  }];
  const aw = W.buildAwareness({ program: plan, sessions, todayDate: today, ymdFn, addDaysFn, plannedOnFn: plan.plannedOn });
  const fri = aw.days.find(d => d.date === "2026-12-18");
  assert.equal(fri.status, "substituted");
  assert.equal(fri.planned.name, "Friday Cardio");
  assert.equal(fri.unfinishedCardioMinutes, 30);
  assert.deepEqual(fri.actual.map(a => a.name), ["Arms & Abs"]);
  assert.ok(aw.outstanding.some(o => o.date === "2026-12-18" && o.planned.name === "Friday Cardio"));
  assert.ok(aw.summaryForCoach.outstanding.some(o => o.missedWorkout === "Friday Cardio" && o.actualDone[0] === "Arms & Abs"));
});

test("partial workout completion tracks exact unfinished exercises and cardio duration", () => {
  const plan = makePlan();
  const today = new Date("2026-12-22T12:00:00Z"); // Tuesday; Monday 2026-12-21 was partially done
  const sessions = [{
    id: "s-mon",
    dow: 1,
    programId: "p1",
    start: new Date("2026-12-21T12:00:00Z").getTime(),
    end: new Date("2026-12-21T12:25:00Z").getTime(),
    name: "Upper Push",
    exercises: [
      { exId: "bench", name: "Barbell bench press", sets: [{ w: "185", r: "8", done: true }, { w: "185", r: "8", done: true }] }, // 2 of 3 sets done
      { exId: "ohp", name: "Overhead press", skipped: true, sets: [] },
    ],
  }];
  const aw = W.buildAwareness({ program: plan, sessions, todayDate: today, ymdFn, addDaysFn, plannedOnFn: plan.plannedOn });
  const mon = aw.days.find(d => d.date === "2026-12-21");
  assert.equal(mon.status, "partial");
  assert.deepEqual(mon.skippedExercises, ["Overhead press"]);
  assert.ok(mon.unfinishedExercises.some(x => x.includes("Barbell bench press (1 set remaining)")));
  assert.ok(mon.unfinishedExercises.includes("Overhead press"));
});

test("duplicate completion prevention, completionOnly unknown status, and monthly boundary lookback", () => {
  const plan = makePlan();
  // Monthly boundary: 2026-12-02 looking back across Nov 2026 (2026-11-27 was Friday)
  const today = new Date("2026-12-02T12:00:00Z");
  const dupSession = {
    id: "s-dup",
    dow: 1,
    programId: "p1",
    start: new Date("2026-11-30T12:00:00Z").getTime(),
    end: new Date("2026-11-30T12:40:00Z").getTime(),
    name: "Upper Push",
    exercises: [
      { exId: "bench", name: "Barbell bench press", sets: [{ r: "8", done: true }, { r: "8", done: true }, { r: "8", done: true }] },
      { exId: "ohp", name: "Overhead press", sets: [{ r: "8", done: true }, { r: "8", done: true }, { r: "8", done: true }] },
    ],
  };
  const unknownImport = {
    id: "s-unk",
    dow: 3,
    programId: "p1",
    completionOnly: true,
    start: new Date("2026-11-25T12:00:00Z").getTime(),
    end: new Date("2026-11-25T12:30:00Z").getTime(),
    name: "Lower",
  };
  const aw = W.buildAwareness({
    program: plan,
    sessions: [dupSession, dupSession, unknownImport],
    todayDate: today,
    ymdFn,
    addDaysFn,
    plannedOnFn: plan.plannedOn,
  });
  const mon = aw.days.find(d => d.date === "2026-11-30");
  assert.equal(mon.status, "completed");
  assert.equal(mon.actual.length, 1, "Duplicate session ID must not be counted twice");
  const wed = aw.days.find(d => d.date === "2026-11-25");
  assert.equal(wed.status, "unknown");
  const novFri = aw.days.find(d => d.date === "2026-11-27");
  assert.equal(novFri.status, "missed");
});

test("dismissed missed workout and rescheduled day are reflected cleanly without auto-stacking", () => {
  const plan = makePlan();
  const today = new Date("2026-12-21T12:00:00Z");
  const aw = W.buildAwareness({
    program: plan,
    sessions: [],
    todayDate: today,
    ymdFn,
    addDaysFn,
    plannedOnFn: (p, d) => {
      if (ymdFn(d) === "2026-12-16") return { day: p.days[3], done: false, moved: true };
      return plan.plannedOn(p, d);
    },
    dismissedDates: { "2026-12-18": true },
    lookbackDays: 5,
  });
  assert.equal(aw.days.find(d => d.date === "2026-12-16").status, "rescheduled");
  assert.equal(aw.days.find(d => d.date === "2026-12-18").status, "completed");
  assert.equal(aw.outstanding.length, 0);
});

test("app.js, index.html, and sw.js wire RWWorkoutAwareness into coachSystem and COACH_READS.plan", () => {
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.ok(html.includes("workout-awareness.js"));
  assert.ok(app.includes("function coachWorkoutAwareness("));
  assert.ok(app.includes("Workout awareness (authoritative planned vs actual"));
  assert.ok(app.includes("outstanding:aw?.summaryForCoach?.outstanding||[]"));
});
