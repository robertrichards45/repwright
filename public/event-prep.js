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

  // Profile experience values (program.js TRAINING_LEVELS) mapped onto three scaling levels.
  const normLevel = l => ["new", "returning", "beginner"].includes(l) ? "beginner"
    : ["advanced", "competitive", "professional"].includes(l) ? "advanced" : "intermediate";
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

  // Cardio history arrives as normalized efforts {kind:"run"|"ride"|"row"|"other", km, seconds, date}
  // built by the app from what was actually logged; entries without both distance and time are not
  // pacing evidence, but distance alone still counts toward weekly volume.
  const KM = {km:1, mi:1.609344, m:.001, yd:.0009144};
  function toKm(text, defaultUnit) {
    const m = /^\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(mi(?:les?)?|km|kilomet(?:er|re)s?|m|met(?:er|re)s?|yd|yards?)?\s*$/i.exec(String(text ?? ""));
    if (!m) return null;
    const name = (m[2] || defaultUnit || "").toLowerCase();
    if (!name) return null;
    const unit = /^(?:mi|mile)/.test(name) ? "mi" : /^k/.test(name) ? "km" : /^y/.test(name) ? "yd" : "m";
    const n = Number(m[1].replace(",", "."));
    return n > 0 ? n * KM[unit] : null;
  }
  function cardioKind(text) {
    const t = String(text || "").toLowerCase();
    return /run|jog|sprint|treadmill(?!.*walk)/.test(t) ? "run" : /bike|cycl|spin|ride/.test(t) ? "ride" : /row/.test(t) ? "row" : "other";
  }
  function bestRecentEffort(efforts, kind = "run", now = Date.now(), days = 90) {
    let best = null;
    for (const e of efforts || []) {
      if (e.kind !== kind || !(e.date > now - days * DAY && e.date <= now) || !(e.km >= 1 && e.seconds > 0)) continue;
      const pace = e.seconds / e.km;
      if (pace < 90 && kind === "run") continue; // faster than 1:30 per km is a logging error, not a run
      if (!best || pace < best.pace) best = {km:round(e.km, 2), seconds:round(e.seconds), pace, date:e.date};
    }
    return best;
  }
  // Weekly volume for one cardio kind, newest week first: km, sessions, longest, average pace when known.
  function weeklyHistory(efforts, kind = "run", now = Date.now(), weeks = 8) {
    const start = startOfDay(now) - (new Date(now).getDay() + 6) % 7 * DAY; // Monday of this week
    const out = Array.from({length:weeks}, (_, i) => ({weekStart:start - i * 7 * DAY, km:0, sessions:0, longest:0, timedKm:0, seconds:0}));
    for (const e of efforts || []) {
      if (e.kind !== kind || !(e.km > 0) || e.date > now) continue;
      const i = Math.floor((start + 7 * DAY - 1 - e.date) / (7 * DAY));
      if (i < 0 || i >= weeks) continue;
      const w = out[i]; w.km += e.km; w.sessions++; w.longest = Math.max(w.longest, e.km);
      if (e.seconds > 0) { w.timedKm += e.km; w.seconds += e.seconds; }
    }
    return out.map(w => ({weekStart:w.weekStart, km:round(w.km, 1), sessions:w.sessions, longest:round(w.longest, 1), pace:w.timedKm ? round(w.seconds / w.timedKm) : null}));
  }
  // This week's endurance targets inside an event plan. Growth is anchored to the athlete's recent
  // completed weeks (not the plan's ideal) and capped at 10% over the best recent week, so a plan never
  // asks for a jump the log does not support. Recovery and taper weeks scale down from that base.
  const PEAK_KM = {5:30, 10:40, 21.1:50, 42.2:65};
  function weekTargets(planResult, history, weekIndex, opts = {}) {
    if (!planResult?.ok) return null;
    const ev = EVENTS[planResult.event], w = planResult.plan[weekIndex];
    if (!w) return null;
    const kind = ev.kind === "ride" ? "ride" : "run";
    const dist = ev.distanceKm || ev.runKm || 0;
    if (!dist && ev.kind !== "ride") return null;
    const done = (history || []).slice(1, 5).filter(h => h.km > 0); // completed weeks before this one
    const recent = done.length ? done.reduce((a, h) => a + h.km, 0) / done.length : 0;
    const bestWeek = done.reduce((a, h) => Math.max(a, h.km), 0);
    const peakKm = ev.kind === "ride" ? Math.max(100, (dist || 60) * 1.6)
      : Object.entries(PEAK_KM).reduce((a, [d, k]) => dist >= Number(d) - .5 ? k : a, Math.max(15, dist * 4)) * ({beginner:.7, advanced:1.25}[normLevel(opts.level)] || 1);
    const startKm = recent || (ev.kind === "ride" ? 30 : Math.max(8, dist * 1.5));
    let km = startKm + (peakKm - startKm) * Math.max(0, Math.min(1, (w.volume - .7) / .3));
    if (bestWeek) km = Math.min(km, bestWeek * 1.1);
    if (w.recovery) km = Math.min(km, (recent || startKm) * .7);
    if (w.phase === "taper") km = Math.min(km, (bestWeek || startKm) * w.volume);
    km = round(Math.max(kind === "ride" ? 15 : 5, km), 1);
    // Never split a small week into sessions too short to be useful (about 3 km running, 10 km riding).
    const minSession = kind === "ride" ? 10 : 3;
    const cap = Math.max(2, Math.min(planResult.daysPerWeek - (ev.strength ? 1 : 0), kind === "ride" ? 4 : 5));
    const sessions = Math.max(2, Math.min(cap, Math.floor(km / minSession)));
    const longShare = kind === "ride" ? .4 : dist >= 21 ? .35 : .3;
    const longKm = round(Math.min(km, Math.max(km / sessions, Math.min(km * longShare + (w.phase === "peak" ? km * .05 : 0), dist >= 21 ? Math.min(dist * .85, 34) : Math.max(dist * 1.3, 8)))), 1);
    // Can 10% weekly growth from the logged base reach a workable share of the peak before the taper?
    const buildWeeks = planResult.weeks - planResult.phases.taper - weekIndex;
    const reachable = !recent || recent * 1.1 ** Math.max(0, buildWeeks) >= peakKm * .6;
    const key = w.recovery ? null : w.phase === "base" ? (weekIndex % 2 ? "aerobic" : "sprint") : w.phase === "build" ? (weekIndex % 2 ? "threshold" : "pyramid")
      : w.phase === "peak" ? "threshold" : "sprint";
    return {kind, km, longKm, sessions, keySession:key ? intervals(key, {level:opts.level}) : null, basis:recent ? "recent-log" : "starting-estimate",
      recentKm:recent ? round(recent, 1) : null, loggedWeeks:done.length, peakKm:round(peakKm, 1), reachable,
      reachWarning:reachable ? null : "At a safe 10% a week from your current logged volume, you won't reach a typical peak for this event before the taper. A later event date, or treating this one as a finish-comfortably goal, is the safer choice.",
      note:recent ? `Based on your last ${done.length} logged week${done.length === 1 ? "" : "s"} (about ${round(recent, 1)} km a week), capped at 10% over your best recent week.`
        : "No recent logged distance yet, so this starts from a conservative estimate. Log your sessions with distance and it will adjust."};
  }

  // Training paces from the athlete's own best recent effort, via Riegel-equivalent 5K, 10K and half
  // marathon paces. Easy and long runs are deliberately slow; seconds per km, as [fast, slow] ranges.
  function paceGuide(effort) {
    if (!(effort?.km >= 1 && effort.seconds > 0)) return null;
    const p = km => predictTime(effort.seconds, effort.km, km).seconds / km;
    const p5 = p(5), p10 = p(10), p21 = p(21.1);
    const r = (a, b) => [round(a), round(b)];
    return {easy:r(p5 * 1.25, p5 * 1.4), long:r(p5 * 1.28, p5 * 1.45), threshold:r(p10, p21), interval:r(p5 * .96, p5), from:{km:effort.km, seconds:effort.seconds}};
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

  // Minutes per zone from entries {bpm, minutes}. The app stores each cardio set's average heart rate, so
  // this assigns a whole set to the zone of its average: an estimate, not second-by-second zone time.
  function zoneMinutes(entries, zones) {
    if (!zones?.zones) return null;
    const out = zones.zones.map(z => ({zone:z.zone, name:z.name, minutes:0}));
    let below = 0, total = 0;
    for (const e of entries || []) {
      const bpm = Number(e.bpm), min = Number(e.minutes);
      if (!(bpm > 30 && bpm < 250 && min > 0)) continue;
      total += min;
      const i = zones.zones.findIndex((z, k) => bpm < z.high || k === zones.zones.length - 1);
      if (bpm < zones.zones[0].low) below += min; else out[i].minutes += min;
    }
    const easy = below + out[0].minutes + out[1].minutes;
    return {zones:out.map(z => ({...z, minutes:round(z.minutes)})), belowZone1:round(below), total:round(total), easyShare:total ? round(easy / total, 2) : null};
  }
  // For endurance blocks most time should be easy (about 75-80% in Zone 2 or below). Flags only with enough data.
  function intensityBalance(zm, phase) {
    if (!zm || zm.total < 60) return null;
    const target = phase === "base" ? .8 : phase === "taper" ? .7 : .75;
    if (zm.easyShare < target - .15) return {status:"too-hard", target, message:`Only ${Math.round(zm.easyShare * 100)}% of your timed cardio was easy (Zone 2 or below). For this phase aim for about ${Math.round(target * 100)}%: slow most sessions down and keep the hard work for the key session.`};
    if (zm.easyShare > .97 && phase !== "base" && phase !== "taper") return {status:"no-intensity", target, message:"Almost all your cardio was easy. In this phase, include the week's key session at the planned effort."};
    return {status:"ok", target, message:`${Math.round(zm.easyShare * 100)}% of your timed cardio was easy, in line with this phase.`};
  }

  // ---- Interval formats ----
  // Each returns explicit work/recovery steps so cardio is never squeezed into strength sets.
  const step = (type, seconds, effort, extra = {}) => ({type, seconds:round(seconds), effort, ...extra});
  function intervals(format, opts = {}) {
    const lvl = normLevel(opts.level);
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

  // This week's runs (or rides) placed around the athlete's lifting days. dow: 0 Sunday .. 6 Saturday.
  // Long session on the weekend, the key session mid-week and never the day before or after the long one,
  // easy sessions in between; days without lifting are used first. Returns 7 days in Monday-first order.
  function weekSchedule(targets, liftDays = [], opts = {}) {
    if (!targets?.km) return null;
    const lift = new Set((liftDays || []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6));
    const order = [1, 2, 3, 4, 5, 6, 0];
    const days = order.map(dow => ({dow, lift:lift.has(dow), kind:null, km:null, minutes:null}));
    const at = dow => days.find(d => d.dow === dow);
    const adjacent = (a, b) => Math.abs(order.indexOf(a) - order.indexOf(b)) === 1 || (a === 0 && b === 1) || (a === 1 && b === 0);
    const n = Math.max(2, Math.min(targets.sessions || 3, 6));
    const free = d => !d.kind;
    const pick = (candidates) => candidates.map(at).filter(free).sort((x, y) => x.lift - y.lift)[0];
    const long = pick([6, 0, 5]) || pick(order);
    long.kind = "long"; long.km = targets.longKm;
    let remaining = Math.max(0, targets.km - targets.longKm), sessions = n - 1;
    if (targets.keySession && sessions > 0) {
      const key = [2, 3, 4, 1].map(at).filter(d => free(d) && !adjacent(d.dow, long.dow)).sort((x, y) => x.lift - y.lift)[0];
      if (key) {
        key.kind = "key"; key.format = targets.keySession.format; key.minutes = Math.round(targets.keySession.totalSeconds / 60);
        // Distance from its length (warm-up, work and recovery average about 7 min per km); a week too small
        // to hold that shows the key session by time only rather than an unrealistic distance.
        const est = targets.kind === "ride" ? key.minutes / 2.4 : key.minutes / 7;
        const minKey = targets.kind === "ride" ? 8 : 2.5;
        key.km = remaining >= minKey ? Math.round(Math.min(remaining, est) * 10) / 10 : null;
        remaining -= key.km || 0; sessions--;
      }
    }
    const minEasy = targets.kind === "ride" ? 10 : 3;
    sessions = Math.min(sessions, Math.floor(remaining / minEasy));
    // Spread easy sessions: prefer non-lifting days, then days not next to the long session.
    for (let i = 0; i < sessions; i++) {
      const d = days.filter(free).sort((x, y) => (x.lift - y.lift) || (adjacent(x.dow, long.dow) - adjacent(y.dow, long.dow)))[0];
      if (!d) break;
      d.kind = "easy";
    }
    const easy = days.filter(d => d.kind === "easy");
    easy.forEach(d => { d.km = Math.round(remaining / easy.length * 10) / 10; });
    if (!easy.length && remaining > 0) long.km = Math.round((long.km + remaining) * 10) / 10;
    return days.map(d => ({...d, afterLifting:d.lift && !!d.kind}));
  }

  // Strength-milestone forecast from estimated-1RM points ({date, estimate} in lb). Uses each week's best
  // estimate over the last 12 weeks and a least-squares trend. It is an outlook from the athlete's own
  // logs, not a promise: gains slow as lifters get closer to their limit, so the trend is discounted.
  function strengthForecast(points, targetLb, eventDate, now = Date.now()) {
    const weeksLeft = (eventDate - now) / (7 * DAY);
    if (!(targetLb > 0) || !(weeksLeft > 0)) return {status:"invalid"};
    const byWeek = new Map();
    for (const p of points || []) {
      if (!(p?.estimate > 0) || !(p.date <= now) || p.date < now - 84 * DAY) continue;
      const k = Math.floor((now - p.date) / (7 * DAY));
      if (!byWeek.has(k) || p.estimate > byWeek.get(k)) byWeek.set(k, p.estimate);
    }
    const rows = [...byWeek].map(([k, v]) => ({x:-k, y:v})).sort((a, b) => a.x - b.x);
    if (rows.length < 4 || rows.at(-1).x - rows[0].x < 3) return {status:"insufficient", weeksLogged:rows.length};
    const n = rows.length, mx = rows.reduce((a, r) => a + r.x, 0) / n, my = rows.reduce((a, r) => a + r.y, 0) / n;
    const slope = rows.reduce((a, r) => a + (r.x - mx) * (r.y - my), 0) / rows.reduce((a, r) => a + (r.x - mx) ** 2, 0);
    const current = Math.max(...rows.slice(-3).map(r => r.y));
    if (targetLb <= current) return {status:"reached", current:round(current, 1), target:targetLb, slope:round(slope, 2)};
    const rate = Math.max(0, slope) * .75; // discount: progress slows as the target nears
    const projected = round(current + rate * weeksLeft, 1);
    const needed = (targetLb - current) / weeksLeft;
    const status = rate >= needed ? "on-track" : rate * 1.5 >= needed || needed <= current * .005 ? "stretch" : "unlikely";
    return {status, current:round(current, 1), target:targetLb, projected, weeksLeft:round(weeksLeft, 1), slope:round(slope, 2), neededPerWeek:round(needed, 2), weeksLogged:n};
  }

  // Event ideas when none is set, from the athlete's goals and what they actually log. Suggestions only;
  // nothing is saved until the athlete picks one and presses Save.
  function suggestEvents({goals = [], efforts = [], topLift = null, now = Date.now(), level} = {}) {
    const out = [], add = (event, weeks, why, extra = {}) => { if (!out.some(x => x.event === event)) out.push({event, label:EVENTS[event].label, weeks, date:new Date(startOfDay(now) + weeks * 7 * DAY), why, ...extra}); };
    const recent = efforts.filter(e => e.date > now - 90 * DAY && e.date <= now);
    const longest = kind => recent.filter(e => e.kind === kind).reduce((a, e) => Math.max(a, e.km), 0);
    const run = longest("run"), ride = longest("ride"), beginner = normLevel(level) === "beginner";
    if (run >= 10) add("half-marathon", 14, `Your longest recent run is ${round(run, 1)} km, a solid base for a half marathon.`);
    else if (run >= 5) add("10k", 10, `You've run ${round(run, 1)} km recently; a 10K is a natural next step.`);
    else if (run > 0) add("5k", 8, "You're already running; a 5K gives those runs a target.");
    if (ride >= 20) add(ride >= 60 ? "cycling-century" : "cycling-event", ride >= 60 ? 16 : 10, `Your longest recent ride is ${round(ride)} km.`);
    if (topLift && (goals.includes("strength") || goals.includes("powerlifting")) && topLift.current > 0) {
      const target = Math.ceil(topLift.current * (beginner ? 1.1 : 1.05) / 5 - 1e-9) * 5;
      add("strength-milestone", 12, `A 12-week goal for ${topLift.name}: about ${beginner ? 10 : 5}% above your current estimate.`, {liftId:topLift.id, targetLb:target});
    }
    if (goals.includes("conditioning") && !run) add("5k", 10, "A 5K is a clear, measurable endurance goal.");
    if (!out.length && (goals.includes("fatloss") || goals.includes("general") || goals.includes("consistency") || !goals.length))
      add("5k", beginner ? 10 : 8, beginner ? "A walk-run 5K is a friendly first event and builds a steady routine." : "A 5K gives regular cardio a clear target date.");
    return out.slice(0, 3);
  }

  // One read-only summary for Coach and other agents: what the athlete is training for, where they are,
  // and this week's targets. Pure; the caller passes the saved goal and normalized efforts.
  function eventSummary(goal, efforts, now = Date.now(), opts = {}) {
    if (!goal?.event || !goal.date) return null;
    const plan = planEvent({event:goal.event, eventDate:new Date(goal.date + "T12:00").getTime(), startDate:goal.saved || now, level:opts.level,
      baseline:{recentKm:Number(goal.recentKm) || 0, recentSeconds:(Number(goal.recentMin) || 0) * 60, longestRecentKm:Number(goal.recentKm) || 0}});
    if (!plan.ok) return {event:goal.event, status:plan.reason};
    const i = Math.max(0, Math.min(plan.plan.length - 1, Math.floor((startOfDay(now) - plan.plan[0].start) / (7 * DAY)))), w = plan.plan[i];
    const kind = EVENTS[goal.event].kind === "ride" ? "ride" : "run", hist = weeklyHistory(efforts, kind, now, 8);
    const t = weekTargets(plan, hist, i, opts);
    return {event:goal.event, label:plan.label, status:"active", daysLeft:Math.ceil((plan.eventDate - now) / DAY), week:i + 1, weeks:plan.weeks,
      phase:w.phase, recovery:w.recovery, checkpoint:w.checkpoint, focus:w.focus, predictedSeconds:plan.predicted?.seconds ?? null,
      thisWeek:t ? {kind:t.kind, targetKm:t.km, doneKm:hist[0].km, longKm:t.longKm, sessions:t.sessions, keySession:t.keySession?.format ?? null, reachable:t.reachable} : null,
      warnings:[...plan.warnings, ...(t?.reachWarning ? [t.reachWarning] : [])], standardNote:plan.standardNote};
  }

  const api = Object.freeze({weekSchedule, paceGuide, normLevel, suggestEvents, eventSummary, strengthForecast, zoneMinutes, intensityBalance, EVENTS, pacePerKm, predictTime, formatTime, estimateDuration, toKm, cardioKind, bestRecentEffort, weeklyHistory, weekTargets, hrZones, intervals, planEvent, adjustForMissed});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWEventPrep = api;
})(typeof window !== "undefined" ? window : globalThis);
