(function (root) {
  "use strict";

  const DISCLAIMER = "Informational training readiness estimate — not a medical diagnosis. Never overrides clinician restrictions.";

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function muscleGroupRecovery(sessions, exLookup, { now = Date.now() } = {}) {
    const hoursMap = {};
    const setsMap = {};
    for (const s of Array.isArray(sessions) ? sessions : []) {
      if (!s || s.completionOnly || !Number.isFinite(s.start) || s.start > now) continue;
      const ageHrs = (now - s.start) / 3600000;
      if (ageHrs < 0 || ageHrs > 96) continue;
      for (const e of s.exercises || []) {
        if (!e || e.kind !== "strength" || e.skipped) continue;
        const doneSets = (e.sets || []).filter(z => z && z.done === true && z.t !== "w").length;
        if (!doneSets) continue;
        const ex = typeof exLookup === "function" ? exLookup(e.exId) : null;
        const rawMuscle = ex?.muscle || ex?.m || e.muscle || e.m || "General";
        const fmtMuscle = m => {
          const s = String(m || "General").trim();
          return s ? (s[0] === s[0].toLowerCase() ? s[0].toUpperCase() + s.slice(1) : s) : "General";
        };
        const muscles = Array.isArray(ex?.primaryMuscles) && ex.primaryMuscles.length
          ? ex.primaryMuscles
          : [fmtMuscle(rawMuscle)];
        for (const m of muscles) {
          const key = String(m || "General");
          setsMap[key] = (setsMap[key] || 0) + doneSets;
          if (hoursMap[key] === undefined || ageHrs < hoursMap[key]) hoursMap[key] = ageHrs;
        }
      }
    }
    return Object.keys(setsMap).map(muscle => {
      const hrs = hoursMap[muscle];
      const sets = setsMap[muscle];
      const status = hrs < 24 && sets >= 6 ? "fatigued" : hrs < 48 && sets >= 4 ? "recovering" : "ready";
      return { muscle, recentSets96h: sets, hoursSinceLast: Math.round(hrs), status };
    }).sort((a, b) => a.hoursSinceLast - b.hoursSinceLast);
  }

  function assessReadiness({
    sessions = [],
    checkIn = null,
    wearable = null,
    baseline = null,
    exLookup = null,
    now = Date.now(),
  } = {}) {
    const loadLib = typeof require === "function" && typeof root.RWTrainingLoad === "undefined"
      ? require("./training-load")
      : root.RWTrainingLoad;
    const load = loadLib?.trainingLoad ? loadLib.trainingLoad(sessions, { now }) : { status: "ok", acute: 0, usual: null, pain: 0, reasons: [] };

    const qualScale = (v, map) => {
      if (v != null && v !== "" && Number.isFinite(Number(v))) return Number(v);
      const k = typeof v === "string" ? v.trim().toLowerCase() : "";
      return Object.hasOwn(map, k) ? map[k] : NaN;
    };
    const normFatigue = checkIn ? (Number.isFinite(Number(checkIn.fatigue)) && checkIn.fatigue !== "" && checkIn.fatigue != null
      ? Number(checkIn.fatigue)
      : qualScale(checkIn.energy, { low: 4, ok: 2, normal: 2, moderate: 2, high: 1 })) : NaN;
    const normSoreness = checkIn ? qualScale(checkIn.soreness, { none: 1, low: 1, some: 3, moderate: 3, high: 5, severe: 5 }) : NaN;
    const normStress = checkIn ? qualScale(checkIn.stress, { low: 1, none: 1, normal: 2, moderate: 3, high: 4, severe: 5 }) : NaN;
    const normSleep = checkIn ? (checkIn.sleepHours != null && checkIn.sleepHours !== "" && Number.isFinite(Number(checkIn.sleepHours))
      ? Number(checkIn.sleepHours)
      : qualScale(checkIn.sleep, { poor: 5, bad: 5, ok: 6.5, fair: 6.5, good: 8, great: 8 })) : NaN;
    const normPain = Boolean(checkIn && (checkIn.pain === true || checkIn.pain?.reported === true));

    const hasCheckIn = !!(checkIn && (
      Number.isFinite(normFatigue) ||
      Number.isFinite(normSoreness) ||
      Number.isFinite(normStress) ||
      Number.isFinite(normSleep) ||
      normPain
    ));
    const hasWearable = !!(wearable && (
      Number.isFinite(Number(wearable.sleepHours)) ||
      Number.isFinite(Number(wearable.hrvMs)) ||
      Number.isFinite(Number(wearable.restingHrBpm))
    ));
    const hasTraining = load.acute > 0 || load.recentSessions > 0;

    if (!hasCheckIn && !hasWearable && !hasTraining) {
      return {
        score: null,
        band: "unmeasured",
        confidence: "low",
        provenance: { wearable: false, checkIn: false, trainingLoad: false },
        load,
        muscleRecovery: [],
        recommendation: {
          action: "normal",
          volumeMultiplier: 1,
          summary: "Complete a quick check-in or log workouts to establish your readiness baseline.",
          reasons: [],
        },
        disclaimer: DISCLAIMER,
      };
    }

    let score = 80;
    const reasons = [...(load.reasons || [])];

    if (load.status === "recover") score -= 24;
    else if (load.status === "watch") score -= 10;

    if (hasCheckIn) {
      const fatigue = clamp(Number.isFinite(normFatigue) ? normFatigue : 2, 1, 5);
      const soreness = clamp(Number.isFinite(normSoreness) ? normSoreness : 2, 1, 5);
      const stress = clamp(Number.isFinite(normStress) ? normStress : 2, 1, 5);
      score -= (fatigue - 2) * 6;
      score -= (soreness - 2) * 5;
      score -= (stress - 2) * 4;
      if (Number.isFinite(normSleep)) {
        const sh = normSleep;
        if (sh < 6) { score -= 14; reasons.push(`Short self-reported sleep (${sh} h).`); }
        else if (sh >= 7.5) { score += 5; }
      }
      if (normPain) {
        score -= 25;
        reasons.push("Pain reported in check-in: prioritize rest or pain-free movements.");
      }
    }

    if (hasWearable) {
      if (Number.isFinite(Number(wearable.sleepHours))) {
        const sh = Number(wearable.sleepHours);
        if (sh < 6) { score -= 12; reasons.push(`Wearable sleep duration was ${sh} h.`); }
        else if (sh >= 7.5) score += 4;
      }
      if (Number.isFinite(Number(wearable.hrvMs)) && Number.isFinite(Number(baseline?.hrvMs)) && baseline.hrvMs > 0) {
        const ratio = wearable.hrvMs / baseline.hrvMs;
        if (ratio < 0.85) { score -= 12; reasons.push(`HRV (${wearable.hrvMs} ms) is below your ${baseline.hrvMs} ms baseline.`); }
        else if (ratio >= 1.05) score += 4;
      }
      if (Number.isFinite(Number(wearable.restingHrBpm)) && Number.isFinite(Number(baseline?.restingHrBpm)) && baseline.restingHrBpm > 0) {
        const diff = wearable.restingHrBpm - baseline.restingHrBpm;
        if (diff >= 5) { score -= 10; reasons.push(`Resting HR (+${diff} bpm above baseline) suggests elevated fatigue.`); }
      }
    }

    score = clamp(Math.round(score), 10, 100);
    const band = score >= 75 ? "high" : score >= 45 ? "moderate" : "low";
    const signals = [hasWearable, hasCheckIn, hasTraining].filter(Boolean).length;
    const confidence = signals === 3 ? "high" : signals === 2 ? "medium" : "low";

    let recommendation;
    if (normPain || load.pain >= 3 || score < 35) {
      recommendation = {
        action: "recovery_day",
        volumeMultiplier: 0,
        summary: "Take an active recovery day or mobility session; avoid loading painful movements.",
        reasons,
      };
    } else if (load.status === "recover" || score < 55) {
      recommendation = {
        action: "deload",
        volumeMultiplier: 0.65,
        summary: "Reduce working sets by ~35% today and keep 2–3 reps in reserve.",
        reasons,
      };
    } else if (score < 75 || load.status === "watch") {
      recommendation = {
        action: "reduce_volume",
        volumeMultiplier: 0.85,
        summary: "Train normally with slightly trimmed accessory volume (~15% less) if energy feels flat.",
        reasons,
      };
    } else {
      recommendation = {
        action: "normal",
        volumeMultiplier: 1,
        summary: "Readiness is solid for your planned session.",
        reasons,
      };
    }

    return {
      score,
      band,
      confidence,
      provenance: { wearable: hasWearable, checkIn: hasCheckIn, trainingLoad: hasTraining },
      load,
      muscleRecovery: muscleGroupRecovery(sessions, exLookup, { now }),
      recommendation,
      disclaimer: DISCLAIMER,
    };
  }

  const api = { assessReadiness, muscleGroupRecovery, DISCLAIMER };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RWReadiness = api;
})(typeof window !== "undefined" ? window : globalThis);
