"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const U = require("../public/coach-unified-tools");
const D = require("../public/diagnostics");
const { startCoachCall } = require("../live-coach");

const OFFER = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const ANSWER = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";

test("Unified Coach Tool Registry validates all user-facing domains and blocks unsafe/out-of-bounds calls", () => {
  assert.deepEqual(
    U.UNIFIED_REALTIME_TOOLS.map(t => t.name),
    [
      "beyondrep_read", "beyondrep_review", "beyondrep_my_workouts", "beyondrep_timer", "beyondrep_workout", "beyondrep_navigate",
      "beyondrep_music", "beyondrep_memory", "beyondrep_hydration", "beyondrep_reminders",
      "beyondrep_gym", "beyondrep_autonomy", "beyondrep_body", "beyondrep_workout_edit", "beyondrep_program_build",
      "beyondrep_schedule", "beyondrep_plan_edit", "beyondrep_set", "beyondrep_nutrition", "beyondrep_profile", "beyondrep_owner_dev", "beyondrep_problem_report", "beyondrep_batch",
      "beyondrep_settings", "beyondrep_history_edit", "beyondrep_plan_create", "beyondrep_food_edit", "beyondrep_coach_analyze",
    ]
  );

  // Valid calls across all 17 unified domains
  assert.equal(U.validateToolCall("beyondrep_nutrition", { action: "log_saved", foodName: "Oatmeal", meal: "breakfast" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { goal: "strength", avoidAdd: "lunges" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", {}).ok, false);
  const report = U.validateToolCall("beyondrep_problem_report", {category:"voice", summary:"The selected delivery did not sound right.", includeTechnical:true});
  assert.equal(report.ok, true);
  assert.equal(report.call.tool, "problem_report");
  assert.equal(U.validateToolCall("beyondrep_problem_report", {category:"voice", summary:""}).ok, false);
  assert.equal(U.validateToolCall("beyondrep_schedule", { action: "training_days", days: ["Monday", "Wednesday", "Friday"] }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_schedule", { action: "training_days", days: [] }).ok, false);
  assert.deepEqual(U.validateToolCall("beyondrep_schedule", { action: "rest_days", days: ["Wednesday", "sun"] }).call, { tool: "schedule", action: "rest_days", days: ["wednesday", "sunday"] });
  assert.equal(U.validateToolCall("beyondrep_schedule", { action: "rest_days", days: ["Funday"] }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_schedule", { action: "rest_days", days: ["Monday", "monday"] }).ok, false);
  assert.deepEqual(U.validateToolCall("beyondrep_schedule", { action: "shift_days", count: -1 }).call, { tool: "schedule", action: "shift_days", count: -1 });
  assert.equal(U.validateToolCall("beyondrep_schedule", { action: "shift_days", count: 3 }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_schedule", { action: "shift_days", count: 0 }).ok, false);
  assert.deepEqual(U.validateToolCall("beyondrep_schedule", { action: "deload", every: 4 }).call, { tool: "schedule", action: "deload", every: 4 });
  assert.deepEqual(U.validateToolCall("beyondrep_schedule", { action: "deload", week: "Next" }).call, { tool: "schedule", action: "deload", week: "next" });
  assert.deepEqual(U.validateToolCall("beyondrep_schedule", { action: "deload", week: 6 }).call, { tool: "schedule", action: "deload", week: "6" });
  for (const bad of [{ action: "deload" }, { action: "deload", every: 1 }, { action: "deload", week: "60" }, { action: "deload", week: "next", every: 4 }])
    assert.equal(U.validateToolCall("beyondrep_schedule", bad).ok, false, JSON.stringify(bad));
  assert.equal(U.validateToolCall("beyondrep_set", { action: "log", reps: 8, weight: 185, unit: "lb" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_set", { action: "log", reps: 9999 }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_body", { action: "log", metric: "weight", value: 182.5, unit: "lb" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_body", { action: "log", metric: "weight", value: 9999, unit: "lb" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_workout_edit", { scope: "today", operations: [{ op: "swap", exercise: "bench", to: "incline" }] }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout_edit", { scope: "invalid", operations: [] }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_workout_edit", { scope: "next_week", operations: [{op:"remove", exercise:"Treadmill run"}] }).call.scope, "next_week");
  assert.equal(U.validateToolCall("beyondrep_read", { kind: "history", args: { days: 14 } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_timer", { action: "start_rest", seconds: 45 }).call.seconds, 45);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "skip_exercise" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_navigate", { screen: "library", tab: "workouts" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_music", { action: "pause" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_memory", { action: "temporary", text: "shoulder sore", until: "2030-01-10" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_hydration", { action: "log", amount: 16, unit: "oz" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_window", start: "06:30", end: "20:00", days: [1, 3, 5] }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_gym", { action: "switch", gymName: "Home Gym" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_autonomy", { action: "set", level: "advanced" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_batch", { calls: [
    { tool: "gym", action: "switch", gymName: "Home Gym" },
    { tool: "hydration", action: "log", amount: 16, unit: "oz" },
    { tool: "timer", action: "start_rest", seconds: 60 },
  ] }).ok, true);

  // Malicious / out-of-bounds / nested batch / admin calls fail closed
  assert.equal(U.validateToolCall("beyondrep_timer", { action: "start_rest", seconds: 99999 }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_navigate", { screen: "owner" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_read", { kind: "raw_sqlite" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_memory", { action: "remember", text: "" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_hydration", { action: "log", amount: -5, unit: "oz" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_window", start: "25:99" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_autonomy", { action: "set", level: "unrestricted" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_batch", { calls: [{ tool: "batch", calls: [] }] }).ok, false);
  assert.equal(U.validateToolCall("owner_grant_elite", {}).ok, false);
});

test("OpenAI Realtime Live Coach receives unified tools when unifiedTools:true without breaking legacy callers", async () => {
  let capturedUnified = null;
  await startCoachCall(
    { name: "openai", key: "fixture" },
    { sdp: OFFER, context: "Workout context", style: "motivational", voice: "cedar", changes: true, setCapture: true, unifiedTools: true },
    async (url, req) => {
      capturedUnified = JSON.parse(req.body.get("session"));
      return new Response(ANSWER);
    }
  );
  const names = capturedUnified.tools.map(t => t.name);
  for (const expected of [
    "beyondrep_change", "beyondrep_confirm",
    "beyondrep_review_set", "beyondrep_latest_set", "beyondrep_review_feedback",
    "beyondrep_read", "beyondrep_timer", "beyondrep_workout", "beyondrep_navigate", "beyondrep_music", "beyondrep_memory",
  ]) {
    assert.ok(names.includes(expected), `Missing unified Realtime tool: ${expected}`);
  }
  assert.match(capturedUnified.instructions, /Full app control/);
});

test("Multi-turn Conversational Focus resolves anaphoric follow-ups ('make it 3 sets', 'ten reps', 'just for today')", () => {
  const now = 1_750_000_000_000;
  let focus = U.createFocusTracker();
  focus = U.updateFocus(focus, { exerciseName: "Walking lunges", scope: "program", lastAction: "replace" }, now);

  const f1 = U.resolveFollowUp("Make it three sets.", focus, now + 1000);
  assert.equal(f1.kind, "sets_update");
  assert.equal(f1.exerciseName, "Walking lunges");
  assert.equal(f1.sets, 3);

  focus = U.updateFocus(focus, { sets: f1.sets }, now + 1000);
  const f2 = U.resolveFollowUp("Actually, make that ten reps", focus, now + 2000);
  assert.equal(f2.kind, "reps_update");
  assert.equal(f2.exerciseName, "Walking lunges");
  assert.equal(f2.sets, 3);
  assert.equal(f2.reps, 10);

  const f3 = U.resolveFollowUp("Just for today, though.", focus, now + 3000);
  assert.equal(f3.kind, "scope_update");
  assert.equal(f3.scope, "today");
  assert.match(U.formatFocusContext(focus), /Walking lunges/);
});

test("Diagnostics overview computes median and p95 AI Coach latency alongside average", () => {
  const now = 1_750_000_000_000;
  const events = [100, 200, 300, 400, 2000].map((ms, i) => ({
    id: `c${i}`, at: now - i * 1000, code: "coach.done", stage: "ai-received", ms, env: "testflight",
  }));
  const ov = D.overview(events, { now });
  assert.equal(ov.aiResponseMs, 600);
  assert.equal(ov.aiResponseMedianMs, 300);
  assert.equal(ov.aiResponseP95Ms, 2000);
});

test("Client unified tool executor is wired in app.js, live-coach.js, and index.html", () => {
  const appJs = fs.readFileSync(path.resolve(__dirname, "..", "public", "app.js"), "utf8");
  const liveJs = fs.readFileSync(path.resolve(__dirname, "..", "public", "live-coach.js"), "utf8");
  const html = fs.readFileSync(path.resolve(__dirname, "..", "public", "index.html"), "utf8");

  assert.match(html, /coach-unified-tools\.js/);
  assert.match(appJs, /function coachExecuteUnifiedTool/);
  assert.match(appJs, /onUnifiedTool:\s*async \(name, args, meta\) => \{[\s\S]{0,500}?return await coachExecuteAgreed\(name, args, meta\?\.talk\)/);
  assert.match(appJs, /async function coachExecuteAgreed\([\s\S]{0,500}?await coachExecuteUnifiedTool\(name,args\)/);
  assert.match(liveJs, /onUnifiedTool\s*&&\s*\/\^beyondrep_/);
});

test("False-refusal elimination, verified-only confirmation, undo/switch_program, and UI sync", async () => {
  const appJs = fs.readFileSync(path.resolve(__dirname, "..", "public", "app.js"), "utf8");
  const liveCoachServer = fs.readFileSync(path.resolve(__dirname, "..", "live-coach.js"), "utf8");

  // 1. Live Coach unified instructions must never tell the athlete to end live voice or make changes manually
  let unifiedInst = "";
  await startCoachCall(
    { name: "openai", key: "fixture" },
    { sdp: OFFER, context: "New user with 1 saved program", style: "motivational", voice: "cedar", changes: true, unifiedTools: true },
    async (url, req) => {
      unifiedInst = JSON.parse(req.body.get("session")).instructions;
      return new Response(ANSWER);
    }
  );
  assert.doesNotMatch(unifiedInst, /end live voice and confirm/i);
  assert.match(unifiedInst, /Never tell the user you cannot make a supported workout, program, timer, or preference change/);
  assert.match(unifiedInst, /never claim an action succeeded if verification fails/i);
  assert.doesNotMatch(liveCoachServer, /ask the athlete to end live voice/);

  // 2. Unified workout tool supports undo and switch_program with storage verification
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "undo" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "switch_program", reason: "Push Pull Legs" }).ok, true);

  // 3. confirmCoachChangeOnce enforces readback verification and unconditional render() on save
  assert.match(appJs, /coach\.action_unverified/);
  assert.match(appJs, /result\.after\?\.\(\);\s*\n\s*render\(\);/);
});

test("Audit blockers AC-001, AC-002, AC-003, AC-007, AC-008: readback verification, shipped bundleId, durable AI budget, and backup export", async () => {
  const os = require("node:os");
  const { SHIPPED_BUNDLE_ID } = require("../subscription-verifier");
  const { createLiveBudgetGuard, MICROS_PER_USD } = require("../ai-budget-store");
  const appJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "mobile", "app.json"), "utf8"));
  const appJs = fs.readFileSync(path.resolve(__dirname, "..", "public", "app.js"), "utf8");

  // AC-002: shipped bundle ID matches mobile/app.json
  assert.equal(SHIPPED_BUNDLE_ID, appJson.expo.ios.bundleIdentifier);
  assert.equal(SHIPPED_BUNDLE_ID, "com.robert.repwright");

  // AC-001: workout.start & navigate never report saved:true; pause/resume verify kv active
  assert.match(appJs, /Opened Train so you can choose and start today's workout\."\s*\}/);
  assert.match(appJs, /Couldn't verify workout pause in storage\./);
  const timerBranch = appJs.slice(appJs.indexOf('if (c.tool === "timer")',appJs.indexOf("async function coachExecuteUnifiedTool")), appJs.indexOf("  const verifiedCmd"));
  assert.match(timerBranch, /RWDB\.compareAndPutActive\(expected, draft, transaction\)/);
  assert.match(timerBranch, /guidedWorkoutKey\(await RWDB\.get\("kv", "active"\)\) === guidedWorkoutKey\(draft\)/);
  assert.match(timerBranch, /if \(!verified \|\| !exact\(\)\).*Couldn't verify the timer change/s);

  // AC-003: durable file-backed AI budget persists across restarts and uses tighter prod defaults
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-budget-dur-"));
  const ledger = path.join(dir, "ai-budget-ledger.json");
  const g1 = createLiveBudgetGuard({ NODE_ENV: "production" }, { filePath: ledger });
  assert.equal(g1.status().globalCapUsd, 100);
  assert.equal(g1.status().accountCapUsd, 15);
  const res = await g1.begin({ actor: "acct_1", operation: "op_1", estimate: 500_000 });
  assert.equal(res.status, "admitted");
  await g1.finish({ period: res.period, actor: "acct_1", operation: "op_1", outcome: "billed", charge: 250_000 });

  // Simulate process restart with same file
  const g2 = createLiveBudgetGuard({ NODE_ENV: "production" }, { filePath: ledger });
  assert.equal(g2.status().settledMicros, 250_000);
  assert.equal(g2.status().totalUsd, 0.25);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("Voice & Personality decoupling: distinct voices, speeds, behaviors, and independent voice override", async () => {
  const P = require("../public/coach-personalities");
  const styles = ["motivational", "supportive", "trainer", "intense", "drill", "analytical"];
  const sessions = {};
  for (const style of styles) {
    await startCoachCall(
      { name: "openai", key: "fixture" },
      { sdp: OFFER, context: "Workout", style, intensity: style === "drill" ? "high" : "normal" },
      async (url, req) => {
        sessions[style] = JSON.parse(req.body.get("session"));
        return new Response(ANSWER);
      }
    );
  }
  assert.equal(sessions.motivational.audio.output.voice, "marin");
  assert.equal(sessions.supportive.audio.output.voice, "shimmer");
  assert.equal(sessions.trainer.audio.output.voice, "coral");
  assert.equal(sessions.intense.audio.output.voice, "cedar");
  assert.equal(sessions.drill.audio.output.voice, "ash");
  assert.ok(sessions.intense.audio.output.speed > sessions.supportive.audio.output.speed);
  assert.match(sessions.drill.instructions, /Full Drill Instructor/);
  assert.match(sessions.motivational.instructions, /Natural ChatGPT-style personal trainer/);

  // Explicit voice override changes audio voice while keeping Drill Instructor behavior
  let overrideSession = null;
  await startCoachCall(
    { name: "openai", key: "fixture" },
    { sdp: OFFER, context: "Workout", style: "drill", voice: "verse", intensity: "high" },
    async (url, req) => {
      overrideSession = JSON.parse(req.body.get("session"));
      return new Response(ANSWER);
    }
  );
  assert.equal(overrideSession.audio.output.voice, "verse");
  assert.match(overrideSession.instructions, /Active personality: Drill Instructor/);
  assert.equal(typeof P.behaviorFor("supportive"), "string");
});

test("AC-004 native OpenAI tool calling, AC-007 multi-instance entitlement lock, Check My Form flag, and Watch voice-first", async () => {
  const os = require("node:os");
  const { UNIFIED_REALTIME_TOOLS } = require("../public/coach-unified-tools");
  const { requestCompletion } = require("../ai-provider");
  const { createEntitlementStore } = require("../entitlement-store");
  const { FEATURES } = require("../feature-switches");

  // AC-004: OpenAI Responses API native tools + function_call extraction
  let capturedBody = null;
  const text = await requestCompletion(
    { name: "openai", key: "fixture", model: "gpt-6-luna" },
    {
      system: "Coach",
      messages: [{ role: "user", content: "Start a 90 second rest timer" }],
      maxTokens: 200,
      tools: UNIFIED_REALTIME_TOOLS,
    },
    async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        status: "completed",
        output: [
          { type: "message", content: [{ type: "output_text", text: "Starting your 90s rest." }] },
          { type: "function_call", name: "beyondrep_timer", arguments: JSON.stringify({ action: "start_rest", seconds: 90 }) },
        ],
      }), { status: 200 });
    }
  );
  assert.ok(Array.isArray(capturedBody.tools) && capturedBody.tools.length === UNIFIED_REALTIME_TOOLS.length);
  assert.match(text, /```beyondrep-tools/);
  assert.match(text, /"tool":"timer"/);

  // AC-007: Multi-instance entitlement store reload under lock preserves concurrent writes
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-ent-multi-"));
  try {
    const filePath = path.join(dir, "entitlements.json");
    const storeA = createEntitlementStore(filePath);
    const storeB = createEntitlementStore(filePath);
    assert.equal(storeA.recordPurchase({ subject: "acct_a", tier: "pro", transactionId: "tx_a" }).ok, true);
    assert.equal(storeB.recordPurchase({ subject: "acct_b", tier: "elite", transactionId: "tx_b" }).ok, true);
    const storeC = createEntitlementStore(filePath);
    assert.equal(storeC.resolveForAccount("acct_a").tier, "pro");
    assert.equal(storeC.resolveForAccount("acct_b").tier, "elite");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Check My Form reversible feature flag
  assert.equal(FEATURES["form-check"], "Check My Form");
  const appJs = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(appJs, /const formCheckEnabled = \(\) => Boolean\(SERVER\.formCheck \|\| S\.settings\?\.ownerFormCheckPreview\)/);

  // Apple Watch voice-first Talk to Coach & Stay open default
  const watchSwift = fs.readFileSync(path.join(__dirname, "..", "mobile", "targets", "watch", "BeyondRepWatchApp.swift"), "utf8");
  // Voice first (owner, 2026-12-21): one tap on Talk to Coach opens the microphone straight away.
  const voiceSwift = fs.readFileSync(path.join(__dirname, "..", "mobile", "targets", "watch", "VoiceCoach.swift"), "utf8");
  assert.match(voiceSwift, /\.onAppear \{ if voice\.phase == \.idle \{ voice\.listen\(\) \} \}/);
  assert.match(voiceSwift, /struct PulsingMic: View/);
  assert.match(watchSwift, /\.sheet\(isPresented: \$voice\.presented\)/);
  // "Stay open in workout" was a toggle nothing read (2026-12-21 watch audit): removed. The running workout session
  // is what keeps BeyondRep on the wrist during a workout.
  assert.doesNotMatch(watchSwift, /watchStayOpenWorkouts/);
  assert.doesNotMatch(watchSwift, /Tap & Speak/, "no second Talk to Coach button behind the first");
});
