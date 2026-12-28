(function(root) {
  const blockedByFeedback = feedback => feedback?.stoppedEarly || ["hard","pain"].includes(feedback?.effort);
  const effortRpe = z => {
    if (!z || typeof z !== "object") return NaN;
    if (z.rpe !== undefined && z.rpe !== null && z.rpe !== "") {
      const rpe = Number(z.rpe);
      if (Number.isFinite(rpe) && rpe >= 1 && rpe <= 10) return rpe;
    }
    if (z.rir !== undefined && z.rir !== null && z.rir !== "") {
      const rir = Number(z.rir);
      if (Number.isFinite(rir) && rir >= 0 && rir <= 10) return Math.max(1, Math.min(10, 10 - rir));
    }
    return NaN;
  };
  const DAY = 86400000;
  // RW-P51.01/06: no increase after a layoff (latest qualifying session older than 21 days, or the
  // two sessions more than 28 days apart), and none from a workout the readiness check-in eased.
  function suggest(sessions, exerciseId, target, programId, now = Date.now()) {
    const match = /^\s*(\d+)\s*[-–]\s*(\d+)\s*$/.exec(String(target?.reps || ""));
    const required = Number(target?.sets);
    if (!match || !Number.isInteger(required) || required < 2 || required > 10) return null;
    const ceiling = Number(match[2]);
    if (Number(match[1]) < 1 || ceiling < Number(match[1]) || ceiling > 30) return null;
    const cutoff=Number(now);
    if (!Array.isArray(sessions) || !Number.isFinite(cutoff)) return null;
    // Imported history is not necessarily ordered. Future or completion-only rows are not measured evidence.
    const recent=sessions.filter(s=>s && !s.completionOnly && Number.isFinite(s.start) && s.start<=cutoff)
      .sort((a,b)=>b.start-a.start);
    const evidence = [], contexts = [], sessionIds = [];
    for (const session of recent) {
      if (programId && session.programId !== programId) continue;
      const matches = Array.isArray(session.exercises) ? session.exercises.filter(e => e?.exId === exerciseId) : [];
      if (!matches.length) continue;
      // Do not pick one of several same-exercise entries or bypass a later unsafe effort.
      if (matches.length !== 1) return null;
      const exercise = matches[0];
      if (session.readiness?.applied && session.readiness.level !== "keep") return null;
      // RW-P54.01 set types: assisted (less assistance = progress) and timed sets never suggest a heavier load.
      if (exercise.assisted || exercise.timed) return null;
      if (exercise.skipped || exercise.kind !== "strength" || blockedByFeedback(exercise.feedback) ||
          !Array.isArray(exercise.sets) || exercise.sets.some(set => !set || blockedByFeedback(set.feedback))) return null;
      // Working sets include AMRAP; a left/right pair is one set, and both sides must meet the target.
      const working = exercise.sets.filter(z => z.t === "n" || z.t === "a");
      if (working.some(z=>z.done!==true)) return null;
      const sets = working;
      if (sets.filter(z => z.side !== "R").length < required) return null;
      // Mixed side conventions cannot establish a complete left/right working set.
      if (sets.some(z => z.side) && (sets.some(z => z.side !== "L" && z.side !== "R") ||
          sets.filter(z => z.side === "L").length !== sets.filter(z => z.side === "R").length)) return null;
      const weight = Number(sets[0].w), unit = sets[0].u;
      if (!Number.isFinite(weight) || !(weight > 0) || !["kg","lb"].includes(unit) || sets.some(z => {
        const eff = effortRpe(z);
        return Number(z.w) !== weight || z.u !== unit || !Number.isInteger(Number(z.r)) || Number(z.r) < ceiling || Number(z.r)>100 ||
          !(eff >= 1 && eff <= 7);
      })) return null;
      const gear=Array.isArray(session.equipmentToday?.available)?[...new Set(session.equipmentToday.available.filter(x=>typeof x==='string'))].sort():null;
      contexts.push(JSON.stringify([session.gymProfileId??null,gear]));
      sessionIds.push(typeof session.id==='string'&&session.id?session.id:null);
      evidence.push({weight, unit, basis:exercise.loadBasis || "", date:session.start, sets:sets.filter(z => z.side !== "R").length, ceiling});
      if (evidence.length === 2) break;
    }
    if (evidence.length !== 2 || evidence[0].weight !== evidence[1].weight || evidence[0].unit !== evidence[1].unit ||
      evidence[0].basis !== evidence[1].basis || contexts[0]!==contexts[1] ||
      (sessionIds[0]!==null&&sessionIds[0]===sessionIds[1])) return null;
    if (new Date(evidence[0].date).toDateString() === new Date(evidence[1].date).toDateString()) return null;
    if (cutoff - evidence[0].date > 21 * DAY || evidence[0].date - evidence[1].date > 28 * DAY) return null;
    return evidence;
  }
  function weeklyEvidence(sessions, exerciseId, target, programId, now = Date.now()) {
    if (!programId || !Array.isArray(sessions) || !Number.isFinite(now)) return null;
    const recent = sessions.filter(session => Number.isFinite(session?.start) && session.start >= now - 28 * DAY && session.start <= now);
    const evidence = suggest(recent, exerciseId, target, programId, now);
    return evidence && evidence[0].date >= now - 7 * DAY ? evidence : null;
  }
  // A local review heuristic, not a diagnosis. Match recent sets at exactly the same rep count,
  // without estimating max strength or comparing different load bases or recorded equipment.
  function strengthTrend(sessions, exerciseId, now = Date.now()) {
    const output = status => ({status});
    const dates = new Set(), rows = [];
    const found = (Array.isArray(sessions)?sessions:[]).filter(s => s && !s.completionOnly && Number.isFinite(s.start) && s.start <= now && s.start >= now - 84 * DAY)
      .sort((a,b) => b.start - a.start);
    for (const s of found) {
      const matches = (s.exercises || []).filter(e => e.exId === exerciseId);
      if (!matches.length) continue;
      const dateKey = new Date(s.start).toDateString();
      if (dates.has(dateKey)) continue;
      dates.add(dateKey);
      const e = matches[0];
      if (matches.length !== 1 || e.kind !== "strength" || e.assisted || e.timed) return output("setup");
      if (e.skipped || e.feedback?.stoppedEarly || e.feedback?.effort === "pain" ||
          s.readiness?.applied && s.readiness.level !== "keep") return output("modified");
      const all = (e.sets || []).filter(z => z.t === "n");
      if (!all.length || all.some(z => !z.done || z.feedback?.stoppedEarly || z.feedback?.effort === "pain")) return output("modified");
      if (all.some(z => z.side || !["lb","kg"].includes(z.u) || z.u !== all[0].u)) return output("setup");
      if (all.some(z => !Number.isFinite(+z.w) || +z.w <= 0 || !Number.isInteger(+z.r) || +z.r <= 0 || +z.r > 30)) return output("insufficient");
      const equipment = Array.isArray(s.equipmentToday?.available) ? [...new Set(s.equipmentToday.available.filter(x=>typeof x==="string"))].sort() : null;
      const load = new Map();
      for (const z of all) {
        const weight = +z.w, rpe = +z.rpe >= 1 && +z.rpe <= 10 ? +z.rpe : null;
        const prior = load.get(+z.r);
        if (!prior || weight > prior.weight) load.set(+z.r,{weight,rpe});
        else if (weight === prior.weight && rpe !== prior.rpe) load.set(+z.r,{weight,rpe:null});
      }
      rows.push({date:s.start,unit:all[0].u,load,key:JSON.stringify([s.programId||null,e.loadBasis||null,e.target?.reps||null,e.target?.sets||null,all.length,equipment,s.gymProfileId??null])});
      if (rows.length===4) break;
    }
    if (rows.length<4 || now-rows[0].date>21*DAY || rows[0].date-rows[3].date<21*DAY) return output("insufficient");
    if (rows.some((r,i)=>r.key!==rows[0].key||r.unit!==rows[0].unit|| i>0&&rows[i-1].date-r.date>21*DAY)) return output("setup");
    const reps=[...rows[0].load.keys()].filter(n=>rows.every(r=>r.load.has(n))).sort((a,b)=>b-a)[0];
    if(!reps)return output("setup");
    const logs=rows.slice().reverse().map(r=>({date:r.date,...r.load.get(reps)}));
    const [first,second,third,fourth]=logs;
    // Both recent sessions must shift in the same direction; a single outlier never sets a trend.
    const high=Math.max(first.weight,second.weight),low=Math.min(first.weight,second.weight);
    const bothUp=Math.min(third.weight,fourth.weight)>high,bothDown=Math.max(third.weight,fourth.weight)<low;
    const identical=logs.every(r=>r.weight===first.weight);
    const hasEffort=logs.every(r=>r.rpe!==null);
    const recentEasier=hasEffort&&Math.max(third.rpe,fourth.rpe)<Math.min(first.rpe,second.rpe);
    const recentHarder=hasEffort&&Math.min(third.rpe,fourth.rpe)>Math.max(first.rpe,second.rpe);
    const status=bothUp?"higher":bothDown?"lower":!identical?"mixed":!hasEffort?"effort_unknown":
      recentEasier?"easier":recentHarder?"harder":"steady";
    return {status,unit:rows[0].unit,reps,logs};
  }
  // A stricter evidence check for reviewing a possible stall, not a prescribed timeline or a diagnosis.
  const dayNumber = at => { const d = new Date(at); return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/DAY; };
  function strengthStallReview(sessions, exerciseId, now = Date.now()) {
    const dated = (Array.isArray(sessions)?sessions:[]).filter(s => Number.isFinite(s?.start) && s.start <= now && s.start >= now - 84 * DAY)
      .sort((a,b) => b.start - a.start);
    const mentions = dated.filter(s => (s.exercises || []).some(e => e.exId===exerciseId));
    if(mentions.length<6)return {status:"insufficient"};
    // BR3-13: a lift trained more than once a week is compared across EVERY session in the newest
    // five-week span (at least six), so frequent training is neither skipped nor sampled selectively.
    // Weekly training still selects exactly six sessions.
    const newest=dayNumber(mentions[0].start);
    let selected=mentions.slice(0,6);
    const reach=mentions.findIndex((s,i)=>i>=5&&newest-dayNumber(s.start)>=35);
    if(reach>5)selected=mentions.slice(0,reach+1);
    const last=selected.length-1;
    const days=selected.map(s=>dayNumber(s.start));
    if(new Set(days).size<selected.length)return {status:"same_day"};
    if(dayNumber(now)-days[0]>21||days[0]-days[last]<35||days.some((d,i)=>i>0&&days[i-1]-d>21))
      return {status:"gaps"};
    const marker=selected[0].programId??null;
    if(dated.some(s=>s.completionOnly&&(s.programId??null)===marker&&s.start>=selected[last].start&&s.start<=selected[0].start))
      return {status:"incomplete"};
    const rows=[];
    for(const s of selected){
      const matching=(s.exercises||[]).filter(e=>e.exId===exerciseId);
      const e=matching[0];
      if(matching.length!==1||e.kind!=="strength"||e.assisted||e.timed||e.skipped||s.completionOnly)return {status:"setup"};
      if((s.readiness?.applied&&s.readiness.level!=="keep")||blockedByFeedback(e.feedback)||
         (e.sets||[]).some(z=>blockedByFeedback(z.feedback)))return {status:"disrupted"};
      const sets=(e.sets||[]).filter(z=>z.t!=="w");
      if(!sets.length||sets.some(z=>!z.done)||(Number.isInteger(+e.target?.sets)&&+e.target.sets>sets.length))return {status:"incomplete"};
      if(sets.some(z=>z.t!=="n"||z.side||!["lb","kg"].includes(z.u)||z.u!==sets[0].u))return {status:"setup"};
      if(sets.some(z=>!(Number.isFinite(+z.w)&&+z.w>0&&Number.isInteger(+z.r)&&+z.r>0&&+z.r<=30)))
        return {status:"incomplete"};
      const gear=Array.isArray(s.equipmentToday?.available)?[...new Set(s.equipmentToday.available.filter(k=>typeof k==="string"))].sort():null;
      rows.push({
        setup:JSON.stringify([s.programId??null,e.target?.reps??null,e.target?.sets??null,e.loadBasis??null,sets[0].u,gear,s.gymProfileId??null]),
        work:JSON.stringify(sets.map(z=>[+z.w,+z.r])),
        effort:sets.map(z=>+z.rpe),
        id:typeof s.id==="string"?s.id:null,start:s.start
      });
    }
    if(rows.some(r=>r.setup!==rows[0].setup))return {status:"setup"};
    if(rows.some(r=>r.work!==rows[0].work))return {status:"changed"};
    if(rows.some(r=>r.effort.some(n=>!Number.isFinite(n)||n<1||n>10)))return {status:"effort_unknown"};
    if(rows.some(r=>r.effort.some((n,i)=>n!==rows[0].effort[i])))return {status:"effort_changed"};
    return {status:"review",weeks:Math.floor((days[0]-days[last])/7),sessions:rows.map(({id,start})=>({id,start}))};
  }
  // What to do with one lift next time, from what was actually logged in this workout (owner, 2026-12-22: "if they
  // think I can go heavier, let's go heavier; if I'm dropping sets, lighter might be an option; not arbitrary").
  // Numbers first: sets completed against the plan, reps against the target range, logged effort. Pain, "hard" and
  // RPE 9.5+ block an increase; a missed set alone (time, stopped early) keeps the weight rather than cutting it.
  // Returns {direction:"up"|"hold"|"down", safety?, weight, unit, next?, step?, done, planned, reps, lo, hi, text}
  // or null when there's nothing to judge (skipped, cardio, timed, no completed working set).
  function nextTime(exercise, {step} = {}) {
    if (!exercise || exercise.skipped || exercise.kind !== "strength" || exercise.timed || !Array.isArray(exercise.sets)) return null;
    const name = String(exercise.name || "this lift");
    const working = exercise.sets.filter(z => z && (z.t === "n" || z.t === "a"));
    const done = working.filter(z => z.done === true && Number(z.r) > 0);
    if (!done.length) return null;
    const pain = exercise.feedback?.effort === "pain" || working.some(z => z.feedback?.effort === "pain");
    const hard = exercise.feedback?.effort === "hard" || done.filter(z => z.feedback?.effort === "hard").length >= 2;
    const rpe = done.map(effortRpe).filter(n => Number.isFinite(n) && n >= 1 && n <= 10);
    const avgRpe = rpe.length ? rpe.reduce((a, b) => a + b, 0) / rpe.length : null;
    const m = /^\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*$/.exec(String(exercise.target?.reps ?? ""));
    const lo = m ? Number(m[1]) : null, hi = m ? Number(m[2] || m[1]) : null;
    const planned = Math.max(working.length, Number(exercise.target?.sets) || 0);
    const reps = done.map(z => Number(z.r));
    const weighted = done.filter(z => Number(z.w) > 0 && (z.u === "lb" || z.u === "kg"));
    const last = weighted.at(-1), weight = last ? Number(last.w) : null, unit = last ? last.u : null;
    const sameWeight = weighted.length === done.length && weighted.every(z => Number(z.w) === weight && z.u === unit);
    const stepFor = w => (typeof step === "function" ? step(w, unit) : null) || (unit === "kg" ? (w >= 90 ? 5 : 2.5) : (w >= 200 ? 10 : 5));
    const fmt = w => `${Number(Number(w).toFixed(2))} ${unit}`;
    const target = lo == null ? "" : lo === hi ? `${lo}` : `${lo}–${hi}`;
    const repText = `${reps.join(", ")} reps${target ? ` (target ${target})` : ""}`;
    const setText = `${done.length} of ${planned} set${planned === 1 ? "" : "s"}`;
    const base = {weight, unit, done:done.length, planned, reps, lo, hi};
    if (pain) return {...base, direction:"hold", safety:true,
      text:`You noted pain on ${name}. Don't add weight. Keep it where it is or swap the movement until it's pain-free, and get it checked if it's sharp or getting worse.`};
    const missedReps = lo != null && reps.filter(r => r < lo - 1).length >= Math.ceil(done.length / 2);
    const tooHard = hard || (avgRpe != null && avgRpe >= 9.5);
    // Down: the weight beat you (most sets well short of the target, or effort at the limit). One loadable step,
    // never a percentage of sets.
    if (missedReps && weight) {
      const s = stepFor(weight), next = Math.round((weight - s) * 100) / 100;
      if (next > 0) return {...base, direction:"down", next, step:s,
        text:`${name}: ${setText} at ${fmt(weight)}, ${repText}${tooHard ? (avgRpe != null ? `, average RPE ${avgRpe.toFixed(1)}` : ", logged as hard") : ""}. Next time try ${fmt(next)} (down ${fmt(s)}) and aim to complete every set${target ? ` in the ${target} range` : ""}.`};
    }
    // Up: every planned set done, every set at the top of the range, same weight, effort not at the limit.
    if (weight && sameWeight && hi != null && done.length >= planned && reps.every(r => r >= hi) && !tooHard && (avgRpe == null || avgRpe <= 8)) {
      const s = stepFor(weight), next = Math.round((weight + s) * 100) / 100;
      return {...base, direction:"up", next, step:s,
        text:`${name}: all ${planned} sets at ${fmt(weight)}, ${repText}${avgRpe != null ? `, average RPE ${avgRpe.toFixed(1)}` : ""}. You've earned more weight: go to ${fmt(next)} (up ${fmt(s)}) next time.`};
    }
    // Hold: say exactly what earns the next step. Every rep made but at the limit is a hold, not a cut.
    if (tooHard) return {...base, direction:"hold",
      text:`${name}: ${setText}${weight ? ` at ${fmt(weight)}` : ""}, ${repText}, ${avgRpe != null ? `average RPE ${avgRpe.toFixed(1)}` : "logged as hard"}. Stay ${weight ? `at ${fmt(weight)}` : "where you are"} until it feels more manageable before adding weight.`};
    const goal = hi == null ? "" : done.length < planned ? ` Finish all ${planned} sets${hi ? ` at ${target}` : ""} before adding weight.`
      : ` When every set reaches ${hi} reps, go up ${weight ? fmt(stepFor(weight)) : "a step"}.`;
    return {...base, direction:"hold",
      text:`${name}: ${setText}${weight ? ` at ${fmt(weight)}` : ""}, ${repText}. Stay ${weight ? `at ${fmt(weight)}` : "where you are"} next time.${goal}`};
  }
  const api = {suggest, weeklyEvidence, strengthTrend, strengthStallReview, nextTime};
  if (typeof module !== "undefined") module.exports = api;
  else root.RWProgression = api;
})(typeof window !== "undefined" ? window : globalThis);
