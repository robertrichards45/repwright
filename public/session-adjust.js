// Repwright session adjustments: readiness check-in (RW-P47), spoken time and equipment
// requests (RW-P48.01, P49.01) and defer-and-return (RW-P49.03). Time trimming and equipment
// swaps reuse the app's existing proposeShort/proposeEquip proposals; nothing here duplicates them.
(function (root) {
  "use strict";

  const WORDS = {zero:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12,
    thirteen:13, fourteen:14, fifteen:15, sixteen:16, seventeen:17, eighteen:18, nineteen:19, twenty:20, thirty:30, forty:40,
    fifty:50, sixty:60, seventy:70, eighty:80, ninety:90};
  // "25", "twenty five", "twenty-five", "forty", "an hour", "half an hour", "an hour and a half".
  function minutesFrom(text) {
    const t = String(text || "").toLowerCase().replace(/-/g, " ");
    if (/\b(?:an|one) hour and a half\b|\b1\.5 hours?\b|\bninety minutes?\b/.test(t)) return 90;
    if (/\bhalf (?:an )?hour\b/.test(t)) return 30;
    if (/\b(?:an|one) hour\b/.test(t)) return 60;
    const hours = /\b(\d+(?:\.\d+)?) hours?\b/.exec(t);
    if (hours) return Math.round(Number(hours[1]) * 60);
    const digits = /\b(\d{1,3}) ?(?:min(?:ute)?s?|m)\b/.exec(t);
    if (digits) return Number(digits[1]);
    const word = /\b((?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?: (?:one|two|three|four|five|six|seven|eight|nine))?|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)) min(?:ute)?s?\b/.exec(t);
    if (word) return word[1].split(" ").reduce((sum, w) => sum + WORDS[w], 0);
    return null;
  }

  const AREAS = ["lower back","upper back","back","neck","shoulder","elbow","wrist","hand","hip","knee","ankle","foot","chest","hamstring","groin","glute","calf","quad","spine","arm","leg"];
  const URGENT = /\bchest (?:pain|pressure|tightness)\b|\bdizz(?:y|iness)\b|\bfaint|\blight ?headed|\bshort(?:ness)? of breath\b|\bcan'?t (?:catch my )?breath|\bnumb(?:ness)?\b|\btingl|\bpins and needles\b|\b(?:lost|losing) (?:feeling|strength|control)\b|\bshooting (?:pain )?down\b|\bradiat|\bblack(?:ed)? out\b/;

  // Free text or dictation -> answers. Unknown fields stay null; nothing is guessed.
  function parseCheckIn(input) {
    const t = String(input || "").toLowerCase().replaceAll("’", "'");
    const out = {sleep:null, energy:null, soreness:null, pain:null, minutes:null, motivation:null, urgent:false};
    if (!t.trim()) return out;
    const sleepHours = /\b(\d+(?:\.\d+)?) hours? (?:of )?sleep\b|\bslept (?:for )?(\d+(?:\.\d+)?) hours?\b/.exec(t);
    if (sleepHours) { const h = Number(sleepHours[1] || sleepHours[2]); out.sleep = h < 6 ? "poor" : h < 7 ? "ok" : "good"; }
    else if (/\b(?:slept|sleep was|sleep) (?:badly|poorly|bad|terrible|awful|horribly|like crap)\b|\b(?:didn'?t|did not|couldn'?t) sleep\b|\bno sleep\b|\bbarely slept\b/.test(t)) out.sleep = "poor";
    else if (/\b(?:slept|sleep was) (?:great|well|good|fine|amazing)\b/.test(t)) out.sleep = "good";
    if (/\b(?:exhausted|drained|wiped|tired|fatigued|low energy|no energy|sluggish|run down|burnt out|burned out)\b/.test(t)) out.energy = "low";
    else if (/\b(?:energi[sz]ed|fresh|feel (?:great|good|strong)|feeling (?:great|good|strong)|lots of energy|ready to go)\b/.test(t)) out.energy = "high";
    if (/\b(?:very|really|super|extremely) sore\b|\bsore (?:everywhere|all over)\b/.test(t)) out.soreness = "high";
    else if (/\bsore\b|\bdoms\b|\bstiff\b/.test(t)) out.soreness = "some";
    else if (/\bnot sore\b|\bno soreness\b/.test(t)) out.soreness = "none";
    if (/\bnot (?:feeling )?(?:motivated|into it)\b|\bdon'?t feel like\b|\bunmotivated\b|\bno motivation\b/.test(t)) out.motivation = "low";
    else if (/\b(?:motivated|pumped|fired up|excited)\b/.test(t)) out.motivation = "high";
    if (/\b(?:pain|hurts?|hurting|painful|tweaked|strained|pulled|injur(?:ed|y)|aches?|aching|flare(?:d)? ?up|pinch(?:ed|ing)?)\b/.test(t) &&
        !/\bno (?:pain|injur)|\bnothing hurts\b|\bpain[- ]free\b/.test(t)) {
      const area = AREAS.find(a => new RegExp(`\\b${a}s?\\b`).test(t)) || "";
      out.pain = {reported:true, area};
    }
    out.urgent = URGENT.test(t);
    const time = /\b(?:only (?:have|got)|i'?ve (?:only )?got|i have|got|leave in|need to leave in|about|just) [^.]*?\b/.test(t) || /\bmin(?:ute)?s?\b|\bhour\b/.test(t);
    if (time) out.minutes = minutesFrom(t);
    return out;
  }

  const openSets = e => e.sets.filter(s => !s.done).length;
  const isPriority = e => e.role === "main";
  function restOf(exercise) { const r = Number(exercise.target?.rest); return Number.isFinite(r) && r >= 0 ? r : 90; }

  // ---- Readiness (RW-P47.02/04) ----
  const URGENT_ADVICE = "Stop training for today. Dizziness, chest pain, trouble breathing, or new numbness, tingling or weakness can be serious. Get medical help now, and call emergency services if it is severe or getting worse.";
  const PAIN_ADVICE = area => `Skip any movement that causes ${area ? area + " " : ""}pain, and don’t push through it. If the pain is new, sharp, spreading or not settling, check with a doctor or physical therapist before training it. Coach can’t clear you to train an injury.`;

  function signalsOf(a) {
    const s = [];
    if (a.sleep === "poor") s.push("you slept poorly");
    if (a.energy === "low") s.push("your energy is low");
    if (a.soreness === "high") s.push("you’re very sore");
    if (a.motivation === "low") s.push("motivation is low");
    if (a.hardLastSession) s.push("your last session was hard");
    return s;
  }

  // Returns a conservative proposal. It never increases load, sets or intensity.
  function proposeReadiness(workout, answers, context = {}) {
    const a = {...answers, hardLastSession:!!context.hardLastSession};
    if (a.urgent) return {level:"urgent", title:"Don’t train today", reasons:[], advice:URGENT_ADVICE, changes:[], startAllowed:false};
    const signals = signalsOf(a);
    const changes = [], reasons = [];
    let level = "keep";
    if (signals.length >= 2 || a.soreness === "high") {
      level = "ease";
      reasons.push(`Because ${signals.join(" and ")}, Coach suggests an easier session today.`);
      for (const e of workout.exercises) {
        if (e.kind !== "strength" || e.skipped) continue;
        if (e.sets.some(s => Number(s.w) > 0)) changes.push({type:"load", uid:e.uid, name:e.name, factor:.9});
        if (!isPriority(e) && openSets(e) > 2) changes.push({type:"sets", uid:e.uid, name:e.name, from:openSets(e), to:openSets(e) - 1});
        changes.push({type:"rest", uid:e.uid, name:e.name, from:restOf(e), to:restOf(e) + 30});
      }
    } else if (signals.length === 1) {
      level = "steady";
      reasons.push(`Because ${signals[0]}, keep your planned weights but take an extra 30 seconds of rest, and end a set early if your form slips.`);
      for (const e of workout.exercises) if (e.kind === "strength" && !e.skipped) changes.push({type:"rest", uid:e.uid, name:e.name, from:restOf(e), to:restOf(e) + 30});
    } else {
      reasons.push("Nothing you reported calls for a change. Train as planned.");
    }
    // Time limits are handed to the app's existing "Short on time" proposal (proposeShort) after this step.
    const shortOn = Number(a.minutes) > 0 ? Number(a.minutes) : null;
    if (shortOn) reasons.push(`You have about ${shortOn} minutes. Coach will show a shorter version for you to confirm.`);
    const advice = a.pain?.reported ? PAIN_ADVICE(a.pain.area) : "";
    if (a.pain?.reported && level === "keep") level = "caution";
    return {level, title:{keep:"Train as planned", steady:"Keep the plan, rest a bit more", ease:"Take it easier today", shorten:"Shorter session", caution:"Train around the pain"}[level],
      reasons, advice, changes, startAllowed:true, minutes:shortOn};
  }

  const clone = w => JSON.parse(JSON.stringify(w));
  const roundLoad = (w, unit) => { const step = unit === "kg" ? 2.5 : 5; return Math.max(0, Math.round(w / step) * step); };

  // Applies changes to a copy. Each changed exercise keeps its planned values under
  // `plannedValues` (the app already uses `planned` for the planned exercise id), and the returned `undo` snapshot restores the original exercises (RW-P47.02, P48.03).
  function applyChanges(workout, changes) {
    const next = clone(workout);
    const byUid = Object.fromEntries(next.exercises.map(e => [e.uid, e]));
    for (const c of changes) {
      const e = byUid[c.uid];
      if (!e) continue;
      e.plannedValues ||= {sets:e.sets.length, rest:restOf(e), loads:e.sets.map(s => s.w)};
      if (c.type === "load") for (const s of e.sets) { if (!s.done && Number(s.w) > 0) s.w = String(roundLoad(Number(s.w) * c.factor, s.u)); }
      else if (c.type === "sets") { let extra = openSets(e) - c.to; for (let i = e.sets.length - 1; i >= 0 && extra > 0; i--) if (!e.sets[i].done) { e.sets.splice(i,1); extra--; } }
      else if (c.type === "rest") e.target = {...e.target, rest:c.to};
    }
    return {workout:next, undo:workout.exercises.map(e => clone(e))};
  }
  // Undo is only offered while no set affected by the change has been recorded.
  function canUndo(workout, undo, changes) {
    const touched = new Set(changes.map(c => c.uid));
    return workout.exercises.every(e => !touched.has(e.uid) || !e.sets.some(s => s.done));
  }
  function undoChanges(workout, undo) {
    const next = clone(workout);
    const saved = Object.fromEntries(undo.map(e => [e.uid, e]));
    next.exercises = next.exercises.map(e => saved[e.uid] && !e.sets.some(s => s.done) ? clone(saved[e.uid]) : e);
    return next;
  }

  // ---- Equipment availability (RW-P49.01/03) ----
  function parseEquipment(input) {
    const t = String(input || "").toLowerCase().replaceAll("’", "'").replace(/^\s*(?:okay|ok|hey) coach[,.:]?\s*/, "").replace(/[.!?]+$/, "").trim();
    const what = "(?:the )?([a-z ]+?)";
    let m;
    if ((m = new RegExp(`^${what} (?:is|'s) (?:taken|busy|occupied|in use|being used)$`).exec(t)) ||
        (m = new RegExp(`^someone(?:'s| is) (?:on|using) ${what}$`).exec(t))) return {type:"equipment_busy", equipment:m[1].trim()};
    if ((m = new RegExp(`^i (?:don'?t|do not) have (?:a |an )?${what}$`).exec(t)) ||
        (m = new RegExp(`^(?:there'?s |there is )?no ${what}(?: here| available)?$`).exec(t))) return {type:"equipment_missing", equipment:m[1].trim()};
    if ((m = new RegExp(`^${what} (?:is|'s) (?:free|open|available)(?: now)?$`).exec(t))) return {type:"equipment_free", equipment:m[1].trim()};
    if (/^(?:skip (?:this |it )?for now|come back to (?:this|it)(?: later)?|do (?:this|it) later|defer (?:this|it))$/.test(t)) return {type:"defer_exercise"};
    if (/^(?:only have|i(?:'ve| have) only got|i(?:'ve| have) got|i need to leave in|i have to leave in|i only have)\b/.test(t) && minutesFrom(t)) return {type:"time_budget", minutes:minutesFrom(t)};
    return null;
  }

  // Moves an exercise behind the remaining work (RW-P49.03). Coach uses the defaults: unstarted
  // exercises only, once each. The manual "Do it later" button allows started ones and repeats.
  function deferExercise(workout, uid, {allowStarted = false, limit = 1} = {}) {
    const next = clone(workout);
    const i = next.exercises.findIndex(e => e.uid === uid);
    const e = next.exercises[i];
    if (!e) return {ok:false, reason:"missing", workout};
    if (!allowStarted && e.sets.some(s => s.done)) return {ok:false, reason:"started", workout};
    if ((e.deferCount || 0) >= limit) return {ok:false, reason:"limit", workout};
    next.exercises.splice(i, 1);
    e.deferCount = (e.deferCount || 0) + 1;
    next.exercises.push(e);
    return {ok:true, workout:next};
  }

  // RW-P47.05: did easing off on a low-readiness day help? Compares low-readiness days where the suggested
  // changes were used with days the plan was kept. Completion is measured from logged sets; effort counts only
  // what the user reported (check-in answers, RPE typed in). Nothing here changes a plan.
  function adjustmentOutcomes(sessions, minSample = 3) {
    const done = (Array.isArray(sessions) ? sessions : []).filter(x => x && Number.isFinite(x.start) && Number.isFinite(x.end) && x.end > x.start && !x.completionOnly && Array.isArray(x.exercises)).sort((a,b) => a.start - b.start);
    const completion = x => {
      let planned = 0, finished = 0;
      for (const e of x.exercises) for (const z of Array.isArray(e?.sets) ? e.sets : []) {
        if (!z || typeof z !== "object" || typeof z.done !== "boolean" || z.t === "w") continue;
        planned++; if (z.done === true && !e.skipped) finished++;
      }
      return planned ? finished / planned : null;
    };
    const reported = x => {
      const entries = x.exercises.filter(e => e && typeof e === "object");
      const sets = e => Array.isArray(e.sets) ? e.sets.filter(z => z && typeof z === "object") : [];
      const efforts = entries.flatMap(e => [e.feedback?.effort, ...sets(e).map(z => z.feedback?.effort)]).filter(v => ["easy","right","hard","pain"].includes(v));
      const rpe = entries.flatMap(e => sets(e).map(z => z.rpe)).filter(v => typeof v === "number" || typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v.trim())).map(Number).filter(n => Number.isFinite(n) && n > 0 && n <= 10);
      if (!efforts.length && !rpe.length) return null;
      return {hard:efforts.some(v => v === "hard" || v === "pain") || rpe.some(n => n >= 9.5), pain:efforts.includes("pain")};
    };
    const groups = {eased:[], kept:[]};
    done.forEach((x, i) => {
      const r = x.readiness;
      if (!r || !["steady","ease","caution","shorten","light","reduce"].includes(r.level) || typeof r.applied !== "boolean") return;
      const next = done[i + 1];
      groups[r.applied ? "eased" : "kept"].push({completion:completion(x), effort:reported(x), next:next ? completion(next) : null});
    });
    const summary = list => {
      const avg = vals => { const v = vals.filter(n => n != null); return v.length ? v.reduce((a,b) => a + b, 0) / v.length : null; };
      const efforts = list.map(o => o.effort).filter(Boolean);
      return {count:list.length, completion:avg(list.map(o => o.completion)), nextCompletion:avg(list.map(o => o.next)),
        reportedEffort:efforts.length, reportedHard:efforts.filter(e => e.hard).length, reportedPain:efforts.filter(e => e.pain).length,
        enough:list.length >= minSample};
    };
    const eased = summary(groups.eased), kept = summary(groups.kept);
    return {eased, kept, comparable:eased.enough && kept.enough,
      sources:{completion:"measured from logged sets", effort:"only what you reported; nothing estimated"}};
  }

  const api = Object.freeze({adjustmentOutcomes, minutesFrom, parseCheckIn, parseEquipment, proposeReadiness, applyChanges, canUndo, undoChanges, deferExercise, URGENT_ADVICE});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWAdjust = api;
})(typeof window !== "undefined" ? window : globalThis);
