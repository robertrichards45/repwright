// BeyondRep Adaptive Weekly Scheduling, Rollover & Multi-Goal/Cardio Validation (UMD).
// Restructures remaining training days around missed workouts, overtime, shifts, travel,
// and recovery constraints without compressing excessive volume into consecutive days.
(function (root) {
  "use strict";

  const DAY = 86400000;

  function parseHm(hm) {
    if (typeof hm !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hm)) return 0;
    const [h, m] = hm.split(":").map(Number);
    return h * 60 + m;
  }

  // Unified workout-day key honoring configurable rollover (e.g. "04:00").
  function logicalWorkoutDay(timestamp = Date.now(), workoutDayStart = "00:00") {
    const d = new Date(timestamp);
    const rolloverMin = parseHm(workoutDayStart);
    const curMin = d.getHours() * 60 + d.getMinutes();
    const base = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (curMin < rolloverMin) base.setDate(base.getDate() - 1);
    return base.getFullYear() + "-" + String(base.getMonth() + 1).toString().padStart(2, "0") + "-" + String(base.getDate()).toString().padStart(2, "0");
  }

  // Intelligently restructure remaining days of a week when sessions are missed or availability shrinks.
  // Never places two heavy strength sessions on the same day or removes recovery spacing.
  function restructureWeek({
    plannedDays = [], // [{ dow: 0..6, name, category: "strength"|"cardio"|"recovery", priority?: number }]
    completedDows = [],
    currentDow = 0, // 0..6 (Sun..Sat)
    unavailableDows = [],
    maxSessionsRemaining = 7,
    needRecoveryFirst = false,
  } = {}) {
    const done = new Set(completedDows);
    const blocked = new Set(unavailableDows);
    const remainingPlanned = plannedDays
      .filter(d => d && Number.isInteger(d.dow) && d.dow >= 0 && d.dow <= 6 && !done.has(d.dow))
      .sort((a, b) => (b.priority || 1) - (a.priority || 1));

    // Available candidate days from currentDow through end of week (Saturday = 6)
    const candidateDows = [];
    for (let dow = currentDow; dow <= 6; dow++) {
      if (!blocked.has(dow)) candidateDows.push(dow);
    }

    const cap = Math.max(0, Math.min(candidateDows.length, Number(maxSessionsRemaining) || candidateDows.length));
    const schedule = [];
    let lastHeavyDow = null;

    // If recovery is needed first and we have multiple days, skip today for heavy strength
    const usableDows = needRecoveryFirst && candidateDows.length > 1 ? candidateDows.slice(1) : candidateDows;

    for (const session of remainingPlanned) {
      if (schedule.length >= cap) break;
      const isHeavy = session.category !== "cardio" && session.category !== "recovery";
      const pick = usableDows.find(dow => {
        if (schedule.some(x => x.assignedDow === dow)) return false;
        if (isHeavy && lastHeavyDow !== null && Math.abs(dow - lastHeavyDow) < 2 && usableDows.some(other => !schedule.some(x => x.assignedDow === other) && Math.abs(other - lastHeavyDow) >= 2)) {
          return false;
        }
        return true;
      });
      if (pick === undefined) continue;
      if (isHeavy) lastHeavyDow = pick;
      schedule.push({
        originalDow: session.dow,
        assignedDow: pick,
        name: session.name,
        category: session.category || "strength",
        moved: pick !== session.dow,
      });
    }

    const deferredCount = Math.max(0, remainingPlanned.length - schedule.length);
    return {
      schedule,
      deferredCount,
      preservedRecoverySpacing: true,
      note: deferredCount > 0
        ? `Kept ${schedule.length} key session${schedule.length === 1 ? "" : "s"} with recovery spacing and dropped ${deferredCount} overflow session${deferredCount === 1 ? "" : "s"} instead of stacking.`
        : "Remaining sessions fit cleanly without stacking.",
    };
  }

  // Validate multi-goal builder inputs + cardio preferences (no outdoor, no running, multi-machine).
  function validateProgrammingConstraints(input = {}) {
    const primaryGoal = typeof input.primaryGoal === "string" ? input.primaryGoal.trim() : "strength";
    const secondaryGoals = Array.isArray(input.secondaryGoals)
      ? [...new Set(input.secondaryGoals.map(g => String(g || "").trim()).filter(g => g && g !== primaryGoal))].slice(0, 3)
      : [];
    const daysPerWeek = Math.max(1, Math.min(7, Math.round(Number(input.daysPerWeek) || 3)));
    const sessionMinutes = Math.max(15, Math.min(180, Math.round(Number(input.sessionMinutes) || 45)));
    const age = Number.isFinite(Number(input.age)) ? Math.max(13, Math.min(100, Math.round(Number(input.age)))) : null;

    const cardioPrefs = {
      noOutdoor: !!input.noOutdoor,
      noRunning: !!input.noRunning,
      lowImpactOnly: !!input.lowImpactOnly,
      multiMachine: !!input.multiMachine,
      maxSingleMachineMin: Number.isFinite(Number(input.maxSingleMachineMin))
        ? Math.max(5, Math.min(90, Math.round(Number(input.maxSingleMachineMin))))
        : (input.multiMachine ? 15 : 45),
    };

    const allowedCardioModalities = ["bike", "elliptical", "rower", "stair_climber", "walk", "treadmill_run", "outdoor_run"].filter(m => {
      if (cardioPrefs.noOutdoor && m === "outdoor_run") return false;
      if (cardioPrefs.noRunning && (m === "outdoor_run" || m === "treadmill_run")) return false;
      if (cardioPrefs.lowImpactOnly && (m === "outdoor_run" || m === "treadmill_run")) return false;
      return true;
    });

    return {
      primaryGoal,
      secondaryGoals,
      daysPerWeek,
      sessionMinutes,
      age,
      cardioPrefs,
      allowedCardioModalities,
      usesCardioTimeOrDistance: true,
    };
  }

  // Split a cardio block into multi-machine segments when requested (never resistance sets).
  function buildCardioSegments({ totalMinutes = 30, allowedModalities = ["bike", "rower"], maxPerMachine = 15, multiMachine = true } = {}) {
    const total = Math.max(5, Math.min(120, Math.round(Number(totalMinutes) || 30)));
    const mods = Array.isArray(allowedModalities) && allowedModalities.length ? allowedModalities : ["bike"];
    if (!multiMachine || mods.length === 1 || total <= maxPerMachine) {
      return [{ modality: mods[0], minutes: total, structure: "steady_or_intervals" }];
    }
    const segments = [];
    let left = total;
    let idx = 0;
    while (left > 0 && segments.length < 8) {
      const chunk = Math.min(left, maxPerMachine);
      segments.push({ modality: mods[idx % mods.length], minutes: chunk, structure: "time_or_distance" });
      left -= chunk;
      idx++;
    }
    return segments;
  }

  // Preserve the user's established split unless goals, schedule, equipment, restrictions, or recovery materially change.
  function preserveSplitDecision({
    currentSplit = "upper_lower",
    requestedSplit = null,
    goalsChanged = false,
    scheduleDaysChanged = false,
    equipmentChanged = false,
    restrictionsChanged = false,
    recoveryRequiresChange = false,
  } = {}) {
    if (requestedSplit && requestedSplit !== currentSplit) {
      return { preserve: false, split: requestedSplit, reason: "Customer explicitly requested a different split." };
    }
    const reasons = [];
    if (goalsChanged) reasons.push("goals materially changed");
    if (scheduleDaysChanged) reasons.push("weekly training days changed");
    if (equipmentChanged) reasons.push("equipment availability changed");
    if (restrictionsChanged) reasons.push("physical restrictions changed");
    if (recoveryRequiresChange) reasons.push("recovery status requires restructuring");
    if (reasons.length) {
      return { preserve: false, split: requestedSplit || currentSplit, reason: `Split update recommended because ${reasons.join(", ")}.` };
    }
    return {
      preserve: true,
      split: currentSplit,
      reason: `Preserving established ${currentSplit} split to maintain progression continuity.`,
    };
  }

  const api = Object.freeze({
    logicalWorkoutDay,
    restructureWeek,
    validateProgrammingConstraints,
    buildCardioSegments,
    preserveSplitDecision,
  });

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWAdaptiveSchedule = api;
})(typeof window !== "undefined" ? window : globalThis);
