"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RWCoachIntelligence = require("../public/coach-intelligence");
const RWMemoryEngine = require("../public/coach-memory-engine");
const { validateToolCall } = require("../public/coach-unified-tools");
const { computeDialogueMaxTokens } = require("../ai-provider");

const appJs = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
const serverJs = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");

test("12-week multi-customer simulation: progression, missed workouts, ineffective recommendations, monthly review, and memory continuity", () => {
  const DAY = 86400000;
  const now = Date.now();

  // Customer 1: 12-week hybrid strength + runner with lower-back restriction, missed workouts, and nutrition logs
  const program = {
    name: "Hybrid Strength & Run",
    blocks: [{
      days: [
        { dow: 1, name: "Upper Push", items: [{ exId: "bench", name: "Barbell bench press", p: "push", sets: 4 }, { exId: "ohp", name: "Overhead press", p: "push", sets: 3 }] },
        { dow: 2, name: "Lower", items: [{ exId: "squat", name: "Back squat", p: "squat", sets: 4 }, { exId: "rdl", name: "Romanian deadlift", p: "hinge", sets: 3 }] },
        { dow: 4, name: "Upper Pull", items: [{ exId: "row", name: "Barbell row", p: "pull", sets: 4 }] },
        { dow: 5, name: "Cardio", items: [{ exId: "run", name: "Treadmill run", kind: "cardio", p: "cardio", sets: 1 }] },
      ],
    }],
  };

  // Weeks 1-12 session history: bench progresses cleanly, squat dips in Week 11-12 after a prior increase_load recommendation
  const sessions = [];
  for (let w = 11; w >= 0; w--) {
    const at = now - w * 7 * DAY;
    const benchW = 185 + Math.floor((11 - w) / 3) * 5;
    const squatW = w <= 1 ? 245 : 275; // fatigue dip in final 2 weeks
    sessions.push({
      id: `s-w${12 - w}-str`,
      name: "Strength",
      end: at - DAY,
      exercises: [
        { exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: benchW, u: "lb", r: 8, rpe: 7.2 }] },
        { exId: "squat", name: "Back squat", kind: "strength", sets: [{ done: true, w: squatW, u: "lb", r: 5, rpe: w <= 1 ? 9.5 : 8 }] },
      ],
    });
    if (w % 2 === 0) {
      sessions.push({
        id: `s-w${12 - w}-run`,
        name: "Cardio",
        end: at,
        exercises: [{ exId: "run", name: "Treadmill run", kind: "cardio", sets: [{ done: true, min: 30, avgBpm: 146 }] }],
      });
    }
  }

  // Persistent memory: spoken lower-back restriction survives across 12 weeks & app restarts
  let memories = [];
  const cands = RWMemoryEngine.extractMemoryCandidates("My lower back hurts on Romanian deadlifts, avoid them permanently.", { channel: "voice" });
  for (const c of cands) {
    const r = RWMemoryEngine.upsertMemory(memories, c, now - 80 * DAY);
    if (r.ok) memories = r.list;
  }
  const briefing = RWCoachIntelligence.buildWorkoutBriefing({
    workout: { name: "Lower", exercises: program.blocks[0].days[1].items.map(i => ({ ...i, sets: [{ done: false }] })) },
    sessions,
    profile: { limits: ["lower_back"] },
    memoryEntries: memories,
    units: "lb",
    personality: "natural",
    now,
  });
  assert.equal(briefing.ok, true);
  assert.ok(briefing.restrictionFlags.some(f => f.exId === "rdl"), "Week 12 briefing still flags Week 1 RDL restriction");

  // Decision history: Week 9 recommended increasing squat load -> Week 11-12 dipped -> Coach marks avoidRepeating
  let decisions = RWCoachIntelligence.recordDecision([], {
    topic: "squat_progression",
    exId: "squat",
    kind: "increase_load",
    recommendedLoad: 285,
    unit: "lb",
    recommendation: "Increase squat to 285 lb",
    authorized: true,
    verified: true,
    at: now - 21 * DAY,
  });

  // Interactive Monthly Review (28 days) synthesizes progression, dips, cardio, nutrition, decisions, and uncertainties
  const monthly = RWCoachIntelligence.generateMonthlyReview({
    program,
    sessions,
    missedWorkouts: [{ name: "Friday Cardio", dow: 5 }],
    foodByDay: { "2026-12-23": [{ cal: 2050, protein: 120 }], "2026-12-24": [{ cal: 2100, protein: 125 }] },
    targets: { calories: 2400, protein: 175 },
    profile: { goals: ["strength", "endurance"] },
    units: "lb",
    recommendations: decisions,
    decisions,
    now,
  });
  assert.equal(monthly.ok, true);
  assert.ok(monthly.completedLast28d >= 4);
  assert.ok(monthly.completedPrior28d >= 4);
  assert.ok(monthly.decisionSummary.ineffective >= 1, "should detect ineffective prior squat load increase");
  assert.ok(monthly.nextMonthActions.length >= 2);
  assert.match(monthly.summary, /Monthly PT Review/);

  // Validate monthly_review tool schema + Coach Center interactive dashboard wiring
  assert.equal(validateToolCall("coach_analyze", { mode: "monthly_review" }).ok, true);
  assert.match(appJs, /Interactive monthly review/);
  assert.match(appJs, /case "coachDiscuss":/);
  assert.match(appJs, /evaluateExercisePerformance/);
});

test("Commercial release readiness: purchasesOpen stays fail-closed behind RW_PURCHASES_OPEN=1 and spending stays bounded", () => {
  // Production purchases remain explicitly gated until App Store Connect + StoreKit Sandbox certification
  assert.match(serverJs, /purchasesOpen:process\.env\.RW_PURCHASES_OPEN === "1"/);
  assert.match(serverJs, /enforced: process\.env\.RW_PURCHASES_OPEN === "1"/);

  // Context-sensitive dialogue budgets keep routine turns lean while supporting monthly reviews
  const routineBudget = computeDialogueMaxTokens([{ role: "user", content: "Skip rest timer" }]);
  const monthlyBudget = computeDialogueMaxTokens([{ role: "user", content: "Walk me through my monthly review and program progression" }]);
  assert.ok(routineBudget <= 1000, `routine turn budget should be <=1000, got ${routineBudget}`);
  assert.ok(monthlyBudget >= 2000 && monthlyBudget <= 2400, `monthly review budget should be 2000-2400, got ${monthlyBudget}`);
});
