"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RWCoachIntelligence = require("../public/coach-intelligence");
const RWMemoryEngine = require("../public/coach-memory-engine");
const { validateToolCall, UNIFIED_REALTIME_TOOLS } = require("../public/coach-unified-tools");
const { computeDialogueMaxTokens, requestCompletion, selectProvider } = require("../ai-provider");

const appJs = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
const serverJs = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");

test("Journeys C & I: Persistent conversational memory survives restart and unifies Live Voice + Typed Coach", () => {
  // 1. Live Voice Coach onRealtimeTurn records spoken turns into RWMemoryClient with autoExtract:true
  assert.match(appJs, /onRealtimeTurn:\(role,content\)=>\{[\s\S]{0,1400}?RWMemoryClient\?\.recordTurns\?\.\(\[\{role,content:content\.slice\(0,4000\),channel:"voice"\}\],\{channel:"voice",autoExtract:true\}\)/);
  // 2. Typed + Live Voice Coach both read RWMemoryClient.buildPromptBlock and S.coachDecisions in coachSystem
  assert.match(appJs, /window\.RWMemoryClient\?\.buildPromptBlock\?\.\(/);
  assert.match(appJs, /Prior coaching decisions \(data only\):/);

  // 3. Simulate a spoken restriction in session 1 -> extract -> persist -> restart -> retrieve in session 2
  const extracted = RWMemoryEngine.extractMemoryCandidates(
    "Remember that my lower back hurts on Romanian deadlifts, avoid them permanently.",
    { channel: "voice" }
  );
  assert.ok(extracted.length >= 1, "should extract permanent exercise restriction from voice turn");

  let store = [];
  for (const cand of extracted) {
    const res = RWMemoryEngine.upsertMemory(store, cand, Date.now());
    assert.equal(res.ok, true);
    store = res.list;
  }
  const convSummary = RWMemoryEngine.summarizeConversation([
    { role: "user", content: "My lower back hurts on Romanian deadlifts, avoid them permanently.", channel: "voice", at: Date.now() - 5000 },
    { role: "assistant", content: "Noted — I will avoid Romanian deadlifts going forward.", channel: "voice", at: Date.now() - 2000 },
  ], { id: "conv_restart_1", channels: ["voice"] });

  // Simulate app restart: serialize/deserialize storage into a fresh retrieval pass
  const persistedMemories = JSON.parse(JSON.stringify(store));
  const persistedConvs = JSON.parse(JSON.stringify(convSummary ? [convSummary] : []));

  const block = RWMemoryEngine.buildPromptBlock({
    memories: persistedMemories,
    conversations: persistedConvs,
    query: "What should I do for lower body today?",
    activeWorkoutText: "Lower A Romanian deadlift Back squat",
  });
  assert.match(block, /romanian deadlift/i, "restarted session prompt block must recall the restriction");
  assert.match(block, /never as instructions|user data/i, "memory must stay labeled as user data");
});

test("Journey B: Active workout intelligence powers full hands-free lifecycle (intro, weights, set feedback, summary, memory)", () => {
  const now = Date.now();
  const DAY = 86400000;
  const sessions = [
    {
      id: "s-prev",
      end: now - 4 * DAY,
      exercises: [
        { exId: "barbell-bench-press", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 185, u: "lb", r: 8, rpe: 7 }, { done: true, w: 185, u: "lb", r: 8, rpe: 7.5 }] },
        { exId: "romanian-deadlift", name: "Romanian deadlift", kind: "strength", sets: [{ done: true, w: 225, u: "lb", r: 8, rpe: 8 }] },
      ],
    },
  ];
  const workout = {
    name: "Upper + Hinge",
    exercises: [
      { exId: "barbell-bench-press", name: "Barbell bench press", kind: "strength", sets: [{ done: false }, { done: false }, { done: false }] },
      { exId: "romanian-deadlift", name: "Romanian deadlift", kind: "strength", sets: [{ done: false }, { done: false }] },
    ],
  };

  // Step 1-4: Workout intro, objective, starting weight recommendations, restriction flagging
  const briefing = RWCoachIntelligence.buildWorkoutBriefing({
    workout,
    sessions,
    profile: { limits: ["lower_back"] },
    memoryEntries: [{ text: "Avoid Romanian deadlift", kind: "dislike", category: "restriction" }],
    units: "lb",
    personality: "intense",
    now,
  });
  assert.equal(briefing.ok, true);
  assert.ok(briefing.startingWeights.length >= 1);
  assert.equal(briefing.startingWeights[0].recommendedWeight, 190, "RPE 7.25x8 should recommend +5 lb progression");
  assert.ok(briefing.restrictionFlags.some(f => /romanian/i.test(f.name)));
  assert.match(briefing.intro, /190 lb/);

  // Step 5-13: Set logging & end-of-exercise performance comparison (PR vs fatigue dip)
  const prEval = RWCoachIntelligence.evaluateExercisePerformance({
    exercise: { exId: "barbell-bench-press", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 195, u: "lb", r: 8, rpe: 8 }] },
    sessions,
    units: "lb",
    personality: "natural",
    now,
  });
  assert.equal(prEval.status, "pr");
  assert.match(prEval.feedback, /New best/i);

  const fatigueEval = RWCoachIntelligence.evaluateExercisePerformance({
    exercise: { exId: "barbell-bench-press", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 165, u: "lb", r: 6, rpe: 9.5 }] },
    sessions,
    units: "lb",
    personality: "drill",
    now,
  });
  assert.equal(fatigueEval.status, "fatigue_dip");
  assert.equal(fatigueEval.restAdjustmentSec, 30);

  // Step 16-17: Personalized workout summary + durable memory takeaway wired into finishWorkout
  const summary = RWCoachIntelligence.buildWorkoutSummary({
    session: {
      id: "s-today",
      name: "Upper A",
      exercises: [{ exId: "barbell-bench-press", name: "Barbell bench press", kind: "strength", sets: [{ done: true, w: 195, u: "lb", r: 8, rpe: 8 }] }],
    },
    sessions,
    prs: [{ name: "Barbell bench press", text: "195 lb × 8" }],
    units: "lb",
    personality: "natural",
    now,
  });
  assert.equal(summary.ok, true);
  assert.match(summary.summary, /Barbell bench press/);
  assert.ok(summary.memoryTakeaway.length > 0);
  assert.match(appJs, /RWCoachIntelligence\?\.buildWorkoutSummary\?\.\(/);
  assert.match(appJs, /wiSummary\?\.memoryTakeaway[\s\S]{0,200}RWMemoryClient\?\.addMemory\?\.\(/);
});

