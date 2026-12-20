// BeyondRep Intelligent Achievements & Multi-Range Progress Summary (UMD).
// Celebrates consistency, PRs, endurance, program milestones, returning to training,
// and healthy recovery habits without encouraging unsafe load jumps or overtraining.
(function (root) {
  "use strict";

  const DAY = 86400000;

  function validSessions(sessions, now = Date.now()) {
    return (Array.isArray(sessions) ? sessions : [])
      .filter(s => s && !s.completionOnly && Number.isFinite(s.start) && s.start <= now)
      .sort((a, b) => a.start - b.start);
  }

  function evaluateAchievements(sessions = [], { now = Date.now() } = {}) {
    const list = validSessions(sessions, now);
    const earned = [];
    const add = (id, title, detail, category) => earned.push({ id, title, detail, category, safe: true, earned: true });

    if (list.length >= 1) add("first_session", "First session logged", "You started tracking your training.", "milestone");
    if (list.length >= 10) add("sessions_10", "10 workouts completed", "Building a durable training habit.", "consistency");
    if (list.length >= 25) add("sessions_25", "25 workouts completed", "Quarter-century of consistent work.", "consistency");
    if (list.length >= 50) add("sessions_50", "50 workouts completed", "Long-term training momentum.", "consistency");
    if (list.length >= 100) add("sessions_100", "100 workouts completed", "Triple-digit training commitment.", "consistency");

    const prCount = list.reduce((acc, s) => acc + (Array.isArray(s.prs) ? s.prs.length : 0), 0);
    if (prCount >= 1) add("first_pr", "Personal record", `Logged ${prCount} strength personal record${prCount === 1 ? "" : "s"}.`, "strength");

    // Cardio / endurance milestone
    const cardioMinutes = list.reduce((acc, s) => {
      for (const e of s.exercises || []) {
        if (e?.kind !== "cardio" || e.skipped) continue;
        for (const z of e.sets || []) {
          if (z?.done && Number.isFinite(+z.min) && +z.min > 0) acc += +z.min;
        }
      }
      return acc;
    }, 0);
    if (cardioMinutes >= 60) add("cardio_60", "60+ cardio minutes", `Logged ${Math.round(cardioMinutes)} minutes of cardiovascular conditioning.`, "endurance");

    // Return-to-training milestone (a workout after a >= 14-day break)
    for (let i = 1; i < list.length; i++) {
      if (list[i].start - list[i - 1].start >= 14 * DAY) {
        add("return_to_training", "Back in action", "Returned to training cleanly after time away.", "habit");
        break;
      }
    }

    // Healthy recovery habit: eased readiness session completed without pain
    const smartRecovery = list.some(s =>
      s.readiness?.applied &&
      ["ease", "shorten"].includes(s.readiness.level) &&
      !(s.exercises || []).some(e => (e?.sets || []).some(z => z?.feedback?.effort === "pain"))
    );
    if (smartRecovery) {
      add("smart_recovery", "Smart recovery", "Adjusted training intensity for recovery instead of pushing through fatigue.", "habit");
    }

    // Multi-week consistency (>= 4 distinct Monday-start weeks with >= 2 sessions each)
    const byWeek = new Map();
    for (const s of list) {
      const d = new Date(s.start);
      const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
      const wk = mon.toISOString().slice(0, 10);
      byWeek.set(wk, (byWeek.get(wk) || 0) + 1);
    }
    const solidWeeks = [...byWeek.values()].filter(c => c >= 2).length;
    if (solidWeeks >= 4) {
      add("consistent_4wk", "4-week consistency", `${solidWeeks} weeks with 2+ completed workouts.`, "consistency");
    }

    return earned;
  }

  function progressSummary(sessions = [], opts = {}) {
    const o = typeof opts === "number" ? { rangeDays: opts } : (opts || {});
    const { rangeDays = 28, now = Date.now() } = o;
    const days = [7, 28, 90].includes(Number(rangeDays)) ? Number(rangeDays) : 28;
    const all = validSessions(sessions, now);
    const inRange = all.filter(s => s.start >= now - days * DAY);
    let volumeLb = 0, sets = 0, cardioMin = 0, prs = 0;
    for (const s of inRange) {
      prs += Array.isArray(s.prs) ? s.prs.length : 0;
      for (const e of s.exercises || []) {
        if (!e || e.skipped) continue;
        for (const z of e.sets || []) {
          if (!z || z.done !== true || z.t === "w") continue;
          if (e.kind === "strength") {
            sets++;
            const w = Number(z.w), r = Number(z.r);
            if (Number.isFinite(w) && w > 0 && Number.isFinite(r) && r > 0) {
              volumeLb += (z.u === "kg" ? w / 0.45359237 : w) * r;
            }
          } else if (e.kind === "cardio" && Number.isFinite(+z.min) && +z.min > 0) {
            cardioMin += +z.min;
          }
        }
      }
    }
    return {
      rangeDays: days,
      workouts: inRange.length,
      sets,
      volumeLb: Math.round(volumeLb),
      cardioMinutes: Math.round(cardioMin),
      prs,
      achievements: evaluateAchievements(all, { now }),
    };
  }

  const api = Object.freeze({ evaluateAchievements, progressSummary });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWAchievements = api;
})(typeof window !== "undefined" ? window : globalThis);
