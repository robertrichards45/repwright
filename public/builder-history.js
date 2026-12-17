/* Builder history: what the person's own logged workouts say, for a new plan. Read-only and on this device.
   A returning client isn't treated like someone who has never trained: exercises they've done repeatedly without
   pain are favored, a long gap since the last workout starts the plan gently, and the plan explains both.
   Each workout already shows the last logged sets for an exercise (prevSetsFor in app.js); nothing here sets weights. */
(function (root) {
  const DAY = 864e5;
  const doneSets = e => (e?.sets || []).filter(z => z && z.done === true && z.t !== "w");
  const painful = e => (e?.sets || []).some(z => z?.feedback?.effort === "pain");

  function summarize(sessions, {now = Date.now(), lookup = () => null} = {}) {
    const logged = (Array.isArray(sessions) ? sessions : [])
      .filter(s => s && Number.isFinite(s.start) && s.start <= now && (s.exercises || []).some(e => doneSets(e).length))
      .sort((a, b) => a.start - b.start);
    const out = {workouts:logged.length, recentWorkouts:0, perWeek:0, daysSinceLast:null, returning:false, familiar:[], avoidFamiliar:[]};
    if (!logged.length) return out;
    const recent = logged.filter(s => now - s.start <= 56 * DAY);
    out.recentWorkouts = recent.length;
    out.perWeek = Math.round(recent.length / 8 * 10) / 10;
    out.daysSinceLast = Math.floor((now - logged[logged.length - 1].start) / DAY);
    // A gap of four weeks or more after at least four logged workouts is a break, not a first program.
    out.returning = out.daysSinceLast >= 28 && logged.length >= 4;
    const window = logged.filter(s => now - s.start <= 84 * DAY), seen = new Map(), hurt = new Set();
    for (const s of window) for (const e of s.exercises || []) {
      if (!e?.exId || !doneSets(e).length) continue;
      if (painful(e)) hurt.add(e.exId);
      const row = seen.get(e.exId) || {id:e.exId, sessions:0, last:0};
      row.sessions += 1; row.last = Math.max(row.last, s.start); seen.set(e.exId, row);
    }
    const ranked = [...seen.values()].filter(r => r.sessions >= 2).sort((a, b) => b.sessions - a.sessions || b.last - a.last);
    out.familiar = ranked.filter(r => !hurt.has(r.id)).map(r => r.id).slice(0, 40);
    out.avoidFamiliar = [...hurt];
    out.names = out.familiar.slice(0, 8).map(id => lookup(id)?.n).filter(Boolean);
    return out;
  }

  // Plain lines for the plan's "how your answers were used" list. Only what the logs show.
  // gentleStart: the on-device builder applied the gentler start; Coach (AI) was only told about the gap.
  function explain(summary, {gentleStart = true, daysPerWeek = 0} = {}) {
    if (!summary?.workouts) return [];
    const lines = [];
    // A plan far busier than the log shows is easy to fall behind on; say so, and leave the choice to the person.
    const usual = Math.max(1, Math.round(summary.perWeek));
    if (summary.recentWorkouts >= 4 && !summary.returning && daysPerWeek >= usual + 2)
      lines.push(`This plan has ${daysPerWeek} workouts a week; your log shows about ${summary.perWeek}. If that's a big jump, ${usual + 1} days a week is easier to keep up with, and you can add days later.`);
    if (summary.recentWorkouts) lines.push(`Your log shows ${summary.recentWorkouts} workout${summary.recentWorkouts === 1 ? "" : "s"} in the last 8 weeks (about ${summary.perWeek} a week).`);
    if (summary.returning) lines.push(gentleStart
      ? `Your last logged workout was ${summary.daysSinceLast} days ago, so the plan starts with fewer sets and lighter progression for the first weeks.`
      : `Coach was told your last logged workout was ${summary.daysSinceLast} days ago.`);
    if (summary.names?.length) lines.push(`Exercises you've done regularly are favored where they fit: ${summary.names.slice(0, 5).join(", ")}.`);
    lines.push("Your last logged sets for each exercise show in the workout, ready to copy as a starting point.");
    return lines;
  }

  // The most recent logged working set for each exercise (heaviest set of its latest workout), for "Last time" lines.
  function lastByExercise(sessions) {
    const out = new Map();
    const logged = (Array.isArray(sessions) ? sessions : []).filter(s => s && Number.isFinite(s.start)).sort((a, b) => b.start - a.start);
    for (const s of logged) for (const e of s.exercises || []) {
      if (!e?.exId || out.has(e.exId)) continue;
      const sets = doneSets(e).filter(z => Number(z.r) > 0);
      if (!sets.length) continue;
      const top = sets.reduce((a, b) => (Number(b.w) || 0) > (Number(a.w) || 0) ? b : a);
      out.set(e.exId, {w:Number(top.w) || 0, u:top.u || "", r:Number(top.r), start:s.start});
    }
    return out;
  }
  function lastText(row) {
    if (!row) return "";
    return `Last time: ${row.w ? `${row.w} ${row.u} × ` : ""}${row.r} rep${row.r === 1 ? "" : "s"}`;
  }

  const api = {summarize, explain, lastByExercise, lastText};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RWBuilderHistory = api;
})(typeof window !== "undefined" ? window : globalThis);
