"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SYNTHETIC_ATHLETE_STATE,
  runVirtualCustomerBatch,
  buildRealCoachSystemPrompt,
  executeSeededCoachTool,
  createSyntheticAthleteFixture,
} = require("../autonomous-virtual-customers");
const { buildRepairEvalApplicationState } = require("../scripts/run-autonomous-independent-eval.cjs");

const ALL_ONE_SCORES = Object.fromEntries(
  ["understanding", "execution", "complexity", "context", "memory", "coaching", "nutrition", "personality", "proactive", "customerExperience"].map(k => [k, 1])
);

test("virtual-customer Coach prompt includes real coachSystem rules, unified tools, and seeded runs/memory/food", () => {
  const prompt = buildRealCoachSystemPrompt({ applicationState: SYNTHETIC_ATHLETE_STATE });
  // Real Coach intro & rules extracted from public/app.js + tool registry
  assert.match(prompt, /a practical fitness coach/);
  assert.match(prompt, /Only cite sessions, sets and numbers/);
  assert.match(prompt, /Proactive coaching rule:/);
  assert.match(prompt, /beyondrep_read/);
  assert.match(prompt, /beyondrep_coach_analyze/);
  assert.match(prompt, /beyondrep_memory/);
  assert.match(prompt, /beyondrep_plan_edit/);
  assert.match(prompt, /beyondrep_schedule/);
  assert.match(prompt, /beyondrep_reminders/);
  // Seeded runs, strength, memory, food, sleep, and unsaved disclosures
  assert.match(prompt, /3\.1 mi in 28:40/);
  assert.match(prompt, /bench press 3 sets of 8 at 155 lb/);
  assert.match(prompt, /right knee ached on downhill runs/i);
  assert.match(prompt, /starts intervals too fast/i);
  assert.match(prompt, /2,150 calories and 105 g protein/);
  assert.match(prompt, /2,400 calories and 150 g protein/);
  assert.match(prompt, /6 h 10 min/);
});

test("independent repair eval script preserves SYNTHETIC_ATHLETE_STATE instead of overriding with a bare string", () => {
  const state = buildRepairEvalApplicationState("owner.coach", 1);
  assert.ok(state.includes(SYNTHETIC_ATHLETE_STATE));
  assert.match(state, /3\.1 mi in 28:40/);
  assert.match(state, /right knee ached on downhill runs/i);
  assert.match(state, /2,150 calories and 105 g protein/);
  assert.match(state, /Not saved: running video/);
  assert.match(state, /owner\.coach/);
});

test("virtual-customer Coach turn executes real unified read, analyze, and review-only mutation tools against seeded records", async () => {
  const seenCoachCalls = [];
  let seenEvalPayload = null;
  let coachRound = 0;

  const customerModel = {
    name: "mock-customer",
    complete: async () => JSON.stringify({
      capability: "workout_analysis",
      style: "terse",
      goal: "Understand running plateau and check nutrition",
      firstMessage: "Why am I stuck on my 5K and am I eating enough?",
    }),
  };

  const coachModel = {
    name: "mock-coach",
    complete: async (req) => {
      seenCoachCalls.push(req);
      coachRound++;
      if (coachRound === 1) {
        return [
          "Let me inspect your runs, nutrition, and saved memory.",
          "```beyondrep-tools",
          JSON.stringify([
            { tool: "read", kind: "history" },
            { tool: "read", kind: "nutrition" },
            { tool: "read", kind: "memory" },
            { tool: "coach_analyze", mode: "running_coaching", runningGoal: "5K speed" },
            { tool: "schedule", action: "deload", week: "next" },
          ]),
          "```",
        ].join("\n");
      }
      return "Your last 5 runs were all hard (RPE 7-9, HR 163-168) with zero easy runs, and you averaged 2,150 kcal / 105 g protein vs 2,400 kcal / 150 g target. Keeping your past downhill knee ache and fast interval starts in mind, I prepared a next-week deload for your review.";
    },
  };

  const evaluatorModel = {
    name: "mock-evaluator",
    complete: async (req) => {
      seenEvalPayload = JSON.parse(req.messages[0].content);
      return JSON.stringify({ pass: true, done: true, frustrated: false, scores: ALL_ONE_SCORES, defect: null });
    },
  };

  const out = await runVirtualCustomerBatch({
    customerModel,
    coachModel,
    evaluatorModel,
    count: 1,
    maxTurns: 1,
  });

  assert.equal(out.completedConversations, 1);
  assert.equal(seenCoachCalls.length, 2, "Coach ran tool round + grounded final response");
  // Verify seeded tool results were fed back into Coach's second call
  const toolResultMsg = seenCoachCalls[1].messages.at(-1).content;
  assert.match(toolResultMsg, /syn-run-1/);
  assert.match(toolResultMsg, /2150/);
  assert.match(toolResultMsg, /Right knee ached on downhill runs/);
  assert.match(toolResultMsg, /"pending":true/);
  assert.match(toolResultMsg, /"saved":false/);
  // Verify evaluator received the real athlete state and executed tool call trace
  assert.equal(seenEvalPayload.applicationState, SYNTHETIC_ATHLETE_STATE);
  assert.equal(seenEvalPayload.toolCalls.length, 5);
  assert.equal(seenEvalPayload.toolCalls.find(t => t.tool === "schedule").pending, true);
  assert.equal(seenEvalPayload.toolCalls.find(t => t.tool === "schedule").saved, false);
});

test("executeSeededCoachTool validates arguments and serves athlete_history, exercise, and weekly_plan reads from seeded records", () => {
  const fixture = createSyntheticAthleteFixture();
  const bad = executeSeededCoachTool({ tool: "coach_analyze", mode: "invalid_mode" }, fixture);
  assert.equal(bad.ok, false);

  const athleteHist = executeSeededCoachTool({ tool: "read", kind: "athlete_history" }, fixture);
  assert.equal(athleteHist.ok, true);
  assert.ok(athleteHist.data.runs.length === 5 && athleteHist.data.strength.length === 2);

  const exRead = executeSeededCoachTool({ tool: "read", kind: "exercise", exercise: "bench press" }, fixture);
  assert.equal(exRead.ok, true);
  assert.equal(exRead.data.sessions.length, 2);
  assert.equal(exRead.data.sessions[0].exercise, "Barbell bench press");

  const weeklyPlan = executeSeededCoachTool({ tool: "coach_analyze", mode: "weekly_plan", fatigueLevel: "high" }, fixture);
  assert.equal(weeklyPlan.ok, true);
  assert.notEqual(weeklyPlan.data.strategy, "on_track", "weekly_plan must see the seeded missed Friday workout");

  const rem = executeSeededCoachTool({ tool: "reminders", action: "enable" }, fixture);
  assert.equal(rem.ok, true);
  assert.equal(rem.pending, true);
  assert.equal(rem.saved, false);
  assert.equal(fixture.pendingReviews.length, 1);
});
