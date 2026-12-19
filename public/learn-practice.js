/* BeyondRep hands-free practice workout (onboarding directive §2).
 *
 * A pretend workout that lives only in memory. Every spoken or typed line goes through the same parsers the real
 * Guided Coach uses (RWGuided.parse, then RWCoachIntent.classify with a workout context), so what works here works
 * in a real workout, and what the app would hand to the AI Coach is said honestly instead of faked.
 *
 * Isolation: this file never touches the app database, browser storage, the active workout, records, progression or
 * nutrition. It returns a new state object; the Learning Center keeps only which practice goals were completed.
 * test/learn-practice.test.cjs checks both the behaviour and that no storage API is referenced here. */
(function (root) {
  "use strict";
  const MISSIONS = [
    {id:"log_set", label:"Log a set", example:"“I did eight at one thirty-five”, then “confirm”"},
    {id:"correct_set", label:"Correct a set you logged", example:"“actually that was seven”"},
    {id:"rest_start", label:"Start a rest timer", example:"“rest two minutes”"},
    {id:"rest_adjust", label:"Add time or skip rest", example:"“add thirty seconds” or “skip rest”"},
    {id:"change_weight", label:"Change the weight", example:"“make it 145” or “this is too heavy”"},
    {id:"change_sets", label:"Change sets or reps", example:"“make it ten reps” or “add a set”"},
    {id:"change_exercise", label:"Skip, add or replace an exercise", example:"“skip curls”, “add face pulls” or “I don't have dumbbells”"},
    {id:"feedback", label:"Say how a set felt", example:"“that felt too easy”"},
    {id:"keep_change", label:"Make a change permanent", example:"“make that permanent”, then “confirm”"},
    {id:"pause_resume", label:"Pause and resume", example:"“hold on”, then “I'm back”"},
    {id:"warmup", label:"Start or skip the warm-up", example:"“start warm-up for five minutes” or “skip the warm-up”"},
    {id:"finish", label:"Finish the workout", example:"“I'm done for today”, then “confirm”"},
  ];
  const clone = v => JSON.parse(JSON.stringify(v));
  const sets = (n, r, w) => Array.from({length:n}, () => ({r, w, done:false}));
  function create({units = "lb"} = {}) {
    const kg = units === "kg";
    return {units:kg ? "kg" : "lb", step:kg ? 2.5 : 5, cur:0, rest:null, onBreak:false, warmup:"pending", pending:null,
      lastChange:null, finished:false, missions:{}, log:[],
      exercises:[
        {name:"Barbell bench press", short:"bench", rest:90, sets:sets(3, 8, kg ? 60 : 135)},
        {name:"Seated cable row", short:"rows", rest:75, sets:sets(3, 10, kg ? 45 : 100)},
        {name:"Dumbbell curl", short:"curls", rest:60, each:true, sets:sets(2, 12, kg ? 12.5 : 25)},
      ]};
  }
  const live = s => s.exercises.filter(e => !e.skipped);
  function nextOpen(s) {
    for (let i = s.cur; i < s.exercises.length; i++) {
      const e = s.exercises[i];
      if (e.skipped) continue;
      const si = e.sets.findIndex(z => !z.done);
      if (si >= 0) return {e, ei:i, si};
    }
    for (let i = 0; i < s.cur; i++) {
      const e = s.exercises[i], si = e.skipped ? -1 : e.sets.findIndex(z => !z.done);
      if (si >= 0) return {e, ei:i, si};
    }
    return null;
  }
  const load = (s, w, e) => `${w} ${s.units}${e?.each ? " each" : ""}`;
  const restLeft = (s, now) => !s.rest ? 0 : s.rest.paused != null ? s.rest.paused : Math.max(0, Math.round((s.rest.end - now) / 1000));
  const mmss = sec => sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : `${sec} seconds`;
  function context(s, now) {
    const n = nextOpen(s);
    return {active:!s.finished, resting:restLeft(s, now) > 0 && s.rest?.paused == null, restPaused:s.rest?.paused != null, onBreak:s.onBreak,
      units:s.units, current:n?.e.name || null, focus:n?.e.name || null, exercises:live(s).map(e => e.name)};
  }
  const findEx = (s, name) => s.exercises.find(e => e.name === name) || null;
  const SAFETY = /\b(?:hurt|hurts|pain|painful|injur|dizzy|faint|chest (?:pain|tight)|numb|tingl|cannot breathe|can'?t breathe)\b/i;

  // One turn. deps = {guided:RWGuided, intent:RWCoachIntent}; returns {state, reply, heard, mission, kind}.
  function handle(state, text, deps, now = Date.now()) {
    const s = clone(state), raw = String(text || "").trim();
    const out = (reply, extra = {}) => {
      if (extra.mission) s.missions[extra.mission] = true;
      s.log.push({said:raw, reply});
      if (s.log.length > 40) s.log.splice(0, s.log.length - 40);
      return {state:s, reply, kind:"ok", ...extra};
    };
    if (!raw) return {state:s, reply:"", kind:"empty"};
    if (s.finished) return out("This practice workout is finished. Start a new one to try again.", {kind:"done"});
    if (SAFETY.test(raw)) {
      s.pending = null;
      return out("Let's stop that exercise. In a real workout Coach pauses here, never logs pain as a set, and suggests you check with a professional if it doesn't settle. (Practice only — nothing was recorded.)", {kind:"safety", heard:"pain or safety words"});
    }
    let g = null, i = null;
    try { g = deps.guided?.parse?.(raw) || null; } catch {}
    try { i = deps.intent?.classify?.(raw, context(s, now)) || null; } catch {}
    const n = nextOpen(s);

    // Confirm or cancel whatever is waiting.
    if (s.pending && (g?.type === "confirm" || /^(?:yes|yeah|yep|log it|do it|sounds good|ok(?:ay)?)\b/i.test(raw))) {
      const p = s.pending; s.pending = null;
      if (p.type === "set") {
        const e = s.exercises[p.ei], z = e.sets[p.si];
        Object.assign(z, {done:true, r:p.r, w:p.w});
        s.cur = p.ei; s.rest = {end:now + e.rest * 1000, total:e.rest, paused:null};
        const after = nextOpen(s);
        return out(`Logged: ${e.name}, set ${p.si + 1}, ${p.r} reps at ${load(s, p.w, e)}. Rest ${mmss(e.rest)} started.${after ? ` Next: ${after.e.name} set ${after.si + 1}.` : " That's every set."}`, {mission:"log_set", heard:"confirm"});
      }
      if (p.type === "permanent") return out(`Saved for future workouts: ${p.what}. In a real plan you'd see this in a review card first, with Undo.`, {mission:"keep_change", heard:"confirm"});
      if (p.type === "finish") { s.finished = true; s.rest = null; return out(`Workout finished: ${s.exercises.reduce((a, e) => a + e.sets.filter(z => z.done).length, 0)} sets logged. A real workout would now save to History. This practice one disappears.`, {mission:"finish", heard:"confirm"}); }
    }
    if (s.pending && g?.type === "cancel") { s.pending = null; return out("Canceled. Nothing changed.", {heard:"cancel"}); }
    if (!s.pending && g?.type === "confirm") return out("There's nothing waiting to confirm. Tell me a set first, like “eight at one thirty-five”.", {heard:"confirm"});

    // Log a set.
    const setCmd = g?.type === "set" ? {r:g.reps, w:g.load} : i?.intent === "log_set" ? {r:i.reps ?? Number((i.canonical || "").match(/log (\d+) reps/)?.[1]), w:i.weight ?? Number((i.canonical || "").match(/at ([\d.]+)/)?.[1])} : null;
    if (setCmd && Number(setCmd.r) > 0) {
      if (!n) return out("Every set is already logged. Say “I'm done for today” to finish.", {heard:"a set"});
      const w = Number(setCmd.w) > 0 ? Number(setCmd.w) : n.e.sets[n.si].w;
      s.pending = {type:"set", ei:n.ei, si:n.si, r:Number(setCmd.r), w};
      return out(`I heard ${setCmd.r} reps at ${load(s, w, n.e)} for ${n.e.name}, set ${n.si + 1}. Say “confirm” to log it, or “cancel”.`, {heard:`set: ${setCmd.r} reps at ${w} ${s.units}`, kind:"review"});
    }
    // Correct the last logged set.
    if (i?.intent === "correct_last" || i?.intent === "correct_reps" || g?.type === "undo_last_set") {
      const done = [];
      s.exercises.forEach((e, ei) => e.sets.forEach((z, si) => { if (z.done) done.push({e, z, ei, si}); }));
      const last = done.filter(x => x.ei === s.cur).pop() || done.pop();
      if (!last) return out("No set is logged yet, so there's nothing to correct. Log one first.", {heard:"a correction"});
      if (g?.type === "undo_last_set") { last.z.done = false; s.rest = null; return out(`Removed ${last.e.name} set ${last.si + 1}. Log it again when you're ready.`, {mission:"correct_set", heard:"undo last set"}); }
      if (Number(i.reps) > 0) last.z.r = Number(i.reps);
      if (Number(i.weight) > 0) last.z.w = Number(i.weight);
      return out(`Fixed: ${last.e.name} set ${last.si + 1} is now ${last.z.r} reps at ${load(s, last.z.w, last.e)}.`, {mission:"correct_set", heard:"correct the last set"});
    }
    // Rest timer.
    const restStart = g?.type === "start_rest_timer" ? g.seconds : i?.intent === "rest_start" ? i.seconds : null;
    if (Number(restStart) > 0) { s.rest = {end:now + restStart * 1000, total:restStart, paused:null}; return out(`Rest timer: ${mmss(restStart)}.`, {mission:"rest_start", heard:`rest ${restStart} s`}); }
    const restMore = g?.type === "extend_rest_timer" ? g.seconds : i?.intent === "rest_more" ? i.seconds : null;
    if (Number(restMore) > 0) {
      const left = restLeft(s, now) + restMore;
      s.rest = {end:now + left * 1000, total:(s.rest?.total || 0) + restMore, paused:null};
      return out(`Added ${restMore} seconds. ${mmss(left)} left.`, {mission:"rest_adjust", heard:`add ${restMore} s`});
    }
    if (g?.type === "skip_rest_timer" || i?.intent === "rest_skip") {
      const had = restLeft(s, now) > 0; s.rest = null;
      return out(had ? `Rest skipped.${n ? ` Up next: ${n.e.name} set ${n.si + 1}.` : ""}` : "No rest timer is running, but that's how you'd skip one.", {mission:"rest_adjust", heard:"skip rest"});
    }
    if (i?.intent === "rest_left" || g?.type === "get_rest_timer") { const left = restLeft(s, now); return out(left ? `${mmss(left)} of rest left.` : "No rest timer is running.", {heard:"rest left?"}); }
    // Breaks.
    if (i?.intent === "break_start" || g?.type === "pause_coach") {
      s.onBreak = true; if (s.rest && s.rest.paused == null) s.rest.paused = restLeft(s, now);
      return out(`Paused.${s.rest ? " Your rest timer is on hold." : ""} Say “I'm back” when you're ready.`, {heard:"pause", kind:"paused"});
    }
    if ((i?.intent === "break_end" || g?.type === "resume_coach") && (s.onBreak || s.rest?.paused != null)) {
      const wasBreak = s.onBreak; s.onBreak = false;
      if (s.rest?.paused != null) s.rest = {end:now + s.rest.paused * 1000, total:s.rest.total, paused:null};
      return out(`Welcome back.${n ? ` Next: ${n.e.name} set ${n.si + 1}.` : ""}`, wasBreak ? {mission:"pause_resume", heard:"resume"} : {heard:"resume"});
    }
    // Weight changes for the remaining sets of the current exercise.
    if (n && g?.type !== "effort" && (i?.intent === "weight_set" || i?.intent === "weight_up" || i?.intent === "weight_named" || i?.intent === "weight_step" || i?.intent === "weight_feel" || g?.type === "update_set_load")) {
      const open = n.e.sets.filter(z => !z.done), w0 = open[0].w;
      let w = i?.weight ?? (g?.type === "update_set_load" ? Number(g.value ?? g.load) : null);
      if (!(w > 0) && Number(i?.delta)) w = w0 + Number(i.delta);
      if (!(w > 0) && i?.intent === "weight_feel") w = w0 + (i.heavier ? s.step : -s.step);
      if (!(w > 0)) return out("Tell me the new weight, like “make it 145”.", {heard:"a weight change"});
      open.forEach(z => { z.w = w; });
      s.lastChange = {what:`${n.e.name} at ${load(s, w, n.e)}`};
      return out(`${n.e.name}: the remaining sets are now ${load(s, w, n.e)} for today.`, {mission:"change_weight", heard:`weight ${w}`});
    }
    // Sets and reps.
    if (n && (g?.type === "update_set" || g?.type === "add_set" || i?.intent === "prescribe")) {
      const e = n.e, words = `${i?.canonical || ""} ${raw}`.toLowerCase();
      if (g?.type === "add_set") { e.sets.push({...e.sets[e.sets.length - 1], done:false}); s.lastChange = {what:`${e.name} at ${e.sets.length} sets`}; return out(`Added a set: ${e.name} now has ${e.sets.length}.`, {mission:"change_sets", heard:"add a set"}); }
      const setN = Number(words.match(/\b(\d+) sets?\b/)?.[1]), reps = Number(words.match(/\b(\d+) reps?\b/)?.[1] || (g?.type === "update_set" ? g.value : NaN));
      if (setN > 0 && setN <= 10) {
        const done = e.sets.filter(z => z.done).length, target = Math.max(setN, done);
        while (e.sets.length < target) e.sets.push({...e.sets[e.sets.length - 1], done:false});
        while (e.sets.length > target && !e.sets[e.sets.length - 1].done) e.sets.pop();
        s.lastChange = {what:`${e.name} at ${e.sets.length} sets`};
        return out(`${e.name} is now ${e.sets.length} sets today.${done >= setN ? " (Sets you've logged stay.)" : ""}`, {mission:"change_sets", heard:`${setN} sets`});
      }
      if (reps > 0 && reps <= 50) { e.sets.filter(z => !z.done).forEach(z => { z.r = reps; }); s.lastChange = {what:`${e.name} for ${reps} reps`}; return out(`${e.name}: the remaining sets are now ${reps} reps today.`, {mission:"change_sets", heard:`${reps} reps`}); }
    }
    // Exercise changes.
    if (i?.intent === "skip_exercise" || g?.type === "skip_exercise") {
      const e = findEx(s, i?.exercise) || n?.e;
      if (!e) return out("There's no exercise left to skip.", {heard:"skip an exercise"});
      e.skipped = true; s.lastChange = null;
      const after = nextOpen(s);
      return out(`Skipped ${e.name} for today.${after ? ` Next: ${after.e.name}.` : ""}`, {mission:"change_exercise", heard:`skip ${e.name}`});
    }
    if (i?.intent === "add_exercise" && i.name) {
      const name = i.name.replace(/\b\w/g, c => c.toUpperCase());
      s.exercises.push({name, short:i.name, rest:60, sets:sets(3, 12, s.units === "kg" ? 10 : 20)});
      s.lastChange = {what:`${name} added to this day`};
      return out(`Added ${name}: 3 sets of 12 at the end. A real workout picks the exact exercise from the library and asks if the name is unclear.`, {mission:"change_exercise", heard:`add ${i.name}`});
    }
    if (g?.type === "equipment_busy" || g?.type === "equipment_missing" || i?.intent === "no_gear") {
      const gear = g?.equipment || i?.gear || "that equipment";
      s.lastChange = null;
      return out(`Got it: no ${gear}. In a real workout Coach offers swaps that fit what's free and shows them for review before changing anything.`, {mission:"change_exercise", heard:`${gear} unavailable`});
    }
    if (i?.intent === "finish_exercise" || g?.type === "next") {
      if (g?.type === "next") return out(n ? `Next: ${n.e.name}, set ${n.si + 1} of ${n.e.sets.length}, ${n.e.sets[n.si].r} reps at ${load(s, n.e.sets[n.si].w, n.e)}.` : "Every set is logged.", {heard:"what's next"});
      const e = findEx(s, i.exercise) || n?.e;
      if (e) { const k = s.exercises.indexOf(e); e.sets = e.sets.filter(z => z.done).length ? e.sets.filter(z => z.done) : e.sets; if (!e.sets.some(z => z.done)) e.skipped = true; s.cur = Math.min(k + 1, s.exercises.length - 1); }
      const after = nextOpen(s);
      return out(`Moving on${after ? ` to ${after.e.name}` : ""}.`, {mission:"change_exercise", heard:"next exercise"});
    }
    if (i?.intent === "next_info") return out(n ? `Next: ${n.e.name}, set ${n.si + 1} of ${n.e.sets.length}, ${n.e.sets[n.si].r} reps at ${load(s, n.e.sets[n.si].w, n.e)}.` : "Every set is logged.", {heard:"what's next"});
    // Feedback on how it felt.
    if (g?.type === "effort" || (i?.intent === "weight_feel" && !n)) {
      const easy = g?.easy === true, e = s.exercises[s.cur], open = e?.sets.filter(z => !z.done) || [];
      if (open.length) { const w = open[0].w + (easy ? s.step : -s.step); open.forEach(z => { z.w = w; }); s.lastChange = {what:`${e.name} at ${load(s, w, e)}`}; }
      return out(easy ? `Noted: too easy. ${open.length ? `I'd go up to ${load(s, open[0].w, e)} for the sets you haven't done.` : "Next time starts a little heavier."}`
        : `Noted: too hard. ${open.length ? `Let's drop to ${load(s, open[0].w, e)} for the rest.` : "Next time starts a little lighter."}`, {mission:"feedback", heard:easy ? "too easy" : "too hard"});
    }
    // Keep a change.
    if (i?.intent === "make_permanent") {
      if (!s.lastChange) return out("Make a change first (like “make it 145”), then say “make that permanent”.", {heard:"make permanent"});
      s.pending = {type:"permanent", what:s.lastChange.what};
      return out(`Make this permanent for future workouts: ${s.lastChange.what}? Say “confirm” or “cancel”.`, {heard:"make permanent", kind:"review"});
    }
    if (i?.intent === "keep_today") return out("Kept for today only. Your plan stays the same.", {mission:"keep_change", heard:"today only"});
    // Warm-up and cool-down.
    if (g?.type === "workout_phase" || g?.type === "workout_phase_finished" || i?.intent === "phase") {
      const phase = g?.phase === "cooldown" ? "cool-down" : "warm-up";
      if (g?.type === "workout_phase_finished") return out(`${phase[0].toUpperCase() + phase.slice(1)} done. Let's lift.`, {mission:"warmup", heard:`${phase} done`});
      if (g?.mode === "skipped" || /\bskip\b/i.test(raw)) { s.warmup = "skipped"; return out(`${phase[0].toUpperCase() + phase.slice(1)} skipped.`, {mission:"warmup", heard:`skip ${phase}`}); }
      const min = Number(g?.minutes) || 5; s.warmup = "running";
      return out(`${phase[0].toUpperCase() + phase.slice(1)} started: ${min} minutes. Say “I'm done with the ${phase}” to move on early.`, {mission:"warmup", heard:`start ${phase}`});
    }
    // Finish.
    if (g?.type === "finish_workout" || i?.intent === "finish_workout") {
      s.pending = {type:"finish"};
      const left = s.exercises.reduce((a, e) => a + (e.skipped ? 0 : e.sets.filter(z => !z.done).length), 0);
      return out(`Finish the workout${left ? ` with ${left} set${left === 1 ? "" : "s"} not logged` : ""}? Say “confirm” or “cancel”.`, {heard:"finish workout", kind:"review"});
    }
    if (g?.type === "cancel") return out("Nothing to cancel right now.", {heard:"cancel"});
    // Not understood on the phone: be honest about what a real workout does with it.
    const swap = /\b(?:swap|replace|switch|instead|substitute)\b/i.test(raw);
    const hint = MISSIONS.find(m => !s.missions[m.id]);
    return out(swap
      ? "In a real workout, a swap by name goes to the AI Coach (it needs a connection) and appears for review before anything changes. Without AI, use Swap exercise on the card, or say “skip curls” or “the cable tower is taken”."
      : `In a real workout, Coach would pass that to the AI Coach, which needs a connection.${hint ? ` To practice on this phone, try ${hint.example}.` : ""}`, {kind:"ai", heard:"a question for AI Coach"});
  }
  const progress = s => ({done:MISSIONS.filter(m => s.missions[m.id]).length, total:MISSIONS.length});
  const api = {MISSIONS, create, handle, nextOpen, restLeft, progress, context};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWLearnPractice = api;
})(typeof window !== "undefined" ? window : globalThis);
