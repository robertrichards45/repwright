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
      for (const ex of s.exercises || []) {
        if (!ex || ex.kind === "cardio" || ex.skipped) continue;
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
      const exposures = (byLift.get(rec.exId) || []).filter(e => e.at > rec.at);
      if (!exposures.length) return { ...rec, outcome: "pending" };
      const next = exposures[0];
      const recLoadLb = rec.recommendedLoad != null ? toLb(rec.recommendedLoad, rec.unit || units) : null;
      let effective = false;
      let evidence = "";
      if (rec.kind === "increase_load" && recLoadLb) {
        effective = next.topWeightLb >= recLoadLb * 0.98 && next.topReps >= (rec.minReps || 5) && (next.avgRpe == null || next.avgRpe <= 9.2);
        evidence = effective
          ? `Completed ${Math.round(fromLb(next.topWeightLb, units))} ${units} × ${next.topReps} after recommendation.`
          : `Next session logged ${Math.round(fromLb(next.topWeightLb, units))} ${units} × ${next.topReps}${next.avgRpe ? ` at RPE ${next.avgRpe.toFixed(1)}` : ""}; consider holding or consolidating before adding load.`;
      } else if (rec.kind === "deload" || rec.kind === "reduce_load") {
        effective = next.avgRpe == null || next.avgRpe <= 8;
        evidence = effective
          ? `Recovery session stayed controlled${next.avgRpe ? ` (RPE ${next.avgRpe.toFixed(1)})` : ""}.`
          : `Effort remained high (RPE ${next.avgRpe.toFixed(1)}); extend recovery focus.`;
      } else {
        effective = exposures.length > 0;
        evidence = `Follow-up session recorded (${next.sets} sets).`;
      }
      return { ...rec, outcome: effective ? "effective" : "ineffective", evidence, evaluatedAt: next.at };
    });
  }

  function analyzePerformance({ sessions = [], units = "lb", plates = null, recommendations = [], now = Date.now() } = {}) {
    const list = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.end || s.start));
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

    // Cardio summary across recent 28 days
    const recentCardio = [];
    for (const s of list.filter(x => now - (x.end || x.start) <= 28 * DAY_MS)) {
      for (const ex of s.exercises || []) {
        if (ex?.kind !== "cardio" || ex.skipped) continue;
        for (const z of ex.sets || []) {
          if (!z?.done) continue;
          const min = Number(z.min) || 0;
          const hr = Number(z.hr) || 0;
          if (min > 0 || hr > 0) recentCardio.push({ name: ex.name, min, hr: hr > 0 ? hr : null, at: s.end || s.start });
        }
      }
    }
    const cardioHrs = recentCardio.filter(c => c.hr != null).map(c => c.hr);
    const cardioSummary = recentCardio.length ? {
      sessions28d: recentCardio.length,
      totalMinutes28d: Math.round(recentCardio.reduce((sum, c) => sum + c.min, 0)),
      avgHr: cardioHrs.length ? Math.round(cardioHrs.reduce((a, b) => a + b, 0) / cardioHrs.length) : null,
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

    const summaryParts = [
      `${sessionsLast14d} workout${sessionsLast14d === 1 ? "" : "s"} in the last 14 days (${(sessionsLast28d / 4).toFixed(1)}/wk over 28d; confidence: ${confidence}).`,
      progressionReady.length ? `Ready to progress: ${progressionReady.map(x => `${x.name} -> ${x.recommendedLoad} ${x.unit}`).slice(0, 3).join("; ")}.` : "",
      declining.length ? `Fatigue/dip detected: ${declining.map(x => x.name).slice(0, 3).join(", ")}.` : "",
      plateaus.length ? `Plateaued: ${plateaus.map(x => x.name).slice(0, 3).join(", ")}.` : "",
      avoidRepeating.length ? `Prior ineffective approaches to avoid repeating: ${avoidRepeating.length}.` : "",
    ].filter(Boolean);

    return {
      hasData: true,
      confidence,
      consistency: { sessionsLast14d, sessionsLast28d, avgPerWeek: Math.round((sessionsLast28d / 4) * 10) / 10 },
      progressionReady,
      plateaus,
      declining,
      cardioSummary,
      recommendationOutcomes,
      avoidRepeating,
      summary: summaryParts.join(" "),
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
    memoryNotes = [],
    catalog = [],
    missedWorkouts = [],
  } = {}) {
    if (!day || !Array.isArray(day.items) || !day.items.length) {
      return { ok: false, error: "No planned or active workout day provided to adapt." };
    }
    const lims = (Array.isArray(limitations) ? limitations : [limitations]).filter(Boolean).map(String);
    const unavail = new Set((Array.isArray(unavailableEquipment) ? unavailableEquipment : [unavailableEquipment]).filter(Boolean).map(normalizeText));
    const avoidSet = new Set((Array.isArray(avoidExercises) ? avoidExercises : []).map(normalizeText));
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
        substitutions.push({ from: it.name, to: repName, reason: check.reason });
        operations.push({ op: "replace", from: it.name, to: repName, reason: check.reason });
        usedNames.add(normalizeText(repName));
        working[i] = { ...it, name: repName, ex: repName, exId: replacement.id || it.exId };
      } else {
        substitutions.push({ from: it.name, to: null, reason: `${check.reason} (removed; no safe catalog match)` });
        operations.push({ op: "remove", exercise: it.name, reason: check.reason });
        working[i] = null;
      }
    }

    const activeItems = working.filter(Boolean);
    const volumeAdjustments = [];
    const capMin = Number(availableMinutes) > 0 ? Number(availableMinutes) : null;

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
      ? `Missed workout awareness: ${missedWorkouts.map(m => m.name || m.day || m).slice(0, 2).join(", ")} can shift later in the week without stacking heavy back-to-back fatigue.`
      : "";

    const parts = [
      `Adapted "${day.name || "Today's workout"}" (~${estimatedMinutes} min${capMin ? ` vs ${capMin} min budget` : ""}).`,
      substitutions.length ? `Swaps: ${substitutions.map(s => s.to ? `${s.from} -> ${s.to} (${s.reason})` : `removed ${s.from} (${s.reason})`).join("; ")}.` : "",
      volumeAdjustments.length ? `Time adjustments: ${volumeAdjustments.map(v => v.sets > 0 ? `${v.exercise} to ${v.sets} sets` : `dropped ${v.exercise}`).join("; ")}.` : "",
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

  function analyzeNutritionAndRecovery({ foodByDay = {}, targets = {}, waterState = null, sessions = [], days = 7, todayYmd = "" } = {}) {
    const dayKeys = Object.keys(foodByDay || {}).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort().slice(-Math.max(1, Math.min(30, Number(days) || 7)));
    const trainingDays = new Set(
      (Array.isArray(sessions) ? sessions : [])
        .map(s => s && Number.isFinite(s.end || s.start) ? new Date(s.end || s.start).toISOString().slice(0, 10) : "")
        .filter(Boolean)
    );

    let loggedDays = 0, calSum = 0, proSum = 0, trainProSum = 0, trainLogged = 0;
    for (const d of dayKeys) {
      const items = Array.isArray(foodByDay[d]) ? foodByDay[d] : [];
      if (!items.length) continue;
      loggedDays++;
      let dCal = 0, dPro = 0;
      for (const f of items) {
        if (Number.isFinite(Number(f?.cal))) dCal += Number(f.cal);
        if (Number.isFinite(Number(f?.protein))) dPro += Number(f.protein);
      }
      calSum += dCal;
      proSum += dPro;
      if (trainingDays.has(d)) { trainLogged++; trainProSum += dPro; }
    }

    if (!loggedDays) {
      return {
        hasData: false,
        loggedDays: 0,
        targets,
        recommendations: ["No verified food diary entries in this window. Log a day of meals or share your goal weight and activity level for personalized macro targets."],
        summary: "No verified food diary entries found in this window (no values fabricated).",
      };
    }

    const avgCal = Math.round(calSum / loggedDays);
    const avgProtein = Math.round(proSum / loggedDays);
    const avgTrainProtein = trainLogged ? Math.round(trainProSum / trainLogged) : null;
    const calTarget = Number(targets?.calories || targets?.cal) || null;
    const proTarget = Number(targets?.protein) || null;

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
    if (waterState && todayYmd && Array.isArray(waterState.days?.[todayYmd])) {
      const todayMl = waterState.days[todayYmd].reduce((s, e) => s + (Number(e?.ml) || 0), 0);
      const targetMl = Number(waterState.targetMl) || 2500;
      if (todayMl < targetMl * 0.6) hydrationNote = `Hydration today is ${Math.round(todayMl)} ml vs ${Math.round(targetMl)} ml target.`;
    }
    if (hydrationNote) recommendations.push(hydrationNote);

    return {
      hasData: true,
      loggedDays,
      avgCal,
      avgProtein,
      avgTrainProtein,
      targets: { calories: calTarget, protein: proTarget },
      recommendations,
      summary: `Verified ${loggedDays}-day nutrition average: ${avgCal} kcal, ${avgProtein} g protein${calTarget ? ` (target ${calTarget} kcal)` : ""}${proTarget ? ` (protein target ${proTarget} g)` : ""}.`,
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

  function evaluateProgram({ program = null, sessions = [], profile = {}, units = "lb", plates = null, recommendations = [], now = Date.now() } = {}) {
    if (!program || !Array.isArray(program.blocks) || !program.blocks.length) {
      return { ok: false, error: "No active training program to evaluate." };
    }
    const block = program.blocks[0];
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
    if (weeklySets.push > 0 && weeklySets.pull > 0 && weeklySets.push / weeklySets.pull >= 1.6) {
      findings.push(`Push-to-pull imbalance: ${weeklySets.push} weekly push sets vs ${weeklySets.pull} pull sets.`);
      actions.push({ kind: "balance_volume", reason: "Add horizontal/vertical pulling sets to balance shoulder health and posture." });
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

  function planWeeklyRecovery({ plannedDays = [], missedWorkouts = [], completedDows = [], fatigueLevel = "normal", todayDow = 0 } = {}) {
    const DOW_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    if (!Array.isArray(missedWorkouts) || !missedWorkouts.length) {
      return { ok: true, strategy: "on_track", operations: [], explanation: "No missed workouts to reorganize this week." };
    }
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
      const nm = normalizeText(d?.name || "");
      return nm.includes("leg") || nm.includes("lower") ? "lower" : nm.includes("cardio") ? "cardio" : "upper";
    };

    const missed = missedWorkouts[0];
    const missedFocus = primaryFocus(missed);

    if (normalizeText(fatigueLevel) === "high") {
      return {
        ok: true,
        strategy: "drop_and_preserve_rhythm",
        operations: [],
        explanation: `Because fatigue is elevated, skip making up "${missed.name || "the missed session"}" this week and resume your normal schedule so recovery stays ahead of volume.`,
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
        operations: [{ op: "move_day", from: missed.day || missed.name, to: best.dayName.toLowerCase(), mode: "move", scope: "week" }],
        explanation: `Move "${missed.name || missed.day}" (${missedFocus}) to ${best.dayName}: it is an open rest day that keeps ${missedFocus} muscle groups separated from adjacent training days (${best.streak}-day streak).`,
      };
    }

    return {
      ok: true,
      strategy: "drop_and_preserve_rhythm",
      operations: [],
      explanation: `No open rest day remains this week without stacking consecutive ${missedFocus} sessions or exceeding 4 training days in a row. Keep the remaining planned days intact and pick up "${missed.name || "the missed session"}" cleanly next week.`,
    };
  }

  function analyzeCardioProgression({ sessions = [], now = Date.now() } = {}) {
    const cardioEntries = [];
    for (const s of (Array.isArray(sessions) ? sessions : [])) {
      const at = s?.end || s?.start;
      if (!Number.isFinite(at) || now - at > 28 * DAY_MS) continue;
      for (const ex of s.exercises || []) {
        if (ex?.kind !== "cardio" || ex.skipped) continue;
        for (const z of ex.sets || []) {
          if (!z?.done) continue;
          const min = Number(z.min) || 0;
          const hr = Number(z.hr) || 0;
          const dist = Number(z.dist) || 0;
          if (min > 0 || dist > 0) {
            cardioEntries.push({ at, min, hr: hr > 40 && hr < 220 ? hr : null, dist, name: ex.name || "Cardio" });
          }
        }
      }
    }
    if (!cardioEntries.length) {
      return { hasData: false, summary: "No completed cardio sessions logged in the last 28 days.", recommendation: "Add 2–3 Zone 2 steady sessions (20–30 min) to build an aerobic base." };
    }
    const recent14 = cardioEntries.filter(c => now - c.at <= 14 * DAY_MS);
    const prior14 = cardioEntries.filter(c => now - c.at > 14 * DAY_MS);
    const recentMin = Math.round(recent14.reduce((a, c) => a + c.min, 0));
    const priorMin = Math.round(prior14.reduce((a, c) => a + c.min, 0));
    const hrs = recent14.filter(c => c.hr != null).map(c => c.hr);
    const observedAvgHr = hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null;
    const nextWeekTargetMin = Math.max(20, Math.round((recentMin / 2) * 1.1));
    const recommendation = priorMin > 0 && recentMin < priorMin * 0.7
      ? `Cardio volume dipped from ${priorMin} min to ${recentMin} min over the last 14 days — rebuild steadily toward ~${Math.round(priorMin / 2)} min/wk before adding intervals.`
      : `Progress next week's aerobic volume by ~10% (target ~${nextWeekTargetMin} min/wk) while keeping steady work conversational.`;

    return {
      hasData: true,
      recent14dMinutes: recentMin,
      prior14dMinutes: priorMin,
      sessions28d: cardioEntries.length,
      observedAvgHr,
      hrSource: observedAvgHr != null ? "observed_watch_or_logged" : "none_observed",
      nextWeekTargetMin,
      recommendation,
      summary: `${cardioEntries.length} cardio sessions in 28 days (${recentMin} min in last 14d${priorMin ? ` vs ${priorMin} min prior 14d` : ""}${observedAvgHr != null ? `; observed avg HR ${observedAvgHr} bpm` : ""}).`,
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
    todayYmd = "",
    now = Date.now(),
  } = {}) {
    const weekSessions = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.end || s.start) && now - (s.end || s.start) <= 7 * DAY_MS);
    const perf = analyzePerformance({ sessions, units, plates, recommendations, now });
    const cardio = analyzeCardioProgression({ sessions, now });
    const nutrition = analyzeNutritionAndRecovery({ foodByDay, targets, waterState, sessions, days: 7, todayYmd });
    const programEval = program ? evaluateProgram({ program, sessions, profile, units, plates, recommendations, now }) : null;

    const goals = Array.isArray(profile?.goals) ? profile.goals : (profile?.goal ? [profile.goal] : ["general"]);
    const nextWeekPriorities = [];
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

  return {
    analyzePerformance,
    adaptWorkoutForConstraints,
    planCardioSession,
    analyzeNutritionAndRecovery,
    evaluateRecommendationOutcomes,
    evaluateProgram,
    planWeeklyRecovery,
    analyzeCardioProgression,
    generateWeeklyReview,
    recordDecision,
    roundToStep,
  };
});
