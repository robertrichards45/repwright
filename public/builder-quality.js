/* BeyondRep Workout Builder — deterministic plan review, internal quality scoring, explanations and
   multi-machine cardio. Pure functions: no storage, no network, no AI. Used by the builder (premium.js) before a
   draft can be saved, and unit-tested in test/builder-quality.test.cjs.

   - review(): critical failures block activation; warnings are shown in plain language. Safety and restriction
     checks always win: a high score never overrides a critical failure.
   - score(): internal weighted comparison of candidate drafts (never shown to clients as a validated number).
   - explainItem()/explainPlan(): short reasons in everyday language, shown behind an expandable control.
   - splitCardio(): spreads one steady cardio block across several machines when the client caps time per machine. */
(function (root) {
  "use strict";
  const PUSH = ["hpush", "vpush", "ipush", "fly"], PULL = ["hpull", "vpull"], LOWER = ["squat", "legpress", "lunge", "hinge", "hamcurl", "glute", "legext", "calf"];
  const COMPOUND = ["squat", "legpress", "lunge", "hinge", "hpush", "vpush", "ipush", "hpull", "vpull", "olympic", "carry"];
  const RESISTANCE_GOALS = ["strength", "muscle", "bodybuilding", "powerlifting"];
  const CARDIO_GOALS = ["conditioning", "fatloss", "endurance"];
  // Weekly hard-set ceilings per primary muscle before we flag it for review (informational, not a medical limit).
  const WEEKLY_SET_FLAG = {new: 14, returning: 14, novice: 16, intermediate: 20, advanced: 26, competitive: 30, professional: 30};

  const minutesOf = reps => { const m = /^(\d+(?:\.\d+)?)\s*min/.exec(String(reps || "")); return m ? Number(m[1]) : 0; };
  const secondsOf = reps => { const m = /^(\d+)\s*s\b/.exec(String(reps || "")); return m ? Number(m[1]) : 0; };
  const isInterval = item => item.kind === "cardio" && secondsOf(item.reps) > 0;
  const isSteady = item => item.kind === "cardio" && minutesOf(item.reps) > 0;
  const list = values => values.length <= 2 ? values.join(" and ") : `${values.slice(0, -1).join(", ")} and ${values.at(-1)}`;

  /* Weekly totals for one block (one week of its days). */
  function weekTotals(block, lookup) {
    const sets = {push: 0, pull: 0, lower: 0, strength: 0, cardioMin: 0, intervalSessions: 0};
    const muscles = new Map(), byDay = [];
    for (const day of block.days || []) {
      const dayMuscles = new Map();
      for (const item of day.items || []) {
        const x = lookup(item.exId) || {};
        if (item.kind === "strength") {
          const n = Number(item.sets) || 0;
          sets.strength += n;
          if (PUSH.includes(x.p)) sets.push += n;
          if (PULL.includes(x.p)) sets.pull += n;
          if (LOWER.includes(x.p)) sets.lower += n;
          if (x.m) { muscles.set(x.m, (muscles.get(x.m) || 0) + n); dayMuscles.set(x.m, (dayMuscles.get(x.m) || 0) + n); }
        } else if (isSteady(item)) sets.cardioMin += minutesOf(item.reps) * (Number(item.sets) || 1);
        else if (isInterval(item)) sets.intervalSessions++;
      }
      byDay.push({dow: day.dow, muscles: dayMuscles});
    }
    return {sets, muscles, byDay};
  }

  /* Programming checks shared by the builder, AI drafts and Coach changes: what makes a plan well designed rather
     than merely valid. programIssues(blocks, cfg, ctx) → [{key, level:"hard"|"advisory", text}]. "hard" items are
     defects the device builder always corrects before showing a plan; in other plans (AI drafts, manual plans,
     Coach edits) they are shown as review notes instead of blocking, because the person chose or approved them.
     Movement families: flat and incline presses are both chest pressing; split squats and lunges are both lunges. */
  const FAMILY = p => ({hpush: "chestpress", ipush: "chestpress"}[p] || p);
  const FAMILY_NAME = {chestpress: "chest presses", hpush: "flat chest presses", ipush: "incline presses", lunge: "lunges or split squats", hamcurl: "leg curls", squat: "squats", hinge: "hip hinges",
    legpress: "leg presses", legext: "leg extensions", vpull: "pulldowns or pull-ups", hpull: "rows", vpush: "overhead presses", fly: "chest flies",
    glute: "glute bridges or hip thrusts", calf: "calf raises", biceps: "curls", triceps: "triceps extensions", latraise: "lateral raises", reardelt: "rear-delt raises", shrug: "shrugs"};
  const REPEAT_OK = ["cardio", "mobility", "core", "flexion", "carry", "plyo", "olympic"];
  // Broad sessions (upper, lower, full body, legs) should cover different movements; a day that is about chosen
  // muscles (Push, Arms, Chest) is meant to repeat them.
  const BROAD = /^(?:upper body|lower body|full body|legs|full-body)\b/i;
  const GENERIC_NAME = /^(?:day|workout|session|training)\s*\d+$|^(?:cycling|other cardio|weights and strength machines|intervals|cardio|bodyweight|bands|swimming|sports)\s*\d*$/i;
  const LOWER_HEAVY = ["squat", "hinge", "legpress", "lunge"];
  const AREA_OF = {hpush: "chest", ipush: "chest", fly: "chest", hpull: "back", vpull: "back", squat: "quads", legpress: "quads", lunge: "quads", legext: "quads",
    hinge: "posterior", hamcurl: "posterior", glute: "posterior", vpush: "shoulders", latraise: "shoulders", reardelt: "shoulders"};
  // Shoulders aren't floored: pressing already trains the front of the shoulders.
  const AREA_LABEL = {chest: "Chest", back: "Back", quads: "Quads", posterior: "Hamstrings and glutes"};
  const AREA_GROUPS = {chest: ["chest"], back: ["back"], quads: ["quads"], posterior: ["hamstrings", "glutes"], shoulders: ["shoulders"]};
  function programIssues(blocks, cfg, ctx = {}) {
    const lookup = ctx.lookup || (() => null), out = [], seen = new Set();
    const add = (key, level, text) => { if (!seen.has(key)) { seen.add(key); out.push({key, level, text}); } };
    // A flat and an incline press are two jobs for a trained lifter chasing size or strength, and one too many for a new one.
    const trained = ["intermediate", "experienced", "advanced", "competitive", "professional"].includes(cfg.experience) && ["strength", "powerlifting", "muscle", "bodybuilding"].includes(cfg.goal) && Number(cfg.minutes) >= 45;
    const liftFirst = ["strength", "powerlifting", "muscle", "bodybuilding"].includes(cfg.goal);
    const eligible = ctx.eligible ? [...ctx.eligible].map(id => lookup(id)).filter(Boolean) : [];
    for (const block of blocks || []) {
      const days = block.days || [];
      for (const day of days) {
        const name = day.name || "A session", items = day.items || [];
        const strength = items.filter(i => i.kind === "strength");
        if (GENERIC_NAME.test(String(day.name || "").trim()))
          add(`name-${day.dow}`, "hard", `${name} is a generic name. A session name should say what it trains, like "Upper body — strength".`);
        if (BROAD.test(String(day.name || ""))) {
          const byFamily = new Map();
          for (const it of strength) { const p = lookup(it.exId)?.p; if (!p || REPEAT_OK.includes(p)) continue; const f = trained ? p : FAMILY(p); byFamily.set(f, [...(byFamily.get(f) || []), it.ex || it.exId]); }
          for (const [f, names] of byFamily) if (names.length > 1)
            add(`redundant-${day.dow}-${f}`, "hard", `${name} has ${names.length} ${FAMILY_NAME[f] || `${f} exercises`} (${list(names)}). One is enough; the time is better spent on a different movement.`);
        }
        if (BROAD.test(String(day.name || ""))) {
          const first = strength[0], firstP = first && lookup(first.exId)?.p;
          if (firstP && !COMPOUND.includes(firstP) && !REPEAT_OK.includes(firstP) && strength.some(i => COMPOUND.includes(lookup(i.exId)?.p)))
            add(`order-first-${day.dow}`, "hard", `${name} starts with ${first.ex || "an isolation exercise"} before the main lifts. Main lifts go first while you're fresh.`);
        }
        const firstCardio = items.findIndex(i => i.kind === "cardio"), lastLift = items.map(i => i.kind).lastIndexOf("strength");
        if (liftFirst && strength.length >= 2 && firstCardio >= 0 && firstCardio < lastLift && !/conditioning/i.test(name))
          add(`cardio-first-${day.dow}`, "hard", `${name} puts cardio before lifting. For your goal, lift first while you're fresh and do cardio after.`);
      }
      // Weekly: vertical pulling isn't a substitute for rows when rows are available.
      const all = days.flatMap(d => (d.items || []).filter(i => i.kind === "strength").map(i => lookup(i.exId)?.p));
      const hpush = all.filter(p => p === "hpush" || p === "ipush").length;
      if (all.includes("vpull") && !all.includes("hpull") && hpush >= 2)
        add("rows", eligible.some(x => x.p === "hpull") ? "hard" : "advisory", "This week has pulldowns or pull-ups but no rows. Rows balance chest pressing and support posture.");
      // Weekly volume floor per major area for resistance goals (hard sets). Conservative minimums, not targets:
      // muscle goals 6 sets, other lifting goals 3. Only judged when the week has 2+ lifting days.
      const liftDays = days.filter(d => (d.items || []).some(i => i.kind === "strength")).length;
      const floor = ["muscle", "bodybuilding"].includes(cfg.goal) ? 6 : ["strength", "powerlifting", "general", "consistency"].includes(cfg.goal) ? 3 : 0;
      if (floor && liftDays >= 2) {
        const sets = {};
        for (const d of days) for (const it of d.items || []) {
          if (it.kind !== "strength") continue;
          const area = AREA_OF[lookup(it.exId)?.p]; if (area) sets[area] = (sets[area] || 0) + (Number(it.sets) || 0);
        }
        for (const [area, label] of Object.entries(AREA_LABEL)) if ((sets[area] || 0) < floor)
          add(`low-volume-${area}`, "advisory", `${label} get${label.endsWith("s") ? "" : "s"} ${sets[area] || 0} hard sets this week. About ${floor} or more a week works better for your goal.`);
      }
      // Recovery: the same heavy lower-body pattern, or the same exercise, on back-to-back days.
      const sorted = [...days].sort((a, b) => a.dow - b.dow);
      for (let i = 0; i < sorted.length && sorted.length > 1; i++) {
        const a = sorted[i], b = sorted[(i + 1) % sorted.length];
        if ((b.dow - a.dow + 7) % 7 !== 1) continue;
        const pats = d => new Set((d.items || []).filter(x => x.kind === "strength").map(x => lookup(x.exId)?.p).filter(p => LOWER_HEAVY.includes(p)));
        const pa = pats(a), shared = [...pats(b)].filter(p => pa.has(p));
        if (shared.length) add(`lower-recovery-${a.dow}`, "advisory", `${a.name || "One session"} and ${b.name || "the next"} both load the legs with ${list(shared.map(p => FAMILY_NAME[p] || p))} on back-to-back days. Legs recover better with a day between hard sessions.`);
        const idsA = new Set((a.items || []).filter(x => x.kind === "strength").map(x => x.exId));
        const again = (b.items || []).filter(x => x.kind === "strength" && idsA.has(x.exId)).map(x => x.ex || x.exId);
        if (again.length) add(`repeat-${a.dow}`, "advisory", `${list(again)} ${again.length === 1 ? "is" : "are"} trained on back-to-back days.`);
      }
    }
    return out;
  }

  /* review(blocks, cfg, {lookup, estMinutes, eligible}) → {critical:[...], warnings:[...], checks:[...]} */
  function review(blocks, cfg, ctx) {
    const lookup = ctx.lookup || (() => null), est = ctx.estMinutes || (() => 0);
    const critical = [], warnings = [], checks = [];
    const minutes = Number(cfg.minutes) || 0, goal = cfg.goal, exp = cfg.experience;
    const seen = new Set();
    const warn = (key, text) => { if (!seen.has(key)) { seen.add(key); warnings.push({key, text}); } };
    for (const block of blocks || []) {
      for (const day of block.days || []) {
        const name = day.name || "A session", items = day.items || [];
        if (!items.length) critical.push({key: "empty", text: `${name} has no exercises.`});
        const ids = items.map(i => i.exId);
        if (new Set(ids).size !== ids.length) critical.push({key: "duplicate", text: `${name} lists the same exercise twice.`});
        if (ctx.eligible && items.some(i => i.kind !== "warmup" && !ctx.eligible.has(i.exId)))
          critical.push({key: "eligibility", text: `${name} includes an exercise outside your equipment, restrictions or exclusions.`});
        const duration = est(day);
        if (minutes && duration > minutes) critical.push({key: "time", text: `${name} needs about ${duration} min, more than your ${minutes}-minute limit.`});
        for (const item of items) {
          if (isSteady(item) && Number(item.sets) > 1)
            critical.push({key: "cardio-sets", text: `${item.ex} is continuous cardio but is written as ${item.sets} sets.`});
          if (isInterval(item) && !(Number(item.rest) > 0))
            critical.push({key: "interval-rest", text: `${item.ex} intervals have no recovery time between work bouts.`});
        }
        if (items.some(i => i.kind === "strength") && !(day.phaseTargets?.warmup > 0) && !items.some(i => i.kind === "warmup"))
          warn("warmup", "Some strength sessions have no planned warm-up. Add a few minutes of easy movement and lighter sets first.");
        // Large movements before small ones: an isolation lift first is usually a sign of poor ordering.
        const firstStrength = items.find(i => i.kind === "strength");
        const hasCompound = items.some(i => i.kind === "strength" && COMPOUND.includes(lookup(i.exId)?.p));
        if (firstStrength && hasCompound && !COMPOUND.includes(lookup(firstStrength.exId)?.p))
          warn(`order-${day.dow}`, `${name} starts with a smaller isolation exercise before the main lifts. Main lifts usually go first while you're fresh.`);
      }
      const {sets, muscles, byDay} = weekTotals(block, lookup);
      if (RESISTANCE_GOALS.includes(goal) || goal === "general") {
        if (sets.push >= 6 && sets.pull === 0) warn("balance", "This week has pressing but no pulling. Pulling work balances your shoulders.");
        else if (sets.push && sets.pull && (sets.push / sets.pull > 1.75 || sets.pull / sets.push > 1.75))
          warn("balance", `Pressing and pulling are uneven this week (${sets.push} vs ${sets.pull} sets).`);
        if (RESISTANCE_GOALS.includes(goal) && sets.strength >= 6 && sets.lower === 0)
          warn("lower", "This week has no lower-body strength work, which limits progress toward your goal.");
      }
      const flag = WEEKLY_SET_FLAG[exp] || 20;
      for (const [muscle, n] of muscles) if (n > flag)
        warn(`volume-${muscle}`, `${muscle[0].toUpperCase() + muscle.slice(1)} gets ${n} hard sets a week, which is a lot for your experience. Watch recovery.`);
      if ((["new", "returning"].includes(exp) || cfg.recovery === "limited") && byDay.length > 1) {
        const sorted = [...byDay].sort((a, b) => a.dow - b.dow);
        for (let i = 0; i < sorted.length; i++) {
          const a = sorted[i], b = sorted[(i + 1) % sorted.length];
          if ((b.dow - a.dow + 7) % 7 !== 1) continue;
          const shared = [...a.muscles].filter(([m, n]) => n >= 4 && (b.muscles.get(m) || 0) >= 4).map(([m]) => m);
          if (shared.length) warn("recovery", `${list(shared)} are worked hard on back-to-back days. A rest day between helps recovery.`);
        }
      }
      if (CARDIO_GOALS.includes(goal) && !sets.cardioMin && !sets.intervalSessions)
        warn("cardio", "Your goal benefits from some cardio, but this plan has none. Consider adding a short ride, walk or intervals.");
    }
    // Programming quality: hard defects block only when the caller asks for strict review (the device builder,
    // which corrects them itself); otherwise everything is a plain-language note.
    for (const issue of programIssues(blocks, cfg, ctx)) {
      if (issue.level === "hard" && ctx.strictProgramming) critical.push({key: issue.key, text: issue.text});
      else warn(issue.key, issue.text);
    }
    checks.push("Restrictions and equipment", "Time per session", "Duplicates", "Cardio structure", "Warm-ups", "Exercise order", "Push / pull balance", "Weekly volume", "Recovery between sessions", "No redundant movements", "Lifting before cardio", "Rows with pulldowns", "Session names say what they train");
    return {critical, warnings, checks};
  }

  /* Internal weighted score, 0–100, used to compare candidate drafts. Never shown as a validated number. */
  function score(blocks, cfg, ctx) {
    const r = review(blocks, cfg, ctx);
    if (r.critical.length) return {total: 0, review: r};
    const est = ctx.estMinutes || (() => 0), minutes = Number(cfg.minutes) || 60;
    const days = (blocks || []).flatMap(b => b.days || []);
    const use = days.length ? days.reduce((a, d) => a + Math.min(1, est(d) / minutes), 0) / days.length : 0;
    const variety = new Set(days.flatMap(d => (d.items || []).map(i => ctx.lookup?.(i.exId)?.p).filter(Boolean))).size;
    const preferred = ctx.preferred ? days.flatMap(d => d.items || []).filter(i => ctx.preferred(i)).length : 0;
    const parts = {
      safety: 30,
      balance: 15 - 5 * r.warnings.filter(w => /^(balance|lower|order|rows|redundant|cardio-first|name-)/.test(w.key)).length,
      recovery: 15 - 5 * r.warnings.filter(w => /^(recovery|volume|lower-recovery|repeat)/.test(w.key)).length,
      time: Math.round(15 * Math.max(0, 1 - Math.abs(0.85 - use) / 0.85)),
      variety: Math.min(10, variety),
      preference: Math.min(10, preferred * 2),
      structure: 5 - 5 * r.warnings.filter(w => /^(warmup|cardio)/.test(w.key)).length,
      // Goal alignment: does the plan contain the kind of work the goal calls for?
      goal: (() => {
        const items = days.flatMap(d => d.items || []), str = items.filter(i => i.kind === "strength");
        const cardio = items.some(i => i.kind === "cardio"), heavy = str.some(i => /^(?:3–5|5–8)$/.test(String(i.reps)));
        const moderate = str.filter(i => /^(?:6–10|8–12|10–15)$/.test(String(i.reps))).length;
        switch (cfg.goal) {
          case "strength": case "powerlifting": return heavy ? 10 : 4;
          case "fatloss": return cardio && str.length ? 10 : cardio || str.length ? 5 : 0;
          case "muscle": case "bodybuilding": return str.length && moderate >= str.length / 2 ? 10 : 5;
          case "conditioning": return cardio ? 10 : 3;
          default: return str.length ? 10 : 6;
        }
      })(),
      // Sustainability: sessions that leave a little slack are easier to keep doing week after week.
      sustainability: days.length && days.every(d => est(d) <= minutes) ? (days.some(d => est(d) > minutes * 0.97) ? 3 : 5) : 0
    };
    for (const k of Object.keys(parts)) parts[k] = Math.max(0, parts[k]);
    // Keep the published internal score on its documented 0–100 scale. Some
    // candidates can earn every bonus at once (preference, sustainability and
    // goal alignment), so clamp only the aggregate; the component breakdown
    // remains available for diagnosis and candidate comparison.
    return {total: Math.min(100, Object.values(parts).reduce((a, b) => a + b, 0)), parts, review: r};
  }

  const PURPOSE = {
    squat: "the main leg-strength movement", legpress: "leg strength with your back supported", lunge: "single-leg strength and balance",
    hinge: "hip strength for glutes and hamstrings", hamcurl: "hamstrings without loading your back", glute: "glute strength",
    legext: "the front of your thighs", calf: "your calves", hpush: "pressing strength for chest, shoulders and arms",
    ipush: "upper-chest pressing", fly: "chest muscle without heavy pressing", vpush: "overhead strength for your shoulders",
    latraise: "the sides of your shoulders", reardelt: "the backs of your shoulders and posture", hpull: "pulling strength to balance your pressing",
    vpull: "your back and lats", shrug: "your upper traps", biceps: "your biceps", triceps: "your triceps", forearm: "grip and forearms",
    carry: "grip, posture and whole-body strength", core: "trunk strength and stability", flexion: "your abs", cardio: "heart and lung fitness",
    plyo: "power and springiness", olympic: "explosive power", mobility: "range of motion"
  };
  const EXP_DOSE = {new: "You're new, so the sets are light with reps to spare while you learn the movement.",
    returning: "You're returning, so the sets start light with reps to spare."};

  /* One or two plain sentences on why an exercise is in this session. */
  function explainItem(item, x, cfg, extras = {}) {
    if (!x) return "";
    const parts = [];
    const purpose = PURPOSE[x.p];
    if (item.kind === "cardio") {
      if (isInterval(item)) parts.push(`Short work bouts with recovery build fitness in less time.`);
      else parts.push(cfg.goal === "conditioning" ? "Builds the steady endurance your goal calls for." : "Adds heart and lung fitness without much recovery cost.");
      if (extras.segment) parts.push(`Part ${extras.segment} of a cardio block split across machines, as you asked.`);
    } else if (purpose) parts.push(`Trains ${purpose}.`);
    if (extras.preferred) parts.push("It matches an activity you said you enjoy.");
    if (item.kind === "strength" && extras.dose !== false) {
      if (EXP_DOSE[cfg.experience]) parts.push(EXP_DOSE[cfg.experience]);
      else if (cfg.recovery === "limited") parts.push("Fewer sets with reps in reserve because your recovery is limited.");
      else if (Number(item.rest) >= 150) parts.push("Lower reps and longer rest build strength.");
      else if (["muscle", "bodybuilding"].includes(cfg.goal)) parts.push("Moderate reps near effort build muscle.");
    }
    return parts.join(" ");
  }

  /* The effort guidance that applies to every lift in a session, said once. */
  function doseNote(cfg) {
    if (EXP_DOSE[cfg.experience]) return EXP_DOSE[cfg.experience];
    if (cfg.recovery === "limited") return "Fewer sets with reps in reserve because your recovery is limited.";
    if (["strength", "powerlifting"].includes(cfg.goal)) return "Main lifts use lower reps and longer rest to build strength.";
    if (["muscle", "bodybuilding"].includes(cfg.goal)) return "Moderate reps taken close to effort build muscle.";
    return "";
  }
  /* How to progress the lifts and cardio in one session, in plain words: heavy lifts use small load steps with a
     reset, moderate-rep work uses double progression (reps first, then load), new or under-recovered lifters
     progress more slowly, and cardio adds a little time or one bout. Conventions to review with a qualified coach,
     not validated limits. */
  const rangeOf = reps => { const m = /^(\d+)\s*[–-]\s*(\d+)$/.exec(String(reps || "")); return m ? [Number(m[1]), Number(m[2])] : null; };
  function progressionNote(day, cfg, ctx = {}) {
    const lookup = ctx.lookup || (() => null), items = day.items || [], out = [];
    const lifts = items.filter(i => i.kind === "strength" || i.kind === "main");
    const heavy = lifts.filter(i => { const r = rangeOf(i.reps); return r && r[1] <= 8; });
    const moderate = lifts.filter(i => { const r = rangeOf(i.reps); return r && r[1] > 8; });
    const slow = ["new", "returning"].includes(cfg.experience) || cfg.returningFromBreak || cfg.recovery === "limited";
    if (heavy.length) {
      const lower = heavy.some(i => LOWER_HEAVY.includes(lookup(i.exId)?.p));
      out.push(`Heavy lifts (${list(heavy.slice(0, 3).map(i => i.ex))}): when every set reaches the top of the range with good form, add the smallest weight step${lower ? " (about 5 lb or 2.5 kg for presses and rows, 5–10 lb or 2.5–5 kg for squats and deadlifts)" : " (about 5 lb or 2.5 kg)"}. If you miss reps two sessions in a row, drop about 10% and build back up.`);
    }
    if (moderate.length) {
      const [lo, hi] = rangeOf(moderate[0].reps);
      out.push(`Other lifts: add a rep at a time until every set reaches ${hi}, then add the smallest weight step and start again near ${lo}.`);
    }
    if (lifts.length && slow) out.push(cfg.recovery === "limited" ? "Because recovery is limited, move up no more than once a week." : "While you're building the habit, add weight only when your last set still had about 3 reps left.");
    const steady = items.filter(isSteady), intervals = items.filter(isInterval);
    if (steady.length) out.push("Cardio: add 2–3 minutes a week while it still feels sustainable, without going past your session time.");
    if (intervals.length) out.push("Intervals: add one work bout a week while the recovery still feels easy.");
    return out.join(" ");
  }
  function progressionSummary(plan, cfg) {
    const items = (plan.blocks?.[0]?.days || []).flatMap(d => d.items || []).filter(i => i.kind === "strength");
    const heavy = items.some(i => (rangeOf(i.reps) || [0, 99])[1] <= 8);
    const base = heavy ? "Progression: main lifts add a small weight step when every set reaches the top of its range, with a 10% reset after two missed sessions; other lifts add reps first, then weight (double progression)."
      : "Progression: add reps first until every set reaches the top of the range, then add the smallest weight step and start again at the bottom (double progression).";
    return items.length ? base + (["new", "returning"].includes(cfg.experience) || cfg.recovery === "limited" ? " Steps are smaller and slower to start." : "") : "";
  }

  const SPLIT_TEXT = {
    full: n => `Full-body sessions: with ${n} day${n === 1 ? "" : "s"} a week, each muscle still gets trained ${n > 1 ? `about ${n} times` : "once"} a week.`,
    upperLower: () => "Upper and lower body on alternating days, so each half recovers while you train the other.",
    ppl: () => "Push, pull and legs on separate days, so each group gets focused work and two days to recover.",
    upperLowerFull: () => "Upper body, lower body and a full-body day: each muscle gets trained twice a week with a day between.",
    pplul: () => "Push, pull and legs, then an upper and a lower day: each muscle gets trained about twice a week.",
    arnold: () => "Chest and back, shoulders and arms, then legs: big groups paired so each gets focused work.",
    bodypart: () => "One muscle group a day: lots of focused work per group, each trained once a week with long recovery.",
    torsoLimbs: () => "Torso days (chest, back, shoulders) alternate with limb days (legs and arms)."
  };
  function explainPlan(plan, cfg, ctx = {}) {
    const n = Number(cfg.days) || plan.blocks?.[0]?.days?.length || 0;
    const names = (plan.blocks?.[0]?.days || []).map(d => d.name).join(" ");
    const split = SPLIT_TEXT[cfg.split] ? cfg.split : /Upper body|Lower body/.test(names) ? "upperLower" : /\bPush\b|\bPull\b|\bLegs\b/.test(names) ? "ppl" : "full";
    const lines = [SPLIT_TEXT[split](n)];
    if ((plan.blocks || []).length > 1) lines.push(`${plan.blocks.length} phases: the same main exercises carry through so your logged sets can guide progress, with ${plan.blocks.some(b => /Recovery/.test(b.name)) ? "a lighter recovery week in the middle" : "a review point between phases"}.`);
    if (cfg.maxCardioBlock) lines.push(`Cardio is split so you spend no more than ${cfg.maxCardioBlock} minutes on one machine.`);
    const days = plan.blocks?.[0]?.days || [], items = days.flatMap(d => d.items || []);
    // Weekly working sets per primary muscle in the first phase.
    if (ctx.lookup) {
      const sets = {};
      for (const it of items) { if (it.kind === "cardio" || it.kind === "mobility" || it.kind === "warmup") continue; const m = ctx.lookup(it.exId)?.m; if (m) sets[m] = (sets[m] || 0) + (Number(it.sets) || 0); }
      const top = Object.entries(sets).sort((a, b) => b[1] - a[1]).slice(0, 5);
      if (top.length) lines.push(`Weekly working sets to start: ${top.map(([m, n]) => `${m} ${n}`).join(", ")}. Starting lower and adding sets as you recover is easier to sustain than starting high.`);
    }
    const strength = items.filter(it => it.kind === "strength" || it.kind === "main");
    if (strength.length) {
      const heavy = strength.some(it => /^(?:3–5|5–8)$/.test(String(it.reps)));
      const rests = [...new Set(strength.map(it => Number(it.rest)).filter(Boolean))].sort((a, b) => a - b);
      lines.push(`${heavy ? "Main lifts use lower reps (5–8) with longer rest so you can lift heavier; other work uses 8–12 reps." : "Most work uses 8–12 reps, which builds strength and muscle with manageable fatigue."}${rests.length ? ` Rest runs ${rests[0] === rests.at(-1) ? `${rests[0]} s` : `${rests[0]}–${rests.at(-1)} s`} between sets.` : ""}`);
    }
    if (items.some(it => it.group)) lines.push("Some exercises are paired as supersets (A then B, rest after B) so both fit in your time.");
    const light = days.filter(d => /Conditioning & core/.test(d.name)).length, rest = 7 - days.length;
    if (light || rest > 0) lines.push(`${rest > 0 ? `${rest} rest day${rest === 1 ? "" : "s"} a week` : "No full rest days"}${light ? `, plus ${light} lighter conditioning-and-core day${light === 1 ? "" : "s"}` : ""}, so muscles get time to recover between hard sessions.`);
    const rules = (cfg.limits || []).length + String(cfg.avoid || "").split(",").filter(x => x.trim()).length;
    if (rules) lines.push(`Your ${rules} movement rule${rules === 1 ? "" : "s"} removed exercises that load those areas; nothing on this plan conflicts with them.`);
    if (ctx.keptOut) lines.push(`${ctx.keptOut} exercise${ctx.keptOut === 1 ? " you kept" : "s you kept"} out of your plans ${ctx.keptOut === 1 ? "was" : "were"} never considered.`);
    // Strategy: how sessions are built, not just what's in them.
    if (ctx.lookup && strength.length) {
      const broad = days.filter(d => BROAD.test(String(d.name || "")));
      const clean = broad.length && !programIssues([{days: broad}], cfg, ctx).some(i => i.key.startsWith("redundant"));
      if (clean) lines.push("Each session trains different movements (for example a squat or leg press, a hip hinge, a press and a row) instead of several versions of the same one, so every exercise adds something.");
      const combined = days.filter(d => (d.items || []).some(i => i.kind === "cardio") && (d.items || []).some(i => i.kind === "strength"));
      if (combined.length) lines.push(["strength", "powerlifting", "muscle", "bodybuilding", "general", "consistency"].includes(cfg.goal)
        ? "On days with lifting and cardio, the lifting comes first so your hardest sets get your best effort; cardio follows."
        : cfg.goal === "fatloss" ? "Cardio follows the first main lifts, so the lifting that protects muscle isn't what gets cut when time runs short." : "Cardio leads on conditioning days because it's the main work.");
      const legDays = [...days].filter(d => (d.items || []).some(i => i.kind === "strength" && LOWER_HEAVY.includes(ctx.lookup(i.exId)?.p))).map(d => d.dow).sort((a, b) => a - b);
      const backToBack = legDays.some((d, i) => legDays.includes((d + 1) % 7));
      if (legDays.length > 1 && !backToBack) lines.push("Hard leg sessions have at least a day between them so your legs recover before the next one.");
    }
    const prog = progressionSummary(plan, cfg); if (prog) lines.push(prog);
    lines.push("Weights progress only after your logged sets show you're ready, never past your equipment's limits.");
    return lines;
  }

  /* Spread `total` minutes across machines so no single block exceeds `maxBlock`. Returns [{machine, minutes}]
     with each machine used at most once, or null when it can't be done without repeating a machine. */
  function splitCardio(total, machines, maxBlock) {
    total = Math.round(Number(total) || 0); maxBlock = Math.round(Number(maxBlock) || 0);
    if (!maxBlock || total <= maxBlock) return [{machine: machines[0], minutes: total}];
    const count = Math.ceil(total / maxBlock);
    if (machines.length < count) return null;
    const base = Math.floor(total / count), extra = total - base * count;
    return Array.from({length: count}, (_, i) => ({machine: machines[i], minutes: base + (i < extra ? 1 : 0)}));
  }

  /* ---- The trainer's check on anything Coach builds or changes (owner, 2026-12-28) ----
     coachReview(before, after, cfg, ctx) → [{key, text, tryInstead:[names]}]: what this change made worse, judged the way
     a trainer would look at the finished week. Problems the plan already had aren't blamed on the change.
     ctx: {lookup, candidates:[library exercises the person can do], days:[weekdays changed], named:Set(ids they asked
     for by name), careful:Set(ids that hurt or are kept out), estMinutes, brandNew}. Volume figures follow the 2026 ACSM
     position stand (hypertrophy: about 10 or more weekly sets a muscle; strength: heavy work, each lift twice a week). */
  const working = blocks => (blocks || []).map(b => ({...b, days: (b.days || []).map(d => ({...d, items: (d.items || []).map(i => i.kind === "main" || i.kind === "acc" || i.kind === "accessory" ? {...i, kind: "strength", main: i.kind === "main"} : i)}))}));
  const heavy = reps => { const n = String(reps || "").match(/\d+/); return !!n && !/s\b|min/.test(String(reps)) && Number(n[0]) <= 6; };
  // The library files a dip with flat presses and every fly together; on the floor they are different work.
  const ANGLE = {"chest-dip":"dip", "weighted-dip":"dip", "low-to-high-cable-fly":"fly-up", "incline-dumbbell-fly":"fly-up", "high-to-low-cable-fly":"fly-down"};
  const angleOf = x => x ? ANGLE[x.id] || x.p : null;
  // Count exposures by lift and day. A second row on one day adds sets,
  // not another training day. Keep warm-ups and cardio out of these totals.
  function weeklyLifts(days) {
    const totals = new Map();
    for (const day of days) for (const row of day.items || []) {
      const count = Number(row.sets);
      if (row.kind !== "strength" || !row.exId || !Number.isInteger(count) || count < 1) continue;
      const lift = totals.get(row.exId) || {sets:0, days:new Set()};
      lift.days.add(day.dow);
      lift.sets += count;
      totals.set(row.exId, lift);
    }
    return totals;
  }

  function coachReview(before, after, cfg = {}, ctx = {}) {
    const was = working(before), now = working(after), issues = new Map();
    for (const [index, block] of now.entries()) {
      if (!block.days.length) continue;
      const prior = was.find(b => (b.weeks || []).some(w => (block.weeks || []).includes(w))) || was[index] || was[0];
      const found = reviewCoachWeek(prior, block, cfg, ctx);
      for (const problem of found) {
        if (!issues.has(problem.key)) issues.set(problem.key, now.length === 1 ? problem :
          {...problem, text:"Phase " + (index+1) + ". " + problem.text});
      }
      if (issues.size >= 8) break;
    }
    return [...issues.values()].slice(0,8);
  }

  function reviewCoachWeek(previous, block, cfg, ctx) {
    const lookup = ctx.lookup || (() => null), named = ctx.named || new Set(), careful = ctx.careful || new Set();
    const was = previous ? [previous] : [], out = [], had = new Set();
    const lifts = d => (d?.items || []).filter(i => i.kind === "strength");
    const days = block.days, oldDays = previous?.days || [];
    const inWeek = new Set(days.flatMap(d => lifts(d).map(i => i.exId)));
    const instead = (x, day) => {
      if (!x) return [];
      const others = lifts(day).filter(i => i.exId !== x.id).map(i => lookup(i.exId)), used = new Set(others.map(y => FAMILY(y?.p))), angles = new Set(others.map(angleOf));
      const open = (ctx.candidates || []).filter(y => y.id !== x.id && !inWeek.has(y.id) && !careful.has(y.id) && (y.p !== "plyo" || x.p === "plyo")), same = open.filter(y => y.m === x.m);
      const pool = same.length >= 3 ? same : open.filter(y => y.m === x.m || AREA_OF[y.p] && AREA_OF[y.p] === AREA_OF[x.p]);
      // Compounds stay compounds where possible, and a movement the day doesn't have yet comes first.
      const rank = y => (angles.has(angleOf(y)) ? 4 : used.has(FAMILY(y.p)) && angleOf(y) === y.p ? 2 : 0) + (COMPOUND.includes(y.p) === COMPOUND.includes(x.p) ? 0 : 1);
      return [...pool].sort((a, b) => rank(a) - rank(b)).filter((y, i, all) => all.slice(0, i).filter(z => angleOf(z) === angleOf(y)).length < 2).slice(0, 5).map(y => y.n);
    };
    const add = (key, text, tryInstead = []) => { if (!had.has(key) && out.length < 8) { had.add(key); out.push({key, text, tryInstead}); } };
    // More practice need not mean more volume. Send the comparison back
    // for review without rewriting the athlete's plan or overriding consent.
    // A one-for-one substitution is covered by the duplicate/choice checks
    // below. Compare total work too, so it is not treated as extra volume.
    if (previous && !ctx.brandNew && weekTotals(block, lookup).sets.strength > weekTotals(previous, lookup).sets.strength) {
      const prior = weeklyLifts(oldDays);
      for (const [id, next] of weeklyLifts(days)) {
        const old = prior.get(id);
        if (!old || next.days.size <= old.days.size || next.sets <= old.sets) continue;
        if (ctx.days && !ctx.days.some(d => next.days.has(d) || old.days.has(d))) continue;
        const describe = x => x.sets+" set"+(x.sets===1?"":"s")+" over "+x.days.size+" day"+(x.days.size===1?"":"s");
        add("frequency-"+id, (lookup(id)?.n || id)+" goes from "+describe(old)+" to "+describe(next)+
          ". Spread the existing sets across the extra days unless an increase in total work is intended and justified.");
      }
    }
    for (const day of days) {
      if (ctx.days && !ctx.days.includes(day.dow)) continue;
      const name = day.name || "That day", old = oldDays.find(d => d.dow === day.dow), oldIds = lifts(old).map(i => i.exId), mine = lifts(day);
      const fresh = mine.filter((i, k) => !oldIds.includes(i.exId) || mine.findIndex(j => j.exId === i.exId) !== k);
      const elsewhere = id => days.filter(d => d !== day && lifts(d).some(i => i.exId === id));
      for (const item of fresh) {
        const x = lookup(item.exId); if (!x) continue;
        if (careful.has(item.exId)) add(`careful-${item.exId}`, `${x.n} has hurt or been kept out before. Choose something that trains the same muscle without it.`, instead(x, day));
        if (mine.filter(i => i.exId === item.exId).length > 1) { add(`twice-${day.dow}-${item.exId}`, `${x.n} is already in ${name}. Adding it again isn't a new exercise; pick a different one or change its sets.`, instead(x, day)); continue; }
        const other = elsewhere(item.exId);
        if (other.length && !ctx.brandNew && !named.has(item.exId)) add(`again-${item.exId}`, `${x.n} is already in this plan on ${other.map(d => d.name || "another day").join(" and ")}. Unless repeating it is the point, choose one the plan doesn't have.`, instead(x, day));
        const twins = mine.filter(i => i !== item && angleOf(lookup(i.exId)) === angleOf(x) && lookup(i.exId)?.m === x.m);
        // A day for one muscle: an addition for something else is probably not the "more" they meant.
        const dayFor = lifts(old).length >= 3 && new Set(lifts(old).map(i => lookup(i.exId)?.m)).size === 1 ? lookup(lifts(old)[0].exId) : null;
        if (dayFor && x.m !== dayFor.m && mine.length > lifts(old).length && !named.has(item.exId)) add(`other-${day.dow}-${x.id}`, `${name} is a ${dayFor.m} day and ${x.n} trains ${x.m}. If they wanted more ${dayFor.m} work, choose a ${dayFor.m} exercise.`, instead(dayFor, day));
        if (twins.length && !REPEAT_OK.includes(x.p) && !named.has(item.exId) && (twins.length > 1 || instead(x, day).some(n => (ctx.candidates || []).find(y => y.n === n)?.p !== x.p)))
          add(`twin-${day.dow}-${x.id}`, `${x.n} is nearly the same movement as ${list(twins.map(i => lookup(i.exId).n))} in ${name}. A different angle or movement for the same muscle does more.`, instead(x, day));
      }
      const byMuscle = new Map(); for (const i of mine) { const m = lookup(i.exId)?.m; if (m) byMuscle.set(m, (byMuscle.get(m) || 0) + (Number(i.sets) || 0)); }
      const oldSets = m => lifts(old).filter(i => lookup(i.exId)?.m === m).reduce((t, i) => t + (Number(i.sets) || 0), 0);
      for (const [m, n] of byMuscle) if (n > 14 && n > oldSets(m)) add(`session-${day.dow}-${m}`, `${name} has ${n} hard sets for ${m}. Past about 11 in one workout, extra sets add little; move some to another day or trim them.`);
      const firstSmall = mine.findIndex(i => !COMPOUND.includes(lookup(i.exId)?.p) && !REPEAT_OK.includes(lookup(i.exId)?.p)), lastBig = mine.map(i => i.main && COMPOUND.includes(lookup(i.exId)?.p)).lastIndexOf(true);
      if (firstSmall >= 0 && firstSmall < lastBig && !mine[firstSmall].group && (fresh.includes(mine[firstSmall]) || fresh.includes(mine[lastBig]))) add(`order-${day.dow}`, `${name} puts ${lookup(mine[firstSmall].exId).n} before the main lift ${lookup(mine[lastBig].exId).n}. Main lifts go first, while they're fresh.`);
      const limit = Number(cfg.minutes) || 0, took = ctx.estMinutes?.(day) || 0, before_ = old ? ctx.estMinutes?.(old) || 0 : 0;
      if (limit > 0 && took > limit && took > before_) add(`time-${day.dow}`, `${name} would take about ${Math.round(took)} minutes; they have ${limit}.`);
    }
    // The finished week, for a new plan or whatever this change newly caused.
    const ctx2 = {lookup, eligible: new Set((ctx.candidates || []).map(x => x.id))}, prior = new Set(was.length ? programIssues(was, cfg, ctx2).map(i => i.key) : []);
    for (const i of programIssues([block], cfg, ctx2)) if (!prior.has(i.key) && (i.level === "hard" || ctx.brandNew) && !/^(?:repeat-|name-|low-volume)/.test(i.key)) add(i.key, i.text);
    // A plan they dictated is theirs; the week is judged only when Coach chose what goes in it.
    const chosen = days.flatMap(lifts), dictated = chosen.length > 0 && chosen.filter(i => named.has(i.exId)).length >= chosen.length / 2;
    if (ctx.brandNew && !dictated) {
      const liftDays = days.filter(d => lifts(d).length >= 2), all = days.flatMap(lifts);
      const {sets} = weekTotals(block, lookup);
      if (liftDays.length >= 3 && ["strength", "powerlifting"].includes(cfg.goal) && !all.some(i => i.main && heavy(i.reps)))
        add("goal-heavy", "The goal is strength, but no main lift is heavy. Strength comes mostly from sets at about 80% of max or more, roughly 1 to 8 reps, on the big lifts.");
      const target = ["new", "returning"].includes(cfg.experience) ? 6 : 10;
      if (liftDays.length >= 3 && ["muscle", "bodybuilding"].includes(cfg.goal)) for (const [area, label] of Object.entries(AREA_LABEL)) {
        const n = all.filter(i => AREA_OF[lookup(i.exId)?.p] === area).reduce((t, i) => t + (Number(i.sets) || 0), 0);
        if (n < target) add(`goal-volume-${area}`, `The goal is muscle, and ${label.toLowerCase()} would get ${n} hard sets a week. Aim for about ${target} or more.`);
      }
      if (liftDays.length >= 2 && ["strength", "muscle", "bodybuilding", "powerlifting", "general"].includes(cfg.goal)) {
        if (sets.push >= 6 && sets.pull < sets.push * 0.6) add("balance", `Pressing gets ${sets.push} sets and pulling ${sets.pull}. Bring rows and pulldowns close to the pressing.`);
        if (sets.strength >= 12 && !sets.lower) add("lower", "There's no lower-body work in this plan. Leave it out only if they asked for that.");
      }
    }
    return out;
  }
  // The whole program, phase against phase: copies of one workout, or a later phase that asks no more than the one before.
  function programReview(blocks, cfg = {}) {
    const out = [], all = working(blocks), lifts = d => d.items.filter(i => i.kind === "strength"), DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const key = d => lifts(d).map(i => i.exId).sort().join(), sum = (b, f) => b.days.flatMap(d => d.items).reduce((t, i) => t + (f(i) || 0), 0);
    for (const [n, b] of all.entries()) {
      const twins = b.days.filter((d, i) => lifts(d).length >= 3 && b.days.some((e, j) => j !== i && key(e) === key(d)));
      if (twins.length) out.push({key: `same-${n}`, text: `Phase ${n + 1}: ${list(twins.map(d => DAY[d.dow]))} are the same workout. Repeat the one or two lifts they need to get good at and change the rest, so each day has its own job and the week covers more.`});
      const was = all[n - 1]; if (!was) continue;
      const sets = x => sum(x, i => i.kind === "strength" && Number(i.sets)), cardio = x => sum(x, i => i.kind === "cardio" && minutesOf(i.reps) * (Number(i.sets) || 1));
      const plan = x => JSON.stringify(x.days.map(d => lifts(d).map(i => [i.exId, i.reps, i.load])));
      if (sets(b) <= sets(was) && plan(b) === plan(was)) out.push({key: `flat-${n}`, text: `Phase ${n + 1} asks for no more than phase ${n}. Add a set where it counts, use a heavier rep range or a harder version.`});
      if (["general", "fatloss", "conditioning", "consistency"].includes(cfg.goal) && cardio(was) > 0 && cardio(b) < cardio(was)) out.push({key: `cardio-${n}`, text: `Cardio drops from ${Math.round(cardio(was))} to ${Math.round(cardio(b))} minutes a week in phase ${n + 1}; for this goal it should hold or grow.`});
    }
    return out;
  }
  /* What Coach should know about programming, kept short enough to send every time. Goal lines come from the person's goal. */
  const GOAL_DOSE = {
    strength: "Goal is strength: main lifts at about 80% of max or more (RPE 7–9, roughly 1–6 reps), 2–4 hard sets each, each main lift or its close variation about twice a week, 2–4 minutes of rest; accessories 6–12 reps for the muscles that limit those lifts.",
    muscle: "Goal is muscle: about 10 or more hard sets per muscle a week (6 or so is plenty for a beginner), usually split over two days, mostly 6–15 reps finished 1–3 reps short of failure. Load matters less than hard sets; use 60–120 seconds on small lifts and longer on big ones.",
    fatloss: "Goal is fat loss: food does most of it. Keep lifting heavy enough to hold muscle (each muscle twice a week, 6–12 reps) and add cardio they can repeat week after week.",
    conditioning: "Goal is endurance: mostly easy, conversational cardio, one or two hard sessions a week, small weekly increases, and two short full-body lifting days.",
    general: "Goal is general fitness: two or three full-body or upper/lower days covering squat, hinge, push, pull and core, plus regular moderate cardio.",
  };
  // The part of the standard that depends on who it's for: training age, age, food and recovery.
  function personLines({experience, about = {}} = {}) {
    const a = about || {}, food = a.food || {}, sleep = Number(a.recoveryCheckIn?.sleepHours), out = [];
    if (["new", "returning"].includes(experience)) out.push(`They are ${experience === "new" ? "new to lifting and may follow the plan without questioning it, so it has to be right" : "coming back after time off"}: a few stable, learnable lifts repeated every week so they get good at them, 1–3 sets, 2–4 reps short of failure, no max attempts or fancy set styles, and a plain rule for when to add weight. Later phases must add work or load; a beginner plan that never changes stops helping.`);
    if (["advanced", "experienced", "competitive", "professional"].includes(experience)) out.push("They have trained for years and will spot a generic plan at once: specific main-lift work with clear intensity, back-off sets, variations picked for their own weak points and stalled lifts, enough weekly sets for the goal, and lighter weeks planned.");
    if (a.age >= 60) out.push(`They are ${a.age}: keep real strength work for muscle and bone, add balance work two or three days a week, give a longer warm-up, favor stable versions, and add sets slowly.`);
    if (a.age > 0 && a.age < 18) out.push(`They are ${a.age}: technique first, moderate loads, no max attempts.`);
    if (food.averageCaloriesOnLoggedDays && food.daysLoggedOfLast14 >= 5 && food.targetCalories && food.averageCaloriesOnLoggedDays < food.targetCalories * 0.85 || a.goalWeightLb && a.weightLb && a.goalWeightLb < a.weightLb * 0.97)
      out.push("They are eating low or losing weight: keep the loads heavy to hold muscle, stay at the lower end of weekly sets, and don't promise fast strength gains.");
    if (food.averageProteinGOnLoggedDays && food.daysLoggedOfLast14 >= 5 && a.weightLb && food.averageProteinGOnLoggedDays < a.weightLb * 0.5) out.push(`Logged protein averages ${food.averageProteinGOnLoggedDays} g, low for the training they want: say so.`);
    if (sleep > 0 && sleep < 6 || Number(a.recoveryCheckIn?.fatigueOf5) >= 4) out.push("Recovery is poor right now (short sleep or high fatigue): start with fewer hard sets and build.");
    return out.length ? "\n" + out.join("\n") : "";
  }
  function coachStandard(cfg = {}) {
    const goal = GOAL_DOSE[{powerlifting: "strength", bodybuilding: "muscle", consistency: "general"}[cfg.goal] || cfg.goal] || GOAL_DOSE.general;
    return `How you program (work like an experienced, certified strength coach, never fill slots): decide what the session or week is for, then give every exercise a job toward that goal that no other exercise there already does. Before choosing one, look at what the plan already has: a replacement is a new exercise for the same muscle and purpose, never one already in the plan unless they ask for it.
${goal}
Selection: start with one or two big lifts that suit their equipment and history, then cover angles the big lifts miss (for chest: a flat press, an incline press, then a fly, not three flat presses), then small muscles. Match rows and pulldowns to pressing. Balance knee and hip work. Swap out what stalled for months or hurt; keep what is progressing. Prefer lifts they can load in small steps and repeat well.
Order and recovery: warm-up, main lift, second compound, isolation, then cardio. Leave about 48 hours before training a muscle hard again. Past roughly 11 hard sets for a muscle in one workout, move work to another day.
Progress: give accessories a rep range (such as 8–12): the app raises the load once they reach the top of it with reps to spare. Change exercises when there's a reason, not every week. A lighter week helps when fatigue builds, about every 4 to 8 weeks for experienced lifters. Training to failure and fancy set styles are optional tools for time or variety, not magic.
Fit the plan to the days and minutes they really train.${personLines(cfg)}
Say in one or two sentences why the plan suits them, naming what about them shaped it.`;
  }
  /* The week in numbers, so Coach sees gaps and excess before changing anything. */
  function weekAtAGlance(block, lookup, estMinutes) {
    const [b] = working([block || {}]); if (!b?.days?.length) return "";
    const {muscles, sets} = weekTotals(b, lookup);
    const repeated = [...weeklyLifts(b.days)].filter(([,x]) => x.days.size > 1)
      .sort((a,b) => b[1].sets - a[1].sets).slice(0,6)
      .map(([id,x]) => (lookup(id)?.n || id)+" "+x.sets+" sets over "+x.days.size+" days");
    return `Weekly hard sets: ${[...muscles].sort((x, y) => y[1] - x[1]).map(([m, n]) => `${m} ${n}`).join(", ") || "none"}. Pressing ${sets.push}, pulling ${sets.pull}, lower body ${sets.lower}.${repeated.length ? ` Repeated lifts: ${repeated.join(", ")}.` : ""}${estMinutes ? ` Estimated minutes: ${b.days.map(d => `${d.name} ${Math.round(estMinutes(d))}`).join(", ")}.` : ""}`;
  }
  /* Library names grouped by what they train, so a choice is made by purpose and not from a flat list of names. */
  const MENU = {hpush: "Chest, flat press", ipush: "Chest, incline press", fly: "Chest, fly", hpull: "Back, row", vpull: "Back, pulldown or pull-up", vpush: "Shoulders, overhead press", latraise: "Side delts", reardelt: "Rear delts", shrug: "Traps",
    squat: "Quads, squat", legpress: "Quads, leg press", lunge: "Legs, lunge or split squat", legext: "Quads, isolation", hinge: "Hamstrings and glutes, hinge", hamcurl: "Hamstrings, curl", glute: "Glutes", calf: "Calves", biceps: "Biceps", triceps: "Triceps", forearm: "Forearms", core: "Core, bracing", flexion: "Core, crunch", carry: "Carries", cardio: "Cardio", plyo: "Power and jumps", olympic: "Olympic lifts", mobility: "Mobility"};
  function exerciseMenu(candidates, inPlan = new Set(), perGroup = 12) {
    const groups = new Map(); for (const x of candidates || []) if (!inPlan.has(x.id)) groups.set(x.p || "other", [...(groups.get(x.p || "other") || []), x.n]);
    return Object.keys(MENU).filter(p => groups.has(p)).map(p => `${MENU[p]}: ${groups.get(p).slice(0, perGroup).join("; ")}`).join("\n");
  }

  const api = {angleOf, review, coachReview, programReview, coachStandard, weekAtAGlance, exerciseMenu, programIssues, progressionNote, progressionSummary, AREA_GROUPS, score, explainItem, explainPlan, doseNote, splitCardio, minutesOf, isSteady, isInterval};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWBuilderQuality = api;
}(typeof window !== "undefined" ? window : globalThis));
