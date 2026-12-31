// BeyondRep Proactive AI Coach Intelligence Engine (UMD).
// Synthesizes daily briefings, pre-workout readiness, post-workout analysis,
// weekly/monthly reviews, missed-workout recovery, rotating/night-shift schedule
// intelligence, plateau & progression detection, intelligent notifications,
// personalized recommendations, and conversational onboarding.
//
// Reuses RWProgression, RWTrainingLoad, RWLongitudinal, and RWWorkoutReminders
// where loaded, and exposes clean adapters for Gemini (scientific readiness)
// and Claude (unified health & nutrition intelligence).
(function (root) {
  "use strict";

  const DAY = 86400000;
  const WEEK = 7 * DAY;

  let customReadinessAdapter = null;
  let customNutritionAdapter = null;

  function registerReadinessAdapter(fn) {
    customReadinessAdapter = typeof fn === "function" ? fn : null;
  }

  function registerNutritionAdapter(fn) {
    customNutritionAdapter = typeof fn === "function" ? fn : null;
  }

  const progMod = () => root.RWProgression || (typeof require === "function" ? safeReq("./progression") : null);
  const loadMod = () => root.RWTrainingLoad || (typeof require === "function" ? safeReq("./training-load") : null);
  const remMod = () => root.RWWorkoutReminders || (typeof require === "function" ? safeReq("./workout-reminders") : null);

  function safeReq(id) {
    try { return require(id); } catch { return null; }
  }

  const ymd = (d = new Date()) =>
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

  const validSessions = (sessions, now = Date.now()) =>
    (Array.isArray(sessions) ? sessions : [])
      .filter(s => s && !s.completionOnly && Number.isFinite(s.start) && s.start <= now)
      .sort((a, b) => b.start - a.start);

  // Used by typed chat, realtime, Watch and the isolated customer simulator.
  // The model chooses the activity from the conversation. No client intent routing.
  const coachingPrinciples = Object.freeze({
    activity: "Follow the athlete's current activity and goal even when older records describe another sport. For running or endurance, compare like sessions by pace, duration and effort when recorded. Choose one relevant next step and explain how to judge progress. Avoid unrelated weight or rep targets.",
    effort: "Give a provisional effort assessment first using the reported difficulty, completed work and recovery. If evidence is missing, explain what would indicate too much, too little or appropriate effort. Never treat missing ratings as easy. Respect pain and safety limits.",
    recovery: "Give conservative, actionable recovery guidance first. Use recent workload and symptoms to pick the next step and when to reassess. Stop painful movements and escalate neurological, concerning or worsening symptoms without diagnosing.",
    form: "Never claim to have observed form without direct evidence. Pace and effort alone cannot establish posture, gait or injury risk. Offer one specific movement cue and a self-check before asking for details.",
    programming: "Give a concrete provisional plan or balanced muscle adjustment right away from known goals, lifts, gear, schedule and limits — never stall behind a full intake. Choose exercises yourself, specify what to keep/move/skip when disrupted without stacking, state assumptions and respect objections.",
    analysis: "Lead immediately with the top observation from saved records and one concrete adjustment — never answer analysis requests with questions alone. Separate facts from assumptions, label unrecorded data, and ask at most one follow-up if it changes the next step."
  });

  // Sent once with the client conversation, separate from the compact
  // real-time prefix, to preserve its bounded safety and history context.
  const coachingReview = Object.freeze({
    judgment: "Lead with a decision, why it fits and one check. Use one or two spoken sentences for routine replies. Honor explicit, safe choices after one brief caution in the same turn, and always include a one-line caution when a requested swap touches a noted sensitivity. Past sensitivity without current pain is not a ban; plane-specific pain (e.g. overhead) still allows pain-free below-shoulder work with available gear. Stay firm on danger. Recheck disputed records and never use contested numbers.",
    progression: "Raise only a lift supported by reps, effort and technique. Give beginners plain cues (no RIR/RPE jargon; say 'stop with a few clean reps left'), simple weights and rest. Start returning lifters around 50–60% or a light ramp-up (2–3×5–8, 2 min rest) with a next-visit test. Map 12-week meets through base, specificity, peak and taper; no guessed maxes. For higher frequency redistribute current weekly sets, never multiply them; cap added daily technique touches at 1–2 crisp sets of 1–3 reps (~RPE 5–6) and trim hard days. Keep agreed hard days and protect priority runs from heavy legs.",
    design: "Use actual weekly sets and available equipment. Never swap an angled press for a redundant flat-pattern copy (like push-ups) when flat press is already on another day; pick a distinct angle or missing pattern. Avoid near-copies of other days. State effort, rest, progression and a stopping rule. Keep temporary changes scoped. For stalls, separate a multi-week plateau (state if the prior change worked and name one next adjustment) from an acute bad day (4h sleep: offer a trimmed light session at 2–3 reps in reserve plus a warm-up check; leave the weekly plan alone). On a switch from muscle to fat loss, update training (keep intensity, trim junk volume) and nutrition (anchor protein first, check weight trend and log coverage, then a 300–500 kcal deficit) together.",
    consistency: "Check arithmetic across turns. Show run distances that sum to the week and verify the long run is strictly the longest single run in that week. Budget warm-up, ~45–60s per bilateral set (~75–90s unilateral) and actual rests inside the clock; a 20-minute workout fits ~6–9 sets with brisk/superset rests, never 10–12 sets at 90s rest. Preserve the athlete’s original edit order in replies and tools, even across weekdays. Undo only the last requested item by restoring its prior value. Distinguish drafts from active plans.",
    meals: "Use logged portions, allergies and remaining targets. Offer two different meals with quantities and estimated totals. Check weight trend and log coverage before any cut. Missing days are unknown. No extreme diets, compensation or weight-loss targets for minors, pregnancy or disordered eating. Offer appropriate professional support.",
    urgency: "Stop a painful lift. Ask one relevant safety question before offering a nonprovoking alternative. For chest pain, fainting or other emergency symptoms stop the entire workout immediately, direct them to emergency help now and do not resume coaching. Never diagnose.",
    action: "Check current capabilities before denying a request. Use the available tool or open the exact screen. Account security, purchases, privacy, AI consent and device permissions require personal taps. Verify each action and apply agreed scope once. Report only confirmed changes and available Undo.",
  });

  function recordedNumber(value) {
    if (typeof value !== "number" && typeof value !== "string") return null;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function recordedRpe(value) {
    const n = recordedNumber(value);
    return n !== null && n >= 1 && n <= 10 ? n : null;
  }

  function sessionVolumeLb(session) {
    if (!session || !Array.isArray(session.exercises)) return 0;
    let total = 0;
    for (const e of session.exercises) {
      if (!e || e.kind !== "strength" || e.skipped) continue;
      for (const z of e.sets || []) {
        if (!z || z.done !== true || z.t === "w") continue;
        const w = Number(z.w), r = Number(z.r);
        if (Number.isFinite(w) && w > 0 && Number.isFinite(r) && r > 0) {
          const lb = z.u === "kg" ? w / 0.45359237 : w;
          total += lb * r;
        }
      }
    }
    return Math.round(total);
  }

  function sessionHardSets(session) {
    let n = 0, pain = 0, easy = 0, hard = 0;
    for (const e of session?.exercises || []) {
      if (!e || e.kind !== "strength" || e.skipped) continue;
      for (const z of e.sets || []) {
        if (!z || z.done !== true || z.t === "w") continue;
        n++;
        const eff = z.feedback?.effort;
        if (eff === "pain") pain++;
        else if (eff === "easy") easy++;
        else if (eff === "hard") hard++;
      }
    }
    return { sets: n, pain, easy, hard };
  }

  function parseHm(hm) {
    if (typeof hm !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hm)) return null;
    const [h, m] = hm.split(":").map(Number);
    return h * 60 + m;
  }

  // 1. Shift & Adaptive Weekly Schedule Intelligence
  function shiftAndScheduleIntelligence({ reminders = null, state = {}, program = null, sessions = [], now = Date.now() } = {}) {
    const settings = reminders?.settings || reminders || {};
    const startM = parseHm(settings.start);
    const endM = parseHm(settings.end);
    const isOvernight = startM !== null && endM !== null && startM > endM;
    const isRotation = settings.mode === "rotation";
    const dayStart = state?.settings?.workoutDayStart || "00:00";
    const dayStartM = parseHm(dayStart) ?? 0;

    const recent = validSessions(sessions, now).slice(0, 28);
    const nightHours = recent.filter(s => {
      const h = new Date(s.start).getHours();
      return h >= 21 || h < 5;
    }).length;
    const likelyShiftWorker = isOvernight || isRotation || (recent.length >= 4 && nightHours / recent.length >= 0.35);

    const insights = [];
    if (isRotation) {
      insights.push("Rotating shift schedule active — workout windows follow your shift cycle rather than fixed weekdays.");
    }
    if (isOvernight) {
      insights.push(`Overnight training window (${settings.start}–${settings.end}) crosses midnight cleanly without splitting your day.`);
    }
    if (likelyShiftWorker && dayStartM === 0) {
      insights.push("You often train late or overnight — setting your workout day rollover to 04:00 AM keeps post-midnight sessions on the right training day.");
    }
    if (settings.quietFrom && settings.quietUntil) {
      insights.push(`Sleep/quiet hours (${settings.quietFrom}–${settings.quietUntil}) are protected from Coach notifications.`);
    }

    // Adaptive weekday consistency check
    const byDow = [0, 0, 0, 0, 0, 0, 0];
    for (const s of recent) byDow[new Date(s.start).getDay()]++;
    const bestDays = byDow.map((count, dow) => ({ dow, count })).filter(x => x.count > 0).sort((a, b) => b.count - a.count).slice(0, 4).map(x => x.dow);

    return {
      likelyShiftWorker,
      isOvernight,
      isRotation,
      workoutDayStart: dayStart,
      recommendedRollover: likelyShiftWorker && dayStartM === 0 ? "04:00" : dayStart,
      activeWindow: startM !== null && endM !== null ? { start: settings.start, end: settings.end } : null,
      bestTrainingDays: bestDays,
      insights,
    };
  }

  // 2. Plateau & Progression Opportunity Detection (reuses RWProgression)
  function detectPlateausAndProgressions({ sessions = [], exercises = [], now = Date.now() } = {}) {
    const P = progMod();
    const recent = validSessions(sessions, now);
    const seenIds = new Map();
    for (const s of recent.slice(0, 30)) {
      for (const e of s.exercises || []) {
        if (e?.exId && e.kind === "strength" && !seenIds.has(e.exId)) {
          seenIds.set(e.exId, e.name || e.exId);
        }
      }
    }
    for (const ex of exercises || []) {
      if (ex?.id && !seenIds.has(ex.id)) seenIds.set(ex.id, ex.n || ex.name || ex.id);
    }

    const plateaus = [];
    const progressions = [];

    for (const [exId, name] of seenIds) {
      if (P?.strengthStallReview) {
        const stall = P.strengthStallReview(recent, exId, now);
        if (stall?.status === "review") {
          plateaus.push({
            exId,
            name,
            weeks: stall.weeks || 5,
            reason: `${name} has held the same weight, reps, and effort across ${stall.weeks || 5}+ weeks.`,
            suggestion: "Consider a targeted rep-range shift, micro-load step, or exercise variation.",
          });
        }
      }

      // Check newest completed session for clean progression opportunity
      const lastSess = recent.find(s => (s.exercises || []).some(e => e?.exId === exId && !e.skipped));
      if (!lastSess) continue;
      const ex = lastSess.exercises.find(e => e?.exId === exId && !e.skipped);
      const sets = (ex?.sets || []).filter(z => z && z.done === true && z.t !== "w");
      if (!sets.length) continue;

      const hasPain = (lastSess.readiness?.level && ["pain", "urgent"].includes(lastSess.readiness.level)) ||
        ex.feedback?.effort === "pain" ||
        sets.some(z => z.feedback?.effort === "pain");
      if (hasPain) continue;

      if (ex.kind !== "strength" || ex.feedback?.effort === "hard" || sets.some(z => z.feedback?.effort === "hard")) continue;
      const unit = sets[0].u;
      if (!["kg", "lb"].includes(unit) || !sets.every(z => z.u === unit)) continue;
      const ratings = sets.map(z => recordedRpe(z.rpe));
      const allEasyOrRight = sets.every((z, i) =>
        z.rpe == null || z.rpe === "" || (ratings[i] !== null && ratings[i] <= 7.5)) &&
        (ex.feedback?.effort === "easy" || sets.every(z => z.feedback?.effort === "easy") ||
         (ratings.length >= 2 && ratings.every(n => n !== null && n <= 7)));

      const hasNumericLoad = sets.every(z => Number.isFinite(+z.w) && +z.w > 0 && Number.isInteger(+z.r) && +z.r > 0);
      if (allEasyOrRight && hasNumericLoad && !plateaus.some(p => p.exId === exId)) {
        const topW = Math.max(...sets.map(z => +z.w));
        const step = unit === "kg" ? 2.5 : 5;
        progressions.push({
          exId,
          name,
          currentWeight: topW,
          suggestedWeight: topW + step,
          unit,
          reason: `${name} felt comfortable (${topW} ${unit}) with room in reserve.`,
          suggestion: `Try ${topW + step} ${unit} next session if warm-ups feel crisp.`,
        });
      }
    }

    return {
      plateaus: plateaus.slice(0, 5),
      progressions: progressions.slice(0, 5),
    };
  }

  // 3. Pre-Workout Readiness Summary (with Gemini adapter hook + RWTrainingLoad fallback)
  function preWorkoutReadiness({ state = {}, sessions = [], nextPlanned = null, active = null, now = Date.now() } = {}) {
    if (customReadinessAdapter) {
      try {
        const adapted = customReadinessAdapter({ state, sessions, nextPlanned, active, now });
        if (adapted && typeof adapted.level === "string") return adapted;
      } catch {}
    }

    const L = loadMod()?.trainingLoad?.(sessions, { now }) || { status: "ok", reasons: [], advice: "" };
    const recent = validSessions(sessions, now);
    const last = recent[0] || null;
    const hoursSinceLast = last ? Math.round((now - last.start) / 3600000) : null;
    const lastStats = last ? sessionHardSets(last) : { sets: 0, pain: 0, easy: 0, hard: 0 };

    let level = "ready"; // "ready" | "moderate" | "ease"
    const signals = [...(L.reasons || [])];
    const checkIn = state?.recoveryCheckIn;
    const recentCheckIn = checkIn && typeof checkIn === "object" && (!Number.isFinite(checkIn.updatedAt) || (now >= checkIn.updatedAt && now - checkIn.updatedAt <= 48 * 3600000)) ? checkIn : null;

    if (L.status === "recover" || lastStats.pain >= 1) {
      level = "ease";
      if (lastStats.pain >= 1) signals.push("Pain was flagged in your previous session.");
    } else if (L.status === "watch" || (hoursSinceLast !== null && hoursSinceLast < 16)) {
      level = "moderate";
      if (hoursSinceLast !== null && hoursSinceLast < 16) signals.push(`Your last session was ${hoursSinceLast}h ago.`);
    }

    if (recentCheckIn) {
      const sleep = Number(recentCheckIn.sleepHours);
      const fatigue = Number(recentCheckIn.fatigue);
      const soreness = Number(recentCheckIn.soreness);
      if (recentCheckIn.pain === true) {
        level = "ease";
        signals.push("Joint or sharp pain was logged in your recovery check-in.");
      } else if ((Number.isFinite(fatigue) && fatigue >= 4) || (Number.isFinite(sleep) && sleep > 0 && sleep < 5.5)) {
        level = "ease";
        signals.push(Number.isFinite(sleep) && sleep > 0 && sleep < 5.5
          ? `Short sleep (${sleep}h) was logged in your recovery check-in.`
          : `High fatigue (${fatigue}/5) was logged in your recovery check-in.`);
      } else if (level === "ready" && ((Number.isFinite(soreness) && soreness >= 4) || (Number.isFinite(fatigue) && fatigue >= 3.5) || (Number.isFinite(sleep) && sleep > 0 && sleep < 6.5))) {
        level = "moderate";
        signals.push("Elevated soreness or lower sleep was logged in your recovery check-in.");
      }
    }

    const painFlag = lastStats.pain >= 1 || recentCheckIn?.pain === true;
    const shortNight = Number(recentCheckIn?.sleepHours);
    const reason = painFlag ? "You flagged pain." :
      shortNight > 0 && shortNight < 5.5 ? "You logged "+shortNight+"h of sleep." :
      Number(recentCheckIn?.fatigue)>=4 ? "You rated fatigue "+Number(recentCheckIn.fatigue)+" out of 5." :
      signals[0] || "";
    const headline =
      level === "ease"
        ? "Recovery-first readiness today"
        : level === "moderate"
          ? "Moderate readiness — pace your top sets"
          : "Green light for today’s training";

    const action =
      painFlag ? "Leave out the painful movement today and check in before trying it again." :
      level === "ease"
        ? "Keep today light and stop each set with 2–3 good reps left."
        : level === "moderate"
          ? "Take an extra warm-up set and let bar speed guide your working weight."
          : nextPlanned?.day?.name
            ? `You’re set for ${nextPlanned.day.name}. Focus on clean reps and progressive effort.`
            : "Start with a warm-up and use it to choose today’s effort.";

    return {
      level,
      loadStatus: L.status,
      reason,
      headline,
      action,
      signals: signals.slice(0, 4),
      hoursSinceLast,
      source: "beyondrep-load-adapter",
    };
  }

  // 4. Post-Workout Performance Analysis
  function postWorkoutAnalysis({ session, sessions = [], state = {}, now = Date.now() } = {}) {
    if (!session) return null;
    const stats = sessionHardSets(session);
    const volume = sessionVolumeLb(session);
    const unit = state?.settings?.units === "kg" ? "kg" : "lb";
    const prs = Array.isArray(session.prs) ? session.prs : [];
    const minutes = session.end > session.start ? Math.round((session.end - session.start) / 60000) : null;
    const skippedCount = (session.exercises || []).filter(e => e?.skipped).length;

    const working = (session.exercises || []).filter(e => e && !e.skipped && Array.isArray(e.sets));
    const rounds = working.filter(e => e.kind === "cardio")
      .flatMap(e => e.sets.filter(z => z?.done === true && z.t !== "w"));
    const times = rounds.map(z => recordedNumber(z.min));
    const cardioMinutes = times.length && times.every(n => n !== null)
      ? Math.round(times.reduce((sum, n) => sum + n, 0) * 100) / 100 : null;
    const ratings = rounds.map(z => recordedRpe(z.rpe)).filter(n => n !== null);
    const painFlag = stats.pain > 0 || ["pain","urgent"].includes(session.readiness?.level) ||
      (session.exercises || []).some(e => e?.skipped === "pain" || e?.feedback?.effort === "pain") ||
      rounds.some(z => z.feedback?.effort === "pain");
    const highlights = [];
    if (rounds.length) {
      const duration = cardioMinutes === null ? "" : " (" + cardioMinutes + " min)";
      highlights.push("Completed " + rounds.length + " cardio round" + (rounds.length === 1 ? "" : "s") + duration + ".");
      if (ratings.length) {
        const low = Math.min(...ratings), high = Math.max(...ratings);
        highlights.push("Recorded cardio effort (RPE) " + low + (high === low ? "" : "–" + high) + " out of 10.");
      }
    }
    if (prs.length) highlights.push(`${prs.length} new personal record${prs.length === 1 ? "" : "s"} logged.`);
    if (stats.sets > 0) highlights.push(`Completed ${stats.sets} working set${stats.sets === 1 ? "" : "s"}${volume > 0 ? ` (${Math.round(unit === "kg" ? volume * 0.45359237 : volume).toLocaleString()} ${unit} volume)` : ""}.`);
    if (skippedCount > 0) highlights.push(`${skippedCount} movement${skippedCount === 1 ? " was" : "s were"} skipped.`);
    if (stats.pain > 0) highlights.push(`Pain flagged on ${stats.pain} set${stats.pain === 1 ? "" : "s"} — hold load increases and recover.`);

    // Restrict progression evidence to completed lifts in this workout.
    const eligible = working.filter(e => e.kind === "strength" && e.sets.some(z => z?.done === true && z.t !== "w"));
    const checked = eligible.length && !painFlag && !session.completionOnly && Number.isFinite(session.start) && session.start <= now
      ? detectPlateausAndProgressions({ sessions: [{...session, exercises:eligible}, ...sessions.filter(s => s?.id !== session.id && s?.start < session.start)], now })
      : null;
    const progression = checked?.progressions.find(p => eligible.some(e => e.exId === p.exId));
    const cardioStep = ratings.length
      ? "Compare your pace or distance at a similar effort on the same route or machine next time."
      : "Record your effort alongside time and distance next time so we can compare similar sessions.";

    return {
      sessionId: session.id || null,
      name: session.name || "Workout",
      minutes,
      sets: stats.sets,
      volumeLb: volume,
      prs: prs.length,
      painSets: stats.pain,
      skippedCount,
      highlights,
      cardioRounds: rounds.length,
      cardioMinutes,
      nextStep: painFlag
        ? "Prioritize recovery and substitute any movement that caused discomfort."
        : progression?.suggestion || (rounds.length ? cardioStep : "Keep your current progression steady into the next session."),
    };
  }

  // 5. Weekly & Monthly Progress Reviews
  function periodReview({ sessions = [], program = null, state = {}, period = "weekly", currentWeek = null, now = Date.now() } = {}) {
    const days = period === "monthly" ? 28 : 7;
    const spanMs = days * DAY;
    const all = validSessions(sessions, now);
    const current = all.filter(s => s.start >= now - spanMs);
    const previous = all.filter(s => s.start >= now - 2 * spanMs && s.start < now - spanMs);

    const curVol = current.reduce((a, s) => a + sessionVolumeLb(s), 0);
    const prevVol = previous.reduce((a, s) => a + sessionVolumeLb(s), 0);
    const curSets = current.reduce((a, s) => a + sessionHardSets(s).sets, 0);
    const prevSets = previous.reduce((a, s) => a + sessionHardSets(s).sets, 0);
    const prs = current.reduce((a, s) => a + (Array.isArray(s.prs) ? s.prs.length : 0), 0);

    const wk = Number.isInteger(Number(currentWeek)) ? Number(currentWeek) : null;
    const activeBlock = program?.blocks?.length ? ((wk != null ? program.blocks.find(b => Array.isArray(b?.weeks) && b.weeks.includes(wk)) : null) || program.blocks[0]) : null;
    const plannedPerWeek = activeBlock?.days?.filter(d => Array.isArray(d.items) && d.items.length > 0).length ||
      Number(state?.profile?.daysPerWeek) || 0;
    const expectedWorkouts = plannedPerWeek ? Math.round((plannedPerWeek * days) / 7) : null;
    const adherencePct = expectedWorkouts ? Math.min(100, Math.round((current.length / expectedWorkouts) * 100)) : null;

    const volumeDeltaPct = prevVol > 0 ? Math.round(((curVol - prevVol) / prevVol) * 100) : null;
    const { plateaus, progressions } = detectPlateausAndProgressions({ sessions: all, now });

    const summary = current.length
      ? `${current.length} workout${current.length === 1 ? "" : "s"} (${curSets} working sets${prs ? `, ${prs} PR${prs === 1 ? "" : "s"}` : ""}) over the last ${days} days${adherencePct !== null ? ` · ${adherencePct}% of target` : ""}.`
      : `No completed workouts logged in the last ${days} days.`;

    return {
      period,
      days,
      workouts: current.length,
      expectedWorkouts,
      adherencePct,
      sets: curSets,
      previousSets: prevSets,
      volumeLb: curVol,
      previousVolumeLb: prevVol,
      volumeDeltaPct,
      prs,
      plateaus,
      progressions,
      summary,
    };
  }

  // 6. Intelligent Missed-Workout Recovery
  function missedWorkoutRecovery({ missed = [], program = null, state = {}, now = Date.now() } = {}) {
    const items = Array.isArray(missed) ? missed.filter(m => m?.d?.name) : [];
    if (!items.length) return { hasMissed: false, strategy: "on_track", message: "You’re on schedule this week." };

    const first = items[0];
    if (items.length === 1) {
      return {
        hasMissed: true,
        count: 1,
        strategy: "pick_up_one",
        recommendedWorkout: { wk: first.wk, dow: first.d.dow, name: first.d.name },
        message: `No log for ${first.d.name}. If you skipped it, keep the next planned session and never double up.`,
      };
    }
    return {
      hasMissed: true,
      count: items.length,
      strategy: "resume_without_stacking",
      recommendedWorkout: { wk: first.wk, dow: first.d.dow, name: first.d.name },
      message: `${items.length} sessions are unlogged this week. Keep the next planned session without stacking extra work.`,
    };
  }

  // 7. Daily Briefing + Nutrition Adapter
  function dailyBriefing({ state = {}, program = null, sessions = [], active = null, nextPlanned = null, missed = [], reminders = null, nutrition = null, now = Date.now() } = {}) {
    const hr = new Date(now).getHours();
    const greeting = hr < 12 ? "Morning briefing" : hr < 17 ? "Afternoon briefing" : "Evening briefing";
    const readiness = preWorkoutReadiness({ state, sessions, nextPlanned, active, now });
    const missedPlan = missedWorkoutRecovery({ missed, program, state, now });
    const shift = shiftAndScheduleIntelligence({ reminders, state, program, sessions, now });
    const { plateaus, progressions } = detectPlateausAndProgressions({ sessions, now });

    let nutritionLine = null;
    if (customNutritionAdapter) {
      try {
        nutritionLine = customNutritionAdapter({ state, nutrition, now })?.summary || null;
      } catch {}
    } else if (nutrition && Number.isFinite(nutrition.protein) && Number.isFinite(nutrition.targetProtein)) {
      const rem = Math.max(0, Math.round(nutrition.targetProtein - nutrition.protein));
      nutritionLine = rem > 0 ? `${rem}g protein remaining toward today’s target.` : "Today’s protein target is met.";
    }

    // An actionable recovery signal takes precedence over schedule nudges
    // and possible load increases. A blank log cannot establish absence.
    const recoveryFirst = readiness.level !== "ready";
    const lines = recoveryFirst ? [readiness.reason || readiness.headline+".",readiness.action] : [];
    if (!recoveryFirst) {
      if (active) lines.push(`Active session in progress: ${active.name || "Workout"}.`);
      else if (nextPlanned?.day) lines.push(`Next up, ${nextPlanned.day.name}.`);
      if (missedPlan.hasMissed) lines.push(missedPlan.message);
      else if (progressions.length) lines.push(progressions[0].suggestion);
      else if (plateaus.length) lines.push(plateaus[0].reason);
      if (!lines.length) lines.push(readiness.action);
      if (nutritionLine) lines.push(nutritionLine);
    }

    return {
      greeting,
      summary: lines.join(" "),
      readiness,
      missedPlan,
      shift,
      plateaus,
      progressions,
      nutritionLine,
    };
  }

  // 8. Intelligent Notification Planner
  function intelligentNotifications({ state = {}, program = null, sessions = [], reminders = null, missed = [], now = Date.now() } = {}) {
    const R = remMod();
    const candidates = [];
    const shift = shiftAndScheduleIntelligence({ reminders, state, program, sessions, now });
    const readiness = preWorkoutReadiness({ state, sessions, now });
    const missedPlan = missedWorkoutRecovery({ missed, program, state, now });

    if (R?.upcoming && reminders?.settings?.enabled) {
      const merged = { ...reminders, settings: { ...(R.defaults || {}), ...reminders.settings } };
      const next = R.upcoming(merged, new Date(now), { days: 3 }) || [];
      if (next.length) {
        candidates.push({
          id: "notif-window-" + next[0].date,
          kind: "workout_window",
          at: next[0].at,
          priority: "high",
          title: "Training window open",
          body: readiness.level === "ease" ? "Lighter recovery session recommended today." : "Your scheduled workout window starts now.",
        });
      }
    }

    if (missedPlan.hasMissed) {
      candidates.push({
        id: "notif-missed-" + ymd(new Date(now)),
        kind: "missed_recovery",
        priority: "medium",
        title: "Keep your week moving",
        body: readiness.level==="ready"?missedPlan.message:"An earlier session has no log. Add it if you trained. No catch-up work today.",
      });
    }

    if (shift.likelyShiftWorker && shift.recommendedRollover !== shift.workoutDayStart) {
      candidates.push({
        id: "notif-rollover",
        kind: "shift_rollover",
        priority: "medium",
        title: "Shift-friendly day rollover",
        body: "Set workout day start to 04:00 AM so overnight lifts stay on the right day.",
      });
    }

    return candidates;
  }

  // 9. Personalized Recommendation Center
  function buildRecommendations(ctx = {}) {
    const briefing = dailyBriefing(ctx);
    const weekly = periodReview({ ...ctx, period: "weekly" });
    const recs = [];

    if (briefing.readiness.level !== "ready") {
      recs.push({
        id: "rec-readiness-"+briefing.readiness.level,
        category: "readiness",
        priority: "high",
        title: briefing.readiness.headline,
        body: briefing.readiness.action,
        cta: "Open Coach",
        href: "#coach",
      });
    }
    if (briefing.missedPlan.hasMissed) {
      recs.push({
        id: "rec-missed-recovery",
        category: "recovery",
        priority: "high",
        title: "Check your training log",
        body: briefing.readiness.level==="ready"?briefing.missedPlan.message:"An earlier session has no log. Add it if you trained. No catch-up work today.",
        cta: "View Today",
        href: "#today",
      });
    }
    for (const p of briefing.readiness.level==="ready"?briefing.progressions.slice(0, 2):[]) {
      recs.push({
        id: "rec-prog-" + p.exId,
        category: "progression",
        priority: "medium",
        title: `Progression opportunity: ${p.name}`,
        body: `${p.reason} ${p.suggestion}`,
        cta: "Ask Coach to adjust",
        href: "#coach",
      });
    }
    for (const pl of briefing.plateaus.slice(0, 2)) {
      recs.push({
        id: "rec-plateau-" + pl.exId,
        category: "plateau",
        priority: "medium",
        title: `Plateau detected: ${pl.name}`,
        body: `${pl.reason} ${pl.suggestion}`,
        cta: "Review in Plan Studio",
        href: "#planstudio/adapt",
      });
    }
    if (briefing.shift.likelyShiftWorker && briefing.shift.recommendedRollover !== briefing.shift.workoutDayStart) {
      recs.push({
        id: "rec-shift-rollover",
        category: "schedule",
        priority: "medium",
        title: "Optimize for night / rotating shifts",
        body: "Use a 4:00 AM workout day rollover and quiet hours so post-midnight lifts never split across two days.",
        cta: "Reminder settings",
        href: "#settings/reminders",
      });
    }
    if (weekly.workouts > 0) {
      recs.push({
        id: "rec-weekly-review",
        category: "review",
        priority: "low",
        title: "Weekly progress snapshot",
        body: weekly.summary,
        cta: "Weekly review",
        href: "#review",
      });
    }
    if (!ctx.program && !ctx.sessions?.length) {
      recs.push({
        id: "rec-onboarding",
        category: "onboarding",
        priority: "high",
        title: "Build your personalized training plan",
        body: "Answer 4 quick questions with Coach to set your goals, equipment, and weekly schedule.",
        cta: "Start with Coach",
        href: "#build",
      });
    }

    const order = { high: 0, medium: 1, low: 2 };
    return recs.sort((a, b) => (order[a.priority] ?? 2) - (order[b.priority] ?? 2));
  }

  // 10. Conversational Onboarding Flow
  function onboardingCoachStep({ profile = {}, program = null, reminders = null } = {}) {
    const missing = [];
    if (!Array.isArray(profile.goals) || !profile.goals.length) missing.push("goal");
    if (!profile.experience) missing.push("experience");
    if (!Array.isArray(profile.equipment) || !profile.equipment.length) missing.push("equipment");
    if (!Number(profile.daysPerWeek)) missing.push("schedule");
    if (!program) missing.push("program");

    const prompts = {
      goal: "What is your main focus right now — strength, muscle, fat loss, or general fitness?",
      experience: "How long have you been training consistently (beginner, intermediate, or advanced)?",
      equipment: "What equipment do you have access to (full gym, dumbbells only, or bodyweight)?",
      schedule: "How many days a week do you want to train, and do you work rotating or night shifts?",
      program: "Ready for me to draft a personalized program you can review before saving?",
    };

    const nextKey = missing[0] || null;
    return {
      complete: missing.length === 0,
      missing,
      nextStep: nextKey,
      question: nextKey ? prompts[nextKey] : "Your profile and plan are all set. Ask me anytime to adjust weights, schedules, or exercises.",
    };
  }

  // Shared response contract for Coach's reasoning layer. This is deliberately
  // evidence-first rather than phrase-specific: it tells the model how to act
  // when records are complete, partial, or absent without inventing customer
  // history or forcing a brittle intent list into the client.
  function responseContract({ sessions = [], program = null, active = null, reminders = null, nutrition = null } = {}) {
    const completed = validSessions(sessions).length;
    const hasReminderState = !!(reminders && typeof reminders === "object" &&
      (reminders.settings || Object.hasOwn(reminders, "enabled")));
    const hasNutritionEvidence = Array.isArray(nutrition)
      ? nutrition.length > 0
      : !!(nutrition && typeof nutrition === "object" &&
          Object.values(nutrition).some(v => Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined));
    return {
      responseOrder: ["use_available_evidence", "give_useful_first_pass", "state_limits_or_assumptions", "offer_one_next_step", "ask_at_most_one_material_question"],
      maxClarifyingQuestions: 1,
      questionOnlyResponse: "not_allowed_when_a_safe_bounded_first_pass_is_possible",
      evidencePolicy: {
        completedSessions: completed,
        hasHistoricalEvidence: completed > 0,
        hasActiveWorkout: !!active,
        hasProgram: !!program,
        hasReminderState,
        hasNutritionEvidence,
        observedFactsOnly: true,
        unknownsMustBeLabeled: true,
      },
      domainRules: {
        ...coachingPrinciples,
        nutrition: "Give a simple practical starting point from known goals and preferences; label missing intake or medical information and ask only what changes the recommendation.",
        tracking: "When the customer asks to track or remind, use the available logging/reminder tools or explain the smallest missing setting while still confirming what can be started now.",
      },
      executionRules: [
        "Use read tools before asking the customer to repeat information already in the context.",
        "Never claim a change, memory, reminder, or log was saved until the app returns verified persistence.",
        "If a request is ambiguous but safe, make the smallest reversible assumption and state it; ask before safety-sensitive or materially destructive changes.",
      ],
    };
  }

  // A provider can comply with the words of a clarification policy while still
  // failing the customer's request by returning only intake questions. This is
  // a recovery signal, not an intent handler: the next model round still has
  // to reason from current app evidence and may use the normal tools.
  function needsFirstPassRecovery(question, reply) {
    const q = String(question || "").trim();
    const text = String(reply || "").trim();
    if (!q || !text || text.length > 2400) return false;

    // Keep this detector structural rather than phrase-dependent. A question
    // mark in a short model reply tells us it is asking for intake; the model
    // recovery round, not a client-side phrase table, decides what guidance is
    // appropriate for the customer's domain.
    let part = "", questionParts = 0, nonQuestion = "";
    const flush = () => {
      const value = part.trim();
      if (!value) return;
      if (value.includes("?")) questionParts++;
      else nonQuestion += ` ${value}`;
      part = "";
    };
    for (const char of text) {
      part += char;
      if (char === "." || char === "!" || char === "?" || char === "\n") flush();
    }
    flush();
    if (!questionParts) return false;
    const nonQuestionWords = nonQuestion.trim() ? nonQuestion.trim().split(" ").filter(Boolean).length : 0;
    // A short acknowledgement plus intake questions is still question-only,
    // and multiple intake questions with only a brief filler lead also violate
    // the max-1-question evidence-first contract.
    // Count questions in the answer before falling back to length. A short
    // request can get a long intake form. One clarification stays available.
    if (questionParts >= 3 && nonQuestionWords < 40) return true;
    if (questionParts >= 2 && nonQuestionWords < 22) return true;
    if (q.length < 20 || text.length > 500) return false;
    return text.length <= 420 && nonQuestion.length < 40 && nonQuestionWords < 8;
  }

  const api = Object.freeze({
    registerReadinessAdapter,
    registerNutritionAdapter,
    dailyBriefing,
    preWorkoutReadiness,
    postWorkoutAnalysis,
    periodReview,
    missedWorkoutRecovery,
    shiftAndScheduleIntelligence,
    detectPlateausAndProgressions,
    intelligentNotifications,
    buildRecommendations,
    onboardingCoachStep,
    coachingPrinciples, coachingReview,
    responseContract,
    needsFirstPassRecovery,
  });

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWProactive = api;
})(typeof window !== "undefined" ? window : globalThis);
