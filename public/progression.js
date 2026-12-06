(function(root) {
  const blockedByFeedback = feedback => feedback?.stoppedEarly || ["hard","pain"].includes(feedback?.effort);
  function suggest(sessions, exerciseId, target, programId) {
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
      if (exercise.skipped || exercise.kind !== "strength" || blockedByFeedback(exercise.feedback) ||
          exercise.sets?.some(set => blockedByFeedback(set.feedback))) return null;
      const sets = exercise.sets?.filter(z => z.done && z.t === "n") || [];
      if (sets.length < required) return null;
      const weight = Number(sets[0].w), unit = sets[0].u;
      if (!(weight > 0) || !["kg","lb"].includes(unit) || sets.some(z =>
        Number(z.w) !== weight || z.u !== unit || !Number.isInteger(Number(z.r)) || Number(z.r) < ceiling ||
        !(Number(z.rpe) >= 1 && Number(z.rpe) <= 7))) return null;
      evidence.push({weight, unit, date:session.start, sets:sets.length, ceiling});
      if (evidence.length === 2) break;
    }
    if (evidence.length !== 2 || evidence[0].weight !== evidence[1].weight || evidence[0].unit !== evidence[1].unit) return null;
    if (new Date(evidence[0].date).toDateString() === new Date(evidence[1].date).toDateString()) return null;
    return evidence;
  }
  function weeklyEvidence(sessions, exerciseId, target, programId, now = Date.now()) {
    if (!programId) return null;
    const day = 86400000;
    const recent = sessions.filter(session => session.start >= now - 28 * day && session.start <= now);
    const evidence = suggest(recent, exerciseId, target, programId);
    return evidence && evidence[0].date >= now - 7 * day ? evidence : null;
  }
  const api = {suggest, weeklyEvidence};
  if (typeof module !== "undefined") module.exports = api;
  else root.RWProgression = api;
})(typeof window !== "undefined" ? window : globalThis);
