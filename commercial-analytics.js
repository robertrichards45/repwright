"use strict";

// BeyondRep Privacy-Conscious Commercial Analytics & Referral Attribution Module (Sections 101 & 102).
// Stores ONLY aggregated counts and hashed anonymous cohort tokens — zero raw PII, zero emails,
// zero active financial obligations or automated commissions without explicit owner authorization.
const { createHash } = require("node:crypto");

const ALLOWED_EVENTS = new Set([
  "onboarding_started",
  "onboarding_completed",
  "workout_completed",
  "coach_turn",
  "voice_session",
  "weekly_review",
  "monthly_review",
  "defect_reported",
  "trial_started",
  "subscription_converted",
  "subscription_churned",
]);

function hashCohort(raw) {
  const s = String(raw || "").trim();
  if (!s) return "anon";
  return createHash("sha256").update(`rw_cohort_v1:${s}`).digest("hex").slice(0, 16);
}

function cleanCode(raw) {
  const s = String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
  return s.length >= 3 ? s : "";
}

function createCommercialAnalytics() {
  const counts = Object.create(null);
  const activeCohorts = new Set();
  const referrals = new Map(); // code -> { code, partnerType, signups: Set, conversions: Set, activeCommission: false }

  function recordEvent(eventName, { actorId = "", tier = "essential", now = Date.now() } = {}) {
    if (!ALLOWED_EVENTS.has(eventName)) return { ok: false, reason: "unsupported_event" };
    counts[eventName] = (counts[eventName] || 0) + 1;
    const cohort = hashCohort(actorId);
    if (cohort !== "anon") activeCohorts.add(cohort);
    const tierKey = `tier_${String(tier || "essential").toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    counts[tierKey] = (counts[tierKey] || 0) + 1;
    return { ok: true, event: eventName, at: now };
  }

  function recordReferral(codeRaw, { actorId = "", partnerType = "referral", converted = false } = {}) {
    const code = cleanCode(codeRaw);
    if (!code) return { ok: false, reason: "invalid_code" };
    const cohort = hashCohort(actorId);
    if (!referrals.has(code)) {
      referrals.set(code, {
        code,
        partnerType: ["referral", "gym", "affiliate", "promo"].includes(partnerType) ? partnerType : "referral",
        signups: new Set(),
        conversions: new Set(),
        commissionEnabled: false, // Owner authorization required before activating financial obligations
      });
    }
    const rec = referrals.get(code);
    if (cohort !== "anon") {
      rec.signups.add(cohort);
      if (converted) rec.conversions.add(cohort);
    }
    return { ok: true, code, signups: rec.signups.size, conversions: rec.conversions.size, commissionEnabled: false };
  }

  function summarize() {
    const started = counts.onboarding_started || 0;
    const completed = counts.onboarding_completed || 0;
    const trials = counts.trial_started || 0;
    const converted = counts.subscription_converted || 0;
    return {
      privacy: "zero_pii_hashed_cohorts",
      activeCohorts: activeCohorts.size,
      events: { ...counts },
      funnels: {
        onboardingCompletionRatePct: started > 0 ? Math.round((completed / started) * 100) : null,
        trialConversionRatePct: trials > 0 ? Math.round((converted / trials) * 100) : null,
      },
      referrals: [...referrals.values()].map(r => ({
        code: r.code,
        partnerType: r.partnerType,
        signups: r.signups.size,
        conversions: r.conversions.size,
        commissionEnabled: r.commissionEnabled,
      })),
    };
  }

  return { recordEvent, recordReferral, summarize, ALLOWED_EVENTS };
}

module.exports = { createCommercialAnalytics, hashCohort, cleanCode };
