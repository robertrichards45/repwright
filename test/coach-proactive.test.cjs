"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../public/coach-proactive");

const DAY = 86400000;
const NOW = new Date(2026, 11, 19, 10, 0, 0).getTime();

function makeSession({ id, daysAgo = 2, name = "Upper A", exId = "bench-press", exName = "Barbell bench press", weight = 185, reps = 8, rpe = 8, effort = "right", pain = false, setsCount = 3, prs = [], hour = 10 } = {}) {
  const start = new Date(NOW - daysAgo * DAY);
  start.setHours(hour, 0, 0, 0);
  const sets = Array.from({ length: setsCount }, () => ({
    t: "n",
    w: weight,
    u: "lb",
    r: reps,
    rpe,
    done: true,
    feedback: { effort: pain ? "pain" : effort },
  }));
  return {
    id,
    name,
    start: start.getTime(),
    end: start.getTime() + 45 * 60000,
    prs,
    exercises: [{ exId, name: exName, kind: "strength", target: { sets: setsCount, reps }, sets }],
  };
}

test("daily briefing, pre-workout readiness, and Gemini/Claude adapters integrate cleanly", () => {
  const sessions = [makeSession({ id: "s1", daysAgo: 2, effort: "easy", rpe: 6.5 })];
  const b = P.dailyBriefing({
    state: { settings: { units: "lb", workoutDayStart: "00:00" }, profile: { goals: ["strength"] } },
    sessions,
    nextPlanned: { day: { name: "Lower A" } },
    now: NOW,
  });
  assert.equal(b.greeting, "Morning briefing");
  assert.equal(b.readiness.level, "ready");
  assert.match(b.summary, /Lower A/);
  assert.ok(b.progressions.some(p => p.suggestedWeight === 190));

  // Verify Gemini scientific readiness adapter hook & Claude nutrition adapter hook
  P.registerReadinessAdapter(() => ({ level: "ease", loadStatus: "recover", headline: "Low HRV readiness", action: "Lighter recovery day", signals: ["HRV down"], source: "gemini-readiness" }));
  P.registerNutritionAdapter(() => ({ summary: "45g protein remaining today." }));
  try {
    const adapted = P.dailyBriefing({ sessions, now: NOW });
    assert.equal(adapted.readiness.source, "gemini-readiness");
    assert.equal(adapted.readiness.level, "ease");
    assert.equal(adapted.nutritionLine, "45g protein remaining today.");
  } finally {
    P.registerReadinessAdapter(null);
    P.registerNutritionAdapter(null);
  }
});

test("post-workout analysis summarizes volume, PRs, pain holds, and next progression", () => {
  const sEasy = makeSession({ id: "s-easy", daysAgo: 0, weight: 200, reps: 5, rpe: 6.5, effort: "easy", prs: [{ ex: "Squat" }] });
  const a1 = P.postWorkoutAnalysis({ session: sEasy, sessions: [sEasy], state: { settings: { units: "lb" } }, now: NOW });
  assert.equal(a1.prs, 1);
  assert.equal(a1.sets, 3);
  assert.equal(a1.volumeLb, 3000);
  assert.match(a1.nextStep, /205 lb/);

  const sPain = makeSession({ id: "s-pain", daysAgo: 0, weight: 200, reps: 5, pain: true });
  const a2 = P.postWorkoutAnalysis({ session: sPain, sessions: [sPain], state: { settings: { units: "lb" } }, now: NOW });
  assert.equal(a2.painSets, 3);
  assert.match(a2.nextStep, /recovery|discomfort/i);
});

test("weekly and monthly period reviews compare adherence, sets, and volume", () => {
  const sessions = [
    makeSession({ id: "w1", daysAgo: 1, weight: 195 }),
    makeSession({ id: "w2", daysAgo: 4, weight: 195 }),
    makeSession({ id: "p1", daysAgo: 10, weight: 185 }),
  ];
  const weekly = P.periodReview({ sessions, state: { profile: { daysPerWeek: 3 } }, period: "weekly", now: NOW });
  assert.equal(weekly.workouts, 2);
  assert.equal(weekly.sets, 6);
  assert.equal(weekly.adherencePct, 67);
  assert.ok(weekly.volumeDeltaPct > 0);

  const monthly = P.periodReview({ sessions, state: { profile: { daysPerWeek: 3 } }, period: "monthly", now: NOW });
  assert.equal(monthly.workouts, 3);
  assert.equal(monthly.days, 28);
});

test("plateau detection (RWProgression) and progression opportunities respect pain guards", () => {
  // 6 identical sessions over 35+ days with identical RPE -> plateau review
  const plateauSessions = [0, 7, 14, 21, 28, 36].map((d, i) =>
    makeSession({ id: "pl-" + i, daysAgo: d + 1, weight: 185, reps: 8, rpe: 8, effort: "right" })
  );
  const res = P.detectPlateausAndProgressions({ sessions: plateauSessions, now: NOW });
  assert.equal(res.plateaus.length, 1);
  assert.equal(res.plateaus[0].exId, "bench-press");
  assert.equal(res.progressions.length, 0);

  // Pain blocks progression suggestions
  const painSess = [makeSession({ id: "p-block", daysAgo: 1, weight: 135, reps: 10, rpe: 6, effort: "easy", pain: true })];
  assert.equal(P.detectPlateausAndProgressions({ sessions: painSess, now: NOW }).progressions.length, 0);
});

