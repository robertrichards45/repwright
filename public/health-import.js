// Workouts recorded by other apps, read from Apple Health, turned into BeyondRep history entries so the Coach,
// event prep, progress and weekly counts see all training. Pure functions; the app supplies the workouts the
// iPhone read and the sessions already saved. Imported entries are cardio-style records (time, distance, heart
// rate, energy): other apps rarely share sets and reps, and BeyondRep never invents them.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RWHealthImport = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // HKWorkoutActivityType → BeyondRep exercise. Ids match the exercise library where one exists.
  const TYPES = {
    37: ["Run", "outdoor-run", "treadmill-run", "Treadmill run"],
    52: ["Walk", "brisk-walk-outdoors", "incline-treadmill-walk", "Treadmill walk"],
    13: ["Ride", "outdoor-cycling", "spin-bike-steady", "Indoor ride"],
    46: ["Swim", "swimming"],
    35: ["Row", "rowing-machine-steady"],
    16: ["Elliptical", "elliptical-steady"],
    44: ["Stair climber", "stair-climber"],
    24: ["Hike", "hiking"],
    63: ["HIIT", "hiit-session"],
    73: ["Mixed cardio", "mixed-cardio"],
    50: ["Strength training", "strength-session-other-app"],
    20: ["Functional strength", "strength-session-other-app"],
    59: ["Core training", "core-session-other-app"],
    11: ["Cross training", "cross-training"],
    57: ["Yoga", "yoga"],
    66: ["Pilates", "pilates"],
    14: ["Dance", "dance"], 15: ["Dance workout", "dance"],
    8: ["Boxing", "boxing"], 65: ["Kickboxing", "kickboxing"],
    9: ["Climbing", "climbing"], 21: ["Golf", "golf"], 39: ["Skating", "skating"],
    41: ["Soccer", "soccer"], 6: ["Basketball", "basketball"], 48: ["Tennis", "tennis"],
  };
  const STRENGTH = new Set([50, 20, 59]);
  function typeInfo(type, indoor) {
    const t = TYPES[type];
    if (!t) return {label:"Workout", exId:"workout-other-app", strength:false};
    const [label, exId, indoorId, indoorLabel] = t;
    return indoor && indoorId ? {label:indoorLabel, exId:indoorId, strength:false} : {label, exId, strength:STRENGTH.has(type)};
  }
  const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
  const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi ? v : null;
  function validWorkout(w) {
    return w && typeof w.uuid === "string" && /^[A-Za-z0-9-]{8,64}$/.test(w.uuid) && Number.isFinite(w.start) && Number.isFinite(w.end)
      && w.end > w.start && w.end - w.start <= 24 * 36e5;
  }
  const idFor = uuid => "hk-" + uuid;

  // One BeyondRep session for one Health workout. Distance is shown in the person's units.
  function toSession(w, opts) {
    const units = opts && opts.units === "kg" ? "km" : "mi";
    const t = typeInfo(Number(w.type), w.indoor === true);
    const app = clean(w.app, 40) || "another app";
    const seconds = num(w.seconds, 1, 86400) || Math.round((w.end - w.start) / 1000);
    const km = num(w.km, 0.01, 1000);
    const dist = km == null ? "" : String(Math.round((units === "km" ? km : km / 1.609344) * 100) / 100);
    const hr = num(w.hr, 30, 230), kcal = num(w.kcal, 1, 20000);
    const set = {id:"hk1", t:"n", min:String(Math.max(1, Math.round(seconds / 60))), dist, ...(hr ? {hr:String(Math.round(hr))} : {}),
      done:true, at:w.end};
    return {
      id:idFor(w.uuid), name:`${t.label} · ${app}`, start:w.start, end:w.end,
      exercises:[{uid:"hk", exId:t.exId, name:t.label, kind:"cardio", ...(dist ? {distanceUnit:units} : {}), sets:[set]}],
      volumeLb:0, setCount:1, prs:[], source:"health",
      imported:{from:"Apple Health", app, uuid:w.uuid, type:Number(w.type) || 0, ...(kcal ? {kcal:Math.round(kcal)} : {}),
        ...(t.strength ? {note:"Strength workout from another app: time and heart rate only, no sets or reps"} : {})},
    };
  }

  // A Health workout recorded alongside a BeyondRep workout (e.g. Apple Workout running during a BeyondRep
  // session) is the same training: skip it when half or more of either one overlaps the other.
  function overlapsOwn(w, sessions) {
    for (const s of sessions || []) {
      if (!s || s.source === "health" || s.dateOnly === true || !Number.isFinite(s.start)) continue;
      const end = Number.isFinite(s.end) && s.end > s.start ? s.end : s.start + 60 * 6e4;
      const shared = Math.min(end, w.end) - Math.max(s.start, w.start);
      if (shared > 0 && (shared >= 0.5 * (w.end - w.start) || shared >= 0.5 * (end - s.start))) return true;
    }
    return false;
  }

  // Decide what to add. seen: Health ids already imported or deliberately deleted on this phone.
  function plan(workouts, sessions, seen, opts) {
    const have = new Set((sessions || []).map(s => s && s.id));
    const skip = new Set(seen || []);
    const add = [], out = {add, duplicate:0, overlap:0, deleted:0, invalid:0};
    for (const w of workouts || []) {
      if (!validWorkout(w)) { out.invalid++; continue; }
      if (have.has(idFor(w.uuid))) { out.duplicate++; continue; }
      if (skip.has(w.uuid)) { out.deleted++; continue; }
      if (overlapsOwn(w, sessions)) { out.overlap++; continue; }
      const s = toSession(w, opts); add.push(s); have.add(s.id);
    }
    return out;
  }

  // Window to read: the last 90 days the first time, then from shortly before the last read (Health can sync
  // a watch workout late) up to now.
  function window(state, now) {
    const first = !state || !Number.isFinite(state.to);
    return {from:first ? now - 90 * 864e5 : Math.max(now - 90 * 864e5, state.to - 3 * 864e5), to:now, first};
  }
  return {typeInfo, toSession, overlapsOwn, plan, window, idFor};
});
