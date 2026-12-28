/* Training load and recovery check (Workout Builder directive §13).
   Pure: reads saved workouts only and never changes them. It compares the last 7 days of hard sets with the
   athlete's own usual week and looks at check-ins and set feedback the athlete gave. It does not use or
   invent health metrics, and it is a training suggestion, not a medical assessment. */
(function (root) {
  "use strict";
  const DAY = 86400000;
  const EASED = new Set(["ease", "shorten", "caution", "urgent", "light", "reduce"]);

  function hardSetsOf(session) {
    let n = 0, rirKnown = 0, nearFailure = 0, pain = 0;
    for (const e of session.exercises || []) {
      if (!e || e.kind !== "strength" || e.skipped) continue;
      for (const z of e.sets || []) {
        if (!z || z.done !== true || z.t === "w") continue;
        n++;
        const rir = Number(z.rir);
        if (z.rir !== undefined && z.rir !== null && z.rir !== "" && Number.isFinite(rir)) {
          rirKnown++; if (rir <= 0) nearFailure++;
        } else if (z.rpe !== undefined && z.rpe !== null && z.rpe !== "") {
          const rpe = Number(z.rpe);
          if (Number.isFinite(rpe) && rpe >= 1 && rpe <= 10) {
            rirKnown++;
            if (rpe >= 10) nearFailure++;
          }
        }
        if (z.feedback?.effort === "pain") pain++;
      }
    }
    return {n, rirKnown, nearFailure, pain};
  }

  function trainingLoad(sessions, {now = Date.now()} = {}) {
    const rows = (Array.isArray(sessions) ? sessions : []).filter(s => s && !s.completionOnly && Number.isFinite(s.start) && s.start <= now);
    const weeks = [0, 0, 0, 0];
    let lowReadiness = 0, pain = 0, rirKnown = 0, nearFailure = 0, recentSessions = 0;
    for (const s of rows) {
      const age = (now - s.start) / DAY;
      const h = hardSetsOf(s);
      const w = Math.floor(age / 7);
      if (w >= 0 && w < 4) weeks[w] += h.n;
      if (age <= 10) {
        recentSessions++;
        if (EASED.has(s.readiness?.level)) lowReadiness++;
        pain += h.pain;
      }
      if (age <= 7) { rirKnown += h.rirKnown; nearFailure += h.nearFailure; }
    }
    const acute = weeks[0];
    const prior = weeks.slice(1).filter(n => n > 0);
    const usual = prior.length >= 2 ? Math.round(prior.reduce((a, b) => a + b, 0) / prior.length) : null;
    const ratio = usual ? acute / usual : null;
    const failureShare = rirKnown >= 6 ? nearFailure / rirKnown : null;
    const reasons = [];
    if (ratio !== null && ratio >= 1.3 && acute >= 15) reasons.push(`You did ${acute} hard sets in the last 7 days, ${Math.round((ratio - 1) * 100)}% more than your usual ${usual}.`);
    if (lowReadiness >= 2) reasons.push(`Your check-ins asked for an easier session ${lowReadiness} times in the last 10 days.`);
    if (pain >= 2) reasons.push(`You marked ${pain} sets as painful in the last 10 days.`);
    if (failureShare !== null && failureShare >= 0.5) reasons.push(`${Math.round(failureShare * 100)}% of this week's sets with reps in reserve logged were taken to failure.`);
    const recover = (ratio !== null && ratio >= 1.5 && acute >= 20) || lowReadiness >= 3 || (ratio !== null && ratio >= 1.3 && acute >= 15 && lowReadiness >= 2) || pain >= 3;
    const status = recover ? "recover" : reasons.length ? "watch" : "ok";
    return {status, weeks, acute, usual, ratio, lowReadiness, pain, failureShare, recentSessions, reasons,
      advice: status === "recover" ? "Consider a lighter week: fewer sets and lighter loads for a week usually lets you come back stronger."
        : status === "watch" ? "Keep an eye on recovery. If workouts start to feel harder than usual, take a lighter week."
        : usual ? "Your recent training is in line with your usual week." : "Log a few more weeks to compare this week with your usual."};
  }

  const api = {trainingLoad, hardSetsOf};
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RWTrainingLoad = api;
})(typeof window !== "undefined" ? window : globalThis);
