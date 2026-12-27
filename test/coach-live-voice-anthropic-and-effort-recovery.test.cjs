const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

const { startCoachCall } = require("../live-coach");
const { selectProvider, requestCompletion } = require("../ai-provider");
const { UNIFIED_REALTIME_TOOLS } = require("../public/coach-unified-tools");
const CI = require("../public/coach-intelligence");

const root = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");

test("Live Voice Realtime session documents full unified app control and provides 1024 output tokens for tool calls", async () => {
  const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
  const answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";
  let unifiedSession = null, plainSession = null;

  await startCoachCall({ name: "openai", key: "k" }, { sdp: offer, context: "Workout context", style: "motivational", voice: "marin", unifiedTools: true }, async (_url, req) => {
    unifiedSession = JSON.parse(req.body.get("session"));
    return new Response(answer);
  });
  await startCoachCall({ name: "openai", key: "k" }, { sdp: offer, context: "Workout context", style: "motivational", voice: "marin", unifiedTools: false }, async (_url, req) => {
    plainSession = JSON.parse(req.body.get("session"));
    return new Response(answer);
  });

  assert.equal(unifiedSession.max_output_tokens, 1024);
  assert.equal(plainSession.max_output_tokens, 500);
  for (const toolName of [
    "beyondrep_set", "beyondrep_workout_edit", "beyondrep_plan_edit",
    "beyondrep_schedule", "beyondrep_program_build", "beyondrep_nutrition",
    "beyondrep_profile", "beyondrep_settings", "beyondrep_gym",
    "beyondrep_coach_analyze", "beyondrep_batch",
  ]) {
    assert.ok(unifiedSession.instructions.includes(toolName), `Live Voice instructions missing ${toolName}`);
  }
});

test("Anthropic provider forwards unified tools in Anthropic schema and converts tool_use blocks to beyondrep-tools", async () => {
  const provider = selectProvider({ ANTHROPIC_API_KEY: "anth-key" });
  let capturedBody = null;
  const reply = await requestCompletion(
    provider,
    { system: "Coach", messages: [{ role: "user", content: "Move Thursday to Friday" }], maxTokens: 1200, tools: UNIFIED_REALTIME_TOOLS },
    async (url, req) => {
      assert.equal(url, "https://api.anthropic.com/v1/messages");
      capturedBody = JSON.parse(req.body);
      return Response.json({
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "Preparing that schedule move." },
          { type: "tool_use", id: "toolu_1", name: "beyondrep_schedule", input: { action: "move_day", fromDay: "thursday", toDay: "friday", scope: "week" } },
        ],
      });
    }
  );
  assert.equal(Array.isArray(capturedBody.tools), true);
  assert.equal(capturedBody.tools.length, UNIFIED_REALTIME_TOOLS.length);
  assert.ok(capturedBody.tools[0].input_schema, "Anthropic tool must expose input_schema");
  assert.match(reply, /Preparing that schedule move\./);
  assert.match(reply, /```beyondrep-tools/);
  assert.match(reply, /"tool":"schedule"/);
  assert.match(reply, /"fromDay":"thursday"/);

  // Tool-only Anthropic response (no prose) must also complete cleanly without throwing incomplete
  const toolOnly = await requestCompletion(
    provider,
    { system: "Coach", messages: [{ role: "user", content: "Start 90s rest" }], maxTokens: 800, tools: UNIFIED_REALTIME_TOOLS },
    async () => Response.json({
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "toolu_2", name: "beyondrep_timer", input: { action: "start_rest", seconds: 90 } }],
    })
  );
  assert.match(toolOnly, /"tool":"timer"/);
  assert.match(toolOnly, /"seconds":90/);
});

test("coachIsQuestion classifies polite addressed action requests as actions, not read-only questions", () => {
  const s = appSrc.indexOf("function coachIsQuestion(");
  const e = appSrc.indexOf("\n// A future edit", s);
  assert.ok(s >= 0 && e > s);
  const ctx = vm.createContext({ String, RegExp });
  vm.runInContext(appSrc.slice(s, e), ctx);

  for (const actionPhrase of [
    "Can you swap bench for dumbbell press?",
    "Can we move Thursday's workout to Friday?",
    "Hey Coach, can you pause my workout?",
    "Coach, could you add 10 pounds to squat?",
    "Okay coach, will you start a 90 second rest timer?",
    "Hey coach, please skip this exercise?",
  ]) {
    assert.equal(ctx.coachIsQuestion(actionPhrase), false, `should treat as action request: ${actionPhrase}`);
  }
  for (const questionPhrase of [
    "What did I bench last week?",
    "How many sets do I have left?",
    "Should I add weight today?",
    "Is today a rest day?",
  ]) {
    assert.equal(ctx.coachIsQuestion(questionPhrase), true, `should remain read-only question: ${questionPhrase}`);
  }
});

test("evaluateEffortAndRecovery and analyzeNutritionAndRecovery deliver immediate actionable guidance even on sparse logs (#1224, #1230, #1247)", () => {
  const now = Date.now();
  const sparse = CI.evaluateEffortAndRecovery({ sessions: [], now });
  assert.equal(sparse.assessment, "insufficient_data");
  assert.ok(sparse.effortCriteria.length >= 2);
  assert.ok(sparse.recoveryActions.length >= 2);
  assert.match(sparse.summary, /RPE 7–8\.5/);

  const overSessions = [1, 2, 3, 4].map(d => ({
    start: now - d * 86400000,
    end: now - d * 86400000 + 3600000,
    exercises: [{
      exId: "bp", name: "Bench press",
      sets: [
        { done: true, w: 185, u: "lb", r: 5, rpe: 9.5 },
        { done: true, w: 185, u: "lb", r: 4, rpe: 10 },
      ],
    }],
  }));
  const over = CI.evaluateEffortAndRecovery({ sessions: overSessions, checkIn: { sleep: "poor", soreness: "high" }, now });
  assert.equal(over.assessment, "overdoing");
  assert.ok(over.avgRpe >= 9.5);
  assert.ok(over.recoveryActions.some(a => /25–35%|deload/i.test(a)));

  const perf = CI.analyzePerformance({ sessions: overSessions, now });
  assert.equal(perf.effortAssessment, "overdoing");
  assert.ok(Array.isArray(perf.recoveryGuidance) && perf.recoveryGuidance.length >= 2);

  const sparseNut = CI.analyzeNutritionAndRecovery({ foodByDay: {}, targets: { calories: 2400, protein: 180 } });
  assert.equal(sparseNut.hasData, false);
  assert.ok(Array.isArray(sparseNut.mealTimingPlan) && sparseNut.mealTimingPlan.length === 3);
  assert.match(sparseNut.mealTimingPlan[0], /45 g protein/);
  assert.ok(sparseNut.recommendations.length >= 4);
});
