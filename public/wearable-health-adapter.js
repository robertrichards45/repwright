// BeyondRep Wearable Integration & Workout Session Recovery Adapter (UMD).
// Normalizes authorized wearable metrics (Apple Watch / Apple Health and extensible
// future providers) with explicit provenance ("measured" | "estimated" | "user_reported")
// and provides deterministic workout checkpoint/recovery & Watch key reconciliation.
(function (root) {
  "use strict";

  const PROVENANCE = Object.freeze({
    MEASURED: "measured",
    ESTIMATED: "estimated",
    USER_REPORTED: "user_reported",
  });

  const providers = new Map();

  function registerWearableProvider(id, adapter) {
    if (typeof id !== "string" || !id.trim() || !adapter || typeof adapter !== "object") return false;
    providers.set(id.trim().toLowerCase(), adapter);
    return true;
  }

  function listWearableProviders() {
    return [...providers.keys()];
  }

  function boundedNum(val, min, max) {
    const n = Number(val);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  }

  function normalizeMetric(kind, value, { provenance = PROVENANCE.USER_REPORTED, source = "manual", at = Date.now() } = {}) {
    const prov = Object.values(PROVENANCE).includes(provenance) ? provenance : PROVENANCE.USER_REPORTED;
    const bounds = {
      heartRate: [30, 230],
      restingHeartRate: [28, 140],
      hrvMs: [5, 300],
      steps: [0, 200000],
      sleepHours: [0, 24],
      activeKcal: [0, 15000],
      bodyWeightLb: [40, 800],
    }[kind];
    if (!bounds) return null;
    const n = boundedNum(value, bounds[0], bounds[1]);
    if (n === null) return null;
    return {
      kind,
      value: Math.round(n * 100) / 100,
      provenance: prov,
      source: String(source || "manual").slice(0, 40),
      at: Number.isFinite(at) ? at : Date.now(),
      medicalDiagnosis: false,
    };
  }

  function summarizeWearableHealth({ heartRate, restingHeartRate, hrvMs, steps, sleepHours, activeKcal, source = "apple_health", provenance = PROVENANCE.MEASURED, at = Date.now() } = {}) {
    const metrics = {};
    const pairs = [
      ["heartRate", heartRate],
      ["restingHeartRate", restingHeartRate],
      ["hrvMs", hrvMs],
      ["steps", steps],
      ["sleepHours", sleepHours],
      ["activeKcal", activeKcal],
    ];
    for (const [k, v] of pairs) {
      if (v === undefined || v === null) continue;
      const m = normalizeMetric(k, v, { provenance, source, at });
      if (m) metrics[k] = m;
    }
    return {
      available: Object.keys(metrics).length > 0,
      metrics,
      hasWearableData: Object.values(metrics).some(m => m.provenance === PROVENANCE.MEASURED),
    };
  }

  // Reconcile an Apple Watch set-tap key ("uid:setId[:fingerprint]") against the active workout.
  function reconcileWatchSetKey(activeWorkout, watchKey) {
    if (!activeWorkout || !Array.isArray(activeWorkout.exercises) || typeof watchKey !== "string") {
      return { ok: false, reason: "no_active_workout" };
    }
    const parts = watchKey.split(":");
    if (parts.length < 2) return { ok: false, reason: "invalid_key" };
    const [euid, sid] = parts;
    const ei = activeWorkout.exercises.findIndex(e => e && e.uid === euid);
    if (ei < 0) return { ok: false, reason: "exercise_missing" };
    const ex = activeWorkout.exercises[ei];
    const si = (ex.sets || []).findIndex(z => z && z.id === sid);
    if (si < 0) return { ok: false, reason: "set_missing" };
    const set = ex.sets[si];
    if (set.done === true) return { ok: false, reason: "already_logged", ei, si };
    return { ok: true, ei, si, exercise: ex, set };
  }

  // Create a serializable workout checkpoint for crash/reload/update recovery.
  function checkpointWorkoutSnapshot(workout, { restEnd = 0, now = Date.now() } = {}) {
    if (!workout || typeof workout.id !== "string" || !Array.isArray(workout.exercises)) return null;
    const completedSets = workout.exercises.reduce(
      (acc, e) => acc + (e?.sets || []).filter(z => z && z.done === true && z.t !== "w").length,
      0
    );
    return {
      version: 1,
      id: workout.id,
      name: String(workout.name || "Workout").slice(0, 80),
      start: Number(workout.start) || now,
      restEnd: Number.isFinite(restEnd) && restEnd > now ? restEnd : 0,
      completedSets,
      savedAt: now,
      workout: JSON.parse(JSON.stringify(workout)),
    };
  }

  // Restore a checkpoint ONLY if it was not already finished/committed to History.
  function restoreWorkoutSnapshot(checkpoint, existingSessionIds = []) {
    if (!checkpoint || !checkpoint.workout || typeof checkpoint.id !== "string") {
      return { ok: false, reason: "invalid_checkpoint" };
    }
    const doneSet = existingSessionIds instanceof Set ? existingSessionIds : new Set(existingSessionIds || []);
    if (doneSet.has(checkpoint.id)) {
      return { ok: false, reason: "already_completed" };
    }
    return {
      ok: true,
      workout: checkpoint.workout,
      restEnd: Number(checkpoint.restEnd) || 0,
      completedSets: checkpoint.completedSets || 0,
    };
  }

  const api = Object.freeze({
    PROVENANCE,
    registerWearableProvider,
    listWearableProviders,
    normalizeMetric,
    summarizeWearableHealth,
    reconcileWatchSetKey,
    checkpointWorkoutSnapshot,
    restoreWorkoutSnapshot,
  });

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWWearable = api;
})(typeof window !== "undefined" ? window : globalThis);
