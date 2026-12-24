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

  // Form inputs are decimal strings; imported booleans, objects and nonfinite readings are not evidence.
  const reading = v => typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
  const validTime = v => Number.isFinite(v) && Math.abs(v) <= 8640000000000000;
  function workingSets(exercise) {
    if (!exercise || exercise.kind !== "strength" || exercise.skipped || exercise.timed || exercise.assisted ||
        !Array.isArray(exercise.sets)) return [];
    const out = [];
    for (const z of exercise.sets) {
      if (!z || z.done !== true || (z.t !== "n" && z.t !== "a") || !["lb","kg"].includes(z.u)) continue;
      const w = reading(z.w), r = reading(z.r), lb = toLb(w, z.u);
      if (Number.isFinite(w) && w > 0 && Number.isFinite(lb) && lb > 0 && Number.isSafeInteger(r) && r > 0)
        out.push({lb,w,u:z.u,r});
    }
    return out;
  }
  const basisOf = exercise => exercise?.loadBasis || "";

  // Best previous performance for one exercise, from sessions that started before `before`.
  function history(sessions, exId, basis, before) {
    const sets = [];
    for (const session of sessions || []) {
      if (!session || !validTime(session.start) || !(session.start < before) || session.completionOnly ||
          !Array.isArray(session.exercises)) continue;
      for (const exercise of session.exercises) {
        if (!exercise || exercise.exId !== exId || basisOf(exercise) !== basis) continue;
        for (const set of workingSets(exercise)) sets.push(set);
      }
    }
    return sets;
  }

  // Records set by `exercise` (done in a workout that started at `start`) against earlier comparable history.
  function find(sessions, exercise, start) {
    if (!exercise || !validTime(start)) return [];
    const now = workingSets(exercise);
    if (!now.length) return [];
    const prior = history(sessions, exercise.exId, basisOf(exercise), start);
    if (!prior.length) return [];
    const out = [];
    // Use conversion tolerance only to compare records, not to choose the maximum observed load.
    const topNow = now.reduce((a, z) => z.lb > a.lb || (z.lb === a.lb && z.r > a.r) ? z : a);
    const topPrior = prior.reduce((max, z) => Math.max(max, z.lb), 0);
    if (topNow.lb > topPrior + TOLERANCE_LB) out.push({type:"load", set:topNow, previousLb:topPrior});
    else {
      // Most reps at this load or heavier.
      const best = now.reduce((a, z) => {
        const before = prior.reduce((max, p) => p.lb >= z.lb - TOLERANCE_LB ? Math.max(max, p.r) : max, 0);
        return before && z.r > before && (!a || z.r - before > a.gain) ? {set:z, previous:before, gain:z.r - before} : a;
      }, null);
      if (best) out.push({type:"reps", set:best.set, previousReps:best.previous});
    }
    const est = list => list.reduce((max,z) => {
      const estimate = z.r <= MAX_E1RM_REPS ? e1rm(z.lb,z.r) : 0;
      return Number.isFinite(estimate) ? Math.max(max,estimate) : max;
    }, 0);
    const e1Now = est(now), e1Prior = est(prior);
    if (e1Now && e1Prior && e1Now > e1Prior * 1.005 && !out.length) {
      const set = now.find(z => z.r <= MAX_E1RM_REPS && e1rm(z.lb,z.r) === e1Now);
      out.push({type:"e1rm", set, e1rmLb:e1Now, previousLb:e1Prior});
    }
    return out;
  }

  // Chart one best measured set per completed session and load convention.
  // Never join per-dumbbell, total, or ambiguous historical weights.
  function strengthEstimateSeries(sessions, exId, {now = Date.now(), basis = basisOf, day = s => s.start, dateOnlyDay = null} = {}) {
    const grouped = new Map();
    for (const session of sessions || []) {
      if (!session || session.completionOnly || !validTime(session.start) || !Array.isArray(session.exercises)) continue;
      // Date-only records use an entered calendar day, not the synthetic
      // timestamp stored for ordering. Actual timed sessions still use start.
      const entered = session.dateOnly === true && dateOnlyDay;
      const date = entered ? dateOnlyDay(session) : day(session);
      if (!validTime(date) || (entered ? date : session.start) > now) continue;
      const best = new Map();
      for (const exercise of session.exercises) {
        if (exercise?.exId !== exId) continue;
        const key = basis(exercise) ?? "";
        if (!["", "each", "total"].includes(key)) continue;
        for (const set of workingSets(exercise)) {
          if (set.r > MAX_E1RM_REPS) continue;
          const estimate = e1rm(set.lb, set.r);
          if (!Number.isFinite(estimate) || estimate <= (best.get(key)?.estimate || 0)) continue;
          best.set(key,{estimate,loadLb:set.lb,reps:set.r});
        }
      }
      if (!best.size) continue;
      for (const [key,point] of best) {
        if (!grouped.has(key)) grouped.set(key,[]);
        grouped.get(key).push({date,start:session.start,...point,sessionId:session.id});
      }
    }
    return [...grouped].map(([basis,points])=>({basis,points:points.sort((a,b)=>a.date-b.date||a.start-b.start)}))
      .sort((a,b)=>b.points.length-a.points.length||a.basis.localeCompare(b.basis));
  }

  // Short, specific text in the athlete's display unit.
  function describe(record, units) {
    const show = lb => { const v = units === "kg" ? lb * KG : lb; return String(Math.round(v * 2) / 2).replace(/\.0$/, ""); };
    const load = `${show(record.set.lb)} ${units} × ${record.set.r}`;
    if (record.type === "load") return `Heaviest yet: ${load} (previous best ${show(record.previousLb)} ${units})`;
    if (record.type === "reps") return `Most reps at this weight: ${load} (previously ${record.previousReps})`;
    return `${load} — estimated 1RM ${show(record.e1rmLb)} ${units} (estimate; previous ${show(record.previousLb)})`;
  }

  // RW-P52.01/.03/.04: recovery-friendly milestones. Weeks run Monday to Sunday in local time; rest days never
  // count against anyone and there are no streaks to break.
  const DAY = 86400000;
  // A workout's sets: the count saved when it finished, or, for workouts saved without one (imported, restored or
  // logged another way), its finished non-warm-up sets, so "0 sets" never sits beside real weight lifted.
  function setsIn(session) {
    if (Number.isSafeInteger(session?.setCount) && session.setCount >= 0) return session.setCount;
    let n = 0;
    for (const e of Array.isArray(session?.exercises) ? session.exercises : []) {
      if (!e || e.skipped) continue;
      for (const z of Array.isArray(e.sets) ? e.sets : []) if (z && z.done === true && z.t !== "w") n++;
    }
    return n;
  }
  function mondayOf(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); }
  function milestones(sessions, now = Date.now(), weeks = 8, sessionVolume = s => Number(s.volumeLb) || 0,
    {calendarDate = now, sessionDay = s => s.start} = {}) {
    const real = (sessions || []).filter(s => s && !s.completionOnly && validTime(s.start))
      .map(session => ({session, day:sessionDay(session)}))
      .filter(({session,day}) => validTime(day) && day <= calendarDate && (session.dateOnly === true || session.start <= now));
    const thisWeek = mondayOf(calendarDate);
    const weekStarts = Array.from({length:weeks}, (_, i) => { const d = new Date(thisWeek); d.setDate(d.getDate() - 7 * (weeks - 1 - i)); return d.getTime(); });
    const active = weekStarts.map((start, i) => { const end = i + 1 < weeks ? weekStarts[i + 1] : Infinity; return real.some(row => row.day >= start && row.day < end); });
    const lastWeek = weekStarts[weeks - 2];
    const tally = (from, to) => {
      const list = real.filter(row => row.day >= from && row.day < to).map(row => row.session);
      return {workouts:list.length, sets:list.reduce((a, s) => a + setsIn(s), 0), volumeLb:list.reduce((a, s) => a + sessionVolume(s), 0)};
    };
    const records = real.flatMap(({session,day}) => (Array.isArray(session.prs) ? session.prs : []).map(record => ({
      day, time:session.dateOnly === true ? -Infinity : session.start,
      record:{...record,date:day,session:session.id}
    }))).sort((a, b) => b.day - a.day || b.time - a.time ||
      String(a.record.session ?? "").localeCompare(String(b.record.session ?? "")));
    const monthStart = new Date(calendarDate); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    return {activeWeeks:active.filter(Boolean).length, weeks, active,
      thisWeek:tally(thisWeek, Infinity), lastWeek:tally(lastWeek, thisWeek),
      recordsThisMonth:records.filter(row => row.day >= monthStart.getTime()).length,
      recent:records.slice(0,5).map(row=>row.record)};
  }
  // Text for sharing one record: the exercise and the numbers only — no body data, notes, photos or places.
  const shareText = (record) => `New record — ${record.name}: ${record.text}. Logged with BeyondRep.`;

  // Rebuild derived badges only for the corrected movement and subsequent
  // workouts which could have compared against it. Other entered data is never
  // rewritten by this helper; callers persist the returned revisions atomically.
  function correctedHistory(sessions, corrected, exId, units, basis="", from=corrected.start) {
    const originals=new Map(sessions.map(row=>[row.id,row]));
    const merged=sessions.map(row=>row.id===corrected.id?corrected:row);
    const comparable=merged.filter(row=>!row.completionOnly&&row.exercises?.some(e=>e.exId===exId));
    return merged.flatMap(row=>{
      if(row.id!==corrected.id&&(row.start<=from||row.source!=="repwright"||
        !row.exercises?.some(e=>e.exId===exId&&basisOf(e)===basis)))return [];
      let next=row;
      if(row.source==="repwright"){
        const records=row.exercises.filter(e=>e.exId===exId).flatMap(e=>find(comparable,e,row.start).map(record=>
          ({exId,name:e.name,type:record.type,text:describe(record,units)})));
        const before=Array.isArray(row.prs)?row.prs:[];
        const fresh=[...before.filter(r=>r.exId!==exId),...records];
        if(JSON.stringify(before)!==JSON.stringify(fresh))next={...next,prs:fresh};
      }
      if(next.coachReview?.status && next.coachReview.status!=="stale"){
        const review=next.coachReview;
        next={...next,coachReview:{...review,status:"stale"}};
      }
      const before=originals.get(row.id);
      return JSON.stringify(next)===JSON.stringify(before)?[]:[next];
    });
  }

  // A workout moved to another date (or with an exercise changed, named in alsoRebuild): records for each of its
  // exercises are recalculated from the earlier of the two dates on, so workouts it now comes before or after get
  // the right records. Returns the rows that changed.
  function movedHistory(sessions, moved, units, oldStart, alsoRebuild = []) {
    const from = Math.min(oldStart, moved.start) - 1;
    let rows = sessions.map(row => row.id === moved.id ? moved : row);
    const pairs = new Map();
    for (const e of moved.exercises || []) if (e?.exId) pairs.set(`${e.exId}\u0000${basisOf(e)}`, [e.exId, basisOf(e)]);
    for (const [exId, basis] of alsoRebuild) pairs.set(`${exId}\u0000${basis || ""}`, [exId, basis || ""]);
    for (const [exId, basis] of pairs.values()) {
      const changed = new Map(correctedHistory(rows, rows.find(row => row.id === moved.id), exId, units, basis, from).map(row => [row.id, row]));
      rows = rows.map(row => changed.get(row.id) || row);
    }
    const originals = new Map(sessions.map(row => [row.id, JSON.stringify(row)]));
    return rows.filter(row => row.id === moved.id || originals.get(row.id) !== JSON.stringify(row));
  }

  const api = Object.freeze({find, describe, workingSets, strengthEstimateSeries, milestones, shareText, mondayOf, correctedHistory, movedHistory});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWRecords = api;
})(typeof window !== "undefined" ? window : globalThis);