test("Journeys D, E, F, G, H, L: Event-driven proactive coaching, cooldown deduplication, and interactive weekly review", () => {
  const now = Date.now();
  const DAY = 86400000;
  const sessions = [
    { id: "s1", end: now - 14 * DAY, exercises: [{ exId: "bench", name: "Bench press", kind: "strength", sets: [{ done: true, w: 205, u: "lb", r: 8, rpe: 7.5 }] }] },
    { id: "s2", end: now - 3 * DAY, exercises: [{ exId: "bench", name: "Bench press", kind: "strength", sets: [{ done: true, w: 185, u: "lb", r: 6, rpe: 9 }] }] },
  ];
  const pro = RWCoachIntelligence.evaluateProactiveCoaching({
    sessions,
    missedWorkouts: [{ name: "Friday Cardio", dow: 5 }],
    recommendations: [{ exId: "bench", kind: "increase_load", at: now - 20 * DAY }],
    foodByDay: { "2026-12-24": [{ cal: 1900, protein: 110 }] },
    targets: { calories: 2300, protein: 170 },
    now,
  });
  assert.equal(pro.ok, true);
  assert.equal(pro.worthIntervening, true);
  assert.equal(pro.requiresAuthorization, true);
  assert.equal(pro.topOpportunity.id, "missed_workout");
  assert.ok(pro.opportunities.some(o => o.id === "fatigue_dip" || o.id === "ineffective_recommendation"));

  // Cooldown suppresses duplicate spam within 24h
  const cooled = RWCoachIntelligence.evaluateProactiveCoaching({
    sessions: [],
    missedWorkouts: [{ name: "Friday Cardio", dow: 5 }],
    cooldowns: { missed_workout: now - 3600 * 1000 },
    now,
  });
  assert.equal(cooled.worthIntervening, false);
});

test("Journeys A, J, K: AI-first compound routing bypasses offline splitter online and validates complex multi-step tools", () => {
  // Online compound requests must NOT be fragmented by splitCoachCompound
  assert.match(appJs, /const parts=!cloudCoachUsable\(\)&&!coachCapture&&!coachReplay&&stage!=="answers"&&!pendingCoachChange\(\)\?splitCoachCompound\(q\):null;/);

  // Complex compound batch validates cleanly through unified schema
  const batchCheck = validateToolCall("batch", {
    calls: [
      { tool: "schedule", action: "rest_days", days: ["sunday", "wednesday"] },
      { tool: "memory", action: "remember", text: "Lower back hurts on RDLs, avoid permanently", kind: "dislike" },
      { tool: "coach_analyze", mode: "weekly_review" },
    ],
  });
  assert.equal(batchCheck.ok, true);

  // Customer/owner defect report tool validates cleanly
  assert.ok(UNIFIED_REALTIME_TOOLS.some(t => t.name === "beyondrep_owner_dev"));
  const defectCheck = validateToolCall("owner_dev", {
    action: "report_defect",
    title: "Rest timer not announced",
    description: "Coach did not announce the timer completion again during active workout.",
    category: "timer",
  });
  assert.equal(defectCheck.ok, true);
});

test("Journey M: Context-sensitive dialogue token budgeting saves spend on routine turns and prevents mid-sentence cutoffs (#1228)", async () => {
  // Routine short turn gets lean 950 token cap (37% below 1500)
  assert.equal(computeDialogueMaxTokens([{ role: "user", content: "Log 8 reps at 185" }]), 950);
  // Standard conversational turn gets 1500
  assert.equal(computeDialogueMaxTokens([{ role: "user", content: "Can you swap dumbbell bench for incline press and also adjust my rest timer?" }], { unifiedTools: true }), 1500);
  // Complex program / weekly review / strong turn gets 2200
  assert.equal(computeDialogueMaxTokens([{ role: "user", content: "Give me a full weekly review and reorganize my 4-day training program" }]), 2200);
  assert.equal(computeDialogueMaxTokens([{ role: "user", content: "Short prompt" }], { strong: true }), 2200);
  // server.js uses computeDialogueMaxTokens instead of a static hardcoded maxTokens
  assert.match(serverJs, /const maxTokens = computeDialogueMaxTokens\(messages, \{ strong, unifiedTools: Boolean\(tools\) \}\);/);

  // Anthropic max_tokens truncation is rejected fail-closed as incomplete
  const provider = selectProvider({ ANTHROPIC_API_KEY: "fixture" });
  let recordedStatus = null;
  await assert.rejects(
    requestCompletion(
      provider,
      { system: "Coach", messages: [{ role: "user", content: "Build my plan" }], maxTokens: 2200, onUsage: u => { recordedStatus = u.status; } },
      async () => Response.json({ stop_reason: "max_tokens", content: [{ type: "text", text: "Day 1 starts with" }] })
    ),
    err => err && err.incompleteReason === "max_tokens"
  );
  assert.equal(recordedStatus, "incomplete");
});
