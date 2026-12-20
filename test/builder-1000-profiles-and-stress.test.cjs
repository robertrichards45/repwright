const test = require("node:test");
const assert = require("node:assert");
const { performance } = require("node:perf_hooks");
const {
  logicalWorkoutDay,
  restructureWeek,
  validateProgrammingConstraints,
  buildCardioSegments,
  preserveSplitDecision,
} = require("../public/adaptive-schedule");
const { assessReadiness } = require("../public/readiness-engine");
const { buildUnifiedHealthSnapshot } = require("../public/unified-health");
const { evaluateAchievements, progressSummary } = require("../public/coach-achievements");

test("1,080 varied customer profiles validate programming constraints, split preservation, and cardio segments", () => {
  const goals = ["strength", "muscle", "fat_loss", "recomp", "endurance", "mobility", "military", "law_enforcement", "healthy_aging"];
  const daysList = [2, 3, 4, 5, 6];
  const minsList = [20, 30, 45, 60];
  const ages = [22, 42, 68];
  const cardioFlags = [
    { noOutdoor: true, noRunning: false, lowImpactOnly: false, multiMachine: false },
    { noOutdoor: true, noRunning: true, lowImpactOnly: true, multiMachine: true },
  ];

  let count = 0;
  const started = performance.now();
  for (const primaryGoal of goals) {
    for (const daysPerWeek of daysList) {
      for (const sessionMinutes of minsList) {
        for (const age of ages) {
          for (const cf of cardioFlags) {
            const validated = validateProgrammingConstraints({
              primaryGoal,
              secondaryGoals: ["general_health"],
              daysPerWeek,
              sessionMinutes,
              age,
              ...cf,
            });
            assert.strictEqual(validated.usesCardioTimeOrDistance, true);
            assert.ok(validated.daysPerWeek >= 1 && validated.daysPerWeek <= 7);
            if (cf.noOutdoor) assert.ok(!validated.allowedCardioModalities.includes("outdoor_run"));
            if (cf.noRunning || cf.lowImpactOnly) assert.ok(!validated.allowedCardioModalities.includes("treadmill_run"));

            const segs = buildCardioSegments({
              totalMinutes: sessionMinutes,
              allowedModalities: validated.allowedCardioModalities,
              maxPerMachine: 15,
              multiMachine: cf.multiMachine,
            });
            assert.ok(segs.length >= 1);
            assert.ok(segs.reduce((s, x) => s + x.minutes, 0) <= sessionMinutes);

            const splitKeep = preserveSplitDecision({ currentSplit: "upper_lower" });
            assert.strictEqual(splitKeep.preserve, true);
            count++;
          }
        }
      }
    }
  }
  const elapsedMs = performance.now() - started;
  assert.strictEqual(count, 1080);
  assert.ok(elapsedMs < 1000, `Expected <1000ms for 1,080 profiles, took ${elapsedMs.toFixed(1)}ms`);
});

test("Extended 120-day workout stress: readiness, unified health, achievements, and 4 AM rollover", () => {
  const now = Date.UTC(2026, 11, 19, 14, 0, 0);
  const sessions = Array.from({ length: 120 }, (_, i) => ({
    id: `s_${i}`,
    start: now - i * 86400_000,
    end: now - i * 86400_000 + 2700_000,
    prs: i % 10 === 0 ? [{ ex: "bench", weight: 185 }] : [],
    exercises: [{
      kind: "strength",
      exId: "bench",
      sets: [{ done: true, t: "n", w: 185, r: 5 }, { done: true, t: "n", w: 185, r: 5 }],
    }],
  }));

  const started = performance.now();
  const readiness = assessReadiness({ sessions, checkIn: { fatigue: 2, soreness: 2, stress: 2, sleepHours: 7.5 }, now });
  const unified = buildUnifiedHealthSnapshot({ sessions, now });
  const achievements = evaluateAchievements(sessions);
  const summary90 = progressSummary(sessions, { rangeDays: 90, now });
  const elapsedMs = performance.now() - started;

  assert.ok(readiness.score >= 10 && readiness.score <= 100);
  assert.strictEqual(unified.training.loadStatus, "ok");
  assert.ok(achievements.some(a => a.earned));
  assert.ok(summary90.workouts >= 85);
  assert.ok(elapsedMs < 500, `Expected <500ms for 120-day stress evaluation, took ${elapsedMs.toFixed(1)}ms`);

  // 4 AM rollover checks (1:30 AM and 3:59 AM belong to preceding workout day)
  const early130 = new Date(2026, 11, 19, 1, 30, 0);
  const early359 = new Date(2026, 11, 19, 3, 59, 0);
  const at0400 = new Date(2026, 11, 19, 4, 0, 0);
  assert.strictEqual(logicalWorkoutDay(early130, "04:00"), "2026-12-18");
  assert.strictEqual(logicalWorkoutDay(early359, "04:00"), "2026-12-18");
  assert.strictEqual(logicalWorkoutDay(at0400, "04:00"), "2026-12-19");

  const rebal = restructureWeek({ plannedDays: [{ dow: 1, name: "Upper" }], currentDow: 3 });
  assert.strictEqual(rebal.schedule.length, 1);
  assert.strictEqual(rebal.schedule[0].assignedDow, 3);
});
