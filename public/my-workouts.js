// My workouts: workouts the person builds themselves and starts whenever they like, the way Strong's templates work.
// Stored on this device as kv "myWorkouts" = {v:1, list:[workout]} and included in backups.
// A workout: {id, name, note, exercises:[{exId, rest, note, rows:[{t:"n"|"w", w:"", r:""}]}], created, updated, lastUsed}
// rows are the planned sets in order: t "w" is a warm-up set, w the weight with its unit u ("lb"/"kg"), r the reps
// (minutes for cardio).
// Pure functions only; app.js turns a workout into a running session with its own exercise builder.
(function (root) {
  "use strict";
  const MAX_WORKOUTS = 100, MAX_EXERCISES = 40, MAX_ROWS = 20, NAME_MAX = 60, NOTE_MAX = 300;
  const text = (v, max) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
  const num = (v, max) => {
    const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
    if (!s) return "";
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 && n <= max ? String(Math.round(n * 100) / 100) : "";
  };
  const time = v => Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0;
  // u is the unit the weight was entered in ("lb" or "kg"), so a later switch in Settings converts it instead of
  // relabelling it (Codex P1 on #1301). Older rows without u are in the units of the time; the app treats them as now.
  function cleanRow(row) {
    const w = num(row?.w, 2000), u = row?.u === "kg" || row?.u === "lb" ? row.u : "";
    return {t: row?.t === "w" ? "w" : "n", w, r: num(row?.r, 1000), ...(w && u ? {u} : {})};
  }
  function cleanExercise(e, known) {
    const exId = typeof e?.exId === "string" ? e.exId : "";
    if (!exId || (known && !known(exId))) return null;
    const rows = (Array.isArray(e.rows) ? e.rows : []).slice(0, MAX_ROWS).map(cleanRow);
    const rest = Number(e.rest);
    return {exId, rest: Number.isFinite(rest) && rest >= 0 && rest <= 1800 ? Math.round(rest) : 90,
      note: text(e.note, NOTE_MAX), rows: rows.length ? rows : [cleanRow({})]};
  }
  function cleanWorkout(w, known) {
    const id = typeof w?.id === "string" && /^[A-Za-z0-9_-]{4,40}$/.test(w.id) ? w.id : "";
    const name = text(w?.name, NAME_MAX);
    if (!id || !name) return null;
    const exercises = (Array.isArray(w.exercises) ? w.exercises : []).slice(0, MAX_EXERCISES).map(e => cleanExercise(e, known)).filter(Boolean);
    return {id, name, note: text(w.note, NOTE_MAX), exercises, created: time(w.created), updated: time(w.updated), lastUsed: time(w.lastUsed)};
  }
  // known(exId) -> bool drops exercises the library no longer has. Duplicate ids keep the first.
  function cleanList(value, known) {
    const list = Array.isArray(value?.list) ? value.list : [];
    const seen = new Set(), out = [];
    for (const w of list) {
      const c = cleanWorkout(w, known);
      if (!c || seen.has(c.id) || out.length >= MAX_WORKOUTS) continue;
      seen.add(c.id); out.push(c);
    }
    return {v: 1, list: out};
  }
  const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
  // An id no workout in the list uses: "w" + the time in base 36 (at least 8 characters) + a counter if needed.
  function newId(list, now) {
    const base = "w" + Math.max(0, Math.floor(now)).toString(36).padStart(8, "0");
    let id = base, k = 1;
    while (list.some(w => w.id === id)) id = base + (k++).toString(36);
    return id;
  }
  // Save a new or edited workout. Returns {value, ok, id?, reason?}; value is unchanged when ok is false.
  function save(value, workout, {now = Date.now(), known} = {}) {
    const cur = cleanList(value, known);
    const name = text(workout?.name, NAME_MAX);
    if (!name) return {value: cur, ok: false, reason: "name"};
    const exercises = (Array.isArray(workout.exercises) ? workout.exercises : []).map(e => cleanExercise(e, known)).filter(Boolean);
    if (!exercises.length) return {value: cur, ok: false, reason: "empty"};
    if (exercises.length > MAX_EXERCISES) return {value: cur, ok: false, reason: "long"};
    const i = cur.list.findIndex(w => w.id === workout.id);
    if (cur.list.some((w, j) => j !== i && sameName(w.name, name))) return {value: cur, ok: false, reason: "duplicate"};
    if (i < 0 && cur.list.length >= MAX_WORKOUTS) return {value: cur, ok: false, reason: "full"};
    const prev = i >= 0 ? cur.list[i] : null;
    const id = prev ? prev.id : (typeof workout.id === "string" && /^[A-Za-z0-9_-]{4,40}$/.test(workout.id) && !cur.list.some(w => w.id === workout.id) ? workout.id : newId(cur.list, now));
    const next = {id, name, note: text(workout.note, NOTE_MAX), exercises: exercises.slice(0, MAX_EXERCISES),
      created: prev?.created || now, updated: now, lastUsed: prev?.lastUsed || 0};
    const list = cur.list.slice();
    if (i >= 0) list[i] = next; else list.unshift(next);
    return {value: {v: 1, list}, ok: true, id};
  }
  function remove(value, id) {
    const cur = cleanList(value);
    const list = cur.list.filter(w => w.id !== id);
    return {value: {v: 1, list}, ok: list.length !== cur.list.length};
  }
  // A copy named "<name> (copy)", "<name> (copy 2)", ... placed right after the original.
  function duplicate(value, id, {now = Date.now()} = {}) {
    const cur = cleanList(value), i = cur.list.findIndex(w => w.id === id);
    if (i < 0) return {value: cur, ok: false, reason: "missing"};
    if (cur.list.length >= MAX_WORKOUTS) return {value: cur, ok: false, reason: "full"};
    const base = cur.list[i].name.replace(/ \(copy(?: \d+)?\)$/, "");
    let name = "", k = 1;
    do { name = text(`${base} (copy${k > 1 ? " " + k : ""})`, NAME_MAX); k++; } while (cur.list.some(w => sameName(w.name, name)) && k < 200);
    const copy = {...JSON.parse(JSON.stringify(cur.list[i])), id: newId(cur.list, now), name, created: now, updated: now, lastUsed: 0};
    const list = cur.list.slice(); list.splice(i + 1, 0, copy);
    return {value: {v: 1, list}, ok: true, id: copy.id};
  }
  function markUsed(value, id, now = Date.now()) {
    const cur = cleanList(value);
    return {v: 1, list: cur.list.map(w => w.id === id ? {...w, lastUsed: now} : w)};
  }
  // Recently used first, then recently made; never-used workouts keep the order they were made in.
  function ordered(value) {
    return cleanList(value).list.slice().sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0) || (b.created || 0) - (a.created || 0));
  }
  // Turn a finished session into a workout: each exercise's logged sets become its rows (weight and reps as done).
  // Skipped exercises and sets with nothing logged are left out; cardio keeps one row per logged set without load.
  function fromSession(session, {name} = {}) {
    const exercises = [];
    for (const e of Array.isArray(session?.exercises) ? session.exercises : []) {
      if (!e || e.skipped || typeof e.exId !== "string") continue;
      const done = (Array.isArray(e.sets) ? e.sets : []).filter(s => s && (s.done || s.w || s.r) && s.t !== "d");
      if (!done.length) continue;
      const cardio = e.kind === "cardio";
      exercises.push({exId: e.exId, rest: Number.isFinite(Number(e.target?.rest)) ? Number(e.target.rest) : 90, note: "",
        rows: done.slice(0, MAX_ROWS).map(s => cardio ? {t: "n", w: "", r: num(s.min, 1000)} : cleanRow(s))});
    }
    return {name: text(name || session?.name || "Workout", NAME_MAX), note: "", exercises};
  }
  function summary(w) {
    const sets = w.exercises.reduce((n, e) => n + e.rows.filter(r => r.t !== "w").length, 0);
    return `${w.exercises.length} ${w.exercises.length === 1 ? "exercise" : "exercises"} · ${sets} ${sets === 1 ? "set" : "sets"}`;
  }
  const api = Object.freeze({cleanList, cleanWorkout, save, remove, duplicate, markUsed, ordered, fromSession, summary,
    MAX_WORKOUTS, MAX_EXERCISES, MAX_ROWS, NAME_MAX});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWMyWorkouts = api;
})(typeof window !== "undefined" ? window : globalThis);
