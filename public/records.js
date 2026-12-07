// BeyondRep personal records (RW-P52.02). Pure functions shared by the app and tests.
// A record only compares like with like: the same exercise, the same load convention (per-hand vs total),
// working or AMRAP sets that were completed, real weights and whole reps. Timed and assisted sets never count.
(function (root) {
  "use strict";
  const KG = 0.45359237;
  const toLb = (w, u) => u === "kg" ? w / KG : +w;
  const TOLERANCE_LB = 0.6;              // about 0.25 kg, so a kg/lb round trip is never a "record"
  const MAX_E1RM_REPS = 12;              // estimates from higher reps are too uncertain to call a record
  const e1rm = (lb, reps) => reps === 1 ? lb : lb * (1 + reps / 30);

  function workingSets(exercise) {
    if (!exercise || exercise.kind !== "strength" || exercise.skipped || exercise.timed || exercise.assisted) return [];
    return (exercise.sets || []).filter(z => z.done && (z.t === "n" || z.t === "a") && ["lb","kg"].includes(z.u) &&
      Number(z.w) > 0 && Number.isInteger(Number(z.r)) && Number(z.r) > 0)
      .map(z => ({lb:toLb(Number(z.w), z.u), w:Number(z.w), u:z.u, r:Number(z.r)}));
  }
  const basisOf = exercise => exercise?.loadBasis || "";

  // Best previous performance for one exercise, from sessions that started before `before`.
  function history(sessions, exId, basis, before) {
    const sets = [];
    for (const session of sessions || []) {
      if (!(session.start < before) || session.completionOnly) continue;
      for (const exercise of session.exercises || []) {
        if (exercise.exId !== exId || basisOf(exercise) !== basis) continue;
        sets.push(...workingSets(exercise));
      }
    }
    return sets;
  }

  // Records set by `exercise` (done in a workout that started at `start`) against earlier comparable history.
  function find(sessions, exercise, start) {
    const now = workingSets(exercise);
    const prior = history(sessions, exercise.exId, basisOf(exercise), start);
    if (!now.length || !prior.length) return [];
    const out = [];
    const topNow = now.reduce((a, z) => z.lb > a.lb || (Math.abs(z.lb - a.lb) <= TOLERANCE_LB && z.r > a.r) ? z : a);
    const topPrior = Math.max(...prior.map(z => z.lb));
    if (topNow.lb > topPrior + TOLERANCE_LB) out.push({type:"load", set:topNow, previousLb:topPrior});
    else {
      // Most reps at this load or heavier.
      const best = now.reduce((a, z) => {
        const before = Math.max(0, ...prior.filter(p => p.lb >= z.lb - TOLERANCE_LB).map(p => p.r));
        return before && z.r > before && (!a || z.r - before > a.gain) ? {set:z, previous:before, gain:z.r - before} : a;
      }, null);
      if (best) out.push({type:"reps", set:best.set, previousReps:best.previous});
    }
    const est = list => Math.max(0, ...list.filter(z => z.r <= MAX_E1RM_REPS).map(z => e1rm(z.lb, z.r)));
    const e1Now = est(now), e1Prior = est(prior);
    if (e1Now && e1Prior && e1Now > e1Prior * 1.005 && !out.length) {
      const set = now.filter(z => z.r <= MAX_E1RM_REPS).reduce((a, z) => e1rm(z.lb, z.r) > e1rm(a.lb, a.r) ? z : a);
      out.push({type:"e1rm", set, e1rmLb:e1Now, previousLb:e1Prior});
    }
    return out;
  }

  // Short, specific text in the athlete's display unit.
  function describe(record, units) {
    const show = lb => { const v = units === "kg" ? lb * KG : lb; return String(Math.round(v * 2) / 2).replace(/\.0$/, ""); };
    const load = `${show(record.set.lb)} ${units} × ${record.set.r}`;
    if (record.type === "load") return `Heaviest yet: ${load} (previous best ${show(record.previousLb)} ${units})`;
    if (record.type === "reps") return `Most reps at this weight: ${load} (previously ${record.previousReps})`;
    return `${load} — estimated 1RM ${show(record.e1rmLb)} ${units} (estimate; previous ${show(record.previousLb)})`;
  }

  const api = Object.freeze({find, describe, workingSets});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWRecords = api;
})(typeof window !== "undefined" ? window : globalThis);
