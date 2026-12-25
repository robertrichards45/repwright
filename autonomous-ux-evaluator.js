"use strict";

const UX_PERSONAS = [
  { id: "novice", experience: "novice", technicalAbility: "low", ageBand: "45_plus", accessibility: "none", viewport: [390, 844] },
  { id: "power_user", experience: "advanced", technicalAbility: "high", ageBand: "18_34", accessibility: "none", viewport: [430, 932] },
  { id: "large_text", experience: "intermediate", technicalAbility: "medium", ageBand: "55_plus", accessibility: "large_text", viewport: [390, 844] },
  { id: "reduced_motion", experience: "intermediate", technicalAbility: "medium", ageBand: "35_54", accessibility: "reduced_motion", viewport: [390, 844] },
  { id: "one_handed", experience: "intermediate", technicalAbility: "medium", ageBand: "18_34", accessibility: "one_handed", viewport: [375, 812] },
  { id: "cardio_first", experience: "intermediate", technicalAbility: "low", ageBand: "35_54", accessibility: "none", viewport: [390, 844] },
  { id: "strength_first", experience: "advanced", technicalAbility: "medium", ageBand: "35_54", accessibility: "none", viewport: [390, 844] },
  { id: "small_screen", experience: "novice", technicalAbility: "medium", ageBand: "55_plus", accessibility: "large_text", viewport: [320, 568] },
];

const UX_TASKS = [
  { id: "open_more", hash: "more", feature: "navigation" },
  { id: "open_today", hash: "today", feature: "workout" },
  { id: "open_train", hash: "train", feature: "workout" },
  { id: "open_coach", hash: "coach", feature: "coach" },
  { id: "open_fuel", hash: "fuel", feature: "nutrition" },
  { id: "open_history", hash: "history", feature: "progress" },
  { id: "open_settings", hash: "settings", feature: "settings" },
  { id: "open_library", hash: "library", feature: "library" },
];

function seededRandom(seed) {
  let value = Number(seed) >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function createUxCampaign({ seed = Date.now(), count = UX_PERSONAS.length } = {}) {
  const random = seededRandom(seed);
  const profiles = UX_PERSONAS.slice().sort(() => random() - 0.5).slice(0, Math.max(1, Math.min(UX_PERSONAS.length, Number(count) || UX_PERSONAS.length)));
  return {
    id: `ux_${(Number(seed) >>> 0).toString(36)}`,
    seed: Number(seed) >>> 0,
    profiles: profiles.map(persona => {
      const tasks = UX_TASKS.slice().sort(() => random() - 0.5).slice(0, 3);
      return { ...persona, tasks };
    }),
  };
}

function bounded(value, min = 0, max = 1) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
}

function normalizeUxReport(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.sessions) || raw.sessions.length === 0) {
    return { ok: false, error: "UX evaluator returned no real browser sessions." };
  }
  const sessions = raw.sessions.filter(session => session && typeof session === "object" && session.personaId && session.taskId).map(session => ({
    personaId: String(session.personaId).slice(0, 60),
    taskId: String(session.taskId).slice(0, 80),
    feature: String(session.feature || "app").slice(0, 40),
    completed: session.completed === true,
    durationMs: Math.max(0, Math.min(600000, Number(session.durationMs) || 0)),
    taps: Math.max(0, Math.min(500, Number(session.taps) || 0)),
    navigationErrors: Math.max(0, Math.min(100, Number(session.navigationErrors) || 0)),
    frustrationSignals: Math.max(0, Math.min(100, Number(session.frustrationSignals) || 0)),
    accessibilityViolations: Array.isArray(session.accessibilityViolations) ? session.accessibilityViolations.map(v => String(v).slice(0, 120)).slice(0, 20) : [],
    overflow: Array.isArray(session.overflow) ? session.overflow.map(v => String(v).slice(0, 120)).slice(0, 20) : [],
    persistentStateVerified: session.persistentStateVerified === true,
    focusSelector: session.focusSelector ? String(session.focusSelector).slice(0, 120) : "",
    focusTargetPass: session.focusTargetPass === true,
    evidence: [
      String(session.evidence || "browser task evidence").replace(/[\r\n]/g, " "),
      session.accessibilityViolations.length ? `small-targets=${session.accessibilityViolations.join(",").slice(0, 120)}` : "",
      session.overflow.length ? `overflow=${session.overflow.join(",").slice(0, 120)}` : "",
    ].filter(Boolean).join("; ").slice(0, 240),
  }));
  if (!sessions.length) return { ok: false, error: "UX evaluator returned no valid sessions." };
  const count = sessions.length;
  const average = key => sessions.reduce((sum, session) => sum + session[key], 0) / count;
  const completed = sessions.filter(session => session.completed).length;
  const findings = [];
  for (const session of sessions) {
    if (!session.completed || session.navigationErrors > 0 || session.accessibilityViolations.length || session.overflow.length || (session.focusSelector && !session.focusTargetPass)) {
      const kind = session.focusSelector && !session.focusTargetPass ? "accessibility" : session.accessibilityViolations.length ? "accessibility" : session.overflow.length ? "layout" : session.navigationErrors > 0 ? "navigation" : "usability";
      findings.push({
        code: `ux.${kind}`,
        feature: session.feature,
        severity: session.accessibilityViolations.length || session.navigationErrors > 0 ? "normal" : "low",
        scenario: `${session.personaId} could not complete ${session.taskId}`,
        rootCause: kind,
        expectedBehavior: `The ${session.taskId} workflow completes on the tested device profile and preserves the intended screen state.`,
        actualClass: session.focusSelector && !session.focusTargetPass ? "focus_target_failed" : session.accessibilityViolations.length ? "accessibility_violation" : session.overflow.length ? "content_overflow" : "workflow_not_completed",
        evidence: session.evidence,
        regressionTest: "test/autonomous-ux-evaluator.test.cjs",
      });
    }
  }
  return {
    ok: true,
    campaignId: String(raw.campaignId || "ux_unknown").slice(0, 80),
    sessions,
    metrics: {
      taskCompletionRate: completed / count,
      averageDurationMs: average("durationMs"),
      averageTaps: average("taps"),
      navigationErrorRate: sessions.reduce((sum, session) => sum + Math.min(1, session.navigationErrors), 0) / count,
      frustrationRate: sessions.reduce((sum, session) => sum + Math.min(1, session.frustrationSignals), 0) / count,
      accessibilityPassRate: sessions.filter(session => session.accessibilityViolations.length === 0 && (!session.focusSelector || session.focusTargetPass)).length / count,
      layoutPassRate: sessions.filter(session => session.overflow.length === 0).length / count,
      persistenceVerificationRate: sessions.filter(session => session.persistentStateVerified).length / count,
    },
    findings: findings.slice(0, 20),
    generatedAt: Number(raw.generatedAt) || Date.now(),
  };
}

module.exports = { UX_PERSONAS, UX_TASKS, createUxCampaign, normalizeUxReport };
