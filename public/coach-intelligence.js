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
    rejectedExercises = [],
    scope = "today",
    memoryNotes = [],
    catalog = [],
    missedWorkouts = [],
  } = {}) {
    if (!day || !Array.isArray(day.items) || !day.items.length) {
      return { ok: false, error: "No planned or active workout day provided to adapt." };
    }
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
    const all = Array.isArray(sessions) ? sessions.filter(s => s && Number.isFinite(s.end || s.start)) : [];
    const last28 = all.filter(s => now - (s.end || s.start) <= 28 * DAY_MS);
    const prior28 = all.filter(s => {
      const age = now - (s.end || s.start);
      return age > 28 * DAY_MS && age <= 56 * DAY_MS;
    });
    const perf = analyzePerformance({ sessions: all, units, plates, recommendations, now });
    const cardio = analyzeCardioProgression({ sessions: all, now });
    const nutrition = analyzeNutritionAndRecovery({ foodByDay, targets, waterState, sessions: all, days: 28, todayYmd });
    const programEval = program ? evaluateProgram({ program, sessions: all, profile, units, plates, recommendations, now }) : null;

    const uncertainties = [];
    if (last28.length < 4) uncertainties.push("Limited training history in the last 28 days — trends will sharpen as more sessions are logged.");
    if (!nutrition.hasData) uncertainties.push("No nutrition days logged in the last 28 days, so recovery fueling could not be evaluated.");
    if (!cardio.hasData) uncertainties.push("No cardio sessions logged in the last 28 days.");

    const decisionList = Array.isArray(decisions) ? decisions.slice(-10) : [];
    const effectiveDecisions = decisionList.filter(d => d && d.outcome === "improved").length;
    const ineffectiveDecisions = Array.isArray(perf?.avoidRepeating) ? perf.avoidRepeating.length : 0;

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
    const opportunities = [];

    if (Array.isArray(missedWorkouts) && missedWorkouts.length && !isCooled("missed_workout")) {
      const m = missedWorkouts[0];
      opportunities.push({
        id: "missed_workout",
        priority: 1,
        title: `Missed ${m.name || m.day || "workout"}`,
        message: `You missed ${m.name || m.day || "a scheduled workout"}. Want me to fit it into an open recovery day this week?`,
        actionPrompt: "Help me reorganize my week around my missed workout.",
      });
    }

    const perf = analyzePerformance({ sessions, recommendations, now });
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
        message: `Our previous adjustment on ${a.exId} didn't move the needle. Want to try a different rep range or exercise variation?`,
        actionPrompt: `Review ${a.exId} — our last approach didn't work, let's try a different strategy.`,
      });
    }

    if (declining.length && !isCooled("fatigue_dip")) {
      const d = declining[0];
      opportunities.push({
        id: "fatigue_dip",
        priority: 2,
        title: `Recovery check on ${d.name}`,
        message: `${d.name} performance dipped ${Math.abs(d.deltaPct)}% recently. Want to schedule a lighter session or deload?`,
        actionPrompt: `My ${d.name} dipped recently — should we adjust load or recovery?`,
      });
    } else if (plateaus.length && !isCooled("plateau")) {
      const pl = plateaus[0];
      opportunities.push({
        id: "plateau",
        priority: 3,
        title: `Break ${pl.name} plateau`,
        message: `${pl.name} has held steady across ${pl.exposures} sessions. Want a structured plan to break through?`,
        actionPrompt: `Help me break my plateau on ${pl.name}.`,
      });
    } else if (progReady.length && !isCooled("milestone")) {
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
    analyzePerformance,
    adaptWorkoutForConstraints,
    planCardioSession,
    analyzeNutritionAndRecovery,
    evaluateRecommendationOutcomes,
    evaluateProgram,
    planWeeklyRecovery,
    analyzeCardioProgression,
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
    roundToStep,
  };
});
