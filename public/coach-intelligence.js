// BeyondRep Integrated Personal Trainer Intelligence Engine (UMD).
// Pure structured coaching analysis: Observe -> Understand -> Analyze -> Recommend -> Explain -> Learn.
// Never fabricates performance, nutrition, or medical data; never parses conversational phrases.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWCoachIntelligence = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DAY_MS = 86400000;

  // Biomechanical movement-pattern & single-token stress tags for structured limitation-aware substitution.
  const LIMITATION_AVOID_TAGS = Object.freeze({
    back: ["deadlift", "romanian", "rdl", "hyperextension", "suitcase"],
    lower_back: ["deadlift", "romanian", "rdl", "hyperextension", "suitcase"],
    knee: ["lunge", "squat", "jump", "pistol"],
    shoulder: ["overhead", "military", "arnold", "dip", "handstand"],
    wrist: ["curl", "push-up", "handstand"],
    elbow: ["skullcrusher", "dip", "preacher"],
    hip: ["lunge", "bulgarian", "sumo", "thrust"],
    ankle: ["calf", "jump", "running", "sprint"],
  });
  const LOWER_BODY_TOKENS = Object.freeze(["squat", "deadlift", "rdl", "lunge", "leg", "glute", "calf"]);

  const LOWER_BODY_PATTERNS = new Set(["squat", "hinge", "quad", "hamstring", "glute", "legs", "lower", "calf"]);

  function toLb(weight, unit) {
    const n = Number(weight);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return String(unit || "lb").toLowerCase() === "kg" ? n * 2.2046226218 : n;
  }

  function fromLb(lb, unit) {
    const n = Number(lb);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return String(unit || "lb").toLowerCase() === "kg" ? n / 2.2046226218 : n;
  }

  function e1rm(weightLb, reps) {
    const w = Number(weightLb), r = Number(reps);
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(r) || r <= 0) return 0;
    if (r === 1) return w;
    return w * (1 + Math.min(r, 30) / 30);
  }

  function smallestStep(plates, unit) {
    const isKg = String(unit || "lb").toLowerCase() === "kg";
    if (Array.isArray(plates) && plates.length) {
      const nums = plates.map(Number).filter(n => Number.isFinite(n) && n > 0);
      if (nums.length) return Math.max(isKg ? 1 : 2.5, Math.min(...nums) * 2);
    }
    return isKg ? 2.5 : 5;
  }

  function roundToStep(value, step) {
    const s = Number(step) > 0 ? Number(step) : 5;
    return Math.round(value / s) * s;
  }

  function normalizeText(value) {
    return String(value || "").toLowerCase().trim();
  }

  function extractLiftExposures(sessions, now) {
    const byLift = new Map();
    const list = (Array.isArray(sessions) ? sessions : [])
      .filter(s => s && Number.isFinite(s.end || s.start))
      .sort((a, b) => (a.end || a.start) - (b.end || b.start));

    for (const s of list) {
      const at = s.end || s.start;
      if (at>now || s.completionOnly) continue;
      for (const ex of s.exercises || []) {
        if (!ex || ex.kind === "cardio" || ex.skipped || ex.assisted) continue;
        const key = String(ex.exId || ex.name || "").trim();
        if (!key) continue;
        const doneSets = (ex.sets || []).filter(z => z && z.done && z.t !== "w");
        if (!doneSets.length) continue;

        let best1rm = 0, topWeightLb = 0, topReps = 0, totalReps = 0, rpeSum = 0, rpeCount = 0;
        for (const z of doneSets) {
          const lb = toLb(z.w, z.u);
          const reps = Number(z.r) || 0;
          const est = e1rm(lb, reps);
          if (est > best1rm) {
            best1rm = est;
            topWeightLb = lb;
            topReps = reps;
          }
          totalReps += reps;
          const rpe = Number(z.rpe);
          if (Number.isFinite(rpe) && rpe >= 1 && rpe <= 10) {
            rpeSum += rpe;
            rpeCount++;
          }
        }
        if (best1rm <= 0) continue;
        const row = {
          at,
          daysAgo: Math.max(0, Math.round((now - at) / DAY_MS)),
          exId: ex.exId || key,
          name: ex.name || key,
          pattern: ex.p || ex.pattern || "",
          loadBasis: ex.loadBasis || null,
          attempts: doneSets.filter(z=>["lb","kg"].includes(z.u)&&Number.isInteger(+z.r)&&+z.r>0),
          sets: doneSets.length,
          best1rm,
          topWeightLb,
          topReps,
          avgReps: totalReps / doneSets.length,
          avgRpe: rpeCount ? rpeSum / rpeCount : null,
        };
        const arr = byLift.get(key) || [];
        arr.push(row);
        byLift.set(key, arr);
      }
    }
    return byLift;
  }

  function evaluateRecommendationOutcomes(recommendations, byLift, units) {
    const list = Array.isArray(recommendations) ? recommendations : [];
    return list.map(rec => {
      if (!rec || !rec.exId || !Number.isFinite(rec.at)) return { ...rec, outcome: rec?.outcome || "pending" };
      // A repeated visit alone is not a result. Compare with the last known
      // baseline and stop at a superseding decision about the same lift.
      const all = byLift.get(rec.exId) || [];
      const baseline = all.filter(e => e.at < rec.at).at(-1);
      const until = list.reduce((end, other) =>
        other?.exId === rec.exId && Number.isFinite(other.at) && other.at > rec.at ? Math.min(end, other.at) : end, Infinity);
      const pending = {...rec, outcome:"pending"};
      const target = rec.recommendedLoad != null ? toLb(rec.recommendedLoad, rec.unit || units) : null;
      if (!baseline || rec.verified === false) return pending;
      if (!baseline.attempts.some(z=>toLb(z.w,z.u)===baseline.topWeightLb && +z.r===baseline.topReps)) return pending;
      const next = all.filter(e => e.at > rec.at && e.at < until && baseline.loadBasis === e.loadBasis)
        .map(e=>{
          // Match the work performed at the agreed load, even if a lighter
          // back-off set produced a higher estimated one rep max.
          // A recovery week is judged at its prescribed
          // load too; with none recorded, at the day's top set.
          const weight=target||(rec.kind==="increase_load"?null:e.topWeightLb);
          if(!weight)return null;
          const attempts=e.attempts.filter(z=>Math.abs(toLb(z.w,z.u)-weight)<0.001);
          if(!attempts.length)return null;
          const effort=attempts.map(z=>Number(z.rpe)).filter(v=>v>=1&&v<=10);
          return {...e,topWeightLb:weight,topReps:Math.max(...attempts.map(z=>Number(z.r))),
            avgRpe:effort.length?effort.reduce((a,b)=>a+b,0)/effort.length:null};
        }).filter(Boolean).at(-1);
      const result = e => Math.round(fromLb(e.topWeightLb,units)*100)/100 + " " + units + " × " + e.topReps +
        (e.avgRpe == null ? "" : " (average effort " + e.avgRpe.toFixed(1) + "/10)");
      if (!next) {
        // Two separate high-effort declines make a verified increase a bad
        // next step, even if nobody tried it. Never report a failed attempt.
        if(rec.verified===true&&rec.kind==="increase_load"&&target>baseline.topWeightLb){
          const recent=all.filter(e=>e.at>rec.at&&e.at<until&&baseline.loadBasis===e.loadBasis).slice(-2);
          if(recent.length===2&&recent[1].at-recent[0].at>=DAY_MS&&recent.every(e=>
            e.avgRpe>=9&&e.topWeightLb<baseline.topWeightLb&&e.best1rm<baseline.best1rm&&
            e.attempts.some(z=>toLb(z.w,z.u)===e.topWeightLb&&+z.r===e.topReps))){
            return {...rec,outcome:"ineffective",evaluatedAt:recent[1].at,
              evidence:"No recorded attempt at the new load. Two lighter sessions felt hard. Before, "+result(baseline)+". Latest, "+result(recent[1])+"."};
          }
        }
        return pending;
      }
      const evidence = "Before, " + result(baseline) + ". Latest comparable session, " + result(next) + ".";
      let effective;
      if (rec.kind === "increase_load" && target) {
        const minimum = Number(rec.minReps) > 0 ? Number(rec.minReps) : baseline.topReps;
        effective = next.topReps >= minimum && (next.avgRpe == null || next.avgRpe <= 9.2);
      } else if (rec.kind === "deload" || rec.kind === "reduce_load") {
        if (next.avgRpe == null || next.topWeightLb >= baseline.topWeightLb ||
            (target && next.topWeightLb > target + 0.001)) return {...pending,evidence};
        effective = next.avgRpe <= 8;
      } else return {...pending,evidence};
      return {...rec, outcome:effective ? "effective" : "ineffective", evidence, evaluatedAt:next.at, liftName:next.name};
    });
  }

  function analyzePerformance({ sessions = [], units = "lb", plates = null, recommendations = [], now = Date.now() } = {}) {
    const list = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.end || s.start) && (s.end || s.start) <= now);
    if (!list.length) {
      return {
        hasData: false,
        consistency: { sessionsLast14d: 0, sessionsLast28d: 0, avgPerWeek: 0 },
        progressionReady: [],
        plateaus: [],
        declining: [],
        cardioSummary: null,
        recommendationOutcomes: [],
        summary: "No completed workouts logged yet.",
      };
    }

    const sessionsLast14d = list.filter(s => now - (s.end || s.start) <= 14 * DAY_MS).length;
    const sessionsLast28d = list.filter(s => now - (s.end || s.start) <= 28 * DAY_MS).length;
    const byLift = extractLiftExposures(list, now);
    const step = smallestStep(plates, units);

    const progressionReady = [];
    const plateaus = [];
    const declining = [];

    for (const [, exposures] of byLift) {
      if (exposures.length < 2) continue;
      const latest = exposures[exposures.length - 1];
      const prev = exposures[exposures.length - 2];
      const ratio = prev.best1rm > 0 ? latest.best1rm / prev.best1rm : 1;
      const rpeSpike = latest.avgRpe != null && prev.avgRpe != null ? latest.avgRpe - prev.avgRpe : 0;

      if (ratio <= 0.95 || (rpeSpike >= 1.5 && latest.topWeightLb <= prev.topWeightLb && latest.topReps <= prev.topReps)) {
        const dropPct = Math.round((1 - ratio) * 100);
        const deloadLoad = roundToStep(fromLb(latest.topWeightLb * 0.9, units), step);
        declining.push({
          exId: latest.exId,
          name: latest.name,
          latest: { weight: Math.round(fromLb(latest.topWeightLb, units)), reps: latest.topReps, sets: latest.sets, rpe: latest.avgRpe },
          previous: { weight: Math.round(fromLb(prev.topWeightLb, units)), reps: prev.topReps, sets: prev.sets, rpe: prev.avgRpe },
          dropPct: Math.max(0, dropPct),
          recommendedAction: "deload",
          recommendedLoad: deloadLoad,
          unit: units,
          explanation: `${latest.name} dipped${dropPct > 0 ? ` ~${dropPct}% in estimated strength` : ""}${rpeSpike >= 1.5 ? ` with RPE rising +${rpeSpike.toFixed(1)}` : ""}. Check sleep, soreness, and fueling before adding load; consider a lighter recovery session around ${deloadLoad} ${units}.`,
        });
        continue;
      }

      if (exposures.length >= 3) {
        const firstOf3 = exposures[exposures.length - 3];
        const spanDays = (latest.at - firstOf3.at) / DAY_MS;
        const delta3 = firstOf3.best1rm > 0 ? Math.abs(latest.best1rm - firstOf3.best1rm) / firstOf3.best1rm : 0;
        if (spanDays >= 10 && delta3 < 0.015) {
          plateaus.push({
            exId: latest.exId,
            name: latest.name,
            exposures: 3,
            spanDays: Math.round(spanDays),
            recommendedAction: "break_plateau",
            explanation: `${latest.name} has stayed within 1.5% estimated strength across 3 sessions (${Math.round(spanDays)} days). Shift rep range, add a backoff set, or rotate a closely matched variation for 3–4 weeks.`,
          });
          continue;
        }
      }

      const manageableEffort = latest.avgRpe == null || latest.avgRpe <= 8.5;
      const beatReps = latest.topWeightLb >= prev.topWeightLb * 0.99 && latest.topReps >= prev.topReps + 1;
      if (manageableEffort && (ratio >= 1.025 || beatReps)) {
        const lowName = normalizeText(latest.name);
        const isLower = LOWER_BODY_PATTERNS.has(normalizeText(latest.pattern)) || LOWER_BODY_TOKENS.some(tok => lowName.includes(tok));
        const bump = isLower ? Math.max(step, units === "kg" ? 5 : 10) : step;
        const currentDisp = fromLb(latest.topWeightLb, units);
        const nextLoad = roundToStep(currentDisp + bump, step);
        progressionReady.push({
          exId: latest.exId,
          name: latest.name,
          latest: { weight: Math.round(currentDisp), reps: latest.topReps, sets: latest.sets, rpe: latest.avgRpe },
          previous: { weight: Math.round(fromLb(prev.topWeightLb, units)), reps: prev.topReps, sets: prev.sets, rpe: prev.avgRpe },
          recommendedAction: "increase_load",
          recommendedLoad: nextLoad,
          unit: units,
          explanation: `${latest.name}: ${latest.sets} sets at ${Math.round(currentDisp)} ${units} × ${latest.topReps} (up from ${Math.round(fromLb(prev.topWeightLb, units))} ${units} × ${prev.topReps})${latest.avgRpe != null ? ` at RPE ${latest.avgRpe.toFixed(1)}` : ""}. Ready to progress to ${nextLoad} ${units} next session.`,
        });
      }
    }

    const cardioProgression = analyzeCardioProgression({ sessions: list, now });
    const cardioSummary = cardioProgression.hasData ? {
      sessions28d: cardioProgression.sessions28d,
      totalMinutes28d: cardioProgression.totalMinutes28d,
      totalDistance28d: cardioProgression.totalDistance28d,
      avgHr: cardioProgression.observedAvgHr,
      recentSessions: cardioProgression.recentSessions,
      injuryRiskSignals: cardioProgression.injuryRiskSignals,
    } : null;

    const recommendationOutcomes = evaluateRecommendationOutcomes(recommendations, byLift, units);
    const avoidRepeating = recommendationOutcomes
      .filter(r => r.outcome === "ineffective")
      .map(r => ({
        exId: r.exId,
        kind: r.kind,
        recommendedLoad: r.recommendedLoad ?? null,
        evidence: r.evidence || "Previous recommendation did not produce the intended outcome.",
      }));
    const confidence = list.length >= 8 ? "high" : list.length >= 3 ? "medium" : "low";

    const effortRecovery = evaluateEffortAndRecovery({ sessions: list, declining, progressionReady, plateaus, now });
    const summaryParts = [
      `${sessionsLast14d} workout${sessionsLast14d === 1 ? "" : "s"} in the last 14 days (${(sessionsLast28d / 4).toFixed(1)}/wk over 28d; confidence: ${confidence}).`,
      progressionReady.length ? `Ready to progress: ${progressionReady.map(x => `${x.name} -> ${x.recommendedLoad} ${x.unit}`).slice(0, 3).join("; ")}.` : "",
      declining.length ? `Fatigue/dip detected: ${declining.map(x => x.name).slice(0, 3).join(", ")}.` : "",
      plateaus.length ? `Plateaued: ${plateaus.map(x => x.name).slice(0, 3).join(", ")}.` : "",
      cardioProgression.hasData ? `Cardio/Running: ${cardioProgression.summary} ${cardioProgression.recommendation}` : "",
      cardioProgression.injuryRiskSignals?.length ? `Injury/load watchouts: ${cardioProgression.injuryRiskSignals.join(" ")}` : "",
      avoidRepeating.length ? `Prior ineffective approaches to avoid repeating: ${avoidRepeating.length}.` : "",
      effortRecovery.assessment === "overdoing" || effortRecovery.assessment === "underdoing"
        ? `Effort/recovery (${effortRecovery.assessment}): ${effortRecovery.recoveryActions[0]}`
        : "",
    ].filter(Boolean);

    return {
      hasData: true,
      confidence,
      consistency: { sessionsLast14d, sessionsLast28d, avgPerWeek: Math.round((sessionsLast28d / 4) * 10) / 10 },
      progressionReady,
      plateaus,
      declining,
      cardioSummary,
      cardioProgression,
      recommendationOutcomes,
      avoidRepeating,
      effortAssessment: effortRecovery.assessment,
      recoveryGuidance: effortRecovery.recoveryActions,
      summary: summaryParts.join(" "),
    };
  }

  function evaluateEffortAndRecovery({ sessions = [], checkIn = null, declining = [], progressionReady = [], plateaus = [], now = Date.now() } = {}) {
    const recent = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.end || s.start) && now - (s.end || s.start) <= 14 * DAY_MS);
    const rpes = [];
    let hardSets = 0, totalSets = 0;
    for (const s of recent) {
      for (const ex of s.exercises || []) {
        if (!ex || ex.skipped) continue;
        for (const z of ex.sets || []) {
          if (!z || z.t === "w" || !z.done) continue;
          totalSets++;
          const rpe = Number(z.rpe);
          const rir = Number(z.rir);
          if (Number.isFinite(rpe) && rpe >= 1 && rpe <= 10) {
            rpes.push(rpe);
            if (rpe >= 9) hardSets++;
          } else if (Number.isFinite(rir) && rir >= 0 && rir <= 10) {
            const eqRpe = 10 - rir;
            rpes.push(eqRpe);
            if (eqRpe >= 9) hardSets++;
          }
        }
      }
    }
    const avgRpe = rpes.length ? Math.round((rpes.reduce((a, b) => a + b, 0) / rpes.length) * 10) / 10 : null;
    const hardShare = rpes.length ? Math.round((hardSets / rpes.length) * 100) / 100 : null;
    const poorRecovery = Boolean(checkIn && (checkIn.sleep === "poor" || checkIn.energy === "low" || checkIn.soreness === "high" || checkIn.stress === "high"));
    const overSigns = (avgRpe != null && avgRpe >= 9.0) || (hardShare != null && hardShare >= 0.5 && rpes.length >= 4) || declining.length >= 2 || (poorRecovery && recent.length >= 4);
    const underSigns = !overSigns && ((avgRpe != null && avgRpe <= 6.2 && rpes.length >= 3) || (recent.length <= 1 && totalSets < 10 && !poorRecovery));
    const assessment = !recent.length && !checkIn
      ? "insufficient_data"
      : overSigns ? "overdoing" : underSigns ? "underdoing" : "on_point";

    const effortCriteria = [
      "Target working sets around RPE 7–8.5 (1–3 reps in reserve) on main lifts so form stays crisp while driving adaptation.",
      "Overdoing signals: repeated RPE 9.5–10 grinding, declining reps/loads across 2+ sessions, poor sleep, or lingering joint soreness.",
      "Underdoing signals: consistently finishing sets below RPE 6.5 with 4+ reps left in reserve and no progression in load or reps.",
    ];
    const recoveryActions = assessment === "overdoing"
      ? [
          "Trim working volume by 25–35% or take 1–2 extra reps in reserve for the next 2–3 sessions to let fatigue clear.",
          "Prioritize 7.5–9 hours of sleep, hit your daily protein target across 3–4 meals, and include 15–20 min of easy Zone 1–2 walking or mobility.",
          "If performance still dips after a lighter week, schedule a full deload week before pushing load again.",
        ]
      : assessment === "underdoing"
        ? [
            "Gradually bring top working sets into the RPE 7.5–8.5 range (leaving 1–2 clean reps in reserve) or add 1 working set on primary compounds.",
            "Keep 48 hours between hard sessions for the same muscle group and support progression with steady sleep (7–9 h) and protein intake.",
          ]
        : [
            "Maintain your current working effort (RPE 7–8.5 / 1–3 RIR) and add small load or rep increments only when technique stays sharp.",
            "Protect recovery with 7–9 hours of sleep, consistent hydration, and 20–30 min easy aerobic/mobility work on rest days.",
          ];

    const summary = assessment === "overdoing"
      ? `Effort assessment: likely overdoing it (${avgRpe != null ? `avg RPE ${avgRpe}` : `${declining.length} declining lifts`}${poorRecovery ? ", elevated recovery strain" : ""}). Scale back volume or intensity briefly and prioritize recovery.`
      : assessment === "underdoing"
        ? `Effort assessment: room to push harder (${avgRpe != null ? `avg RPE ${avgRpe}` : `${recent.length} session in 14d`}). Nudge working sets toward RPE 7.5–8.5 with solid technique.`
        : assessment === "on_point"
          ? `Effort assessment: on point (${recent.length} sessions in 14d${avgRpe != null ? `, avg RPE ${avgRpe}` : ""}). Keep progressing gradually while maintaining sleep and fueling.`
          : "No recent RPE/session records logged yet — use RPE 7–8.5 (1–3 reps in reserve) as your baseline effort target and anchor recovery with 7–9 h sleep, hydration, and protein across 3–4 meals.";

    return {
      ok: true,
      hasData: recent.length > 0 || Boolean(checkIn),
      assessment,
      avgRpe,
      hardSetShare: hardShare,
      sessionsLast14d: recent.length,
      effortCriteria,
      recoveryActions,
      summary,
    };
  }

  function exerciseConflictsWith(ex, limitations, unavailableEquipment, avoidSet, memoryText) {
    const name = normalizeText(ex.name || ex.n || ex.ex || "");
    const id = normalizeText(ex.exId || ex.id || "");
    if (avoidSet.has(id) || avoidSet.has(name)) return { conflict: true, reason: "saved exercise restriction" };

    for (const lim of limitations) {
      const key = normalizeText(lim).replace(/\s+/g, "_");
      const tags = LIMITATION_AVOID_TAGS[key] || LIMITATION_AVOID_TAGS[key.split("_")[0]] || [];
      if (tags.some(tag => name.includes(tag))) {
        return { conflict: true, reason: `aggravates ${lim}` };
      }
    }

    if (memoryText && name) {
      // Check if permanent memory explicitly mentions avoiding this exercise name
      const cleanName = name.replace(/\s*\([^)]*\)/g, "").trim();
      if (cleanName.length >= 6 && memoryText.includes(cleanName)) {
        return { conflict: true, reason: "remembered restriction from earlier conversation" };
      }
    }

    if (unavailableEquipment.size) {
      const eq = normalizeText(ex.e || ex.equipment || "");
      for (const missing of unavailableEquipment) {
        if (eq && eq === missing) return { conflict: true, reason: `${missing} unavailable` };
        if (missing === "barbell" && (name.includes("barbell") || eq === "bb")) return { conflict: true, reason: "barbell unavailable" };
        if (missing === "cable" && (name.includes("cable") || eq === "cb")) return { conflict: true, reason: "cable unavailable" };
        if (missing === "machine" && (name.includes("machine") || eq === "mc")) return { conflict: true, reason: "machine unavailable" };
      }
    }
    return { conflict: false, reason: "" };
  }

  function estimateDayMinutes(items) {
    let total = 0;
    for (const item of items) {
      if (item.kind === "cardio") {
        const m = Number(item.minutes) || parseInt(String(item.reps || "15"), 10) || 15;
        total += m * (Number(item.count) || 1);
      } else {
        const sets = Number(item.sets) || 3;
        const restMin = (Number(item.rest) || 90) / 60;
        total += sets * (0.75 + restMin);
      }
    }
    return Math.round(total);
  }

  function adaptWorkoutForConstraints({
    day = null,
    availableMinutes = null,
    limitations = [],
    unavailableEquipment = [],
    avoidExercises = [],
    rejectedExercises = [],
    scope = "today",
    memoryNotes = [],
    catalog = [],
    missedWorkouts = [],
    recoveryCheckIn = null,
    now = Date.now(),
  } = {}) {
    if (!day || !Array.isArray(day.items) || !day.items.length) {
      return { ok: false, error: "No planned or active workout day provided to adapt." };
    }
    const recentCheckIn = recoveryCheckIn && (!Number.isFinite(recoveryCheckIn.updatedAt) || now - recoveryCheckIn.updatedAt <= 48 * 3600000) ? recoveryCheckIn : null;
    const highRecoveryStress = Boolean(recentCheckIn && (recentCheckIn.pain || Number(recentCheckIn.fatigue) >= 4 || Number(recentCheckIn.soreness) >= 4 || (Number.isFinite(Number(recentCheckIn.sleepHours)) && Number(recentCheckIn.sleepHours) < 6)));
    const cleanScope = scope === "program" ? "program" : "today";
    const lims = (Array.isArray(limitations) ? limitations : [limitations]).filter(Boolean).map(String);
    const unavail = new Set((Array.isArray(unavailableEquipment) ? unavailableEquipment : [unavailableEquipment]).filter(Boolean).map(normalizeText));
    const avoidSet = new Set([
      ...(Array.isArray(avoidExercises) ? avoidExercises : []),
      ...(Array.isArray(rejectedExercises) ? rejectedExercises : []),
    ].map(normalizeText).filter(Boolean));
    const memoryRestrictionText = (Array.isArray(memoryNotes) ? memoryNotes : [])
      .filter(n => n && ["restriction", "exercise_dislike", "injury", "limitation"].includes(String(n.category || n.kind || "restriction")))
      .map(n => normalizeText(n.text || n))
      .join(" | ");

    const working = day.items.map(it => ({ ...it, sets: Number(it.sets) || 3, name: it.name || it.ex || it.exId || "Exercise" }));
    const substitutions = [];
    const operations = [];
    const usedNames = new Set(working.map(it => normalizeText(it.name)));

    for (let i = 0; i < working.length; i++) {
      const it = working[i];
      const check = exerciseConflictsWith(it, lims, unavail, avoidSet, memoryRestrictionText);
      if (!check.conflict) continue;

      const targetPattern = normalizeText(it.p || it.pattern || it.kind || "");
      const replacement = (Array.isArray(catalog) ? catalog : []).find(cand => {
        if (!cand) return false;
        const candName = normalizeText(cand.n || cand.name || "");
        if (!candName || usedNames.has(candName)) return false;
        const candPattern = normalizeText(cand.p || cand.pattern || cand.kind || "");
        if (targetPattern && candPattern && candPattern !== targetPattern) return false;
        return !exerciseConflictsWith(cand, lims, unavail, avoidSet, memoryRestrictionText).conflict;
      });

      if (replacement) {
        const repName = replacement.n || replacement.name;
        substitutions.push({ from: it.name, to: repName, scope: cleanScope, reason: check.reason });
        operations.push({ op: "replace", from: it.name, to: repName, scope: cleanScope, reason: check.reason });
        usedNames.add(normalizeText(repName));
        working[i] = { ...it, name: repName, ex: repName, exId: replacement.id || it.exId };
      } else {
        substitutions.push({ from: it.name, to: null, scope: cleanScope, reason: `${check.reason} (removed; no safe catalog match)` });
        operations.push({ op: "remove", exercise: it.name, scope: cleanScope, reason: check.reason });
        working[i] = null;
      }
    }

    const activeItems = working.filter(Boolean);
    const volumeAdjustments = [];
    const capMin = Number(availableMinutes) > 0 ? Number(availableMinutes) : null;

    if (highRecoveryStress) {
      for (let i = activeItems.length - 1; i >= 0; i--) {
        const it = activeItems[i];
        if (it.kind === "cardio") continue;
        const floorSets = i <= 1 ? 2 : 1;
        if (it.sets > floorSets) {
          it.sets--;
          volumeAdjustments.push({ exercise: it.name, sets: it.sets, reason: "elevated recovery fatigue/soreness" });
          operations.push({ op: "prescribe", exercise: it.name, sets: it.sets, reps: it.reps || "8-10" });
        }
      }
    }

    if (capMin && estimateDayMinutes(activeItems) > capMin) {
      // Trim accessory sets from the end first while preserving primary compound movements (index 0..1)
      for (let i = activeItems.length - 1; i >= 0 && estimateDayMinutes(activeItems) > capMin; i--) {
        const it = activeItems[i];
        if (it.kind === "cardio") continue;
        const minSets = i <= 1 ? 2 : 1;
        while (it.sets > minSets && estimateDayMinutes(activeItems) > capMin) {
          it.sets--;
        }
        volumeAdjustments.push({ exercise: it.name, sets: it.sets, reason: `fit within ${capMin} min` });
        operations.push({ op: "prescribe", exercise: it.name, sets: it.sets, reps: it.reps || "8-10" });
      }
      // If still over budget, drop trailing non-primary accessories
      while (activeItems.length > 2 && estimateDayMinutes(activeItems) > capMin) {
        const dropped = activeItems.pop();
        volumeAdjustments.push({ exercise: dropped.name, sets: 0, reason: `trimmed to fit ${capMin} min` });
        operations.push({ op: "remove", exercise: dropped.name, reason: `fit within ${capMin} min` });
      }
    }

    const estimatedMinutes = estimateDayMinutes(activeItems);
    const missedNote = Array.isArray(missedWorkouts) && missedWorkouts.length
      ? `Missed workout awareness: ${missedWorkouts.map(m => m.name || m.missedWorkout || m.day || m.weekday || m).slice(0, 2).join(", ")} can shift later in the week without stacking heavy back-to-back fatigue.`
      : "";

    const recoveryNote = recentCheckIn?.pain
      ? "Recorded pain flag: stop any movement that causes sharp or joint pain and check with a clinician before loading it."
      : highRecoveryStress
        ? `Recovery check-in noted elevated fatigue/soreness or short sleep${Number.isFinite(Number(recentCheckIn.sleepHours)) ? ` (${recentCheckIn.sleepHours}h sleep)` : ""} — trimmed volume to protect recovery.`
        : "";

    const parts = [
      `Adapted "${day.name || "Today's workout"}" (~${estimatedMinutes} min${capMin ? ` vs ${capMin} min budget` : ""}).`,
      substitutions.length ? `Swaps: ${substitutions.map(s => s.to ? `${s.from} -> ${s.to} (${s.reason})` : `removed ${s.from} (${s.reason})`).join("; ")}.` : "",
      volumeAdjustments.length ? `Adjustments: ${volumeAdjustments.map(v => v.sets > 0 ? `${v.exercise} to ${v.sets} sets` : `dropped ${v.exercise}`).join("; ")}.` : "",
      recoveryNote,
      missedNote,
    ].filter(Boolean);

    return {
      ok: true,
      preservedObjective: day.name || "Workout",
      estimatedMinutes,
      fitsTimeBudget: capMin ? estimatedMinutes <= capMin : true,
      substitutions,
      volumeAdjustments,
      operations,
      adaptedItems: activeItems,
      explanation: parts.join(" "),
    };
  }

  function planCardioSession({ blocks = [], maxMinutes = null, watchHrHistory = [], targetDate = "today" } = {}) {
    if (!Array.isArray(blocks) || !blocks.length) {
      return { ok: false, error: "Provide at least one cardio block (machine, mode, minutes)." };
    }
    const expanded = [];
    for (const b of blocks) {
      if (!b || !(Number(b.minutes) > 0)) return { ok: false, error: "Each cardio block needs a positive duration in minutes." };
      const count = Math.max(1, Math.min(10, Math.round(Number(b.count) || 1)));
      const minutes = Math.round(Number(b.minutes));
      const mode = ["warmup", "steady", "intervals", "cooldown"].includes(String(b.mode || "").toLowerCase())
        ? String(b.mode).toLowerCase() : "steady";
      const machine = String(b.machine || "Spin bike").trim();
      const label = mode === "intervals" ? `${machine} — intervals`
        : mode === "warmup" ? `${machine} — warm-up`
          : mode === "cooldown" ? `${machine} — cool-down`
            : `${machine} — steady`;
      expanded.push({
        label,
        machine,
        mode,
        minutes,
        count,
        totalBlockMinutes: minutes * count,
        ...(b.workSec ? { workSec: Number(b.workSec) } : {}),
        ...(b.restSec ? { restSec: Number(b.restSec) } : {}),
        targetHrZone: b.targetHrZone || (mode === "intervals" ? "Zone 4 (80–90% max HR)" : mode === "steady" ? "Zone 2 (65–75% max HR)" : "Zone 1–2"),
      });
    }

    const totalMinutes = expanded.reduce((sum, b) => sum + b.totalBlockMinutes, 0);
    const cap = Number(maxMinutes) > 0 ? Math.round(Number(maxMinutes)) : null;
    const fitsBudget = cap == null || totalMinutes <= cap;
    const overBudgetBy = cap != null && totalMinutes > cap ? totalMinutes - cap : 0;

    const hrSamples = (Array.isArray(watchHrHistory) ? watchHrHistory : []).map(Number).filter(n => Number.isFinite(n) && n > 40 && n < 220);
    const avgRecentHr = hrSamples.length ? Math.round(hrSamples.reduce((a, b) => a + b, 0) / hrSamples.length) : null;

    const operations = expanded.map(b => ({
      op: "add",
      exercise: b.label,
      minutes: b.minutes,
      ...(b.count > 1 ? { count: b.count } : {}),
      ...(b.workSec ? { workSec: b.workSec } : {}),
      ...(b.restSec ? { restSec: b.restSec } : {}),
    }));

    const summary = [
      `Planned ${totalMinutes}-minute cardio session for ${targetDate}: ${expanded.map(b => `${b.count > 1 ? `${b.count}×` : ""}${b.minutes} min ${b.label}`).join(" + ")}.`,
      cap != null ? (fitsBudget ? `Fits within your ${cap}-minute limit (${cap - totalMinutes} min buffer).` : `Exceeds your ${cap}-minute limit by ${overBudgetBy} min.`) : "",
      avgRecentHr ? `Recent Apple Watch cardio avg HR: ${avgRecentHr} bpm.` : "",
    ].filter(Boolean).join(" ");

    return {
      ok: true,
      targetDate,
      totalMinutes,
      fitsBudget,
      overBudgetBy,
      avgRecentHr,
      blocks: expanded,
      operations,
      summary,
    };
  }

  function analyzeNutritionAndRecovery({ foodByDay = {}, targets = {}, waterState = null, sessions = [], days = 7, todayYmd = "", startDate = "", endDate = "" } = {}) {
    const allKeys = Object.keys(foodByDay || {}).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
    const dayKeys = (startDate || endDate)
      ? allKeys.filter(k => (!startDate || k >= startDate) && (!endDate || k <= endDate))
      : allKeys.slice(-Math.max(1, Math.min(365, Number(days) || 7)));
    const trainingDays = new Set(
      (Array.isArray(sessions) ? sessions : [])
        .map(s => s && Number.isFinite(s.end || s.start) ? new Date(s.end || s.start).toISOString().slice(0, 10) : "")
        .filter(Boolean)
    );

    let loggedDays = 0, calSum = 0, proSum = 0, carbSum = 0, fatSum = 0, fiberSum = 0, sugarSum = 0, sodSum = 0, trainProSum = 0, trainLogged = 0;
    for (const d of dayKeys) {
      const items = Array.isArray(foodByDay[d]) ? foodByDay[d] : [];
      if (!items.length) continue;
      loggedDays++;
      let dCal = 0, dPro = 0, dCarb = 0, dFat = 0, dFiber = 0, dSugar = 0, dSod = 0;
      for (const f of items) {
        if (Number.isFinite(Number(f?.cal))) dCal += Number(f.cal);
        if (Number.isFinite(Number(f?.protein))) dPro += Number(f.protein);
        if (Number.isFinite(Number(f?.carbs))) dCarb += Number(f.carbs);
        if (Number.isFinite(Number(f?.fat))) dFat += Number(f.fat);
        if (Number.isFinite(Number(f?.fiber))) dFiber += Number(f.fiber);
        if (Number.isFinite(Number(f?.sugar))) dSugar += Number(f.sugar);
        if (Number.isFinite(Number(f?.sodium))) dSod += Number(f.sodium);
      }
      calSum += dCal;
      proSum += dPro;
      carbSum += dCarb;
      fatSum += dFat;
      fiberSum += dFiber;
      sugarSum += dSugar;
      sodSum += dSod;
      if (trainingDays.has(d)) { trainLogged++; trainProSum += dPro; }
    }

    const calTarget = Number(targets?.calories || targets?.cal) || null;
    const proTarget = Number(targets?.protein) || null;
    const perMealProtein = proTarget ? Math.max(20, Math.min(55, Math.round(proTarget / 4))) : 30;
    const mealTimingPlan = [
      `Anchor 3–4 meals around ~${perMealProtein} g protein each (lean poultry, fish, eggs, Greek yogurt, tofu/tempeh, or whey) to support muscle repair.`,
      "Pre-workout (60–120 min prior): easily digested carbs + moderate protein (e.g., oats with berries/yogurt, banana + toast, or rice + chicken) for steady session energy.",
      "Post-workout (within ~2 hours): a protein + carbohydrate meal plus fluids/electrolytes to replenish glycogen and accelerate recovery.",
    ];

    if (!loggedDays) {
      return {
        hasData: false,
        loggedDays: 0,
        targets: { calories: calTarget, protein: proTarget },
        mealTimingPlan,
        recommendations: [
          "No verified food diary entries in this window (no intake values fabricated). Start with this practical fueling framework while logging 2–3 typical days:",
          ...mealTimingPlan,
        ],
        summary: `No verified food diary entries found in this window (no values fabricated). First-pass fueling plan: ${mealTimingPlan[0]} ${mealTimingPlan[1]}`,
      };
    }

    const avgCal = Math.round(calSum / loggedDays);
    const avgProtein = Math.round(proSum / loggedDays);
    const avgCarbs = Math.round(carbSum / loggedDays);
    const avgFat = Math.round(fatSum / loggedDays);
    const avgFiber = Math.round(fiberSum / loggedDays);
    const avgSugar = Math.round(sugarSum / loggedDays);
    const avgSodium = Math.round(sodSum / loggedDays);
    const avgTrainProtein = trainLogged ? Math.round(trainProSum / trainLogged) : null;

    const recommendations = [];
    if (proTarget && avgProtein < proTarget - 15) {
      const gap = proTarget - avgProtein;
      recommendations.push(`Averaging ${avgProtein} g protein across ${loggedDays} logged days (${gap} g below your ${proTarget} g target). Adding one high-protein anchor (30–40 g, e.g., whey shake, Greek yogurt, or lean poultry) closes most of the gap.`);
    }
    if (proTarget && avgTrainProtein != null && avgTrainProtein < proTarget - 20) {
      recommendations.push(`On logged training days, protein averaged ${avgTrainProtein} g vs ${proTarget} g target — prioritize protein around lifting sessions for recovery.`);
    }
    if (calTarget && Math.abs(avgCal - calTarget) > 300) {
      recommendations.push(`Averaging ${avgCal} kcal vs your ${calTarget} kcal target (${avgCal > calTarget ? `+${avgCal - calTarget}` : `${avgCal - calTarget}`} kcal/day).`);
    }

    let hydrationNote = "";
    let hydrationSummary = null;
    if (waterState && waterState.days && typeof waterState.days === "object") {
      const wKeys = Object.keys(waterState.days).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && (!startDate || k >= startDate) && (!endDate || k <= endDate)).sort().slice(-Math.max(1, Math.min(365, Number(days) || 7)));
      const totals = wKeys.map(k => (Array.isArray(waterState.days[k]) ? waterState.days[k].reduce((s, e) => s + (Number(e?.ml) || 0), 0) : 0)).filter(n => n > 0);
      const targetMl = Number(waterState.targetMl) || 2500;
      if (totals.length) {
        const avgMl = Math.round(totals.reduce((a, b) => a + b, 0) / totals.length);
        const daysMet = totals.filter(v => v >= targetMl).length;
        hydrationSummary = { loggedDays: totals.length, avgMl, targetMl: Math.round(targetMl), daysMet };
        if (avgMl < targetMl * 0.75) hydrationNote = `Hydration averaged ${avgMl} ml/day across ${totals.length} logged day(s) vs ${Math.round(targetMl)} ml target.`;
      }
      if (!hydrationNote && todayYmd && Array.isArray(waterState.days[todayYmd])) {
        const todayMl = waterState.days[todayYmd].reduce((s, e) => s + (Number(e?.ml) || 0), 0);
        if (todayMl < targetMl * 0.6) hydrationNote = `Hydration today is ${Math.round(todayMl)} ml vs ${Math.round(targetMl)} ml target.`;
      }
    }
    if (hydrationNote) recommendations.push(hydrationNote);

    return {
      hasData: true,
      loggedDays,
      avgCal,
      avgProtein,
      avgCarbs,
      avgFat,
      avgFiber,
      avgSugar,
      avgSodium,
      avgTrainProtein,
      hydrationSummary,
      targets: { calories: calTarget, protein: proTarget },
      mealTimingPlan,
      recommendations,
      summary: `Verified ${loggedDays}-day nutrition average: ${avgCal} kcal, ${avgProtein} g protein, ${avgCarbs} g carbs, ${avgFat} g fat${calTarget ? ` (target ${calTarget} kcal)` : ""}${proTarget ? ` (protein target ${proTarget} g)` : ""}.`,
    };
  }

  function classifyPatternBucket(item) {
    const p = normalizeText(item?.p || item?.pattern || "");
    const n = normalizeText(item?.name || item?.ex || item?.exId || "");
    if (item?.kind === "cardio" || p === "cardio") return "cardio";
    if (["squat", "quad", "legs"].includes(p)) return "quad";
    if (["hinge", "hamstring", "glute"].includes(p)) return "hinge";
    if (["push", "chest", "tricep", "shoulder"].includes(p)) return "push";
    if (["pull", "back", "bicep", "row"].includes(p)) return "pull";
    if (n.includes("leg curl") || n.includes("deadlift") || n.includes("rdl") || n.includes("hip thrust")) return "hinge";
    if (n.includes("leg press") || n.includes("squat") || n.includes("lunge")) return "quad";
    if (n.includes("bench") || n.includes("press") || n.includes("fly") || n.includes("dip")) return "push";
    if (n.includes("row") || n.includes("pull") || n.includes("lat") || n.includes("curl")) return "pull";
    return "accessory";
  }

  function evaluateProgram({ program = null, sessions = [], profile = {}, units = "lb", plates = null, recommendations = [], currentWeek = null, now = Date.now() } = {}) {
    if (!program || !Array.isArray(program.blocks) || !program.blocks.length) {
      return { ok: false, error: "No active training program to evaluate." };
    }
    const wk = Number.isInteger(Number(currentWeek)) ? Number(currentWeek) : null;
    const block = (wk != null ? program.blocks.find(b => Array.isArray(b?.weeks) && b.weeks.includes(wk)) : null) || program.blocks[0];
    const days = (Array.isArray(block.days) ? block.days : []).filter(d => d && Array.isArray(d.items) && d.items.length);
    const weeklySets = { push: 0, pull: 0, quad: 0, hinge: 0, cardio: 0, accessory: 0 };
    for (const d of days) {
      for (const it of d.items) {
        if (!it || it.kind === "warmup") continue;
        const bucket = classifyPatternBucket(it);
        weeklySets[bucket] += bucket === "cardio" ? 1 : (Number(it.sets) || 3);
      }
    }

    const perf = analyzePerformance({ sessions, units, plates, recommendations, now });
    const plannedPerWeek = days.length;
    const actualPerWeek = perf.consistency.avgPerWeek;
    const findings = [];
    const actions = [];

    if (perf.hasData && perf.consistency.sessionsLast28d >= 4 && plannedPerWeek >= 4 && actualPerWeek < plannedPerWeek * 0.7) {
      const targetDays = Math.max(2, Math.round(actualPerWeek));
      findings.push(`Program schedules ${plannedPerWeek} days/wk, but verified 28-day attendance averages ${actualPerWeek} days/wk.`);
      actions.push({ kind: "adjust_frequency", recommendedDays: targetDays, reason: `Consolidate to ${targetDays} high-value days/wk so you consistently hit every muscle group without accumulating missed workouts.` });
    }
    if (weeklySets.push >= 4 && (weeklySets.pull === 0 || weeklySets.push / weeklySets.pull >= 1.6)) {
      findings.push(`Push-to-pull imbalance: ${weeklySets.push} weekly push sets vs ${weeklySets.pull} pull sets.`);
      actions.push({ kind: "balance_volume", bucket: "pull", reason: "Add horizontal and vertical pulling sets (e.g. rows, pull-downs, pull-ups, face pulls) to match push volume and support balanced shoulder and back development." });
    } else if (weeklySets.pull >= 4 && (weeklySets.push === 0 || weeklySets.pull / weeklySets.push >= 1.8)) {
      findings.push(`Pull-to-push imbalance: ${weeklySets.pull} weekly pull sets vs ${weeklySets.push} push sets.`);
      actions.push({ kind: "balance_volume", bucket: "push", reason: "Add horizontal or overhead pressing sets to balance pulling volume." });
    }
    if (weeklySets.quad >= 4 && (weeklySets.hinge === 0 || weeklySets.quad / weeklySets.hinge >= 1.8)) {
      findings.push(`Quad-to-hinge imbalance: ${weeklySets.quad} weekly quad sets vs ${weeklySets.hinge} hinge/posterior-chain sets.`);
      actions.push({ kind: "balance_volume", bucket: "hinge", reason: "Add hip-hinge and posterior-chain sets (e.g. Romanian deadlifts, hip thrusts, leg curls) to balance quad volume and protect knees/hamstrings." });
    } else if (weeklySets.hinge >= 4 && (weeklySets.quad === 0 || weeklySets.hinge / weeklySets.quad >= 1.8)) {
      findings.push(`Hinge-to-quad imbalance: ${weeklySets.hinge} weekly hinge sets vs ${weeklySets.quad} quad sets.`);
      actions.push({ kind: "balance_volume", bucket: "quad", reason: "Add knee-dominant leg work (e.g. squats, split squats, leg press) to balance posterior-chain volume." });
    }
    for (const bucket of ["push", "pull", "quad", "hinge"]) {
      if (weeklySets[bucket] > 22) {
        findings.push(`High weekly ${bucket} volume (${weeklySets[bucket]} sets/wk) may impair recovery.`);
        actions.push({ kind: "trim_volume", bucket, reason: `Reduce ${bucket} volume toward 12–18 quality working sets/wk.` });
      }
    }
    const tracked = perf.progressionReady.length + perf.plateaus.length + perf.declining.length;
    if (tracked >= 2 && (perf.declining.length + perf.plateaus.length) / tracked >= 0.5) {
      findings.push(`${perf.declining.length} declining and ${perf.plateaus.length} plateaued lifts out of ${tracked} tracked.`);
      actions.push({ kind: "deload_or_phase_shift", reason: "Schedule a 1-week deload or transition to a fresh rep-range phase before pushing intensity." });
    }

    const summary = findings.length
      ? `Program "${program.name}" (${plannedPerWeek} days/wk): ${findings.join(" ")}`
      : `Program "${program.name}" (${plannedPerWeek} days/wk) is well-balanced across push (${weeklySets.push}), pull (${weeklySets.pull}), quad (${weeklySets.quad}), and hinge (${weeklySets.hinge}) sets.`;

    return {
      ok: true,
      programName: program.name,
      plannedPerWeek,
      actualPerWeek,
      weeklySets,
      confidence: perf.confidence || "low",
      findings,
      actions,
      performance: perf,
      summary,
    };
  }

  function planWeeklyRecovery({ plannedDays = [], missedWorkouts = [], completedDows = [], fatigueLevel = "", recoveryCheckIn = null, todayDow = 0, now = Date.now() } = {}) {
    const DOW_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    if (!Array.isArray(missedWorkouts) || !missedWorkouts.length) {
      return { ok: true, strategy: "on_track", operations: [], explanation: "No missed workouts to reorganize this week." };
    }
    const recentCheckIn = recoveryCheckIn && (!Number.isFinite(recoveryCheckIn.updatedAt) || now - recoveryCheckIn.updatedAt <= 48 * 3600000) ? recoveryCheckIn : null;
    const inferredHighFatigue = Boolean(recentCheckIn && (recentCheckIn.pain || Number(recentCheckIn.fatigue) >= 4 || (Number.isFinite(Number(recentCheckIn.sleepHours)) && Number(recentCheckIn.sleepHours) < 6)));
    const effectiveFatigue = fatigueLevel ? normalizeText(fatigueLevel) : (inferredHighFatigue ? "high" : "normal");
    const occupied = new Set([
      ...(Array.isArray(plannedDays) ? plannedDays.map(d => Number(d.dow)) : []),
      ...(Array.isArray(completedDows) ? completedDows.map(Number) : []),
    ]);
    const dayByDow = new Map((Array.isArray(plannedDays) ? plannedDays : []).map(d => [Number(d.dow), d]));
    const primaryFocus = d => {
      const items = Array.isArray(d?.items) ? d.items : [];
      const counts = { upper: 0, lower: 0, cardio: 0 };
      for (const it of items) {
        const b = classifyPatternBucket(it);
        if (b === "push" || b === "pull") counts.upper++;
        else if (b === "quad" || b === "hinge") counts.lower++;
        else if (b === "cardio") counts.cardio++;
      }
      if (counts.lower > counts.upper && counts.lower >= counts.cardio) return "lower";
      if (counts.upper > counts.lower && counts.upper >= counts.cardio) return "upper";
      if (counts.cardio > 0) return "cardio";
      const nm = normalizeText(d?.name || d?.missedWorkout || "");
      return nm.includes("leg") || nm.includes("lower") ? "lower" : nm.includes("cardio") ? "cardio" : "upper";
    };

    const missed = missedWorkouts[0];
    const missedName = missed.name || missed.missedWorkout || missed.day || missed.weekday || "the missed session";
    const missedDay = missed.day || missed.weekday || missed.name || missed.missedWorkout;
    const missedFocus = primaryFocus(missed);

    if (effectiveFatigue === "high") {
      return {
        ok: true,
        strategy: "drop_and_preserve_rhythm",
        operations: [],
        explanation: `Because fatigue is elevated, skip making up "${missedName}" this week and resume your normal schedule so recovery stays ahead of volume.`,
      };
    }

    // Find remaining open rest days this week (from todayDow..6) that avoid stacking same muscle focus on adjacent days
    const candidates = [];
    for (let dow = Math.max(0, Number(todayDow) || 0); dow <= 6; dow++) {
      if (occupied.has(dow)) continue;
      const prevDay = dayByDow.get(dow - 1);
      const nextDay = dayByDow.get(dow + 1);
      const sameAdjacent = (prevDay && primaryFocus(prevDay) === missedFocus && missedFocus !== "cardio") ||
        (nextDay && primaryFocus(nextDay) === missedFocus && missedFocus !== "cardio");
      // Count consecutive streak if placed on dow
      let streak = 1;
      for (let d = dow - 1; d >= 0 && occupied.has(d); d--) streak++;
      for (let d = dow + 1; d <= 6 && occupied.has(d); d++) streak++;
      candidates.push({ dow, dayName: DOW_NAMES[dow], sameAdjacent, streak });
    }

    const best = candidates.find(c => !c.sameAdjacent && c.streak <= 4) || candidates.find(c => !c.sameAdjacent) || null;
    if (best) {
      return {
        ok: true,
        strategy: "shift_to_open_rest_day",
        targetDay: best.dayName,
        operations: [{ op: "move_day", from: missedDay, to: best.dayName.toLowerCase(), mode: "move", scope: "week" }],
        explanation: `Move "${missedName}" (${missedFocus}) to ${best.dayName}: it is an open rest day that keeps ${missedFocus} muscle groups separated from adjacent training days (${best.streak}-day streak).`,
      };
    }

    return {
      ok: true,
      strategy: "drop_and_preserve_rhythm",
      operations: [],
      explanation: `No open rest day remains this week without stacking consecutive ${missedFocus} sessions or exceeding 4 training days in a row. Keep the remaining planned days intact and pick up "${missedName}" cleanly next week.`,
    };
  }

  const DISTANCE_UNIT_MAP = {
    mi: "mi", mile: "mi", miles: "mi",
    km: "km", kilometer: "km", kilometers: "km", kilometre: "km", kilometres: "km",
    m: "m", meter: "m", meters: "m", metre: "m", metres: "m",
    yd: "yd", yard: "yd", yards: "yd",
  };

  function normalizeDistanceUnit(u) {
    const k = String(u ?? "").trim().toLowerCase();
    return DISTANCE_UNIT_MAP[k] || null;
  }

  function parseCardioDistance(rawVal, fallbackUnit) {
    if (rawVal == null || rawVal === "") return { value: 0, unit: null };
    if (typeof rawVal === "number") {
      return Number.isFinite(rawVal) && rawVal > 0 ? { value: rawVal, unit: normalizeDistanceUnit(fallbackUnit) } : { value: 0, unit: null };
    }
    const text = String(rawVal).trim();
    if (!text) return { value: 0, unit: null };
    const m = /^(\d+(?:[.,]\d+)?|[.,]\d+)\s*([a-zA-Z]*)$/.exec(text);
    if (!m) return { value: 0, unit: null };
    const value = Number(m[1].replace(",", "."));
    if (!Number.isFinite(value) || value <= 0) return { value: 0, unit: null };
    const unit = m[2] ? normalizeDistanceUnit(m[2]) : normalizeDistanceUnit(fallbackUnit);
    return { value, unit };
  }

  function distanceToMiles(value, unit) {
    if (!(value > 0) || !unit) return null;
    if (unit === "mi") return value;
    if (unit === "km") return value * 0.621371;
    if (unit === "m") return value / 1609.344;
    if (unit === "yd") return value / 1760;
    return null;
  }

  function resolveExerciseSetDistances(ex) {
    const sets = Array.isArray(ex?.sets) ? ex.sets : [];
    const exUnit = normalizeDistanceUnit(ex?.distanceUnit || ex?.distUnit);
    const isCumulative = String(ex?.distanceMode || "").trim().toLowerCase() === "cumulative";
    if (!isCumulative) {
      return sets.map(z => {
        if (!z?.done) return { value: 0, unit: null };
        const fallback = normalizeDistanceUnit(z.distUnit || z.distanceUnit) || exUnit;
        return parseCardioDistance(z.dist ?? z.distance, fallback);
      });
    }
    const startParsed = ex?.odometerStart != null && String(ex.odometerStart).trim() !== ""
      ? parseCardioDistance(ex.odometerStart, exUnit)
      : null;
    let prevVal = startParsed && startParsed.unit ? startParsed.value : null;
    let prevUnit = startParsed && startParsed.unit ? startParsed.unit : null;
    let hadFirst = startParsed != null && startParsed.unit != null;
    return sets.map(z => {
      if (!z?.done) return { value: 0, unit: null };
      const fallback = normalizeDistanceUnit(z.distUnit || z.distanceUnit) || exUnit;
      const cur = parseCardioDistance(z.dist ?? z.distance, fallback);
      if (!(cur.value > 0) || !cur.unit) return { value: 0, unit: null };
      if (!hadFirst) {
        hadFirst = true;
        prevVal = cur.value;
        prevUnit = cur.unit;
        return { value: cur.value, unit: cur.unit };
      }
      if (prevUnit !== cur.unit || cur.value < prevVal) {
        // Discontinuity (reset or unit switch): do not inflate distance by summing raw readings.
        prevVal = cur.value;
        prevUnit = cur.unit;
        return { value: 0, unit: null };
      }
      const delta = Math.round((cur.value - prevVal) * 1e6) / 1e6;
      prevVal = cur.value;
      prevUnit = cur.unit;
      return { value: delta, unit: cur.unit };
    });
  }

  function analyzeCardioProgression({ sessions = [], now = Date.now() } = {}) {
    const cardioEntries = [];
    const fmtPace = (min, dist, unit) => {
      if (!(min > 0) || !(dist > 0) || !unit) return null;
      const p = min / dist;
      if (!Number.isFinite(p) || p <= 0 || p > 60) return null;
      const whole = Math.floor(p);
      let secs = Math.round((p - whole) * 60);
      const mins = secs === 60 ? whole + 1 : whole;
      if (secs === 60) secs = 0;
      return `${mins}:${String(secs).padStart(2, "0")}/${unit}`;
    };
    const painTerms = ["pain", "sore", "ache", "knee", "shin", "ankle", "achilles", "tight", "strain"];
    const hasPainCue = text => {
      const low = normalizeText(text);
      return Boolean(low && painTerms.some(tok => low.includes(tok)));
    };
    const sorted = (Array.isArray(sessions) ? sessions : [])
      .filter(s => s && Number.isFinite(s.end || s.start) && now - (s.end || s.start) <= 28 * DAY_MS)
      .sort((a, b) => (a.end || a.start) - (b.end || b.start));
    for (const s of sorted) {
      const at = s.end || s.start;
      const sessionNote = String(s.workoutNote || s.note || "");
      for (const ex of s.exercises || []) {
        if (ex?.kind !== "cardio" || ex.skipped) continue;
        const exFb = typeof ex.feedback === "string" ? ex.feedback : String(ex.feedback?.text || ex.feedback?.note || "");
        const resolvedDists = resolveExerciseSetDistances(ex);
        (ex.sets || []).forEach((z, idx) => {
          if (!z?.done) return;
          const min = Number(z.min) || 0;
          const hr = Number(z.hr) || 0;
          const parsed = resolvedDists[idx] || { value: 0, unit: null };
          const dist = parsed.value;
          const distUnit = parsed.unit;
          const rpe = Number(z.rpe);
          const setFb = typeof z.feedback === "string" ? z.feedback : String(z.feedback?.text || z.feedback?.note || "");
          const caution = hasPainCue(`${sessionNote} ${exFb} ${setFb}`);
          if (min > 0 || dist > 0 || hr > 40) {
            cardioEntries.push({
              at,
              date: new Date(at).toISOString().slice(0, 10),
              min,
              hr: hr > 40 && hr < 220 ? hr : null,
              dist: dist > 0 ? Math.round(dist * 100) / 100 : null,
              distUnit: dist > 0 ? distUnit : null,
              pace: fmtPace(min, dist, distUnit),
              rpe: Number.isFinite(rpe) && rpe >= 1 && rpe <= 10 ? rpe : null,
              caution,
              name: ex.name || "Cardio",
            });
          }
        });
      }
    }
    if (!cardioEntries.length) {
      return {
        hasData: false,
        injuryRiskSignals: [],
        recentSessions: [],
        summary: "No completed cardio sessions logged in the last 28 days.",
        recommendation: "Add 2–3 Zone 2 steady sessions (20–30 min) to build an aerobic base.",
      };
    }
    const recent14 = cardioEntries.filter(c => now - c.at <= 14 * DAY_MS);
    const prior14 = cardioEntries.filter(c => now - c.at > 14 * DAY_MS);
    const recentMin = Math.round(recent14.reduce((a, c) => a + c.min, 0));
    const priorMin = Math.round(prior14.reduce((a, c) => a + c.min, 0));
    const totalMinutes28d = Math.round(cardioEntries.reduce((a, c) => a + c.min, 0));
    const distEntries = cardioEntries.filter(c => c.dist != null && c.distUnit != null);
    const distinctUnits = [...new Set(distEntries.map(c => c.distUnit))];
    let totalDistance28d = null;
    let totalDistanceUnit = null;
    if (distEntries.length) {
      if (distinctUnits.length === 1) {
        totalDistanceUnit = distinctUnits[0];
        totalDistance28d = Math.round(distEntries.reduce((a, c) => a + c.dist, 0) * 100) / 100;
      } else {
        totalDistanceUnit = "mi";
        totalDistance28d = Math.round(distEntries.reduce((a, c) => a + (distanceToMiles(c.dist, c.distUnit) || 0), 0) * 100) / 100;
      }
    }
    const hrs = recent14.filter(c => c.hr != null).map(c => c.hr);
    const observedAvgHr = hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null;
    const rpes = recent14.filter(c => c.rpe != null).map(c => c.rpe);
    const avgRpe = rpes.length ? Math.round((rpes.reduce((a, b) => a + b, 0) / rpes.length) * 10) / 10 : null;
    const volumeSpikePct = priorMin >= 30 && recentMin > priorMin ? Math.round(((recentMin - priorMin) / priorMin) * 100) : 0;

    const injuryRiskSignals = [];
    if (volumeSpikePct > 20) {
      injuryRiskSignals.push(`14-day cardio volume jumped +${volumeSpikePct}% (${priorMin} -> ${recentMin} min); hold or trim volume by 10–15% to reduce overuse risk.`);
    }
    if (recent14.some(c => c.caution)) {
      injuryRiskSignals.push("Recent cardio log notes pain or soreness; prioritize easy recovery effort and avoid adding speed or volume until symptoms clear.");
    }
    if (rpes.length >= 2 && avgRpe != null && avgRpe >= 8.5) {
      injuryRiskSignals.push(`Recent cardio effort is consistently high (avg RPE ${avgRpe}); make at least 1–2 sessions easy conversational Zone 2.`);
    }

    const nextWeekTargetMin = injuryRiskSignals.length
      ? Math.max(15, Math.round((recentMin / 2) * 0.9))
      : Math.max(20, Math.round((recentMin / 2) * 1.1));
    const recommendation = injuryRiskSignals.length
      ? `Hold intensity back next week (~${nextWeekTargetMin} min/wk easy aerobic focus) until load and recovery stabilize.`
      : priorMin > 0 && recentMin < priorMin * 0.7
        ? `Cardio volume dipped from ${priorMin} min to ${recentMin} min over the last 14 days — rebuild steadily toward ~${Math.round(priorMin / 2)} min/wk before adding intervals.`
        : `Progress next week's aerobic volume by ~10% (target ~${nextWeekTargetMin} min/wk) while keeping steady work conversational.`;

    const recentSessions = cardioEntries.slice(-5).map(c => ({
      date: c.date,
      name: c.name,
      min: Math.round(c.min * 10) / 10,
      dist: c.dist,
      distUnit: c.distUnit,
      pace: c.pace,
      hr: c.hr,
      rpe: c.rpe,
      caution: c.caution,
    }));
    const latestWithPace = [...cardioEntries].reverse().find(c => c.pace);

    return {
      hasData: true,
      recent14dMinutes: recentMin,
      prior14dMinutes: priorMin,
      totalMinutes28d,
      totalDistance28d,
      sessions28d: cardioEntries.length,
      observedAvgHr,
      avgRpe,
      volumeSpikePct,
      injuryRiskSignals,
      recentSessions,
      hrSource: observedAvgHr != null ? "observed_watch_or_logged" : "none_observed",
      nextWeekTargetMin,
      recommendation,
      summary: `${cardioEntries.length} cardio sessions in 28 days (${recentMin} min in last 14d${priorMin ? ` vs ${priorMin} min prior 14d` : ""}${totalDistance28d != null && totalDistanceUnit ? `; ${totalDistance28d} ${totalDistanceUnit} logged` : ""}${latestWithPace ? `; latest pace ${latestWithPace.pace}` : ""}${observedAvgHr != null ? `; observed avg HR ${observedAvgHr} bpm` : ""}).`,
    };
  }

  function analyzeRunningAndForm({
    sessions = [],
    runningGoal = "",
    daysPerWeek = null,
    targetDistance = "",
    missedThisWeek = 0,
    recoveryCheckIn = null,
    now = Date.now(),
  } = {}) {
    const runs = [];
    const painFlags = [];
    for (const s of (Array.isArray(sessions) ? sessions : [])) {
      const at = s?.end || s?.start;
      if (!Number.isFinite(at) || now - at > 42 * DAY_MS) continue;
      const warn = String(s.reportedWarning || s.workoutNote || "").trim();
      for (const ex of s.exercises || []) {
        if (!ex || ex.skipped) continue;
        const n = normalizeText(ex.name || ex.exId || "");
        const isRun = ex.kind === "cardio" && (n.includes("run") || n.includes("jog") || n.includes("treadmill") || n.includes("sprint") || n.includes("stride") || n.includes("tempo"));
        if (!isRun) continue;
        const exWarn = String(ex.feedback?.note || "").trim();
        const resolvedDists = resolveExerciseSetDistances(ex);
        (ex.sets || []).forEach((z, idx) => {
          if (!z || z.done === false) return;
          const min = Number(z.min) || 0;
          const parsed = resolvedDists[idx] || { value: 0, unit: null };
          const miles = parsed.unit ? (distanceToMiles(parsed.value, parsed.unit) || 0) : 0;
          const hr = Number(z.hr) > 40 && Number(z.hr) < 220 ? Number(z.hr) : null;
          const rpe = Number(z.rpe) >= 1 && Number(z.rpe) <= 10 ? Number(z.rpe) : null;
          if (min > 0 || miles > 0) {
            const paceMinPerMi = miles > 0.1 && min > 0 ? Math.round((min / miles) * 100) / 100 : null;
            runs.push({ at, date: new Date(at).toISOString().slice(0, 10), name: ex.name || "Run", min, miles: Math.round(miles * 100) / 100, paceMinPerMi, hr, rpe });
          }
        });
        const combinedWarn = `${warn} ${exWarn}`.trim();
        if (combinedWarn && (normalizeText(combinedWarn).includes("pain") || normalizeText(combinedWarn).includes("knee") || normalizeText(combinedWarn).includes("shin") || normalizeText(combinedWarn).includes("ankle") || normalizeText(combinedWarn).includes("sore"))) {
          painFlags.push({ date: new Date(at).toISOString().slice(0, 10), detail: combinedWarn.slice(0, 140) });
        }
      }
    }
    runs.sort((a, b) => a.at - b.at);
    const recent14 = runs.filter(r => now - r.at <= 14 * DAY_MS);
    const prior14 = runs.filter(r => now - r.at > 14 * DAY_MS && now - r.at <= 28 * DAY_MS);
    const recentMi = Math.round(recent14.reduce((a, r) => a + r.miles, 0) * 10) / 10;
    const priorMi = Math.round(prior14.reduce((a, r) => a + r.miles, 0) * 10) / 10;
    const recentMin = Math.round(recent14.reduce((a, r) => a + r.min, 0));
    const priorMin = Math.round(prior14.reduce((a, r) => a + r.min, 0));
    const paces = recent14.filter(r => r.paceMinPerMi != null).map(r => r.paceMinPerMi);
    const avgPaceMinPerMi = paces.length ? Math.round((paces.reduce((a, b) => a + b, 0) / paces.length) * 100) / 100 : null;
    const volumeSpikePct = priorMi >= 2 && recentMi > priorMi * 1.2
      ? Math.round(((recentMi - priorMi) / priorMi) * 100)
      : (priorMin >= 30 && recentMin > priorMin * 1.2 ? Math.round(((recentMin - priorMin) / priorMin) * 100) : 0);

    const hasPain = painFlags.length > 0 || Boolean(recoveryCheckIn?.pain);
    const formCues = [
      { focus: "Cadence & impact", cue: "Shorten stride slightly and aim for quick, light steps (~170–180 spm or +5% above your current cadence) to reduce braking forces on knees and shins." },
      { focus: "Posture & lean", cue: "Run tall with ribs stacked over hips and a slight forward lean from the ankles (not hinging at the waist)." },
      { focus: "Foot strike", cue: "Land softly with your foot underneath your center of mass instead of reaching out with a locked front knee." },
      { focus: "Upper body", cue: "Keep shoulders down and relaxed, elbows bent ~90°, driving arms straight front-to-back without crossing the midline." },
    ];
    if (hasPain) {
      formCues.unshift({ focus: "Safety first", cue: "Stop running through sharp joint/knee/shin pain; switch to low-impact cross-training or rest and check with a doctor or physical therapist if pain persists." });
    }

    const requestedFreq = Math.max(2, Math.min(6, Math.round(Number(daysPerWeek) || (recent14.length >= 6 ? 4 : 3))));
    const baseWeeklyMin = recentMin > 0
      ? Math.max(1, Math.round((recentMin / 2) * (volumeSpikePct > 20 || hasPain ? 0.9 : 1.08)))
      : requestedFreq * 25;
    // Scale session frequency to fit the recorded volume budget rather than inflating a low-volume baseline.
    const freq = recentMin > 0
      ? Math.max(1, Math.min(requestedFreq, Math.floor(baseWeeklyMin / 5) || 1))
      : requestedFreq;
    const sessionsTemplate = [];
    if (freq === 1) {
      sessionsTemplate.push({
        type: hasPain ? "Easy recovery jog / walk" : "Easy Zone 2",
        minutes: baseWeeklyMin,
        guidance: hasPain
          ? "Hold volume conservative while pain/soreness is flagged; stop if discomfort rises."
          : "Conversational aerobic effort (RPE 4–5) matched to your recent baseline.",
      });
    } else if (freq >= 3) {
      let longMin = Math.min(Math.max(1, Math.round(baseWeeklyMin * 0.35)), 75);
      let qualityMin = Math.max(1, Math.round(baseWeeklyMin * 0.25));
      const easyCount = freq - 2;
      if (longMin + qualityMin + easyCount > baseWeeklyMin) {
        const base = Math.floor(baseWeeklyMin / freq);
        let rem = baseWeeklyMin - base * freq;
        longMin = base + (rem > 0 ? 1 : 0); if (rem > 0) rem--;
        qualityMin = base + (rem > 0 ? 1 : 0); if (rem > 0) rem--;
      }
      const remaining = Math.max(0, baseWeeklyMin - longMin - qualityMin);
      const easyBase = Math.floor(remaining / easyCount);
      let easyRem = remaining - easyBase * easyCount;
      for (let i = 0; i < easyCount; i++) {
        const mins = easyBase + (easyRem > 0 ? 1 : 0);
        if (easyRem > 0) easyRem--;
        sessionsTemplate.push({ type: "Easy Zone 2", minutes: mins, guidance: "Conversational effort (RPE 4–5); focus on relaxed posture and quick, light steps." });
      }
      sessionsTemplate.push({
        type: hasPain ? "Easy + cadence focus" : "Speed / threshold",
        minutes: qualityMin,
        guidance: hasPain
          ? "Hold speed work while pain/soreness is flagged; keep effort easy and stop if discomfort rises."
          : "10 min easy warm-up, 4–6 × 20 s smooth strides or 10–15 min comfortably hard tempo (RPE 7–8), 5–10 min easy cool-down.",
      });
      sessionsTemplate.push({ type: "Long aerobic run", minutes: longMin, guidance: "Steady easy pace (≤35% of weekly volume) to build endurance without spiking injury risk." });
    } else {
      const firstMin = Math.max(1, Math.round(baseWeeklyMin * 0.45));
      const longMin = Math.max(1, baseWeeklyMin - firstMin);
      sessionsTemplate.push({
        type: hasPain ? "Easy + cadence focus" : "Easy + 4 × 20 s strides",
        minutes: firstMin,
        guidance: hasPain
          ? "Hold speed work and strides while pain/soreness is flagged; keep effort easy and stop if discomfort rises."
          : "Mostly easy Zone 2 with short relaxed form strides at the end.",
      });
      sessionsTemplate.push({ type: "Long steady run", minutes: longMin, guidance: "Conversational endurance pace." });
    }

    const missedSessionRule = missedThisWeek > 0
      ? `You missed ${missedThisWeek} session${missedThisWeek === 1 ? "" : "s"} this week — drop the shortest easy run and protect your remaining easy/long spacing rather than cramming back-to-back runs.`
      : "Adaptive work-schedule rule: if work forces you to miss a run, drop the shortest easy run first, never double up two missed runs back-to-back, and keep at least 1 easy or rest day between quality and long runs.";

    const recentRpes = recent14.filter(r => r.rpe != null).map(r => r.rpe);
    const recentHrs = recent14.filter(r => r.hr != null).map(r => r.hr);
    const avgRpe = recentRpes.length ? Math.round((recentRpes.reduce((a, b) => a + b, 0) / recentRpes.length) * 10) / 10 : null;
    const avgHr = recentHrs.length ? Math.round(recentHrs.reduce((a, b) => a + b, 0) / recentHrs.length) : null;
    const observedIntensityRuns = recent14.filter(r => r.rpe != null || r.hr != null).length;
    const hardRuns = recent14.filter(r => (r.rpe != null && r.rpe >= 8) || (r.rpe == null && r.hr != null && r.hr >= 160)).length;
    const easyRuns = recent14.filter(r => (r.rpe != null && r.rpe <= 6) || (r.rpe == null && r.hr != null && r.hr <= 145)).length;
    const allHardIntensity = recent14.length >= 2 && observedIntensityRuns >= 2 && (observedIntensityRuns / recent14.length >= 0.75) && easyRuns === 0 && (hardRuns / observedIntensityRuns >= 0.75 || (recentRpes.length >= 2 && avgRpe != null && avgRpe >= 8));

    const injuryRisks = [];
    if (volumeSpikePct > 20) injuryRisks.push(`14-day running load jumped +${volumeSpikePct}% vs the prior 14 days (>20% increases overuse risk); hold or trim volume 10% this week.`);
    if (allHardIntensity) {
      const scopeLabel = observedIntensityRuns === recent14.length
        ? `All ${recent14.length} recent runs`
        : `${hardRuns} of ${observedIntensityRuns} intensity-logged recent runs (${recent14.length} total)`;
      injuryRisks.push(`${scopeLabel} were high-effort (${avgRpe != null ? `avg RPE ${avgRpe}` : ""}${avgRpe != null && avgHr != null ? ", " : ""}${avgHr != null ? `avg HR ${avgHr} bpm` : ""}) with no easy Zone 2 runs — running every session hard stalls aerobic endurance and raises overuse risk; make ~80% of weekly running conversational Zone 2 (RPE 4–5) and keep at most 1 quality session per week.`);
    }
    if (hasPain) injuryRisks.push(`Recorded pain/soreness watchout (${painFlags[0]?.detail || "recovery check-in pain flag"}) — prioritize recovery and clinician guidance if sharp or persistent.`);

    const summary = [
      runs.length
        ? `Analyzed ${runs.length} logged run${runs.length === 1 ? "" : "s"} (${recent14.length} in last 14d: ${recentMi > 0 ? `${recentMi} mi / ` : ""}${recentMin} min${avgPaceMinPerMi ? `, avg ${avgPaceMinPerMi} min/mi` : ""}).`
        : `No logged running sessions found on this device yet (conservative starter ${freq}-day/wk framework; assumptions: ~${baseWeeklyMin} min/wk baseline${runningGoal ? `, goal: ${runningGoal}` : ""}${targetDistance ? `, target: ${targetDistance}` : ""}).`,
      injuryRisks.length ? `Injury-risk check: ${injuryRisks.join(" ")}` : "No >20% volume spike, all-hard intensity skew, or pain flags recorded.",
      `Top form cue: ${formCues[0].cue}`,
      `Adaptive ${freq}-day structure (~${baseWeeklyMin} min/wk): ${sessionsTemplate.map(s => `${s.type} (${s.minutes} min)`).join(" · ")}. ${missedSessionRule}`,
    ].join(" ");

    return {
      ok: true,
      hasData: runs.length > 0,
      loggedRuns: runs.length,
      recent14d: { runs: recent14.length, miles: recentMi, minutes: recentMin, avgPaceMinPerMi, avgRpe, avgHr, observedIntensityRuns, hardRuns, easyRuns },
      prior14d: { runs: prior14.length, miles: priorMi, minutes: priorMin },
      volumeSpikePct,
      intensityDistribution: { recentRuns: recent14.length, observedIntensityRuns, avgRpe, avgHr, hardRuns, easyRuns, allHardIntensity },
      painFlags,
      injuryRisks,
      formCues,
      adaptivePlan: { daysPerWeek: freq, targetWeeklyMinutes: baseWeeklyMin, sessions: sessionsTemplate, missedSessionRule },
      summary,
    };
  }

  function analyzeConsistencyAndStreaks({ sessions = [], program = null, reminders = null, currentWeek = null, now = Date.now() } = {}) {
    const DOW_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const list = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.end || s.start));
    const last7d = list.filter(s => now - (s.end || s.start) <= 7 * DAY_MS).length;
    const last14d = list.filter(s => now - (s.end || s.start) <= 14 * DAY_MS).length;
    const last28d = list.filter(s => now - (s.end || s.start) <= 28 * DAY_MS).length;

    // Weekly streak: consecutive 7-day calendar weeks (Mon..Sun) with >=1 completed workout
    const weekStartKey = ms => {
      const d = new Date(ms);
      const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      const offset = (utc.getUTCDay() + 6) % 7;
      utc.setUTCDate(utc.getUTCDate() - offset);
      return utc.toISOString().slice(0, 10);
    };
    const weeksWithSessions = new Set(list.map(s => weekStartKey(s.end || s.start)));
    let weeklyStreak = 0;
    const curWkStart = new Date(`${weekStartKey(now)}T00:00:00Z`).getTime();
    const startOffset = weeksWithSessions.has(weekStartKey(now)) ? 0 : 1;
    for (let i = startOffset; i < 52; i++) {
      const key = new Date(curWkStart - i * 7 * DAY_MS).toISOString().slice(0, 10);
      if (weeksWithSessions.has(key)) weeklyStreak++;
      else break;
    }

    const dowCounts = [0, 0, 0, 0, 0, 0, 0];
    for (const s of list.filter(x => now - (x.end || x.start) <= 28 * DAY_MS)) {
      dowCounts[new Date(s.end || s.start).getDay()]++;
    }
    const maxDowCount = Math.max(...dowCounts);
    const strongestDays = maxDowCount > 0 ? dowCounts.map((c, i) => ({ c, name: DOW_NAMES[i] })).filter(x => x.c === maxDowCount).map(x => x.name) : [];

    const wk = Number.isInteger(Number(currentWeek)) ? Number(currentWeek) : null;
    const activeBlock = program?.blocks?.length ? ((wk != null ? program.blocks.find(b => Array.isArray(b?.weeks) && b.weeks.includes(wk)) : null) || program.blocks[0]) : null;
    const plannedDows = (activeBlock?.days || []).filter(d => d && Array.isArray(d.items) && d.items.length).map(d => Number(d.dow));
    const plannedPerWeek = plannedDows.length || null;
    const actualPerWeek = Math.round((last28d / 4) * 10) / 10;
    const adherencePct = plannedPerWeek ? Math.min(100, Math.round((actualPerWeek / plannedPerWeek) * 100)) : null;

    const remSettings = reminders?.settings || reminders || null;
    const remindersEnabled = Boolean(remSettings?.enabled);
    const reminderAdvice = remindersEnabled
      ? `Workout reminders are on (${remSettings.start || "06:00"}–${remSettings.end || "20:00"}).`
      : `Workout reminders are currently off — enable reminders via beyondrep_reminders${plannedDows.length ? ` on ${plannedDows.map(d => DOW_NAMES[d]).join(", ")}` : ""} to protect your consistency streak.`;

    const summary = [
      list.length
        ? `Consistency: ${weeklyStreak}-week active streak (${last7d} workouts in 7d, ${last28d} in 28d; ${actualPerWeek}/wk${plannedPerWeek ? ` vs ${plannedPerWeek}/wk planned, ${adherencePct}% adherence` : ""}).`
        : "No completed workouts logged yet — completing your first workout this week starts your streak.",
      strongestDays.length ? `Most consistent day${strongestDays.length > 1 ? "s" : ""}: ${strongestDays.join(", ")}.` : "",
      reminderAdvice,
    ].filter(Boolean).join(" ");

    return {
      ok: true,
      hasData: list.length > 0,
      weeklyStreak,
      last7d,
      last14d,
      last28d,
      actualPerWeek,
      plannedPerWeek,
      adherencePct,
      strongestDays,
      remindersEnabled,
      reminderAdvice,
      summary,
    };
  }

  function generateWeeklyReview({
    program = null,
    sessions = [],
    missedWorkouts = [],
    foodByDay = {},
    targets = {},
    waterState = null,
    profile = {},
    units = "lb",
    plates = null,
    recommendations = [],
    recoveryCheckIn = null,
    currentWeek = null,
    todayYmd = "",
    now = Date.now(),
  } = {}) {
    const weekSessions = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.end || s.start) && now - (s.end || s.start) <= 7 * DAY_MS);
    const perf = analyzePerformance({ sessions, units, plates, recommendations, now });
    const cardio = analyzeCardioProgression({ sessions, now });
    const nutrition = analyzeNutritionAndRecovery({ foodByDay, targets, waterState, sessions, days: 7, todayYmd });
    const programEval = program ? evaluateProgram({ program, sessions, profile, units, plates, recommendations, currentWeek, now }) : null;
    const recentCheckIn = recoveryCheckIn && (!Number.isFinite(recoveryCheckIn.updatedAt) || now - recoveryCheckIn.updatedAt <= 48 * 3600000) ? recoveryCheckIn : null;

    const goals = Array.isArray(profile?.goals) ? profile.goals : (profile?.goal ? [profile.goal] : ["general"]);
    const nextWeekPriorities = [];
    if (recentCheckIn?.pain) nextWeekPriorities.push("Pain flag recorded in recovery check-in — avoid aggravating lifts and check with a clinician if persistent.");
    else if (recentCheckIn && (Number(recentCheckIn.fatigue) >= 4 || Number(recentCheckIn.soreness) >= 4 || (Number.isFinite(Number(recentCheckIn.sleepHours)) && Number(recentCheckIn.sleepHours) < 6))) {
      nextWeekPriorities.push(`Recovery check-in shows elevated fatigue/soreness${Number.isFinite(Number(recentCheckIn.sleepHours)) ? ` (${recentCheckIn.sleepHours}h sleep)` : ""} — start next week conservatively.`);
    }
    if (perf.declining.length) nextWeekPriorities.push(`Address fatigue on ${perf.declining[0].name}: ${perf.declining[0].explanation}`);
    if (perf.progressionReady.length) nextWeekPriorities.push(`Progress ${perf.progressionReady[0].name} to ${perf.progressionReady[0].recommendedLoad} ${perf.progressionReady[0].unit}.`);
    if (nutrition.hasData && nutrition.recommendations.length) nextWeekPriorities.push(nutrition.recommendations[0]);
    if (cardio.hasData) nextWeekPriorities.push(cardio.recommendation);
    if (programEval?.actions?.length) nextWeekPriorities.push(programEval.actions[0].reason);

    const summary = [
      `Weekly PT Review (${goals.join(", ")}): ${weekSessions.length} workout${weekSessions.length === 1 ? "" : "s"} completed this week${missedWorkouts.length ? `, ${missedWorkouts.length} missed` : ""}.`,
      perf.hasData ? perf.summary : "No strength history yet.",
      cardio.hasData ? cardio.summary : "",
      nutrition.hasData ? nutrition.summary : "",
      nextWeekPriorities.length ? `Top next-week focus: ${nextWeekPriorities.slice(0, 3).join(" | ")}` : "",
    ].filter(Boolean).join(" ");

    return {
      ok: true,
      completedThisWeek: weekSessions.length,
      missedThisWeek: Array.isArray(missedWorkouts) ? missedWorkouts.length : 0,
      goals,
      performance: perf,
      cardio,
      nutrition,
      program: programEval,
      nextWeekPriorities: nextWeekPriorities.slice(0, 4),
      summary,
    };
  }

  // Every saved workout, reduced to the facts a personal plan needs. Counts and measurements only: written notes never
  // leave the phone, nothing is estimated for days with no record, and "best phase" is what happened, not why.
  function buildAthleteHistory({ sessions = [], units = "lb", now = Date.now(), muscleOf = () => null, warned = () => false, planName = () => null } = {}) {
    const seen = new Set();
    const list = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.start) && s.start <= now && !(s.id && seen.has(s.id)) && (seen.add(s.id), true)).sort((a, b) => a.start - b.start);
    if (!list.length) return { recorded: false, note: "no workouts are saved yet" };
    const day = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const round = (n, p = 1) => Math.round(n * p) / p, median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
    const since = days => now - days * DAY_MS, first = list[0].start, last = list.at(-1).start;
    const perWeek = days => { const span = Math.min(days, Math.max(7, (now - first) / DAY_MS)); return round(list.filter(s => s.start > now - span * DAY_MS).length / (span / 7), 10); };
    const gaps = [];
    for (let i = 1; i <= list.length; i++) {
      const to = i < list.length ? list[i].start : now, days = Math.floor((to - list[i - 1].start) / DAY_MS);
      if (days >= 14) gaps.push({ days, from: day(list[i - 1].start), ...(i < list.length ? { returned: day(to) } : { ongoing: true }) });
    }
    const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], weekdays = {}, months = {}, plans = new Map(), lifts = new Map(), cardio = new Map(), muscles = {};
    const minutes = [];
    for (const s of list) {
      if (s.start > since(180)) { const d = WEEKDAYS[new Date(s.start).getDay()]; weekdays[d] = (weekdays[d] || 0) + 1; }
      const month = day(s.start).slice(0, 7); months[month] = (months[month] || 0) + 1;
      const length = (s.end - s.start) / 60000; if (length >= 5 && length <= 300 && s.start > since(180)) minutes.push(length);
      const plan = s.programId ? planName(s.programId) : null;
      if (plan) { const p = plans.get(plan) || { name: plan, workouts: 0, from: day(s.start) }; p.workouts++; p.to = day(s.start); plans.set(plan, p); }
      for (const e of Array.isArray(s.exercises) ? s.exercises : []) {
        const id = e?.exId || e?.name; if (!id) continue;
        const pain = e.skipped === "pain" || e.feedback?.effort === "pain" || warned(e, s) === true;
        const done = (Array.isArray(e.sets) ? e.sets : []).filter(z => z?.done === true && z.t !== "w");
        if (e.kind === "cardio") {
          const total = done.reduce((t, z) => t + (Number(z.min) > 0 ? Number(z.min) : 0), 0); if (!total && !pain) continue;
          const c = cardio.get(id) || { name: e.name || id, sessions: 0, minutes: 0, recent: 0, painReports: 0 };
          c.sessions++; c.minutes += total; c.last = day(s.start); if (s.start > since(28)) c.recent += total; if (pain) c.painReports++;
          cardio.set(id, c); continue;
        }
        const g = lifts.get(id) || { name: e.name || id, points: [], sessions: 0, skipped: 0, painReports: 0, reps: [], rpe: [], last: 0 };
        if (pain) g.painReports++;
        if (e.skipped) g.skipped++;
        else if (done.length) {
          g.sessions++; g.last = s.start;
          const muscle = muscleOf(id);
          if (muscle) { const m = muscles[muscle] ||= [0, 0]; if (s.start > since(28)) m[0] += done.length; else if (s.start > since(112)) m[1] += done.length; }
          let best = 0, set = null;
          // Assisted and per-side loads aren't comparable totals, so they count as sessions but not as strength points.
          if (!e.assisted) for (const z of done) { const est = Number(z.r) <= 15 ? e1rm(toLb(z.w, z.u), z.r) : 0; if (est > best) { best = est; set = z; } }
          for (const z of done) { if (Number(z.r) > 0) g.reps.push(Number(z.r)); if (Number(z.rpe) > 0) g.rpe.push(Number(z.rpe)); }
          if (best) g.points.push({ at: s.start, best, set, sets: done.length, reps: median(done.map(z => Number(z.r)).filter(r => r > 0)) });
        }
        lifts.set(id, g);
      }
    }
    const show = lb => round(fromLb(lb, units));
    // The eight weeks in which a lift's estimated max rose most, with how it was trained then.
    const bestPhase = points => {
      let top = null;
      for (let i = 0; i < points.length; i++) {
        const run = points.slice(i).filter(p => p.at <= points[i].at + 56 * DAY_MS); if (run.length < 5) continue;
        const half = Math.floor(run.length / 2), avg = a => a.reduce((t, p) => t + p.best, 0) / a.length, gain = avg(run.slice(-half)) / avg(run.slice(0, half)) - 1;
        const weeks = Math.max(1, (run.at(-1).at - run[0].at) / (7 * DAY_MS));
        if (gain > 0.02 && (!top || gain > top.gain)) top = { gain, from: day(run[0].at), to: day(run.at(-1).at), gainPct: round(gain * 100, 10), timesPerWeek: round(run.length / weeks, 10), setsPerSession: median(run.map(p => p.sets)), usualReps: median(run.map(p => p.reps)) };
      }
      if (!top) return undefined;
      const { gain, ...out } = top; return out;
    };
    const liftRows = [...lifts.values()].sort((a, b) => b.sessions - a.sessions).map(g => {
      const p = g.points, top = p.reduce((a, b) => !a || b.best > a.best ? b : a, null), now6 = p.filter(x => x.at > since(42)), before = p.filter(x => x.at <= since(42) && x.at > since(126));
      const peak = a => Math.max(...a.map(x => x.best)), trend = now6.length && before.length ? round((peak(now6) / peak(before) - 1) * 100, 10) : null;
      return { name: g.name, sessions: g.sessions, last: g.last ? day(g.last) : undefined, usualReps: median(g.reps) ?? undefined, usualRpe: median(g.rpe) ?? undefined,
        ...(top ? { firstEstMax: show(p[0].best), bestEstMax: show(top.best), bestOn: day(top.at), bestSet: `${top.set.w} ${top.set.u || units} x ${top.set.r}` } : {}),
        ...(now6.length ? { estMaxLast6Weeks: show(peak(now6)) } : {}), ...(trend != null ? { changePctVsPrior12Weeks: trend } : {}),
        ...(p.length >= 5 && bestPhase(p) ? { bestPhase: bestPhase(p) } : {}), ...(g.skipped ? { skipped: g.skipped } : {}), ...(g.painReports ? { painReports: g.painReports } : {}) };
    });
    return {
      recorded: true, units, firstWorkout: day(first), lastWorkout: day(last), daysSinceLast: Math.floor((now - last) / DAY_MS), workouts: list.length,
      workoutsPerWeek: { last4Weeks: perWeek(28), last12Weeks: perWeek(84), allTime: perWeek(Infinity) },
      usualMinutes: minutes.length ? Math.round(median(minutes)) : undefined, weekdaysLast6Months: weekdays,
      longestGaps: gaps.sort((a, b) => b.days - a.days).slice(0, 4),
      careWith: liftRows.filter(l => l.painReports || l.skipped >= 3).slice(0, 12).map(l => ({ name: l.name, painReports: l.painReports, skipped: l.skipped })),
      weeklySetsByMuscle: Object.fromEntries(Object.entries(muscles).map(([m, [a, b]]) => { const prior = Math.min(84, (now - first) / DAY_MS - 28) / 7; return [m, { last4Weeks: round(a / Math.max(1, Math.min(28, (now - first) / DAY_MS) / 7), 10), ...(prior >= 1 ? { prior12Weeks: round(b / prior, 10) } : {}) }]; })),
      lifts: liftRows.filter(l => l.sessions).slice(0, 24),
      cardio: [...cardio.values()].sort((a, b) => b.minutes - a.minutes).slice(0, 8).map(({ recent, ...c }) => ({ ...c, minutes: Math.round(c.minutes), minutesPerWeekLast4Weeks: Math.round(recent / 4), painReports: c.painReports || undefined })),
      plansFollowed: [...plans.values()].slice(-6).reverse(),
      workoutsByMonth: Object.fromEntries(Object.entries(months).slice(-18)),
    };
  }

  function generateMonthlyReview({
    program = null,
    sessions = [],
    missedWorkouts = [],
    foodByDay = {},
    targets = {},
    waterState = null,
    profile = {},
    units = "lb",
    plates = null,
    recommendations = [],
    decisions = [],
    todayYmd = "",
    now = Date.now(),
  } = {}) {
    const all = Array.isArray(sessions) ? sessions.filter(s => s && Number.isFinite(s.end || s.start) && (s.end || s.start)<=now) : [];
    const last28 = all.filter(s => now - (s.end || s.start) <= 28 * DAY_MS);
    const prior28 = all.filter(s => {
      const age = now - (s.end || s.start);
      return age > 28 * DAY_MS && age <= 56 * DAY_MS;
    });
    const perf = analyzePerformance({ sessions: all, units, plates, recommendations:recommendations.length?recommendations:decisions, now });
    const cardio = analyzeCardioProgression({ sessions: all, now });
    const nutrition = analyzeNutritionAndRecovery({ foodByDay, targets, waterState, sessions: all, days: 28, todayYmd });
    const programEval = program ? evaluateProgram({ program, sessions: all, profile, units, plates, recommendations, now }) : null;

    const uncertainties = [];
    if (last28.length < 4) uncertainties.push("Limited training history in the last 28 days — trends will sharpen as more sessions are logged.");
    if (!nutrition.hasData) uncertainties.push("No nutrition days logged in the last 28 days, so recovery fueling could not be evaluated.");
    if (!cardio.hasData) uncertainties.push("No cardio sessions logged in the last 28 days.");

    const decisionList = Array.isArray(decisions) ? decisions.slice(-10) : [];
    const outcomes=decisionList.map(d=>perf?.recommendationOutcomes?.find(r=>
      d&&r.at===d.at&&r.exId===d.exId&&r.kind===d.kind&&r.id===d.id)?.outcome);
    const effectiveDecisions = outcomes.filter(x=>x==="effective").length;
    const ineffectiveDecisions = outcomes.filter(x=>x==="ineffective").length;

    const nextMonthActions = [];
    if (programEval?.actions?.length) nextMonthActions.push(...programEval.actions.map(a => a.reason));
    if (perf.declining?.length) nextMonthActions.push(`Deload or trim volume on ${perf.declining[0].name} before pushing load again.`);
    if (perf.plateaus?.length) nextMonthActions.push(`Rotate rep range or variation on ${perf.plateaus[0].name} to break the plateau.`);
    if (perf.progressionReady?.length) nextMonthActions.push(`Progress ${perf.progressionReady[0].name} toward ${perf.progressionReady[0].recommendedLoad} ${perf.progressionReady[0].unit}.`);
    if (nutrition.hasData && nutrition.recommendations.length) nextMonthActions.push(nutrition.recommendations[0]);

    const summary = [
      `Monthly PT Review (28 days): ${last28.length} workout${last28.length === 1 ? "" : "s"} completed${prior28.length ? ` (vs ${prior28.length} prior 28d)` : ""}.`,
      perf.hasData ? perf.summary : "Not enough strength data yet.",
      cardio.hasData ? cardio.summary : "",
      nutrition.hasData ? nutrition.summary : "",
      programEval?.ok ? programEval.summary : "",
      ineffectiveDecisions ? `${ineffectiveDecisions} prior adjustment(s) did not improve output — Coach will try a different strategy.` : "",
      nextMonthActions.length ? `Next-month priorities: ${nextMonthActions.slice(0, 3).join(" | ")}` : "",
    ].filter(Boolean).join(" ");

    return {
      ok: true,
      completedLast28d: last28.length,
      completedPrior28d: prior28.length,
      missedThisWeek: Array.isArray(missedWorkouts) ? missedWorkouts.length : 0,
      performance: perf,
      cardio,
      nutrition,
      program: programEval,
      uncertainties,
      decisionSummary: { total: decisionList.length, effective: effectiveDecisions, ineffective: ineffectiveDecisions },
      nextMonthActions: nextMonthActions.slice(0, 4),
      summary,
    };
  }

  function recordDecision(history, entry = {}) {
    const list = Array.isArray(history) ? history.slice(-49) : [];
    const item = {
      id: entry.id || `dec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      at: Number.isFinite(entry.at) ? entry.at : Date.now(),
      topic: String(entry.topic || "coaching_adjustment").slice(0, 80),
      exId: entry.exId ? String(entry.exId).slice(0, 80) : null,
      kind: String(entry.kind || "adjustment").slice(0, 40),
      recommendation: String(entry.recommendation || "").slice(0, 300),
      evidence: String(entry.evidence || "").slice(0, 300),
      authorized: entry.authorized === true,
      verified: entry.verified === true,
      recommendedLoad: entry.recommendedLoad != null ? Number(entry.recommendedLoad) : null,
      unit: entry.unit || null,
      outcome: entry.outcome || "pending",
    };
    list.push(item);
    return list;
  }

  function personalityTone(personality, { natural, intense, drill }) {
    const p = normalizeText(personality || "natural");
    if (p.includes("drill")) return drill || intense || natural;
    if (p.includes("intense")) return intense || natural;
    return natural;
  }

  // Active Workout Intelligence: concise workout intro + historical starting-weight recommendations + restriction check.
  function buildWorkoutBriefing({
    workout = null,
    sessions = [],
    profile = {},
    memoryEntries = [],
    units = "lb",
    plates = null,
    personality = "natural",
    now = Date.now(),
  } = {}) {
    if (!workout || !Array.isArray(workout.exercises) || !workout.exercises.length) {
      return { ok: false, error: "No active workout exercises to brief." };
    }
    const step = smallestStep(plates, units);
    const byLift = extractLiftExposures(sessions, now);
    const avoidTexts = (Array.isArray(memoryEntries) ? memoryEntries : [])
      .filter(m => m && (m.kind === "dislike" || m.category === "restriction" || m.category === "exercise_dislike"))
      .map(m => normalizeText(m.text || ""));
    const limits = Array.isArray(profile?.limits) ? profile.limits.map(normalizeText) : [];

    const startingWeights = [];
    const restrictionFlags = [];
    const working = workout.exercises.filter(e => e && e.kind !== "warmup" && !e.skipped);

    for (const ex of working) {
      const name = String(ex.name || ex.ex || ex.exId || "").trim();
      const lower = normalizeText(name);
      const flaggedByMemory = avoidTexts.some(t => t && lower && (t.includes(lower) || lower.split(" ").some(tok => tok.length >= 4 && t.includes(tok))));
      const flaggedByLimit = limits.some(lim => (LIMITATION_AVOID_TAGS[lim] || []).some(tag => lower.includes(tag)));
      if (flaggedByMemory || flaggedByLimit) {
        restrictionFlags.push({ exId: ex.exId || name, name, reason: flaggedByMemory ? "saved_memory_restriction" : "profile_limitation" });
      }
      if (ex.kind === "cardio") continue;
      const history = byLift.get(ex.exId || name) || byLift.get(name) || [];
      if (!history.length) continue;
      const latest = history[history.length - 1];
      const baseVal = fromLb(latest.topWeightLb, units);
      const bump = latest.avgRpe != null && latest.avgRpe <= 7.5 && latest.topReps >= 8 ? step : 0;
      const recommended = roundToStep(baseVal + bump, step);
      startingWeights.push({
        exId: ex.exId || name,
        name,
        lastWeight: roundToStep(baseVal, step),
        lastReps: latest.topReps,
        recommendedWeight: recommended,
        unit: units,
        rationale: bump > 0
          ? `Last session (${roundToStep(baseVal, step)} ${units}×${latest.topReps}, RPE ${latest.avgRpe.toFixed(1)}) moved cleanly — try ${recommended} ${units}.`
          : `Match last session's ${recommended} ${units} and focus on clean reps.`,
      });
    }

    const estMin = working.reduce((sum, e) => sum + (e.kind === "cardio" ? 15 : Math.max(4, (e.sets?.length || 3) * 2.5)), 0);
    const leadWeight = startingWeights[0]
      ? `Start ${startingWeights[0].name} at ${startingWeights[0].recommendedWeight} ${units}.`
      : "";
    const restrictionNote = restrictionFlags.length
      ? `Note: ${restrictionFlags[0].name} matches a saved restriction — say swap if you want an alternative.`
      : "";

    const intro = personalityTone(personality, {
      natural: `${workout.name || "Today's workout"}: ${working.length} exercises (~${Math.round(estMin)} min). ${leadWeight} ${restrictionNote}`.trim(),
      intense: `${workout.name || "Workout"} locked in — ${working.length} movements, ~${Math.round(estMin)} min. ${leadWeight} ${restrictionNote} Stay sharp.`.trim(),
      drill: `${workout.name || "Workout"}: ${working.length} movements, ${Math.round(estMin)} minutes on the clock. ${leadWeight} ${restrictionNote} Move with purpose.`.trim(),
    });

    return {
      ok: true,
      objective: `${workout.name || "Workout"} (${working.length} exercises, ~${Math.round(estMin)} min)`,
      estimatedMinutes: Math.round(estMin),
      startingWeights,
      restrictionFlags,
      intro,
    };
  }

  // Real-time end-of-exercise comparison against comparable history + rest recommendation.
  function evaluateExercisePerformance({
    exercise = null,
    sessions = [],
    units = "lb",
    plates = null,
    personality = "natural",
    now = Date.now(),
  } = {}) {
    if (!exercise || exercise.kind === "cardio") {
      return { ok: true, status: "logged", feedback: "", restAdjustmentSec: 0, nextSessionTarget: null };
    }
    const doneSets = (exercise.sets || []).filter(z => z && z.done && z.t !== "w");
    if (!doneSets.length) return { ok: true, status: "unlogged", feedback: "", restAdjustmentSec: 0, nextSessionTarget: null };

    const step = smallestStep(plates, units);
    let curBest = 0, curTopLb = 0, curTopReps = 0, rpeSum = 0, rpeCount = 0;
    for (const z of doneSets) {
      const lb = toLb(z.w, z.u);
      const r = Number(z.r) || 0;
      const est = e1rm(lb, r);
      if (est > curBest) { curBest = est; curTopLb = lb; curTopReps = r; }
      const rpe = Number(z.rpe);
      if (Number.isFinite(rpe) && rpe >= 1 && rpe <= 10) { rpeSum += rpe; rpeCount++; }
    }
    const avgRpe = rpeCount ? rpeSum / rpeCount : null;
    const byLift = extractLiftExposures(sessions, now);
    const history = byLift.get(exercise.exId || exercise.name) || byLift.get(exercise.name) || [];
    const prev = history.length ? history[history.length - 1] : null;
    const prevBestAll = history.reduce((m, h) => Math.max(m, h.best1rm), 0);

    let status = "baseline";
    let restAdjustmentSec = 0;
    let nextSessionTarget = curTopLb > 0 ? roundToStep(fromLb(curTopLb, units), step) : null;
    let feedback = "";

    if (prev && curBest > 0) {
      const pctVsPrev = (curBest - prev.best1rm) / prev.best1rm;
      if (curBest > prevBestAll * 1.005) {
        status = "pr";
        nextSessionTarget = roundToStep(fromLb(curTopLb, units) + (avgRpe != null && avgRpe <= 8.5 ? step : 0), step);
        feedback = personalityTone(personality, {
          natural: `New best on ${exercise.name} (${roundToStep(fromLb(curTopLb, units), step)} ${units}×${curTopReps}, +${Math.round(pctVsPrev * 100)}% vs last time).`,
          intense: `New PR on ${exercise.name} — ${roundToStep(fromLb(curTopLb, units), step)} ${units} for ${curTopReps}. Keep pushing!`,
          drill: `PR logged on ${exercise.name}. ${roundToStep(fromLb(curTopLb, units), step)} ${units} for ${curTopReps}. Carry that standard to the next station.`,
        });
      } else if (pctVsPrev <= -0.06 || (avgRpe != null && avgRpe >= 9.2)) {
        status = "fatigue_dip";
        restAdjustmentSec = 30;
        feedback = personalityTone(personality, {
          natural: `${exercise.name} felt heavier than last time — take an extra 30s rest and hold ${nextSessionTarget} ${units} next session.`,
          intense: `${exercise.name} bit back today — grab 30 extra seconds to recover and lock in the next movement.`,
          drill: `Output dipped on ${exercise.name}. Take 30 extra seconds, reset your breathing, and execute the next set cleanly.`,
        });
      } else if (avgRpe != null && avgRpe <= 7.5 && curTopReps >= 8) {
        status = "progression_ready";
        nextSessionTarget = roundToStep(fromLb(curTopLb, units) + step, step);
        feedback = personalityTone(personality, {
          natural: `Strong control on ${exercise.name} — ready for ${nextSessionTarget} ${units} next session.`,
          intense: `${exercise.name} moved fast. Bump to ${nextSessionTarget} ${units} next time.`,
          drill: `Too light on ${exercise.name}. Add ${step} ${units} next session.`,
        });
      } else {
        status = "on_track";
        feedback = personalityTone(personality, {
          natural: `Solid work on ${exercise.name} — right on pace with last session.`,
          intense: `Consistent output on ${exercise.name}. On to the next.`,
          drill: `${exercise.name} complete. On target. Next exercise.`,
        });
      }
    } else if (curTopLb > 0) {
      feedback = `${exercise.name} baseline logged at ${roundToStep(fromLb(curTopLb, units), step)} ${units}×${curTopReps}.`;
    }

    return {
      ok: true,
      exercise: exercise.name || exercise.exId,
      status,
      avgRpe,
      restAdjustmentSec,
      nextSessionTarget,
      unit: units,
      feedback,
    };
  }

  // Personalized post-workout summary + durable memory takeaway.
  function buildWorkoutSummary({
    session = null,
    sessions = [],
    prs = [],
    units = "lb",
    plates = null,
    personality = "natural",
    now = Date.now(),
  } = {}) {
    if (!session || !Array.isArray(session.exercises)) {
      return { ok: false, summary: "", memoryTakeaway: "", highlights: [], nextFocus: "" };
    }
    const prior = (Array.isArray(sessions) ? sessions : []).filter(s => s && s.id !== session.id);
    const evals = session.exercises
      .filter(e => e && e.kind === "strength" && !e.skipped)
      .map(e => evaluateExercisePerformance({ exercise: e, sessions: prior, units, plates, personality, now }));

    const prNames = Array.isArray(prs) ? prs.map(p => p.name).filter(Boolean) : [];
    const improved = evals.filter(e => e.status === "pr" || e.status === "progression_ready");
    const dipped = evals.filter(e => e.status === "fatigue_dip");

    const highlights = [];
    if (prNames.length) highlights.push(`New PR${prNames.length > 1 ? "s" : ""}: ${prNames.slice(0, 3).join(", ")}.`);
    else if (improved.length) highlights.push(`Progression ready on ${improved.map(e => `${e.exercise} (${e.nextSessionTarget} ${units})`).slice(0, 2).join(", ")}.`);
    if (dipped.length) highlights.push(`Higher fatigue noted on ${dipped.map(e => e.exercise).slice(0, 2).join(", ")} — prioritize recovery before adding load.`);

    const nextFocus = dipped.length
      ? `Hold weight on ${dipped[0].exercise} next session until effort stabilizes.`
      : improved.length
        ? `Target ${improved[0].nextSessionTarget} ${units} on ${improved[0].exercise} next session.`
        : `Keep building steady volume on ${session.name || "your next session"}.`;

    const summary = personalityTone(personality, {
      natural: `${session.name || "Workout"} complete. ${highlights.join(" ")} Next focus: ${nextFocus}`.trim(),
      intense: `${session.name || "Workout"} crushed. ${highlights.join(" ")} Next target: ${nextFocus}`.trim(),
      drill: `${session.name || "Workout"} complete. ${highlights.join(" ")} Next mission: ${nextFocus}`.trim(),
    });

    const memoryTakeaway = improved.length || dipped.length || prNames.length
      ? `${session.name || "Workout"} outcome: ${highlights.join(" ")} ${nextFocus}`.trim().slice(0, 220)
      : "";

    return { ok: true, summary, memoryTakeaway, highlights, nextFocus, evaluations: evals };
  }

  // Event-driven proactive coaching detector (pure local deterministic check, zero AI cost, cooldown-deduped).
  function evaluateProactiveCoaching({
    readiness = "ready",
    units = "lb",
    program = null,
    sessions = [],
    foodByDay = {},
    targets = {},
    waterState = null,
    missedWorkouts = [],
    recommendations = [],
    decisions = [],
    cooldowns = {},
    todayYmd = "",
    now = Date.now(),
  } = {}) {
    const COOLDOWN_MS = 24 * 3600 * 1000;
    const isCooled = key => Number.isFinite(cooldowns?.[key]) && (now - cooldowns[key]) < COOLDOWN_MS;
    const mayProgress = readiness === "ready";
    const opportunities = [];

    if (mayProgress && Array.isArray(missedWorkouts) && missedWorkouts.length && !isCooled("missed_workout")) {
      const m = missedWorkouts[0];
      const name = m.d?.name || m.name || m.day || "the scheduled workout";
      opportunities.push({
        id: "missed_workout",
        priority: 1,
        title: `Check the log for ${name}`,
        message: `No log for ${name}. If you trained, add it to History. Otherwise, keep your next planned workout.`,
        actionPrompt: "Check my week for unlogged sessions before suggesting a schedule change.",
      });
    }

    const perf = analyzePerformance({ sessions, units, recommendations:recommendations.length ? recommendations : decisions, now });
    const follow = perf.recommendationOutcomes.filter(r=>r.outcome==="effective" && r.evaluatedAt>now-14*DAY_MS &&
      now-r.at>=7*DAY_MS).sort((a,b)=>b.evaluatedAt-a.evaluatedAt)[0];
    if (mayProgress && follow && !isCooled("recommendation_followup")) {
      opportunities.push({
        id:"recommendation_followup",priority:2,title:follow.liftName || follow.exId,
        message:follow.evidence+" You met the target. Keep it steady for another session.",
        actionPrompt:"Review my last adjustment and the sessions since then."
      });
    }
    const avoidRep = Array.isArray(perf?.avoidRepeating) ? perf.avoidRepeating : [];
    const declining = Array.isArray(perf?.declining) ? perf.declining : [];
    const plateaus = Array.isArray(perf?.plateaus) ? perf.plateaus : [];
    const progReady = Array.isArray(perf?.progressionReady) ? perf.progressionReady : [];

    if (avoidRep.length && !isCooled("ineffective_recommendation")) {
      const a = avoidRep[0];
      opportunities.push({
        id: "ineffective_recommendation",
        priority: 2,
        title: `Adjust strategy for ${a.exId}`,
        message: a.evidence + " Let's check recovery before adding weight.",
        actionPrompt: `Review ${a.exId} — our last approach didn't work, let's try a different strategy.`,
      });
    }

    if (declining.length && !isCooled("fatigue_dip")) {
      const d = declining[0];
      const dipPct = Number.isFinite(Number(d.dropPct)) ? Math.abs(Math.round(Number(d.dropPct))) : 0;
      opportunities.push({
        id: "fatigue_dip",
        priority: 2,
        title: `Recovery check on ${d.name}`,
        message: dipPct > 0
          ? `${d.name} performance dipped ${dipPct}% recently. Want to schedule a lighter session or deload?`
          : `${d.name} effort spiked recently. Want to schedule a lighter session or deload?`,
        actionPrompt: `My ${d.name} dipped recently — should we adjust load or recovery?`,
      });
    } else if (mayProgress && plateaus.length && !isCooled("plateau")) {
      const pl = plateaus[0];
      opportunities.push({
        id: "plateau",
        priority: 3,
        title: `Break ${pl.name} plateau`,
        message: `${pl.name} has held steady across ${pl.exposures} sessions. Want a structured plan to break through?`,
        actionPrompt: `Help me break my plateau on ${pl.name}.`,
      });
    } else if (mayProgress && progReady.length && !isCooled("milestone")) {
      const pr = progReady[0];
      opportunities.push({
        id: "milestone",
        priority: 3,
        title: `Ready to progress ${pr.name}`,
        message: `${pr.name} is trending up — ready to step up to ${pr.recommendedLoad} ${pr.unit}.`,
        actionPrompt: `Let's update my ${pr.name} target to ${pr.recommendedLoad} ${pr.unit}.`,
      });
    }

    if (program && !isCooled("consistency_change")) {
      const ev = evaluateProgram({ program, sessions, recommendations, now });
      const freqAct = ev?.actions?.find(a => a.kind === "adjust_frequency");
      if (freqAct) {
        opportunities.push({
          id: "consistency_change",
          priority: 3,
          title: "Schedule frequency mismatch",
          message: `You've averaged ${ev.actualPerWeek} sessions/wk on a ${ev.plannedPerWeek}-day plan. Want to consolidate to ${freqAct.recommendedDays} high-value days?`,
          actionPrompt: `Review my program frequency — consolidate to ${freqAct.recommendedDays} days a week.`,
        });
      }
    }

    const nut = analyzeNutritionAndRecovery({ foodByDay, targets, waterState, sessions, days: 7, todayYmd });
    if (nut.hasData && nut.recommendations.length && !isCooled("nutrition_conflict")) {
      opportunities.push({
        id: "nutrition_conflict",
        priority: 4,
        title: "Training-day nutrition gap",
        message: nut.recommendations[0],
        actionPrompt: "Review my nutrition against my training goals and suggest simple fixes.",
      });
    }

    opportunities.sort((a, b) => a.priority - b.priority);
    return {
      ok: true,
      worthIntervening: opportunities.length > 0,
      topOpportunity: opportunities[0] || null,
      opportunities: opportunities.slice(0, 3),
      requiresAuthorization: true,
    };
  }

  // ---- Complete Historical Reasoning Engines (2026-12-28) ----
  function dayKeyOfMs(ms) {
    if (!Number.isFinite(Number(ms))) return "";
    return new Date(Number(ms)).toISOString().slice(0, 10);
  }
  function pearsonR(pairs) {
    const clean = (Array.isArray(pairs) ? pairs : []).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    const n = clean.length;
    if (n < 3) return null;
    const mx = clean.reduce((s, p) => s + p[0], 0) / n;
    const my = clean.reduce((s, p) => s + p[1], 0) / n;
    let num = 0, dx2 = 0, dy2 = 0;
    for (const [x, y] of clean) {
      const dx = x - mx, dy = y - my;
      num += dx * dy; dx2 += dx * dx; dy2 += dy * dy;
    }
    const den = Math.sqrt(dx2 * dy2);
    return den > 0 ? Math.round((num / den) * 100) / 100 : null;
  }

  function summarizePeriodMetrics({ sessions = [], foodByDay = {}, body = [], waterState = null, checkInHistory = [], startDate = "", endDate = "", programId = "", exercise = "", units = "lb" } = {}) {
    const exFilter = String(exercise || "").trim().toLowerCase();
    const matchSess = (Array.isArray(sessions) ? sessions : []).filter(s => {
      if (!s || !Number.isFinite(s.start)) return false;
      const d = dayKeyOfMs(s.start);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      if (programId && s.programId !== programId) return false;
      return true;
    });
    let totalSets = 0, totalVolumeLb = 0, bestEstMax = null, cardioMin = 0, rpeSum = 0, rpeN = 0, prCount = 0;
    const exBestMap = new Map();
    for (const s of matchSess) {
      if (Array.isArray(s.prs)) prCount += s.prs.length;
      if (Number.isFinite(Number(s.volumeLb))) totalVolumeLb += Number(s.volumeLb);
      for (const e of s.exercises || []) {
        if (!e || e.skipped) continue;
        if (exFilter && !String(e.name || "").toLowerCase().includes(exFilter) && String(e.exId || "").toLowerCase() !== exFilter) continue;
        for (const z of e.sets || []) {
          if (!z || z.t === "w" || z.done === false) continue;
          totalSets += 1;
          const w = Number(z.w), r = Number(z.r);
          if (Number.isFinite(w) && w > 0 && Number.isFinite(r) && r > 0) {
            const lb = z.u === "kg" ? w * 2.20462 : w;
            const est = lb * (1 + Math.min(30, r) / 30);
            const shown = units === "kg" ? est / 2.20462 : est;
            if (bestEstMax == null || shown > bestEstMax) bestEstMax = shown;
            const prev = exBestMap.get(e.name) || 0;
            if (shown > prev) exBestMap.set(e.name, shown);
          }
          if (Number.isFinite(Number(z.min)) && Number(z.min) > 0) cardioMin += Number(z.min);
          if (Number.isFinite(Number(z.rpe)) && Number(z.rpe) > 0) { rpeSum += Number(z.rpe); rpeN += 1; }
        }
      }
    }
    const foodDays = Object.keys(foodByDay || {}).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && (!startDate || k >= startDate) && (!endDate || k <= endDate));
    let fDays = 0, calSum = 0, proSum = 0;
    for (const d of foodDays) {
      const items = Array.isArray(foodByDay[d]) ? foodByDay[d] : [];
      if (!items.length) continue;
      fDays++;
      for (const it of items) {
        if (Number.isFinite(Number(it?.cal))) calSum += Number(it.cal);
        if (Number.isFinite(Number(it?.protein))) proSum += Number(it.protein);
      }
    }
    const bodyRows = (Array.isArray(body) ? body : []).filter(r => r && r.date && (!startDate || r.date >= startDate) && (!endDate || r.date <= endDate)).sort((a, b) => a.date.localeCompare(b.date));
    const weights = bodyRows.map(r => Number(r.weight)).filter(n => Number.isFinite(n) && n > 0);
    const avgBodyWeight = weights.length ? Math.round((weights.reduce((a, b) => a + b, 0) / weights.length) * 10) / 10 : null;
    const waterDays = waterState?.days ? Object.keys(waterState.days).filter(k => (!startDate || k >= startDate) && (!endDate || k <= endDate)) : [];
    const waterTotals = waterDays.map(k => (Array.isArray(waterState.days[k]) ? waterState.days[k].reduce((s, e) => s + (Number(e?.ml) || 0), 0) : 0)).filter(n => n > 0);
    const avgWaterMl = waterTotals.length ? Math.round(waterTotals.reduce((a, b) => a + b, 0) / waterTotals.length) : null;
    const ciRows = (Array.isArray(checkInHistory) ? checkInHistory : []).filter(r => r && r.date && (!startDate || r.date >= startDate) && (!endDate || r.date <= endDate));
    const avgSleep = ciRows.length ? Math.round((ciRows.reduce((s, r) => s + (Number(r.sleepHours) || 0), 0) / ciRows.length) * 10) / 10 : null;
    return {
      sessionCount: matchSess.length,
      totalSets,
      totalVolumeLb: Math.round(totalVolumeLb),
      bestEstMax: bestEstMax != null ? Math.round(bestEstMax * 10) / 10 : null,
      prCount,
      cardioMinutes: Math.round(cardioMin),
      avgRpe: rpeN ? Math.round((rpeSum / rpeN) * 10) / 10 : null,
      nutritionLoggedDays: fDays,
      avgCal: fDays ? Math.round(calSum / fDays) : null,
      avgProtein: fDays ? Math.round(proSum / fDays) : null,
      avgBodyWeight,
      avgWaterMl,
      avgSleep,
      unit: units,
    };
  }

  function compareLongitudinal({ sessions = [], programs = {}, foodByDay = {}, body = [], waterState = null, checkInHistory = [], startDateA = "", endDateA = "", startDateB = "", endDateB = "", programIdA = "", programIdB = "", exercise = "", units = "lb" } = {}) {
    const progList = Object.values(programs || {}).filter(Boolean);
    const resolveProg = q => {
      if (!q) return null;
      const low = String(q).trim().toLowerCase();
      return progList.find(p => String(p.id || "").toLowerCase() === low || String(p.name || "").toLowerCase() === low)
        || progList.find(p => String(p.name || "").toLowerCase().includes(low)) || null;
    };
    let labelA = "Period A", labelB = "Period B";
    let optA = { startDate: startDateA, endDate: endDateA }, optB = { startDate: startDateB, endDate: endDateB };
    if (programIdA || programIdB) {
      const pA = resolveProg(programIdA), pB = resolveProg(programIdB);
      if (programIdA && !pA) return { ok: false, summary: `Could not find program "${programIdA}" to compare.` };
      if (programIdB && !pB) return { ok: false, summary: `Could not find program "${programIdB}" to compare.` };
      if (pA) { optA.programId = pA.id; labelA = pA.name || pA.id; }
      if (pB) { optB.programId = pB.id; labelB = pB.name || pB.id; }
    } else if (!startDateA && !endDateA && !startDateB && !endDateB) {
      // Default: compare last 90 days vs prior 90 days
      const now = Date.now();
      optA = { startDate: dayKeyOfMs(now - 90 * 864e5), endDate: dayKeyOfMs(now) };
      optB = { startDate: dayKeyOfMs(now - 180 * 864e5), endDate: dayKeyOfMs(now - 91 * 864e5) };
      labelA = `${optA.startDate}..${optA.endDate}`;
      labelB = `${optB.startDate}..${optB.endDate}`;
    } else {
      labelA = `${startDateA || "start"}..${endDateA || "now"}`;
      labelB = `${startDateB || "start"}..${endDateB || "now"}`;
    }
    const periodA = summarizePeriodMetrics({ sessions, foodByDay, body, waterState, checkInHistory, ...optA, exercise, units });
    const periodB = summarizePeriodMetrics({ sessions, foodByDay, body, waterState, checkInHistory, ...optB, exercise, units });
    const diff = (a, b) => (a != null && b != null) ? Math.round((a - b) * 10) / 10 : null;
    const deltas = {
      sessionCount: diff(periodA.sessionCount, periodB.sessionCount),
      totalSets: diff(periodA.totalSets, periodB.totalSets),
      totalVolumeLb: diff(periodA.totalVolumeLb, periodB.totalVolumeLb),
      bestEstMax: diff(periodA.bestEstMax, periodB.bestEstMax),
      avgCal: diff(periodA.avgCal, periodB.avgCal),
      avgProtein: diff(periodA.avgProtein, periodB.avgProtein),
      avgBodyWeight: diff(periodA.avgBodyWeight, periodB.avgBodyWeight),
      avgRpe: diff(periodA.avgRpe, periodB.avgRpe),
    };
    const parts = [
      `Comparison (${labelA} vs ${labelB}${exercise ? ` · ${exercise}` : ""}):`,
      `Sessions ${periodA.sessionCount} vs ${periodB.sessionCount}, Volume ${periodA.totalVolumeLb} vs ${periodB.totalVolumeLb} lb`,
      periodA.bestEstMax != null || periodB.bestEstMax != null ? `Best e1RM ${periodA.bestEstMax ?? "—"} vs ${periodB.bestEstMax ?? "—"} ${units}` : "",
      periodA.avgProtein != null || periodB.avgProtein != null ? `Avg protein ${periodA.avgProtein ?? "—"}g vs ${periodB.avgProtein ?? "—"}g` : "",
      periodA.avgBodyWeight != null || periodB.avgBodyWeight != null ? `Avg weight ${periodA.avgBodyWeight ?? "—"} vs ${periodB.avgBodyWeight ?? "—"}` : "",
    ].filter(Boolean);
    return { ok: true, labelA, labelB, exercise: exercise || null, periodA, periodB, deltas, summary: parts.join("; ") + "." };
  }

  function analyzeInjuryAndLoadTimeline({ sessions = [], memories = [], checkInHistory = [], startDate = "", endDate = "", exercise = "" } = {}) {
    const exFilter = String(exercise || "").trim().toLowerCase();
    const events = [];
    const sortedSess = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.start)).sort((a, b) => a.start - b.start);
    for (const s of sortedSess) {
      const date = dayKeyOfMs(s.start);
      if (startDate && date < startDate) continue;
      if (endDate && date > endDate) continue;
      if (s.readiness?.answers?.pain) {
        events.push({ date, source: "session_readiness", detail: "Pain reported in pre-workout readiness check-in", sessionName: s.name });
      }
      if (s.reportedWarning || (typeof s.workoutNote === "string" && s.workoutNote.trim() && s.readiness?.answers?.pain)) {
        events.push({ date, source: "workout_note", detail: String(s.workoutNote || s.reportedWarning || "Warning noted").trim().slice(0, 160), sessionName: s.name });
      }
      for (const e of s.exercises || []) {
        if (!e) continue;
        if (exFilter && !String(e.name || "").toLowerCase().includes(exFilter)) continue;
        if (e.skipped === "pain" || e.feedback?.effort === "pain" || (e.sets || []).some(z => z?.feedback?.effort === "pain")) {
          events.push({ date, source: "exercise_pain", exercise: e.name, detail: e.skipped === "pain" ? `Skipped ${e.name} due to pain` : `Pain feedback on ${e.name}`, sessionName: s.name });
        }
      }
    }
    for (const ci of Array.isArray(checkInHistory) ? checkInHistory : []) {
      if (!ci || !ci.date || !ci.pain) continue;
      if (startDate && ci.date < startDate) continue;
      if (endDate && ci.date > endDate) continue;
      events.push({ date: ci.date, source: "recovery_checkin", detail: `Daily recovery check-in flagged pain (fatigue ${ci.fatigue}/5, soreness ${ci.soreness}/5)` });
    }
    for (const m of Array.isArray(memories) ? memories : []) {
      if (!m || !m.text) continue;
      if (m.category === "restriction" || m.category === "injury" || m.kind === "dislike") {
        const d = dayKeyOfMs(m.created || m.updated || Date.now());
        if (startDate && d < startDate) continue;
        if (endDate && d > endDate) continue;
        events.push({ date: d, source: "coach_memory", detail: m.text, status: m.status || "active" });
      }
    }
    events.sort((a, b) => a.date.localeCompare(b.date));
    let loadImpact = null;
    if (events.length) {
      const firstDate = events[0].date;
      const firstMs = Date.parse(`${firstDate}T00:00:00Z`);
      const windowStats = (loDays, hiDays) => {
        const lo = firstMs + loDays * 864e5, hi = firstMs + hiDays * 864e5;
        const rows = sortedSess.filter(s => s.start >= lo && s.start <= hi);
        const vol = rows.reduce((sum, s) => sum + (Number(s.volumeLb) || 0), 0);
        return { sessions: rows.length, totalVolumeLb: Math.round(vol) };
      };
      loadImpact = {
        anchorDate: firstDate,
        before14d: windowStats(-14, -1),
        during14d: windowStats(0, 14),
        after15to42d: windowStats(15, 42),
      };
    }
    const affectedExercises = [...new Set(events.map(e => e.exercise).filter(Boolean))];
    const summary = events.length
      ? `Found ${events.length} pain/injury event(s) starting ${events[0].date}${affectedExercises.length ? ` affecting ${affectedExercises.slice(0, 5).join(", ")}` : ""}. Around ${events[0].date}: volume went from ${loadImpact.before14d.totalVolumeLb} lb (${loadImpact.before14d.sessions} sessions) in prior 14d to ${loadImpact.during14d.totalVolumeLb} lb (${loadImpact.during14d.sessions} sessions) in following 14d.`
      : "No recorded pain or injury events found across workout logs, check-ins, or Coach memory in this timeframe.";
    return { ok: true, eventCount: events.length, firstEventDate: events[0]?.date || null, affectedExercises, events: events.slice(0, 50), loadImpact, summary };
  }

  function analyzeCrossDomainCorrelations({ sessions = [], foodByDay = {}, body = [], waterState = null, fastingState = null, checkInHistory = [], fitnessTests = null, days = 90, startDate = "", endDate = "", exercise = "", units = "lb" } = {}) {
    const now = Date.now();
    const minDay = startDate || dayKeyOfMs(now - Math.max(7, Math.min(365, Number(days) || 90)) * 864e5);
    const maxDay = endDate || dayKeyOfMs(now);
    const exFilter = String(exercise || "").trim().toLowerCase();

    const byDay = new Map();
    const touch = d => { if (!byDay.has(d)) byDay.set(d, { date: d }); return byDay.get(d); };

    for (const s of Array.isArray(sessions) ? sessions : []) {
      if (!s || !Number.isFinite(s.start)) continue;
      const d = dayKeyOfMs(s.start);
      if (d < minDay || d > maxDay) continue;
      const row = touch(d);
      row.volumeLb = (row.volumeLb || 0) + (Number(s.volumeLb) || 0);
      let bestE1 = row.bestEstMax || 0, rpeSum = 0, rpeN = 0;
      for (const e of s.exercises || []) {
        if (!e || e.skipped) continue;
        if (exFilter && !String(e.name || "").toLowerCase().includes(exFilter)) continue;
        for (const z of e.sets || []) {
          if (!z || z.t === "w" || z.done === false) continue;
          const w = Number(z.w), r = Number(z.r);
          if (Number.isFinite(w) && w > 0 && Number.isFinite(r) && r > 0) {
            const lb = z.u === "kg" ? w * 2.20462 : w;
            const est = lb * (1 + Math.min(30, r) / 30);
            if (est > bestE1) bestE1 = est;
          }
          if (Number.isFinite(Number(z.rpe))) { rpeSum += Number(z.rpe); rpeN += 1; }
        }
      }
      if (bestE1 > 0) row.bestEstMaxLb = Math.round(bestE1);
      if (rpeN) row.avgRpe = Math.round((rpeSum / rpeN) * 10) / 10;
      if (s.readiness?.answers?.sleepHours != null) row.sleepHours = Number(s.readiness.answers.sleepHours);
    }
    for (const [d, items] of Object.entries(foodByDay || {})) {
      if (d < minDay || d > maxDay || !Array.isArray(items) || !items.length) continue;
      const row = touch(d);
      row.cal = Math.round(items.reduce((s, f) => s + (Number(f?.cal) || 0), 0));
      row.protein = Math.round(items.reduce((s, f) => s + (Number(f?.protein) || 0), 0));
    }
    for (const b of Array.isArray(body) ? body : []) {
      if (!b || !b.date || b.date < minDay || b.date > maxDay) continue;
      const row = touch(b.date);
      if (Number.isFinite(Number(b.weight))) row.weightLb = Number(b.weight);
      if (Number.isFinite(Number(b.bodyFatPct))) row.bodyFatPct = Number(b.bodyFatPct);
    }
    for (const [d, entries] of Object.entries(waterState?.days || {})) {
      if (d < minDay || d > maxDay || !Array.isArray(entries) || !entries.length) continue;
      touch(d).waterMl = Math.round(entries.reduce((s, e) => s + (Number(e?.ml) || 0), 0));
    }
    for (const ci of Array.isArray(checkInHistory) ? checkInHistory : []) {
      if (!ci || !ci.date || ci.date < minDay || ci.date > maxDay) continue;
      const row = touch(ci.date);
      if (Number.isFinite(Number(ci.sleepHours))) row.sleepHours = Number(ci.sleepHours);
      if (Number.isFinite(Number(ci.fatigue))) row.fatigue = Number(ci.fatigue);
      if (Number.isFinite(Number(ci.soreness))) row.soreness = Number(ci.soreness);
    }

    const timeline = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
    const sleepVsVol = pearsonR(timeline.map(r => [r.sleepHours, r.volumeLb]));
    const proteinVsE1rm = pearsonR(timeline.map(r => [r.protein, r.bestEstMaxLb]));
    const hydrationVsRpe = pearsonR(timeline.map(r => [r.waterMl, r.avgRpe]));
    const calVsWeight = pearsonR(timeline.map(r => [r.cal, r.weightLb]));

    // Relative strength ratio (bestEstMaxLb / latest known weightLb)
    let latestWeight = null;
    const relStrengthPoints = [];
    for (const r of timeline) {
      if (r.weightLb) latestWeight = r.weightLb;
      if (r.bestEstMaxLb && latestWeight > 0) {
        relStrengthPoints.push({ date: r.date, ratio: Math.round((r.bestEstMaxLb / latestWeight) * 100) / 100 });
      }
    }
    const ftResults = Array.isArray(fitnessTests?.results)
      ? fitnessTests.results.filter(r => r && r.date && r.date >= minDay && r.date <= maxDay)
      : [];
    const fastingCount = Array.isArray(fastingState?.history)
      ? fastingState.history.filter(f => f && dayKeyOfMs(f.start) >= minDay && dayKeyOfMs(f.start) <= maxDay).length
      : 0;

    const correlations = {
      sleepVsVolume: sleepVsVol,
      proteinVsStrength: proteinVsE1rm,
      hydrationVsRpe: hydrationVsRpe,
      caloriesVsBodyweight: calVsWeight,
    };
    const insights = [];
    if (sleepVsVol != null) insights.push(`Sleep vs training volume correlation: r=${sleepVsVol}`);
    if (proteinVsE1rm != null) insights.push(`Protein intake vs strength e1RM correlation: r=${proteinVsE1rm}`);
    if (hydrationVsRpe != null) insights.push(`Hydration vs session RPE correlation: r=${hydrationVsRpe}`);
    if (relStrengthPoints.length >= 2) {
      const first = relStrengthPoints[0], last = relStrengthPoints.at(-1);
      insights.push(`Relative strength (${exercise || "top lift"} e1RM/BW): ${first.ratio}x (${first.date}) -> ${last.ratio}x (${last.date})`);
    }
    if (ftResults.length) insights.push(`${ftResults.length} fitness test result(s) in window`);
    if (fastingCount) insights.push(`${fastingCount} completed fast(s) in window`);
    const summary = insights.length
      ? `Cross-domain analysis (${minDay}..${maxDay}, ${timeline.length} active days): ${insights.join("; ")}.`
      : `Cross-domain analysis (${minDay}..${maxDay}): ${timeline.length} active day(s) found; log overlapping nutrition, sleep/check-ins, and workouts for deeper correlations.`;
    return {
      ok: true,
      range: { startDate: minDay, endDate: maxDay },
      activeDays: timeline.length,
      correlations,
      relativeStrength: relStrengthPoints.slice(-20),
      fitnessTestCount: ftResults.length,
      fastingCount,
      insights,
      summary,
    };
  }

  // Equipment-specific loading intelligence (Section 31): barbell vs dumbbell vs cable/machine vs bodyweight.
  function normalizeEquipmentLoad({
    targetWeight = 0,
    equipment = "barbell",
    units = "lb",
    barWeight = null,
    plates = null,
    perHand = false,
  } = {}) {
    const eq = normalizeText(equipment || "barbell");
    const isKg = String(units || "lb").toLowerCase() === "kg";
    const w = Number(targetWeight);
    if (!Number.isFinite(w) || w < 0) return { ok: false, error: "Target weight must be a non-negative number." };
    if (eq === "bodyweight" || eq === "bw") {
      return { ok: true, equipment: "bodyweight", loadableWeight: 0, unit: units, label: "Bodyweight" };
    }
    if (eq === "barbell" || eq === "bb") {
      const bar = Number(barWeight) > 0 ? Number(barWeight) : (isKg ? 20 : 45);
      const avail = (Array.isArray(plates) && plates.length ? plates : (isKg ? [20, 15, 10, 5, 2.5, 1.25] : [45, 35, 25, 10, 5, 2.5]))
        .map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => b - a);
      const step = avail.length ? Math.min(...avail) * 2 : (isKg ? 2.5 : 5);
      const total = Math.max(bar, roundToStep(w, step));
      let remPerSide = Math.max(0, (total - bar) / 2);
      const perSide = [];
      for (const p of avail) {
        while (remPerSide >= p - 1e-6) {
          perSide.push(p);
          remPerSide -= p;
        }
      }
      return {
        ok: true,
        equipment: "barbell",
        barWeight: bar,
        loadableWeight: total,
        perSidePlates: perSide,
        unit: units,
        label: perSide.length ? `${total} ${units} (${bar} ${units} bar + [${perSide.join(", ")}] per side)` : `${bar} ${units} empty bar`,
      };
    }
    if (eq === "dumbbell" || eq === "db") {
      const step = isKg ? 2 : 5;
      const each = roundToStep(perHand ? w : w / 2, step);
      const total = each * 2;
      return {
        ok: true,
        equipment: "dumbbell",
        perHandWeight: each,
        loadableWeight: total,
        unit: units,
        label: `${each} ${units} each hand (${total} ${units} total)`,
      };
    }
    const stackStep = isKg ? 2.5 : 5;
    const loadable = roundToStep(w, stackStep);
    return {
      ok: true,
      equipment: eq || "machine",
      loadableWeight: loadable,
      unit: units,
      label: `${loadable} ${units} stack`,
    };
  }

  // Intelligent Recovery Profile (Section 131): authorized evidence only, zero medical diagnosis.
  function evaluateRecoveryProfile({
    sessions = [],
    sleepHours = null,
    reportedFatigue = "normal",
    reportedDiscomfort = "",
    now = Date.now(),
  } = {}) {
    const list = (Array.isArray(sessions) ? sessions : [])
      .filter(s => s && Number.isFinite(s.end || s.start))
      .sort((a, b) => (b.end || b.start) - (a.end || a.start));
    const last7 = list.filter(s => now - (s.end || s.start) <= 7 * DAY_MS);
    const daySet = new Set(last7.map(s => new Date(s.end || s.start).toISOString().slice(0, 10)));
    const observed = [];
    const uncertain = [];
    let score = 80;

    if (daySet.size >= 5) {
      score -= 20;
      observed.push(`${daySet.size} training days logged in the last 7 days.`);
    } else {
      observed.push(`${daySet.size} training day${daySet.size === 1 ? "" : "s"} logged in the last 7 days.`);
    }

    const perf = analyzePerformance({ sessions: list, now });
    if (Array.isArray(perf?.declining) && perf.declining.length) {
      score -= 15;
      observed.push(`Recent output dip observed on ${perf.declining[0].name}.`);
    }

    if (sleepHours != null && Number.isFinite(Number(sleepHours))) {
      const sh = Number(sleepHours);
      observed.push(`Reported sleep: ${sh} hours.`);
      if (sh < 6) score -= 20;
      else if (sh >= 7.5) score += 10;
    } else {
      uncertain.push("Sleep duration was not reported.");
    }

    const fat = normalizeText(reportedFatigue);
    if (fat === "high" || fat === "exhausted") { score -= 25; observed.push("Customer reported high fatigue."); }
    else if (fat === "moderate") { score -= 10; observed.push("Customer reported moderate fatigue."); }

    if (String(reportedDiscomfort || "").trim()) {
      score -= 15;
      observed.push("Customer noted localized discomfort — avoid aggravating movements and consider clinical evaluation if sharp or persistent.");
    }

    score = Math.max(0, Math.min(100, score));
    const level = score < 50 ? "recover" : score < 75 ? "moderate" : "ready";
    const recommendation = level === "recover"
      ? "Prioritize a rest day, light mobility, or a reduced-volume session today."
      : level === "moderate"
        ? "Keep primary lifts controlled (RPE 7–8) and avoid pushing to failure."
        : "Recovery looks solid — ready for full planned training.";

    return { ok: true, score, level, observed, uncertain, recommendation, medicalDiagnosis: false };
  }

  // Long-Term Quarterly (90d) & Annual (365d) Training Reports (Section 132).
  function generateLongTermReport({
    sessions = [],
    program = null,
    profile = {},
    decisions = [],
    period = "quarterly",
    units = "lb",
    now = Date.now(),
  } = {}) {
    const isAnnual = normalizeText(period) === "annual";
    const spanDays = isAnnual ? 365 : 90;
    const label = isAnnual ? "Annual" : "Quarterly";
    const all = (Array.isArray(sessions) ? sessions : [])
      .filter(s => s && Number.isFinite(s.end || s.start) && now - (s.end || s.start) <= spanDays * DAY_MS)
      .sort((a, b) => (a.end || a.start) - (b.end || b.start));

    let totalVolumeLb = 0, totalPrs = 0, cardioMinutes = 0;
    const liftBounds = new Map();
    for (const s of all) {
      if (Number.isFinite(Number(s.volumeLb))) totalVolumeLb += Number(s.volumeLb);
      if (Array.isArray(s.prs)) totalPrs += s.prs.length;
      for (const ex of s.exercises || []) {
        if (!ex || ex.skipped) continue;
        if (ex.kind === "cardio") {
          for (const z of ex.sets || []) if (z?.done && Number(z.min) > 0) cardioMinutes += Number(z.min);
          continue;
        }
        const key = String(ex.exId || ex.name || "").trim();
        if (!key) continue;
        let best = 0;
        for (const z of ex.sets || []) {
          if (!z?.done || z.t === "w") continue;
          const est = e1rm(toLb(z.w, z.u), Number(z.r) || 0);
          if (est > best) best = est;
        }
        if (best <= 0) continue;
        const cur = liftBounds.get(key) || { name: ex.name || key, first: best, last: best, sessions: 0 };
        cur.last = best;
        cur.sessions++;
        liftBounds.set(key, cur);
      }
    }

    const topGains = [...liftBounds.values()]
      .filter(l => l.sessions >= 2 && l.first > 0)
      .map(l => ({ name: l.name, deltaPct: Math.round(((l.last - l.first) / l.first) * 100), sessions: l.sessions }))
      .sort((a, b) => b.deltaPct - a.deltaPct)
      .slice(0, 5);

    const weeks = spanDays / 7;
    const avgPerWeek = Number((all.length / weeks).toFixed(1));
    const decs = (Array.isArray(decisions) ? decisions : []).filter(d => d && Number.isFinite(d.at) && now - d.at <= spanDays * DAY_MS);

    return {
      ok: true,
      period: isAnnual ? "annual" : "quarterly",
      spanDays,
      totalSessions: all.length,
      avgSessionsPerWeek: avgPerWeek,
      totalVolume: Math.round(fromLb(totalVolumeLb, units)),
      unit: units,
      totalPrs,
      cardioMinutes: Math.round(cardioMinutes),
      topGains,
      coachingDecisionsRecorded: decs.length,
      summary: `${label} Report (${spanDays}d): ${all.length} workouts (${avgPerWeek}/wk), ${totalPrs} PRs, ${Math.round(cardioMinutes)} cardio min.${topGains.length ? ` Top lift change: ${topGains[0].name} (${topGains[0].deltaPct >= 0 ? "+" : ""}${topGains[0].deltaPct}% e1RM).` : ""}`,
    };
  }

  return {
    buildAthleteHistory,
    analyzePerformance,
    evaluateEffortAndRecovery,
    adaptWorkoutForConstraints,
    planCardioSession,
    analyzeNutritionAndRecovery,
    evaluateRecommendationOutcomes,
    evaluateProgram,
    planWeeklyRecovery,
    analyzeCardioProgression,
    analyzeRunningAndForm,
    analyzeConsistencyAndStreaks,
    generateWeeklyReview,
    generateMonthlyReview,
    generateLongTermReport,
    normalizeEquipmentLoad,
    evaluateRecoveryProfile,
    recordDecision,
    buildWorkoutBriefing,
    evaluateExercisePerformance,
    buildWorkoutSummary,
    evaluateProactiveCoaching,
    compareLongitudinal,
    analyzeInjuryAndLoadTimeline,
    analyzeCrossDomainCorrelations,
    roundToStep,
  };
});
