(function(root) {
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
      if (exercise.skipped || exercise.kind !== "strength") return null;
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
  if (typeof module !== "undefined") module.exports = {suggest};
  else root.RWProgression = {suggest};
})(typeof window !== "undefined" ? window : globalThis);
