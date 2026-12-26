"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const RWCoachIntelligence = require("../public/coach-intelligence");
const { validateToolCall } = require("../public/coach-unified-tools");
const { createCommercialAnalytics } = require("../commercial-analytics");

test("Section 31: Equipment-specific loading intelligence distinguishes barbell, dumbbell, machine, and bodyweight", () => {
  const bb = RWCoachIntelligence.normalizeEquipmentLoad({ targetWeight: 225, equipment: "barbell", units: "lb" });
  assert.equal(bb.ok, true);
  assert.equal(bb.loadableWeight, 225);
  assert.deepEqual(bb.perSidePlates, [45, 45]);

  const db = RWCoachIntelligence.normalizeEquipmentLoad({ targetWeight: 50, equipment: "dumbbell", units: "lb", perHand: true });
  assert.equal(db.ok, true);
  assert.equal(db.perHandWeight, 50);
  assert.equal(db.loadableWeight, 100);

  const mach = RWCoachIntelligence.normalizeEquipmentLoad({ targetWeight: 113, equipment: "cable", units: "lb" });
  assert.equal(mach.ok, true);
  assert.equal(mach.loadableWeight, 115);

  const bw = RWCoachIntelligence.normalizeEquipmentLoad({ targetWeight: 0, equipment: "bodyweight" });
  assert.equal(bw.ok, true);
  assert.equal(bw.loadableWeight, 0);
});

test("Section 131: Recovery profile separates observed evidence from uncertainty and never makes medical diagnoses", () => {
  const now = Date.now();
  const DAY = 86400000;
  const sessions = Array.from({ length: 5 }, (_, i) => ({
    end: now - i * DAY,
    exercises: [{ exId: "squat", name: "Back squat", kind: "strength", sets: [{ done: true, w: 225 - i * 5, u: "lb", r: 5, rpe: 9 }] }],
  }));

  const fatigued = RWCoachIntelligence.evaluateRecoveryProfile({
    sessions,
    sleepHours: 5.2,
    reportedFatigue: "high",
    reportedDiscomfort: "tight lower back",
    now,
  });
  assert.equal(fatigued.ok, true);
  assert.equal(fatigued.level, "recover");
  assert.equal(fatigued.medicalDiagnosis, false);
  assert.ok(fatigued.observed.length >= 3);

  const missingSleep = RWCoachIntelligence.evaluateRecoveryProfile({ sessions: [], now });
  assert.equal(missingSleep.level, "ready");
  assert.ok(missingSleep.uncertain.some(u => /sleep/i.test(u)));
});

test("Section 132: Long-term quarterly (90d) and annual (365d) reports compute lift deltas, PRs, cardio, and decision counts", () => {
  const now = Date.now();
  const DAY = 86400000;
  const sessions = [
    { end: now - 80 * DAY, volumeLb: 12000, prs: [], exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 185, u: "lb", r: 8 }] }, { exId: "run", name: "Run", kind: "cardio", sets: [{ done: true, min: 30 }] }] },
    { end: now - 10 * DAY, volumeLb: 14500, prs: [{ name: "Barbell bench press" }], exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 215, u: "lb", r: 8 }] }, { exId: "run", name: "Run", kind: "cardio", sets: [{ done: true, min: 35 }] }] },
    { end: now - 200 * DAY, volumeLb: 10000, prs: [], exercises: [{ exId: "bench", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 165, u: "lb", r: 8 }] }] },
  ];
  const decisions = [{ at: now - 30 * DAY, topic: "bench", recommendation: "+5 lb" }];

  const q = RWCoachIntelligence.generateLongTermReport({ sessions, decisions, period: "quarterly", units: "lb", now });
  assert.equal(q.ok, true);
  assert.equal(q.totalSessions, 2);
  assert.equal(q.totalPrs, 1);
  assert.equal(q.cardioMinutes, 65);
  assert.ok(q.topGains[0].deltaPct > 10);

  const a = RWCoachIntelligence.generateLongTermReport({ sessions, decisions, period: "annual", units: "lb", now });
  assert.equal(a.ok, true);
  assert.equal(a.totalSessions, 3);
  assert.equal(validateToolCall("coach_analyze", { mode: "quarterly_review" }).ok, true);
  assert.equal(validateToolCall("coach_analyze", { mode: "annual_review" }).ok, true);
});

test("Sections 101 & 102: Privacy-conscious commercial analytics & referral attribution store zero PII and keep commissions off", () => {
  const ca = createCommercialAnalytics();
  ca.recordEvent("onboarding_started", { actorId: "user@example.com" });
  ca.recordEvent("onboarding_completed", { actorId: "user@example.com" });
  ca.recordEvent("trial_started", { actorId: "user@example.com", tier: "pro" });
  ca.recordEvent("subscription_converted", { actorId: "user@example.com", tier: "pro" });
  ca.recordReferral("GYM-IRON-2026", { actorId: "user@example.com", partnerType: "gym", converted: true });

  const sum = ca.summarize();
  assert.equal(sum.privacy, "zero_pii_hashed_cohorts");
  assert.equal(sum.funnels.onboardingCompletionRatePct, 100);
  assert.equal(sum.funnels.trialConversionRatePct, 100);
  assert.equal(sum.referrals[0].code, "GYM-IRON-2026");
  assert.equal(sum.referrals[0].commissionEnabled, false, "commissions must remain disabled without owner authorization");
  assert.doesNotMatch(JSON.stringify(sum), /user@example\.com/, "raw PII must never appear in analytics summary");
});
