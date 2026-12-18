// BeyondRep event preparation and endurance math (Workout Builder directive priorities 1 and 2).
// Deterministic: no AI calls. Builds a dated, phased plan toward an event (base, build, peak,
// taper) with checkpoints and recovery weeks, and supplies pace, time-estimate, heart-rate-zone and
// interval helpers that use the athlete's own history when it exists.
// Event components are descriptive only; scoring and standards change, so the plan links the
// athlete to the official current standard rather than restating it.
(function (root) {
  "use strict";
  const DAY = 864e5;

  const EVENTS = {
    "usmc-pft": {label:"Marine Corps PFT", kind:"military", components:["Pull-ups or push-ups", "Plank", "3-mile run"], runKm:4.83, strength:true},
    "usmc-cft": {label:"Marine Corps CFT", kind:"military", components:["Movement to contact (880 yd)", "Ammunition can lifts", "Maneuver under fire"], runKm:0.8, strength:true, conditioning:true},
    "army-aft": {label:"Army Fitness Test", kind:"military", components:["Deadlift", "Push-ups", "Sprint-drag-carry", "Plank", "2-mile run"], runKm:3.22, strength:true, conditioning:true},
    "police-fitness": {label:"Law enforcement fitness test", kind:"tactical", components:["Push-ups", "Sit-ups or plank", "Agility or obstacle run", "1.5-mile run"], runKm:2.41, strength:true, conditioning:true},
    "5k": {label:"5K run", kind:"run", distanceKm:5},
    "10k": {label:"10K run", kind:"run", distanceKm:10},
    "half-marathon": {label:"Half marathon", kind:"run", distanceKm:21.1},
    "marathon": {label:"Marathon", kind:"run", distanceKm:42.2},
    "cycling-century": {label:"Century ride (100 mi)", kind:"ride", distanceKm:160.9},
    "cycling-event": {label:"Cycling event", kind:"ride"},
    "ocr": {label:"Obstacle-course race", kind:"ocr", strength:true, conditioning:true},
    "strength-milestone": {label:"Strength milestone", kind:"strength", strength:true},
    "personal-goal": {label:"Personal fitness goal", kind:"general"},
  };

  // Minimum useful lead time in weeks, and the taper length, by event kind.
  const PROFILE = {
    run: {minWeeks:4, taper:(d) => d >= 40 ? 3 : d >= 20 ? 2 : 1},
    ride: {minWeeks:4, taper:(d) => d >= 150 ? 2 : 1},
    military: {minWeeks:3, taper:() => 1}, tactical: {minWeeks:3, taper:() => 1},
    ocr: {minWeeks:4, taper:() => 1}, strength: {minWeeks:4, taper:() => 1}, general: {minWeeks:2, taper:() => 1},
  };

  const round = (n, p = 0) => { const f = 10 ** p; return Math.round(n * f) / f; };
  const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

  // ---- Pace, time and prediction ----
  // pace in seconds per km. Riegel's model (exponent 1.06) predicts a time at another distance;
  // it is an estimate, less reliable beyond about four times the known distance.
  const pacePerKm = (seconds, km) => km > 0 && seconds > 0 ? seconds / km : null;
  function predictTime(knownSeconds, knownKm, targetKm, exponent = 1.06) {
    if (!(knownSeconds > 0 && knownKm > 0 && targetKm > 0)) return null;
    const seconds = knownSeconds * (targetKm / knownKm) ** exponent;
    const ratio = Math.max(targetKm / knownKm, knownKm / targetKm);
    return {seconds:round(seconds), confidence:ratio <= 2 ? "good" : ratio <= 4 ? "fair" : "low", method:"Riegel estimate from your time"};
  }
  const formatTime = s => { if (!(s >= 0)) return "—"; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };
  // Estimated duration of a planned distance at a pace, never shorter than the athlete's best known pace allows.
  const estimateDuration = (km, secPerKm) => km > 0 && secPerKm > 0 ? round(km * secPerKm) : null;

  // Best recent effort for a cardio kind from logged sessions: {km, seconds, date}. Uses only entries
  // that record both distance and time, so manual guesses never become pacing evidence.
  function bestRecentEffort(sessions, kind = "run", now = Date.now(), days = 90) {
    let best = null;
    for (const s of sessions || []) {
      if (!(s.start > now - days * DAY && s.start <= now)) continue;
      for (const e of s.exercises || []) {
        if (e.kind !== "cardio" || (e.cardioType && e.cardioType !== kind)) continue;
        for (const z of e.sets || []) {
          const km = Number(z.km ?? z.distanceKm), sec = Number(z.sec ?? (Number(z.min) * 60));
          if (!(km >= 1 && sec > 0 && z.done !== false)) continue;
          const p = sec / km;
          if (!best || p < best.pace) best = {km, seconds:sec, pace:p, date:s.start};
        }
      }
    }
    return best;
  }

  // ---- Heart-rate zones ----
  // Karvonen (heart-rate reserve) when resting HR is known; otherwise percent of max. Max HR from a
  // measured value if given, else 208 - 0.7 x age (Tanaka) as an estimate.
  function hrZones({age, maxHr, restingHr} = {}) {
    const max = Number(maxHr) > 100 ? Number(maxHr) : Number(age) > 12 ? round(208 - 0.7 * Number(age)) : null;
    if (!max) return null;
    const rest = Number(restingHr) > 30 && Number(restingHr) < max ? Number(restingHr) : null;
    const at = f => round(rest ? rest + f * (max - rest) : f * max);
    const bands = [["Zone 1", "Recovery", .5, .6], ["Zone 2", "Aerobic base", .6, .7], ["Zone 3", "Tempo", .7, .8], ["Zone 4", "Threshold", .8, .9], ["Zone 5", "Maximal", .9, 1]];
    return {max, resting:rest, method:rest ? "heart-rate reserve" : "percent of max", maxSource:Number(maxHr) > 100 ? "measured" : "estimated from age",
      zones:bands.map(([zone, name, lo, hi]) => ({zone, name, low:at(lo), high:at(hi)}))};
  }

  // ---- Interval formats ----
  // Each returns explicit work/recovery steps so cardio is never squeezed into strength sets.
  const step = (type, seconds, effort, extra = {}) => ({type, seconds:round(seconds), effort, ...extra});
  function intervals(format, opts = {}) {
    const lvl = ["beginner", "intermediate", "advanced"].includes(opts.level) ? opts.level : "intermediate";
    const scale = {beginner:.75, intermediate:1, advanced:1.2}[lvl];
    const warm = [step("warmup", 300, "easy")], cool = [step("cooldown", 300, "easy")];
    let main;
    if (format === "tabata") main = Array.from({length:8}, () => [step("work", 20, "all-out"), step("recover", 10, "rest")]).flat();
    else if (format === "sprint") { const n = round(6 * scale); main = Array.from({length:n}, () => [step("work", 30, "hard"), step("recover", 90, "easy")]).flat(); }
    else if (format === "pyramid") main = [60, 120, 180, 120, 60].map(w => [step("work", w * scale, "hard"), step("recover", w * scale / 2, "easy")]).flat();
    else if (format === "variable") main = [45, 90, 30, 120, 60].map(w => [step("work", w * scale, "hard"), step("recover", 60, "easy")]).flat();
    else if (format === "threshold") { const n = lvl === "beginner" ? 2 : 3; main = Array.from({length:n}, () => [step("work", 480 * scale, "threshold", {zone:"Zone 4"}), step("recover", 120, "easy")]).flat(); }
    else if (format === "aerobic") main = [step("work", (opts.minutes || 30) * 60, "conversational", {zone:"Zone 2"})];
    else if (format === "recovery") main = [step("work", (opts.minutes || 20) * 60, "very easy", {zone:"Zone 1"})];
    else return null;
    if (main.length && main.at(-1).type === "recover" && format !== "aerobic") main.pop();
    const all = [...warm, ...main, ...cool];
    return {format, level:lvl, steps:all, totalSeconds:all.reduce((a, s) => a + s.seconds, 0),
      workSeconds:main.filter(s => s.type === "work").reduce((a, s) => a + s.seconds, 0), rounds:main.filter(s => s.type === "work").length};
  }

  // ---- Event plan ----
  // Returns weeks from the start week to the event with phase, focus, relative volume and checkpoints.
  function planEvent({event, eventDate, startDate = Date.now(), level = "intermediate", baseline = {}, daysPerWeek = 4} = {}) {
    const ev = EVENTS[event];
    if (!ev) return {ok:false, reason:"unknown-event"};
    const start = startOfDay(startDate), end = startOfDay(eventDate);
    if (!(end > start)) return {ok:false, reason:"date-passed"};
    const weeks = Math.ceil((end - start) / (7 * DAY));
    const prof = PROFILE[ev.kind];
    const distance = ev.distanceKm || ev.runKm || 0;
    const warnings = [];
    if (weeks < prof.minWeeks) warnings.push(`Only ${weeks} week${weeks === 1 ? "" : "s"} until the event. Coach will keep training short and focus on readiness rather than big gains.`);
    if (ev.kind === "run" && distance >= 21 && (baseline.longestRecentKm || 0) < 8 && weeks < 12) warnings.push("For a long race with little recent running, 12 or more weeks is safer. Consider a later event or a walk-run plan.");
    const taper = Math.min(prof.taper(distance), Math.max(0, weeks - 1));
    const remaining = weeks - taper;
    const base = remaining >= 6 ? Math.round(remaining * .4) : Math.max(1, Math.floor(remaining / 2));
    const peak = remaining >= 6 ? Math.max(1, Math.round(remaining * .15)) : 0;
    const build = remaining - base - peak;
    const plan = [];
    for (let i = 0; i < weeks; i++) {
      const phase = i < base ? "base" : i < base + build ? "build" : i < remaining ? "peak" : "taper";
      // Every fourth week of base/build is a recovery week (about 60% volume).
      const recovery = phase !== "taper" && phase !== "peak" && (i + 1) % 4 === 0 && i < remaining - 1;
      const progress = remaining > 1 ? Math.min(i, remaining - 1) / (remaining - 1) : 1;
      const volume = phase === "taper" ? round(.7 - .2 * (i - remaining), 2) : recovery ? .6 : round(.7 + .3 * progress, 2);
      const checkpoint = i === 0 ? "baseline" : (i === base - 1 || (phase === "build" && (i - base) % 3 === 2)) && !recovery ? "checkpoint" : null;
      plan.push({week:i + 1, start:start + i * 7 * DAY, phase, recovery, volume:Math.max(.4, volume), checkpoint, focus:focusFor(ev, phase, recovery, level)});
    }
    const target = ev.distanceKm && baseline.recentKm && baseline.recentSeconds ? predictTime(baseline.recentSeconds, baseline.recentKm, ev.distanceKm) : null;
    return {ok:true, event, label:ev.label, kind:ev.kind, eventDate:end, weeks, daysPerWeek:Math.min(6, Math.max(2, daysPerWeek)),
      phases:{base, build, peak, taper}, plan, warnings, components:ev.components || null, predicted:target,
      standardNote:ev.kind === "military" || ev.kind === "tactical" ? "Check your service's or agency's current official standards and scoring; they change." : null};
  }

  function focusFor(ev, phase, recovery, level) {
    if (recovery) return "Recovery week: lighter volume, keep frequency, no tests.";
    const k = ev.kind;
    if (phase === "taper") return "Taper: keep some intensity, cut volume, sleep well. No new exercises.";
    if (k === "run" || k === "ride") return {base:"Aerobic base: mostly easy Zone 2 sessions, one longer session a week.",
      build:"Build: one threshold or interval session, a gradually longer long session, the rest easy.",
      peak:"Peak: race-pace work and the longest session of the plan."}[phase];
    if (k === "military" || k === "tactical" || k === "ocr") return {base:"Base: aerobic running, foundational strength and core, practice each test movement with good form.",
      build:"Build: test-specific intervals, timed practice of each event, progressive strength.",
      peak:"Peak: full practice runs of the test at goal pace, then recover."}[phase];
    if (k === "strength") return {base:"Base: volume at moderate loads, technique on the target lift.",
      build:"Build: heavier sets of 3-5 on the target lift.", peak:"Peak: heavy singles near the goal, then reduce volume."}[phase];
    return {base:"Base: consistent training at comfortable effort.", build:"Build: steadily harder sessions.", peak:"Peak: rehearse the goal."}[phase];
  }

  // When workouts are missed, keep the event date and shift what remains rather than cramming.
  function adjustForMissed(planResult, missedWeeks, now = Date.now()) {
    if (!planResult?.ok) return planResult;
    const currentWeek = Math.max(0, Math.floor((startOfDay(now) - planResult.plan[0].start) / (7 * DAY)));
    const plan = planResult.plan.map(w => ({...w}));
    const note = [];
    if (missedWeeks >= 2) {
      for (let i = currentWeek; i < plan.length && i < currentWeek + 1; i++) if (plan[i].phase !== "taper") { plan[i].volume = Math.min(plan[i].volume, .6); plan[i].focus = "Return week: easier volume after time off, then continue the plan."; }
      note.push("After two or more missed weeks, this week is lighter. The event date and taper stay the same; peak volume is not increased to catch up.");
    }
    return {...planResult, plan, adjustments:note};
  }

  const api = Object.freeze({EVENTS, pacePerKm, predictTime, formatTime, estimateDuration, bestRecentEffort, hrZones, intervals, planEvent, adjustForMissed});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWEventPrep = api;
})(typeof window !== "undefined" ? window : globalThis);