test("missed-workout recovery never stacks missed sessions", () => {
  const rec1 = P.missedWorkoutRecovery({ missed: [{ wk: 1, d: { dow: 1, name: "Push A" } }] });
  assert.equal(rec1.strategy, "pick_up_one");
  assert.match(rec1.message, /never double up/i);

  const rec2 = P.missedWorkoutRecovery({
    missed: [
      { wk: 1, d: { dow: 1, name: "Push A" } },
      { wk: 1, d: { dow: 3, name: "Pull A" } },
    ],
  });
  assert.equal(rec2.strategy, "resume_without_stacking");
  assert.equal(rec2.recommendedWorkout.name, "Push A");
});

test("rotating and night-shift schedule intelligence detects overnight patterns and recommends 4 AM rollover", () => {
  const nightSessions = [1, 3, 5, 7].map(d => makeSession({ id: "n-" + d, daysAgo: d, hour: 23 }));
  const shift = P.shiftAndScheduleIntelligence({
    reminders: { settings: { enabled: true, mode: "rotation", start: "22:00", end: "03:00", quietFrom: "07:00", quietUntil: "15:00" } },
    state: { settings: { workoutDayStart: "00:00" } },
    sessions: nightSessions,
    now: NOW,
  });
  assert.equal(shift.likelyShiftWorker, true);
  assert.equal(shift.isOvernight, true);
  assert.equal(shift.isRotation, true);
  assert.equal(shift.recommendedRollover, "04:00");
  assert.ok(shift.insights.length >= 3);
});

test("intelligent notifications, recommendation center, and conversational onboarding work end-to-end", () => {
  const nightSessions = [1, 3, 5, 7].map(d => makeSession({ id: "n-" + d, daysAgo: d, hour: 23, effort: "easy", rpe: 6 }));
  const notifs = P.intelligentNotifications({
    state: { settings: { workoutDayStart: "00:00" } },
    reminders: { settings: { enabled: true, mode: "custom", days: [0, 1, 2, 3, 4, 5, 6], start: "22:00", end: "23:59" } },
    sessions: nightSessions,
    missed: [{ wk: 1, d: { dow: 1, name: "Legs" } }],
    now: NOW,
  });
  assert.ok(notifs.some(n => n.kind === "workout_window"));
  assert.ok(notifs.some(n => n.kind === "missed_recovery"));
  assert.ok(notifs.some(n => n.kind === "shift_rollover"));

  const recs = P.buildRecommendations({
    state: { settings: { workoutDayStart: "00:00" }, profile: { daysPerWeek: 4 } },
    sessions: nightSessions,
    missed: [{ wk: 1, d: { dow: 1, name: "Legs" } }],
    now: NOW,
  });
  assert.ok(recs.length >= 3);
  assert.equal(recs[0].priority, "high");

  const s1 = P.onboardingCoachStep({ profile: {} });
  assert.equal(s1.nextStep, "goal");
  const s2 = P.onboardingCoachStep({ profile: { goals: ["strength"], experience: "intermediate", equipment: ["db"], daysPerWeek: 4 }, program: { id: "p1" } });
  assert.equal(s2.complete, true);
});

test("response contract requires useful first-pass coaching without invented evidence", () => {
  const contract = P.responseContract({ sessions: [], program: null, active: null, reminders: null, nutrition: null });
  assert.deepEqual(contract.responseOrder, [
    "use_available_evidence",
    "give_useful_first_pass",
    "state_limits_or_assumptions",
    "offer_one_next_step",
    "ask_at_most_one_material_question",
  ]);
  assert.equal(contract.maxClarifyingQuestions, 1);
  assert.equal(contract.questionOnlyResponse, "not_allowed_when_a_safe_bounded_first_pass_is_possible");
  assert.equal(contract.evidencePolicy.hasHistoricalEvidence, false);
  assert.equal(contract.evidencePolicy.observedFactsOnly, true);
  assert.equal(contract.evidencePolicy.unknownsMustBeLabeled, true);
  assert.match(contract.domainRules.form, /Never claim to have observed form/);
  assert.match(contract.domainRules.recovery, /actionable recovery guidance first/);
  assert.match(contract.domainRules.programming, /provisional plan/);
  assert.ok(contract.executionRules.some(rule => /verified persistence/.test(rule)));
});

