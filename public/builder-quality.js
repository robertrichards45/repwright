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
    checks.push("Restrictions and equipment", "Time per session", "Duplicates", "Cardio structure", "Warm-ups", "Exercise order", "Push / pull balance", "Weekly volume", "Recovery between sessions");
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
      balance: 15 - 5 * r.warnings.filter(w => /^(balance|lower|order)/.test(w.key)).length,
      recovery: 15 - 5 * r.warnings.filter(w => /^(recovery|volume)/.test(w.key)).length,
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
    return {total: Object.values(parts).reduce((a, b) => a + b, 0), parts, review: r};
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

  const api = {review, score, explainItem, explainPlan, doseNote, splitCardio, minutesOf, isSteady, isInterval};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWBuilderQuality = api;
}(typeof window !== "undefined" ? window : globalThis));
