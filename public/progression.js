(function(root) {
  const blockedByFeedback = feedback => feedback?.stoppedEarly || ["hard","pain"].includes(feedback?.effort);
  const DAY = 86400000;
  // RW-P51.01/06: no increase after a layoff (latest qualifying session older than 21 days, or the
  // two sessions more than 28 days apart), and none from a workout the readiness check-in eased.
  function suggest(sessions, exerciseId, target, programId, now = Date.now()) {
    const match = /^\s*(\d+)\s*[-–]\s*(\d+)\s*$/.exec(String(target?.reps || ""));
    const required = Number(target?.sets);
    if (!match || !Number.isInteger(required) || required < 2 || required > 10) return null;
    const ceiling = Number(match[2]);
    if (ceiling < Number(match[1]) || ceiling > 30) return null;
    const evidence = [];
    for (const session of sessions) {
      if (programId && session.programId !== programId) continue;
      const exercise = session.exercises?.find(e => e.exId === exerciseId);
      if (!exercise) continue;
      if (session.readiness?.applied && session.readiness.level !== "keep") return null;
      // RW-P54.01 set types: assisted (less assistance = progress) and timed sets never suggest a heavier load.
      if (exercise.assisted || exercise.timed) return null;
      if (exercise.skipped || exercise.kind !== "strength" || blockedByFeedback(exercise.feedback) ||
          exercise.sets?.some(set => blockedByFeedback(set.feedback))) return null;
      // Working sets include AMRAP; a left/right pair is one set, and both sides must meet the target.
      const sets = exercise.sets?.filter(z => z.done && (z.t === "n" || z.t === "a")) || [];
      if (sets.filter(z => z.side !== "R").length < required) return null;
      if (sets.some(z => z.side) && sets.filter(z => z.side === "L").length !== sets.filter(z => z.side === "R").length) return null;
      const weight = Number(sets[0].w), unit = sets[0].u;
      if (!(weight > 0) || !["kg","lb"].includes(unit) || sets.some(z =>
        Number(z.w) !== weight || z.u !== unit || !Number.isInteger(Number(z.r)) || Number(z.r) < ceiling ||
        !(Number(z.rpe) >= 1 && Number(z.rpe) <= 7))) return null;
      evidence.push({weight, unit, basis:exercise.loadBasis || "", date:session.start, sets:sets.filter(z => z.side !== "R").length, ceiling});
      if (evidence.length === 2) break;
    }
    if (evidence.length !== 2 || evidence[0].weight !== evidence[1].weight || evidence[0].unit !== evidence[1].unit ||
      evidence[0].basis !== evidence[1].basis) return null;
    if (new Date(evidence[0].date).toDateString() === new Date(evidence[1].date).toDateString()) return null;
    if (now - evidence[0].date > 21 * DAY || evidence[0].date - evidence[1].date > 28 * DAY) return null;
    return evidence;
  }
  function weeklyEvidence(sessions, exerciseId, target, programId, now = Date.now()) {
    if (!programId) return null;
    const recent = sessions.filter(session => session.start >= now - 28 * DAY && session.start <= now);
    const evidence = suggest(recent, exerciseId, target, programId, now);
    return evidence && evidence[0].date >= now - 7 * DAY ? evidence : null;
  }
  const api = {suggest, weeklyEvidence};
  if (typeof module !== "undefined") module.exports = api;
  else root.RWProgression = api;
})(typeof window !== "undefined" ? window : globalThis);