test("response contract exposes available evidence without converting it into a script", () => {
  const session = makeSession({ id: "evidence", daysAgo: 1 });
  const contract = P.responseContract({
    sessions: [session],
    program: { id: "p1" },
    active: { name: "Today" },
    reminders: { settings: { enabled: true } },
    nutrition: { today: [{ name: "oats" }] },
  });
  assert.equal(contract.evidencePolicy.completedSessions, 1);
  assert.equal(contract.evidencePolicy.hasHistoricalEvidence, true);
  assert.equal(contract.evidencePolicy.hasProgram, true);
  assert.equal(contract.evidencePolicy.hasActiveWorkout, true);
  assert.equal(contract.evidencePolicy.hasReminderState, true);
  assert.equal(contract.evidencePolicy.hasNutritionEvidence, true);
  assert.equal(contract.evidencePolicy.observedFactsOnly, true);
});

test("first-pass recovery detects clarification-only coaching replies across domains", () => {
  assert.equal(P.needsFirstPassRecovery(
    "I've been sore for weeks and need recovery advice",
    "Can you tell me how long you have been sore and what your sleep is like?"
  ), true);
  assert.equal(P.needsFirstPassRecovery(
    "Can you analyze my running plateau and suggest what to change?",
    "I can help with that. Share your recent workouts and your usual pace?"
  ), true);
  assert.equal(P.needsFirstPassRecovery(
    "How should I improve my running?",
    "Start with two easy runs, keep one day for recovery, and track how you feel. What days are available?"
  ), false);
  assert.equal(P.needsFirstPassRecovery(
    "What should I eat before training?",
    "I don't have your medical or nutrition history, so I won't guess."
  ), false);
  assert.equal(P.needsFirstPassRecovery(
    "Can you analyze my running plateau?",
    "Which weeks should I compare?"
  ), true);
});

test("a running recap uses completed cardio and cannot borrow yesterday's bench progression",()=>{
  const bench=makeSession({id:"lift",daysAgo:2,rpe:6,effort:"easy"});
  const run={id:"run",name:"Track",start:NOW-1800000,end:NOW,exercises:[
    {exId:"outdoor-run",kind:"cardio",sets:[
      {t:"n",done:true,min:"14.5",rpe:7},{t:"n",done:true,min:9.5,rpe:"8"},
      {t:"n",done:false,min:31,rpe:10},{t:"w",done:true,min:6,rpe:10}]},
    {kind:"cardio",skipped:true,sets:[{done:true,min:60,rpe:9}]}
  ]};
  const before=JSON.stringify(run);
  const result=P.postWorkoutAnalysis({session:run,sessions:[bench],now:NOW});
  assert.equal(result.cardioMinutes,24);
  assert.equal(result.cardioRounds,2);
  assert.match(result.highlights.join(" "),/24 min/);
  assert.match(result.highlights.join(" "),/7.*8/);
  assert.doesNotMatch(result.nextStep,/bench|lb|kg|reps/i);
  assert.match(result.nextStep,/effort/i);
  assert.equal(JSON.stringify(run),before);
});

test("incomplete cardio data cannot become an invented time, and a pain flag wins over an easy lift",()=>{
  const mixed=makeSession({id:"mixed",daysAgo:0,rpe:6,effort:"easy"});
  mixed.exercises.push({kind:"cardio",exId:"bike",feedback:{effort:"pain"},sets:[{done:true,t:"n",min:"",rpe:null}]});
  const result=P.postWorkoutAnalysis({session:mixed,sessions:[mixed],now:NOW});
  assert.equal(result.cardioMinutes,null);
  assert.doesNotMatch(result.highlights.join(" "),/0 min|RPE 0/);
  assert.match(result.nextStep,/recovery|discomfort/i);
  assert.doesNotMatch(result.nextStep,/190 lb/);
});

test("blank effort, conflicting hard feedback, and mixed load units cannot justify an increase",()=>{
  for(const rpe of [null,""," ",false,0,11]){
    const s=makeSession({id:"missing",rpe,effort:"right"});
    assert.equal(P.detectPlateausAndProgressions({sessions:[s],now:NOW}).progressions.length,0,String(rpe));
  }
  const hard=makeSession({id:"hard",effort:"hard",rpe:6});
  const units=makeSession({id:"units",effort:"easy",rpe:6});
  units.exercises[0].sets[1].u="kg";
  for(const s of [hard,units])assert.equal(P.detectPlateausAndProgressions({sessions:[s],now:NOW}).progressions.length,0);
});

test("a past workout recap cannot use a later session's weight or an unrelated lift",()=>{
  const latest=makeSession({id:"later",daysAgo:1,weight:220,effort:"easy",rpe:6});
  const past=makeSession({id:"past",daysAgo:3,weight:160,effort:"hard",rpe:9});
  const unrelated=makeSession({id:"squat",daysAgo:5,exId:"squat",exName:"Squat",weight:255,effort:"easy",rpe:6});
  const recap=P.postWorkoutAnalysis({session:past,sessions:[latest,unrelated],now:NOW});
  assert.doesNotMatch(recap.nextStep,/225|260|lb|kg/);
});
