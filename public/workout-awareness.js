// BeyondRep authoritative planned-vs-actual workout awareness engine.
// Pure functions shared by Today, Calendar, History, Watch, and AI Coach.
(function (root) {
  "use strict";

  const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  function parseCardioMinutes(reps) {
    const m = /(\d+(?:\.\d+)?)\s*(?:min|minute|minutes)\b/i.exec(String(reps || ""));
    return m ? Math.round(Number(m[1])) : 0;
  }

  function plannedItemsSummary(day, resolveName) {
    const items = Array.isArray(day?.items) ? day.items.filter(it => it && it.kind !== "warmup" && it.kind !== "cooldown") : [];
    const exercises = [];
    let cardioMinutes = 0;
    for (const it of items) {
      const name = typeof resolveName === "function" ? resolveName(it) : (it.n || it.ex || it.exId || "Exercise");
      const min = parseCardioMinutes(it.reps);
      if (min > 0) cardioMinutes += min;
      exercises.push({
        exId: it.exId || null,
        name,
        sets: Number(it.sets) || 1,
        reps: String(it.reps || ""),
        cardioMinutes: min,
      });
    }
    return { exercises, cardioMinutes };
  }

  function sessionMatchesPlanned(session, plannedDay, dow) {
    if (!session || !plannedDay) return false;
    if (session.dow != null && Number(session.dow) === Number(dow) && (!session.programId || !plannedDay.programId || session.programId === plannedDay.programId)) {
      return true;
    }
    const pNames = new Set((plannedDay.items || []).filter(i => i && i.kind !== "warmup").map(i => String(i.exId || i.n || "").toLowerCase()).filter(Boolean));
    if (!pNames.size) return false;
    const sExs = Array.isArray(session.exercises) ? session.exercises : [];
    let hits = 0;
    for (const e of sExs) {
      const key = String(e.exId || e.name || "").toLowerCase();
      if (key && pNames.has(key)) hits++;
    }
    return hits > 0 && hits >= Math.ceil(pNames.size * 0.5);
  }

  function unfinishedDetails(plannedDay, session, resolveName) {
    const summary = plannedItemsSummary(plannedDay, resolveName);
    if (!session || !Array.isArray(session.exercises)) {
      return {
        unfinishedExercises: summary.exercises.map(e => e.name),
        skippedExercises: [],
        unfinishedCardioMinutes: summary.cardioMinutes,
      };
    }
    const skippedExercises = [];
    const unfinishedExercises = [];
    let completedCardioMinutes = 0;

    for (const pEx of summary.exercises) {
      const logged = session.exercises.find(e =>
        (pEx.exId && e.exId && e.exId === pEx.exId) ||
        String(e.name || "").toLowerCase() === String(pEx.name || "").toLowerCase()
      );
      if (!logged) {
        unfinishedExercises.push(pEx.name);
        continue;
      }
      if (logged.skipped) {
        skippedExercises.push(pEx.name);
        unfinishedExercises.push(pEx.name);
        continue;
      }
      const sets = Array.isArray(logged.sets) ? logged.sets.filter(z => z && z.t !== "w") : [];
      const doneSets = sets.filter(z => z.done !== false && (Number(z.r) > 0 || Number(z.min) > 0));
      if (pEx.cardioMinutes > 0) {
        const loggedMin = sets.reduce((acc, z) => acc + (Number(z.min) || 0), 0);
        completedCardioMinutes += loggedMin;
        if (loggedMin > 0 && loggedMin + 1 < pEx.cardioMinutes) {
          unfinishedExercises.push(`${pEx.name} (${pEx.cardioMinutes - loggedMin} min remaining)`);
        } else if (loggedMin === 0 && doneSets.length === 0) {
          unfinishedExercises.push(pEx.name);
        }
      } else if (doneSets.length < pEx.sets) {
        unfinishedExercises.push(`${pEx.name} (${pEx.sets - doneSets.length} set${pEx.sets - doneSets.length === 1 ? "" : "s"} remaining)`);
      }
    }
    const unfinishedCardioMinutes = Math.max(0, summary.cardioMinutes - completedCardioMinutes);
    return { unfinishedExercises, skippedExercises, unfinishedCardioMinutes };
  }

  function reconcileDay({
    date,
    weekday,
    dow,
    plannedDay = null,
    moved = false,
    sessionsOnDay = [],
    activeWorkout = null,
    todayYmd,
    isDismissed = false,
    resolveName = null,
  }) {
    const isPast = date < todayYmd;
    const isToday = date === todayYmd;
    const actualList = sessionsOnDay.map(s => ({
      id: s.id || null,
      name: s.name || "Workout",
      minutes: s.end > s.start ? Math.round((s.end - s.start) / 60000) : null,
      completionOnly: !!s.completionOnly,
    }));

    if (!plannedDay) {
      return {
        date,
        weekday,
        dow,
        status: actualList.length ? "unscheduled" : "rest",
        planned: null,
        actual: actualList,
        unfinishedExercises: [],
        skippedExercises: [],
        unfinishedCardioMinutes: 0,
      };
    }

    const pInfo = {
      name: plannedDay.name || `${weekday} workout`,
      dow,
      ...plannedItemsSummary(plannedDay, resolveName),
    };

    if (moved && !sessionsOnDay.length) {
      return {
        date,
        weekday,
        dow,
        status: "rescheduled",
        planned: pInfo,
        actual: [],
        unfinishedExercises: [],
        skippedExercises: [],
        unfinishedCardioMinutes: 0,
      };
    }

    const matchedSession = sessionsOnDay.find(s => sessionMatchesPlanned(s, plannedDay, dow)) || null;
    if (matchedSession) {
      if (matchedSession.completionOnly && !Array.isArray(matchedSession.exercises)) {
        return {
          date,
          weekday,
          dow,
          status: "unknown",
          planned: pInfo,
          actual: actualList,
          unfinishedExercises: [],
          skippedExercises: [],
          unfinishedCardioMinutes: 0,
        };
      }
      const details = unfinishedDetails(plannedDay, matchedSession, resolveName);
      const isPartial = details.unfinishedExercises.length > 0 || details.skippedExercises.length > 0;
      return {
        date,
        weekday,
        dow,
        status: isPartial ? "partial" : "completed",
        planned: pInfo,
        actual: actualList,
        ...details,
      };
    }

    // Active workout in progress today counts as partial until completed.
    if (isToday && activeWorkout && sessionMatchesPlanned(activeWorkout, plannedDay, dow)) {
      const details = unfinishedDetails(plannedDay, activeWorkout, resolveName);
      return {
        date,
        weekday,
        dow,
        status: "partial",
        planned: pInfo,
        actual: [{ id: activeWorkout.id || null, name: activeWorkout.name || pInfo.name, active: true }],
        ...details,
      };
    }

    // Another workout was completed on this date instead of the scheduled one.
    if (sessionsOnDay.length > 0) {
      return {
        date,
        weekday,
        dow,
        status: isDismissed ? "completed" : "substituted",
        planned: pInfo,
        actual: actualList,
        unfinishedExercises: pInfo.exercises.map(e => e.name),
        skippedExercises: [],
        unfinishedCardioMinutes: pInfo.cardioMinutes,
      };
    }

    if (isPast && !isDismissed) {
      return {
        date,
        weekday,
        dow,
        status: "missed",
        planned: pInfo,
        actual: [],
        unfinishedExercises: pInfo.exercises.map(e => e.name),
        skippedExercises: [],
        unfinishedCardioMinutes: pInfo.cardioMinutes,
      };
    }

    return {
      date,
      weekday,
      dow,
      status: isDismissed ? "completed" : "scheduled",
      planned: pInfo,
      actual: [],
      unfinishedExercises: isToday ? pInfo.exercises.map(e => e.name) : [],
      skippedExercises: [],
      unfinishedCardioMinutes: isToday ? pInfo.cardioMinutes : 0,
    };
  }

  function buildAwareness({
    program = null,
    sessions = [],
    active = null,
    todayDate = new Date(),
    ymdFn,
    addDaysFn,
    plannedOnFn,
    sessionDayFn = null,
    resolveName = null,
    dismissedDates = {},
    missedDismissed = null,
    planActivatedOn = "",
    lookbackDays = 10,
    lookaheadDays = 7,
  } = {}) {
    const toYmd = typeof ymdFn === "function" ? ymdFn : (d => d.toISOString().slice(0, 10));
    const plusDays = typeof addDaysFn === "function" ? addDaysFn : ((d, n) => new Date(d.getTime() + n * 86400000));
    const todayYmd = toYmd(todayDate);
    const mondayKeyOf = d => {
      const offset = (d.getDay() + 6) % 7;
      return toYmd(plusDays(d, -offset));
    };

    // Index unique sessions by logical workout date (respecting shift rollover when sessionDayFn is provided)
    // so duplicate completion never occurs and post-midnight sessions land on the right training day.
    const byDate = new Map();
    const seenIds = new Set();
    for (const s of (Array.isArray(sessions) ? sessions : [])) {
      if (!s || !s.start) continue;
      if (s.id) {
        if (seenIds.has(s.id)) continue;
        seenIds.add(s.id);
      }
      const key = typeof sessionDayFn === "function" ? sessionDayFn(s) : toYmd(new Date(s.start));
      if (!key) continue;
      if (!byDate.has(key)) byDate.set(key, []);
      byDate.get(key).push(s);
    }

    const days = [];
    for (let offset = -lookbackDays; offset <= lookaheadDays; offset++) {
      const d = plusDays(todayDate, offset);
      const dateStr = toYmd(d);
      const dow = d.getDay();
      const weekday = DOW[dow];
      const o = program && typeof plannedOnFn === "function" ? plannedOnFn(program, d) : null;
      const plannedDay = o?.day ? { ...o.day, programId: program?.id } : null;
      const weekDismissed = missedDismissed && typeof missedDismissed === "object" ? missedDismissed[mondayKeyOf(d)] : null;
      const dismissedByWeek = Array.isArray(weekDismissed) && weekDismissed.includes(dow);
      const beforeActivation = Boolean(planActivatedOn && dateStr < planActivatedOn);
      const rec = reconcileDay({
        date: dateStr,
        weekday,
        dow,
        plannedDay,
        moved: !!o?.moved,
        sessionsOnDay: byDate.get(dateStr) || [],
        activeWorkout: offset === 0 ? active : null,
        todayYmd,
        isDismissed: Boolean(dismissedDates?.[dateStr] || dismissedByWeek || beforeActivation),
        resolveName,
      });
      days.push(rec);
    }

    const outstanding = days.filter(r =>
      r.date < todayYmd && (r.status === "missed" || r.status === "substituted" || r.status === "partial")
    );

    const summaryForCoach = {
      today: todayYmd,
      outstanding: outstanding.map(r => ({
        date: r.date,
        weekday: r.weekday,
        day: r.weekday,
        dow: r.dow,
        status: r.status,
        name: r.planned?.name,
        missedWorkout: r.planned?.name,
        actualDone: r.actual.map(a => a.name),
        unfinishedExercises: r.unfinishedExercises,
        unfinishedCardioMinutes: r.unfinishedCardioMinutes || undefined,
      })),
      upcoming: days.filter(r => r.date >= todayYmd).slice(0, 7).map(r => ({
        date: r.date,
        weekday: r.weekday,
        status: r.status,
        workout: r.planned ? r.planned.name : "rest",
      })),
    };

    return { days, outstanding, summaryForCoach };
  }

  const api = {
    parseCardioMinutes,
    plannedItemsSummary,
    sessionMatchesPlanned,
    unfinishedDetails,
    reconcileDay,
    buildAwareness,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWWorkoutAwareness = api;
})(typeof window === "undefined" ? globalThis : window);
