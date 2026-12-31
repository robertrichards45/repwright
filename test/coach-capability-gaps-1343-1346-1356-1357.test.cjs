"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../public/coach-unified-tools.js");
const CI = require("../public/coach-intelligence.js");
const { coachingPrinciples } = require("../public/coach-proactive.js");
const {
  SYNTHETIC_ATHLETE_STATE,
  createOpenAITextAdapter,
} = require("../autonomous-virtual-customers.js");
const {
  createSyntheticAthleteFixture,
  buildRealCoachSystemPrompt,
  executeSeededCoachTool,
  runCoachTurnWithTools,
} = require("../virtual-customer-coach-harness.js");

test("#1357: beyondrep_memory normalizes common action/text aliases while preserving strict rejection of empty or bogus calls", () => {
  const saved = U.validateToolCall("beyondrep_memory", { action: "save", note: "I train at 6am on weekdays", category: "schedule" });
  assert.equal(saved.ok, true);
  assert.equal(saved.call.action, "remember");
  assert.equal(saved.call.text, "I train at 6am on weekdays");
  assert.equal(saved.call.category, "schedule");

  const added = U.validateToolCall("beyondrep_memory", { action: "add", content: "Prefer dumbbells for incline press" });
  assert.equal(added.ok, true);
  assert.equal(added.call.action, "remember");
  assert.equal(added.call.text, "Prefer dumbbells for incline press");

  const removed = U.validateToolCall("beyondrep_memory", { action: "delete", text: "knee injury" });
  assert.equal(removed.ok, true);
  assert.equal(removed.call.action, "forget");

  assert.equal(U.validateToolCall("beyondrep_memory", { action: "save", text: "" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_memory", { action: "unknown_op", text: "hello" }).ok, false);

  const fx = createSyntheticAthleteFixture();
  const res = executeSeededCoachTool({ tool: "memory", action: "save", note: "Prefer 6am weekday sessions" }, fx);
  assert.equal(res.ok, true);
  assert.equal(res.pending, true);
  assert.equal(fx.pendingReviews.length, 1);
  assert.equal(fx.pendingReviews[0].call.action, "remember");
});

test("#1356 & #1357: virtual-customer coach adapter forwards UNIFIED_REALTIME_TOOLS natively and harness supports schema-repair retries", async () => {
  const origFetch = global.fetch;
  const capturedBodies = [];
  global.fetch = async (_url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    return Response.json({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "Done." }] }],
    });
  };
  try {
    const coachAdapter = createOpenAITextAdapter({ key: "test-key", model: "gpt-4.1-mini", role: "coach" });
    await coachAdapter.complete({ system: "Coach", messages: [{ role: "user", content: "Save my 6am habit" }] });
    assert.equal(capturedBodies.length, 1);
    assert.ok(Array.isArray(capturedBodies[0].tools) && capturedBodies[0].tools.length === U.UNIFIED_REALTIME_TOOLS.length, "coach adapter must pass native unified tools");

    const customerAdapter = createOpenAITextAdapter({ key: "test-key", model: "gpt-4.1-mini", role: "customer" });
    await customerAdapter.complete({ system: "Customer", messages: [{ role: "user", content: "Generate" }], json: true });
    assert.equal(capturedBodies[1].tools, undefined, "customer/json adapter must not attach Coach tools");
  } finally {
    global.fetch = origFetch;
  }

  // Prompt includes exact schema shapes, active program days, and clean interpolated intro rules
  const fx = createSyntheticAthleteFixture();
  const prompt = buildRealCoachSystemPrompt({ applicationState: SYNTHETIC_ATHLETE_STATE, fixture: fx });
  assert.match(prompt, /beyondrep_plan_edit: \{"tool":"plan_edit","scope":/);
  assert.match(prompt, /beyondrep_memory: \{"tool":"memory","action":/);
  assert.match(prompt, /5K Speed & Strength/);
  assert.doesNotMatch(prompt, /weights in ;/);
  assert.doesNotMatch(prompt, /strictly:\s*—\s*\./);

  // Self-repair: failed round 1 triggers retry guidance and succeeds on round 2
  let round = 0;
  let seenRepairPrompt = "";
  const turn = await runCoachTurnWithTools({
    ask: async (_adapter, _sys, msgs) => {
      round++;
      if (round === 1) {
        return { ok: true, value: '```beyondrep-tools\n{"tool":"plan_edit","days":[{"day":"Wednesday","items":[{"exercise":"Barbell row","sets":3,"reps":"8-10"}]}]}\n```' };
      }
      if (round === 2) {
        seenRepairPrompt = msgs.at(-1).content;
        return { ok: true, value: '```beyondrep-tools\n{"tool":"plan_edit","scope":"program","days":[{"day":"Wednesday","mode":"append","items":[{"exercise":"Barbell row","sets":3,"reps":"8-10"}]}]}\n```' };
      }
      return { ok: true, value: "Prepared adding Barbell row (3x8-10) to Wednesday for your review and confirmation." };
    },
    coachModel: {},
    system: prompt,
    messages: [{ role: "user", content: "Add barbell rows to Wednesday" }],
    fixture: fx,
  });
  assert.equal(turn.ok, true);
  assert.match(seenRepairPrompt, /retry with valid schema parameters/i);
  assert.equal(turn.toolCalls.length, 2);
  assert.equal(turn.toolCalls[0].result.ok, false);
  assert.equal(turn.toolCalls[1].result.ok, true);
  assert.equal(turn.toolCalls[1].result.pending, true);
  assert.match(turn.value, /Barbell row/);
});

test("#1346: evaluateProgram detects zero-pull and zero-hinge muscle-balance gaps and programming principle enforces immediate adjustments", () => {
  const fx = createSyntheticAthleteFixture();
  const ev = CI.evaluateProgram({ program: fx.program, sessions: fx.sessions, profile: fx.profile, units: "lb", now: fx.nowMs });
  assert.equal(ev.ok, true);
  assert.equal(ev.weeklySets.push, 6);
  assert.equal(ev.weeklySets.pull, 0);
  assert.equal(ev.weeklySets.quad, 6);
  assert.equal(ev.weeklySets.hinge, 0);
  assert.ok(ev.findings.some(f => /Push-to-pull imbalance: 6 weekly push sets vs 0 pull/i.test(f)));
  assert.ok(ev.findings.some(f => /Quad-to-hinge imbalance: 6 weekly quad sets vs 0 hinge/i.test(f)));
  assert.ok(ev.actions.some(a => a.kind === "balance_volume" && a.bucket === "pull"));
  assert.ok(ev.actions.some(a => a.kind === "balance_volume" && a.bucket === "hinge"));
  assert.match(coachingPrinciples.programming, /balanced muscle adjustment right away.*never stall behind a full intake/i);
});

test("#1343: analyzeRunningAndForm flags all-hard / zero-Zone-2 run skew and analysis principle forbids questions-only replies", () => {
  const fx = createSyntheticAthleteFixture();
  const run = CI.analyzeRunningAndForm({ sessions: fx.sessions, runningGoal: "faster 5K", now: fx.nowMs });
  assert.equal(run.ok, true);
  assert.equal(run.hasData, true);
  assert.equal(run.intensityDistribution.allHardIntensity, true);
  assert.equal(run.intensityDistribution.easyRuns, 0);
  assert.ok(run.intensityDistribution.avgRpe >= 8);
  assert.ok(run.injuryRisks.some(r => /no easy Zone 2 runs/i.test(r)));
  assert.match(run.summary, /Zone 2/i);
  assert.match(coachingPrinciples.analysis, /never answer analysis requests with questions alone/i);

  // Sparse intensity coverage (1 rated hard run + 7 unrated runs) must NOT claim all runs were high-effort
  const sparseRuns = Array.from({ length: 8 }, (_, i) => ({
    start: fx.nowMs - (i + 1) * 86400000,
    exercises: [{
      kind: "cardio",
      name: "Outdoor run",
      distanceUnit: "mi",
      sets: [{ done: true, min: 28, dist: 3, ...(i === 0 ? { rpe: 9 } : {}) }],
    }],
  }));
  const sparse = CI.analyzeRunningAndForm({ sessions: sparseRuns, now: fx.nowMs });
  assert.equal(sparse.intensityDistribution.observedIntensityRuns, 1);
  assert.equal(sparse.intensityDistribution.allHardIntensity, false);
  assert.equal(sparse.injuryRisks.length, 0);
});
