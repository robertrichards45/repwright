(function (root) {
  "use strict";

  function todayKey(now = Date.now()) {
    return new Date(now).toISOString().slice(0, 10);
  }

  function sumNutritionDay(items = []) {
    let cal = 0, protein = 0, carbs = 0, fat = 0, calKnown = false;
    for (const f of Array.isArray(items) ? items : []) {
      if (!f || typeof f !== "object") continue;
      if (Number.isFinite(Number(f.cal))) { cal += Number(f.cal); calKnown = true; }
      if (Number.isFinite(Number(f.protein))) protein += Number(f.protein);
      if (Number.isFinite(Number(f.carbs))) carbs += Number(f.carbs);
      if (Number.isFinite(Number(f.fat))) fat += Number(f.fat);
    }
    return {
      calories: calKnown ? Math.round(cal) : null,
      protein: Math.round(protein),
      carbs: Math.round(carbs),
      fat: Math.round(fat),
      entryCount: Array.isArray(items) ? items.length : 0,
    };
  }

  function buildUnifiedHealthSnapshot({
    sessions = [],
    foodByDay = {},
    day = null,
    targets = null,
    hydrationOz = null,
    checkIn = null,
    profile = null,
    now = Date.now(),
  } = {}) {
    const dayKey = day || todayKey(now);
    const items = Array.isArray(foodByDay?.[dayKey]) ? foodByDay[dayKey] : [];
    const nutrition = sumNutritionDay(items);
    const targetCal = Number(targets?.cal ?? targets?.calories) > 0 ? Math.round(Number(targets.cal ?? targets.calories)) : null;
    const targetProtein = Number.isFinite(Number(targets?.protein)) && Number(targets.protein) > 0 ? Math.round(Number(targets.protein)) : null;
    const proteinRemaining = targetProtein !== null ? Math.max(0, targetProtein - nutrition.protein) : null;

    const loadLib = typeof require === "function" && typeof root.RWTrainingLoad === "undefined"
      ? require("./training-load")
      : root.RWTrainingLoad;
    const load = loadLib?.trainingLoad ? loadLib.trainingLoad(sessions, { now }) : { status: "ok", acute: 0 };

    const readinessLib = typeof require === "function" && typeof root.RWReadiness === "undefined"
      ? (() => { try { return require("./readiness-engine"); } catch { return null; } })()
      : root.RWReadiness;
    const readiness = readinessLib?.assessReadiness
      ? readinessLib.assessReadiness({ sessions, checkIn, now })
      : { score: null, band: "unmeasured", recommendation: { action: "normal", summary: "" } };

    const guidance = [];
    if (load.acute >= 12 && proteinRemaining !== null && proteinRemaining >= 25) {
      guidance.push(`Training volume is elevated (${load.acute} sets/7d) and ${proteinRemaining} g protein remains toward today's target.`);
    }
    if (readiness.band === "low" && targetCal !== null && nutrition.calories !== null && nutrition.calories < targetCal * 0.7) {
      guidance.push("Readiness is low and calorie intake is well below target — prioritize recovery nutrition.");
    }
    if (hydrationOz !== null && Number.isFinite(Number(hydrationOz)) && Number(hydrationOz) < 40) {
      guidance.push(`Hydration is ${Math.round(Number(hydrationOz))} oz so far today.`);
    }
    if (!guidance.length) {
      // With nothing logged today there is nothing to compare, so it says how to get a reading instead of "aligned".
      guidance.push(items.length
        ? "Training load, nutrition, and recovery signals are aligned."
        : "Log what you eat today to see how it lines up with your training and recovery.");
    }

    return {
      day: dayKey,
      goals: Array.isArray(profile?.goals) ? profile.goals : [],
      training: { acuteSets7d: load.acute, loadStatus: load.status },
      readiness: { score: readiness.score, band: readiness.band, action: readiness.recommendation?.action || "normal" },
      nutrition: {
        ...nutrition,
        targetCalories: targetCal,
        targetProtein,
        proteinRemaining,
        hydrationOz: hydrationOz != null && hydrationOz !== "" && Number.isFinite(Number(hydrationOz)) ? Math.round(Number(hydrationOz)) : null,
        provenance: "user_logged",
      },
      guidance,
    };
  }

  function coachSummaryLine(snapshot) {
    if (!snapshot) return "";
    const parts = [
      `7d sets: ${snapshot.training?.acuteSets7d ?? 0} (${snapshot.training?.loadStatus || "ok"})`,
      snapshot.readiness?.score != null ? `Readiness: ${snapshot.readiness.score}/100 (${snapshot.readiness.band})` : "Readiness: unmeasured",
      snapshot.nutrition?.calories != null ? `Today nutrition: ${snapshot.nutrition.calories} kcal, ${snapshot.nutrition.protein}g P` : "Today nutrition: not logged",
      ...(snapshot.nutrition?.hydrationOz != null ? [`Hydration: ${snapshot.nutrition.hydrationOz} oz`] : []),
    ];
    return `Unified health (${snapshot.day}): ${parts.join(" · ")}.`;
  }

  const api = { buildUnifiedHealthSnapshot, coachSummaryLine, sumNutritionDay };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RWUnifiedHealth = api;
})(typeof window !== "undefined" ? window : globalThis);
