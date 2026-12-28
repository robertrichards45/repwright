"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../public/coach-proactive.js");
const { computeDialogueMaxTokens } = require("../ai-provider.js");

const NOW = Date.parse("2026-12-27T12:00:00Z");

test("preWorkoutReadiness respects recent recoveryCheckIn pain, high fatigue, soreness, and short sleep", () => {
  const painReadiness = P.preWorkoutReadiness({
    state: { recoveryCheckIn: { fatigue: 2, soreness: 2, sleepHours: 7, pain: true, updatedAt: NOW - 3600000 } },
    sessions: [],
    now: NOW,
  });
  assert.equal(painReadiness.level, "ease");
  assert.ok(painReadiness.signals.some(s => /pain/i.test(s)));

  const tiredReadiness = P.preWorkoutReadiness({
    state: { recoveryCheckIn: { fatigue: 4, soreness: 3, sleepHours: 4.5, pain: false, updatedAt: NOW - 3600000 } },
    sessions: [],
    now: NOW,
  });
  assert.equal(tiredReadiness.level, "ease");
  assert.ok(tiredReadiness.signals.some(s => /4\.5h|sleep/i.test(s)));

  const soreReadiness = P.preWorkoutReadiness({
    state: { recoveryCheckIn: { fatigue: 2, soreness: 4, sleepHours: 7, pain: false, updatedAt: NOW - 3600000 } },
    sessions: [],
    now: NOW,
  });
  assert.equal(soreReadiness.level, "moderate");

  // Stale check-in (>48h old) does not permanently hold back readiness
  const staleReadiness = P.preWorkoutReadiness({
    state: { recoveryCheckIn: { fatigue: 5, soreness: 5, sleepHours: 4, pain: true, updatedAt: NOW - 72 * 3600000 } },
    sessions: [],
    now: NOW,
  });
  assert.equal(staleReadiness.level, "ready");
});

test("periodReview uses active currentWeek block instead of always reading block 0", () => {
  const program = {
    blocks: [
      { weeks: [1, 2, 3, 4], days: [{ dow: 1, items: [{}] }, { dow: 2, items: [{}] }, { dow: 3, items: [{}] }, { dow: 4, items: [{}] }, { dow: 5, items: [{}] }] },
      { weeks: [5, 6, 7, 8], days: [{ dow: 1, items: [{}] }, { dow: 4, items: [{}] }] },
    ],
  };
  const sessions = [
    { start: NOW - 2 * 86400000, end: NOW - 2 * 86400000 + 3600000, exercises: [] },
    { start: NOW - 5 * 86400000, end: NOW - 5 * 86400000 + 3600000, exercises: [] },
  ];
  const rev = P.periodReview({ sessions, program, period: "weekly", currentWeek: 6, now: NOW });
  assert.equal(rev.expectedWorkouts, 2);
  assert.equal(rev.adherencePct, 100);
});

test("responseContract handles empty arrays cleanly and needsFirstPassRecovery catches polite multi-question intake replies", () => {
  assert.equal(P.responseContract({ nutrition: [] }).evidencePolicy.hasNutritionEvidence, false);
  assert.equal(P.responseContract({ nutrition: { "2026-12-27": [] } }).evidencePolicy.hasNutritionEvidence, false);
  assert.equal(P.responseContract({ nutrition: { "2026-12-26": [{ name: "Eggs", cal: 150 }] } }).evidencePolicy.hasNutritionEvidence, true);

  // Polite filler intro + 3 intake questions must trigger first-pass recovery
  assert.equal(P.needsFirstPassRecovery(
    "Can you analyze my running posture and give me an adaptive plan around work?",
    "I'd be happy to help you analyze your running form and build a plan tailored to you. What is your weekly mileage? What pace are you running? Do you have knee pain?"
  ), true);

  // Actionable coaching with a single follow-up question must NOT trigger recovery
  assert.equal(P.needsFirstPassRecovery(
    "Can you analyze my running posture and give me an adaptive plan around work?",
    "Focus on quick light steps (~175 spm) and a slight ankle lean, and run 3 days/wk (2 easy, 1 long). If work forces a miss, drop one easy run. What days fit your schedule?"
  ), false);
});

test("computeDialogueMaxTokens grants 6000 headroom on complex unified-tool turns while keeping routine turns lean", () => {
  assert.equal(computeDialogueMaxTokens([{ role: "user", content: "Log 8 reps at 185" }]), 950);
  assert.equal(computeDialogueMaxTokens([{ role: "user", content: "Build me an adaptive running plan that adjusts to missed work sessions" }], { unifiedTools: true }), 6000);
  assert.equal(computeDialogueMaxTokens([{ role: "user", content: "Fix my running posture and analyze my knee recovery" }], { unifiedTools: true }), 6000);
  assert.equal(computeDialogueMaxTokens([{ role: "user", content: "Give me a full weekly review and reorganize my 4-day training program" }]), 2200);
});
