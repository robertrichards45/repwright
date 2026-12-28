/* Behavioral & contract tests for the 5 core Coach development gaps (2026-12-28):
 *   1. Unrestricted Control (mid-workout ops, program lifecycle, fitness tests, gym CRUD,
 *      reminder presets/snooze config, body weigh-in reminders & method, favorite foods,
 *      custom exercises, exercise notes/favorites, travel end, extended profile & settings)
 *   2. Universal Automatic Recovery (stale-revision reload+retry, transient storage verification
 *      retry+rollback, AI transient 5xx retry without 429 retry, unified-tool self-correction
 *      message builder, Live Voice hallucination guard & auto-reconnect)
 *   3. Complete Historical Reasoning (arbitrary date ranges, pagination, all-time exercise stats,
 *      records/hydration/fasting/programs reads, longitudinal Period/Program comparison,
 *      cross-store injury & load timeline, multi-domain correlations, 48k context & 24-turn cap)
 *   4. Verification of Every Possible Action (independent RWDB.get readback across hydration,
 *      coach_analyze decision_history, profile fields, body measurements, workout phases/complete,
 *      v2 memory add/change/forget/undo, plan_create activation, travel/gear/missed)
 *   5. Consistent Multi-Step Execution Across Voice & Text (shared RWCoachMultiStep runner:
 *      pause & resume across confirmation without dropping remaining steps, cancel clears
 *      downstream steps on both voice & text, stop-on-error, atomic rollback, unified wire
 *      envelope preserving structured data/results/errorCode/recoverable). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const U = require("../public/coach-unified-tools.js");
const MS = require("../public/coach-multistep.js");
const CI = require("../public/coach-intelligence.js");
const AI = require("../ai-provider.js");

const readRepo = rel => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

test("Pillar 1 (Unrestricted Control): schema validates all newly expanded control actions & rejects invalid inputs", () => {
  // Exact 26-tool registry preserved
  assert.equal(U.UNIFIED_REALTIME_TOOLS.length, 26);

  // Workout mid-session & program lifecycle actions
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "start_blank", newName: "Arms Pump" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "set_note", note: "Felt strong today" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "set_feedback", exercise: "Bench Press", feedback: "hard" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "set_feedback", feedback: "invalid_val" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "add_set", exercise: "Bench Press" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "remove_set", exercise: "Bench Press", setIndex: 3 }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "set_type", exercise: "Bench Press", setIndex: 1, setType: "warmup" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "set_load_basis", exercise: "Dumbbell Row", loadBasis: "each" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "set_exercise_rest", exercise: "Squat", restSeconds: 180 }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "unskip_exercise", exercise: "Rows" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "log_warmup", minutes: 8 }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "log_cooldown", minutes: 6 }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "duplicate_program", programName: "Strength Base", newName: "Strength V2" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "archive_program", programName: "Old Plan" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "restore_program", programName: "Old Plan" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "rename_program", programName: "Old Plan", newName: "New Plan" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "favorite_program", programName: "Strength Base", favorite: true }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "list_revisions" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_workout", { action: "restore_revision", revisionIndex: 0 }).ok, true);

  // Gym CRUD & load limit removal
  assert.equal(U.validateToolCall("beyondrep_gym", { action: "create", gymName: "Garage Gym", equipment: ["bb", "rk", "db"], maxLoads: { db: 75 } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_gym", { action: "update", gymName: "Garage Gym", newName: "Home Iron", equipment: ["bb", "rk"] }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_gym", { action: "delete", gymName: "Home Iron" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_gym", { action: "remove_equipment_limit", exercise: "Leg Press" }).ok, true);

  // Reminders presets & snooze config
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "save_preset", presetName: "Morning Shift" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "apply_preset", presetName: "Morning Shift" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "delete_preset", presetName: "Morning Shift" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_snooze_config", snoozeMinutes: 15, maxSnoozes: 3 }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_snooze_config" }).ok, false);

  // Body method + weigh-in reminders
  const bodyLog = U.validateToolCall("beyondrep_body", { action: "log", metric: "bodyfat", value: 16.5, unit: "%", method: "caliper" });
  assert.equal(bodyLog.ok, true);
  assert.equal(bodyLog.call.method, "caliper");
  assert.equal(U.validateToolCall("beyondrep_body", { action: "reminder_set", enabled: true, cadenceDays: 7, windowStart: "07:00", windowEnd: "09:00" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_body", { action: "reminder_skip" }).ok, true);

  // Schedule end_travel
  assert.equal(U.validateToolCall("beyondrep_schedule", { action: "end_travel" }).ok, true);

  // Hydration set_bottles & entryIndex
  assert.equal(U.validateToolCall("beyondrep_hydration", { action: "set_bottles", bottles: [8, 16, 24, 32], unit: "oz" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_hydration", { action: "edit_last", amount: 20, unit: "oz", entryIndex: 1 }).ok, true);

  // Nutrition favorites
  assert.equal(U.validateToolCall("beyondrep_nutrition", { action: "list_favorites" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_nutrition", { action: "add_favorite", foodName: "Protein Shake", calories: 160, protein: 32 }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_nutrition", { action: "log_favorite", foodName: "Protein Shake", meal: "snack" }).ok, true);

  // Profile: fitness tests, exercise notes, favorite exercise, custom exercises, extended profile fields
  assert.equal(U.validateToolCall("beyondrep_profile", { firstName: "Alex", age: 34, heightIn: 71, activity: "active" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { fitnessTest: { action: "create", name: "2-Min Pushups", metric: "reps", unit: "reps" } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { fitnessTest: { action: "log", name: "2-Min Pushups", value: 55 } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { fitnessTest: { action: "set_goal", name: "2-Min Pushups", targetValue: 70 } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { exerciseNote: { action: "add", exercise: "Bench Press", text: "Retract scapulae" } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { favoriteExercise: { exercise: "Pull-up", favorite: true } }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_profile", { customExercise: { action: "create", name: "Sandbag Carry", type: "strength", muscle: "core", equipment: "bw" } }).ok, true);

  // Extended safe settings (still blocking OS permissions like notify)
  assert.equal(U.checkSetting("coachMode", "quiet").ok, true);
  assert.equal(U.checkSetting("voiceEngine", "device").ok, true);
  assert.equal(U.checkSetting("travelEquip", ["db", "bw"]).ok, true);
  assert.equal(U.checkSetting("notify", true).ok, false);
});

test("Pillar 2 (Universal Automatic Recovery): stale retry, verified write rollback, and AI transient 5xx retry", async () => {
  // 1. Stale revision reload + retry succeeds automatically on second attempt
  let reloads = 0;
  let attempts = 0;
  const staleRes = await MS.withStaleRetry(
    async () => {
      attempts++;
      if (attempts === 1) return { ok: false, stale: true, text: "Stale state" };
      return { ok: true, saved: true, verified: true, text: "Saved after reload" };
    },
    { reload: async () => { reloads++; }, maxRetries: 1, delayMs: 0 }
  );
  assert.equal(staleRes.ok, true);
  assert.equal(staleRes.saved, true);
  assert.equal(reloads, 1);
  assert.equal(attempts, 2);

  // 2. Storage readback verification retries once on transient mismatch, and rolls back if permanently unverified
  let inMem = { value: "old" };
  let rolledBack = false;
  const unverifiedRes = await MS.verifyPersistedWithRetry({
    write: async () => { inMem.value = "new"; return { ok: true }; },
    readback: async () => ({ value: "stale_disk" }),
    assertMatch: stored => stored?.value === "new",
    rollback: () => { inMem.value = "old"; rolledBack = true; },
    maxRetries: 1,
    delayMs: 0,
  });
  assert.equal(unverifiedRes.ok, false);
  assert.equal(unverifiedRes.verified, false);
  assert.equal(unverifiedRes.reason, "unverified");
  assert.equal(unverifiedRes.errorCode, MS.ERROR_CODES.STORAGE_UNVERIFIED);
  assert.equal(rolledBack, true);
  assert.equal(inMem.value, "old");

  // 3. AI provider transient 503 retries once when transientRetries:1, while never retrying 429
  const provider = { name: "openai", key: "k", model: "gpt-4.1-mini" };
  let aiCalls = 0;
  const flaky503 = async () => {
    aiCalls++;
    if (aiCalls === 1) return { ok: false, status: 503, json: async () => ({ error: { code: "server_error" } }) };
    return { ok: true, status: 200, json: async () => ({ model: "gpt-4.1-mini", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Recovered answer" }] }] }) };
  };
  const recoveredText = await AI.completeForFeature(provider, "dialogue", { messages: [{ role: "user", content: "hi" }], maxTokens: 50, transientRetries: 1, retryDelayMs: 0 }, flaky503, {});
  assert.equal(recoveredText, "Recovered answer");
  assert.equal(aiCalls, 2);

  let rateCalls = 0;
  const rate429 = async () => { rateCalls++; return { ok: false, status: 429, json: async () => ({}) }; };
  await assert.rejects(
    AI.completeForFeature(provider, "dialogue", { messages: [{ role: "user", content: "hi" }], maxTokens: 50, transientRetries: 2, retryDelayMs: 0 }, rate429, {}),
    err => err.status === 429
  );
  assert.equal(rateCalls, 1);

  // 4. Self-correction prompt builder includes structured error code and original request
  const prompt = MS.buildSelfCorrectionMessage("Log 225x5 bench", [{ tool: "set", ok: false, reason: "validation", text: "Reps must be between 1 and 500." }]);
  assert.match(prompt, /Log 225x5 bench/);
  assert.match(prompt, /VALIDATION_ERROR/);
});

test("Pillar 3 (Complete Historical Reasoning): longitudinal comparison, injury/load timeline, cross-domain correlations, and raised server limits", () => {
  const mkSess = (iso, programId, exName, w, r, vol, extra = {}) => ({
    id: `s_${iso}_${exName}`,
    start: Date.parse(`${iso}T14:00:00Z`),
    end: Date.parse(`${iso}T15:00:00Z`),
    name: `${exName} Day`,
    programId,
    volumeLb: vol,
    prs: extra.prs || [],
    readiness: extra.readiness || undefined,
    exercises: [{
      exId: exName.toLowerCase().replace(/\s+/g, "_"),
      name: exName,
      kind: "strength",
      skipped: extra.skipped || undefined,
      feedback: extra.feedback || undefined,
      sets: [{ w: String(w), u: "lb", r: String(r), rpe: String(extra.rpe || 8), done: true }],
    }],
  });

  const sessions = [
    // Last year / Program A
    mkSess("2025-10-05", "prog_a", "Bench Press", 185, 8, 8000, { rpe: 8 }),
    mkSess("2025-10-12", "prog_a", "Bench Press", 190, 8, 8500, { rpe: 8.5 }),
    // This year / Program B + knee pain event in Oct 2026
    mkSess("2026-10-01", "prog_b", "Bench Press", 225, 8, 12000, { rpe: 7.5 }),
    mkSess("2026-10-08", "prog_b", "Back Squat", 275, 5, 11000, { rpe: 8 }),
    mkSess("2026-10-15", "prog_b", "Back Squat", 225, 5, 6000, { skipped: "pain", readiness: { answers: { pain: true, sleepHours: 5 } } }),
    mkSess("2026-10-22", "prog_b", "Bench Press", 230, 8, 7500, { rpe: 8 }),
  ];
  const programs = {
    prog_a: { id: "prog_a", name: "Fall 2025 Hypertrophy" },
    prog_b: { id: "prog_b", name: "Fall 2026 Strength" },
  };
  const foodByDay = {
    "2026-10-01": [{ name: "Chicken", cal: 2400, protein: 190, carbs: 250, fat: 70 }],
    "2026-10-08": [{ name: "Steak", cal: 2500, protein: 200, carbs: 240, fat: 75 }],
    "2026-10-15": [{ name: "Toast", cal: 1700, protein: 110, carbs: 180, fat: 55 }],
    "2026-10-22": [{ name: "Salmon", cal: 2450, protein: 195, carbs: 255, fat: 72 }],
  };
  const body = [
    { date: "2026-10-01", weight: 190 },
    { date: "2026-10-08", weight: 189.5 },
    { date: "2026-10-15", weight: 189 },
    { date: "2026-10-22", weight: 188 },
  ];
  const waterState = {
    targetMl: 2500,
    days: {
      "2026-10-01": [{ ml: 2800 }],
      "2026-10-08": [{ ml: 2600 }],
      "2026-10-15": [{ ml: 1500 }],
      "2026-10-22": [{ ml: 2700 }],
    },
  };
  const checkInHistory = [
    { date: "2026-10-01", fatigue: 2, soreness: 2, stress: 2, sleepHours: 8, pain: false },
    { date: "2026-10-08", fatigue: 2, soreness: 3, stress: 2, sleepHours: 7.5, pain: false },
    { date: "2026-10-15", fatigue: 4, soreness: 4, stress: 4, sleepHours: 5, pain: true },
    { date: "2026-10-22", fatigue: 2, soreness: 2, stress: 2, sleepHours: 8, pain: false },
  ];

  // 1. Compare Bench Press across 2026 vs 2025 (arbitrary multi-year ranges)
  const cmp = CI.compareLongitudinal({
    sessions, programs, foodByDay, body, waterState, checkInHistory,
    startDateA: "2026-10-01", endDateA: "2026-10-31",
    startDateB: "2025-10-01", endDateB: "2025-10-31",
    exercise: "Bench Press", units: "lb",
  });
  assert.equal(cmp.ok, true);
  assert.ok(cmp.periodA.bestEstMax > cmp.periodB.bestEstMax, "2026 Bench e1RM should exceed 2025");
  assert.ok(cmp.deltas.bestEstMax > 40);

  // 2. Compare two saved programs directly
  const progCmp = CI.compareLongitudinal({
    sessions, programs, programIdA: "Fall 2026 Strength", programIdB: "Fall 2025 Hypertrophy", units: "lb",
  });
  assert.equal(progCmp.ok, true);
  assert.equal(progCmp.periodA.sessionCount, 4);
  assert.equal(progCmp.periodB.sessionCount, 2);

  // 3. Cross-store injury & load timeline detects pain start date + pre/during volume drop
  const inj = CI.analyzeInjuryAndLoadTimeline({
    sessions,
    checkInHistory,
    memories: [{ text: "Avoid heavy deep knee flexion while knee settles", category: "restriction", created: Date.parse("2026-10-15T16:00:00Z") }],
  });
  assert.equal(inj.ok, true);
  assert.equal(inj.firstEventDate, "2026-10-15");
  assert.ok(inj.affectedExercises.includes("Back Squat"));
  assert.ok(inj.loadImpact.before14d.totalVolumeLb > inj.loadImpact.during14d.totalVolumeLb);

  // 4. Cross-domain correlations across sleep, protein, hydration, bodyweight & relative strength
  const corr = CI.analyzeCrossDomainCorrelations({
    sessions, foodByDay, body, waterState, checkInHistory,
    startDate: "2026-10-01", endDate: "2026-10-31", units: "lb",
  });
  assert.equal(corr.ok, true);
  assert.equal(corr.activeDays, 4);
  assert.ok(corr.correlations.sleepVsVolume !== null);
  assert.ok(corr.correlations.proteinVsStrength !== null);
  assert.ok(corr.relativeStrength.length >= 2);

  // 5. Server & memory routes no longer chop system context at 20k or messages at 6k/14
  const serverSrc = readRepo("server.js");
  assert.match(serverSrc, /\.slice\(0,\s*48000\)/);
  assert.match(serverSrc, /\.slice\(-24\)/);
  assert.match(serverSrc, /\.slice\(0,\s*24000\)/);
  const memRoutesSrc = readRepo("coach-memory-routes.js");
  assert.match(memRoutesSrc, /\.slice\(0,\s*48000\)/);
  const liveSrvSrc = readRepo("live-coach.js");
  assert.match(liveSrvSrc, /\.slice\(0,\s*48000\)/);
  assert.match(liveSrvSrc, /recent\.slice\(-16\)/);
});

test("Pillar 4 (Verification of Every Possible Action): hydration, coach_analyze decision_history, profile, memory v2, and workout phases fail closed on unverified readback", async () => {
  // Verify coach-memory-client verifyPersistedMemory reads back from RWDB
  const memClientSrc = readRepo("public/coach-memory-client.js");
  assert.match(memClientSrc, /async function verifyPersistedMemory/);

  // Verify app.js enforces independent RWDB.get readback on every previously unverified path
  const appSrc = readRepo("public/app.js");
  assert.match(appSrc, /readStoredHydration\s*=\s*async\s*\(\)\s*=>.*RWDB\.get\("kv",\s*"hydration"\)/);
  assert.match(appSrc, /storedPhase=await RWDB\.get\("kv","active"\)/);
  assert.match(appSrc, /storedSess = await RWDB\.get\("sessions", sess\.id\)/);
  assert.match(appSrc, /storedSt\?\.coachDecisions.*d\.id === latest\?\.id/);
  assert.match(appSrc, /profileMismatch \|\| unitsMismatch/);
  assert.match(appSrc, /storedBodyState = await RWDB\.get\("kv", "state"\)/);
  assert.match(appSrc, /verifyPersistedMemory\(note\.id, found => !found\)/);
});

test("Pillar 5 (Consistent Multi-Step Execution Across Voice & Text): pause/resume continuation, cancel parity, stop-on-error, atomic rollback, and full wire envelope", async () => {
  // 1. Pause on confirmation at Step 2 suspends Step 3 (NOT dropped) and resumes cleanly on Confirm
  const runner = MS.createPlanRunner();
  const executed = [];
  const steps = [
    { tool: "hydration", action: "log", amount: 16 },
    { tool: "settings", changes: [{ key: "units", value: "kg" }] },
    { tool: "timer", action: "start_rest", seconds: 90 },
  ];
  const executor = async (step, ctx) => {
    executed.push({ tool: step.tool, index: ctx.stepIndex });
    if (step.tool === "hydration") return { ok: true, saved: true, verified: true, text: "Logged 16 oz." };
    if (step.tool === "settings") return { ok: true, saved: false, pending: true, text: "Confirm unit switch to kg?" };
    return { ok: true, saved: true, verified: true, text: "Started 90s rest." };
  };

  const paused = await runner.runSteps(steps, executor, { surface: "text" });
  assert.equal(paused.pending, true);
  assert.equal(paused.saved, true);
  assert.equal(paused.remainingCount, 1);
  assert.equal(executed.length, 2);
  assert.equal(runner.getContinuation().remainingTools[0], "timer");

  // Confirm Step 2 -> Step 3 automatically executes
  const resumed = await runner.resumeAfterConfirm({ ok: true, saved: true, verified: true, text: "Switched to kg." });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.saved, true);
  assert.equal(resumed.verified, true);
  assert.equal(resumed.remainingCount, 0);
  assert.equal(executed.length, 3);
  assert.equal(executed[2].tool, "timer");
  assert.equal(runner.getContinuation(), null);

  // 2. Cancel on Step 2 consistently cancels Step 3 across BOTH voice and text
  const runnerCancel = MS.createPlanRunner();
  const executedCancel = [];
  const pausedV = await runnerCancel.runSteps(steps, async (step) => {
    executedCancel.push(step.tool);
    if (step.tool === "hydration") return { ok: true, saved: true, verified: true, text: "Logged 16 oz." };
    if (step.tool === "settings") return { ok: true, saved: false, pending: true, text: "Confirm?" };
    return { ok: true, saved: true, verified: true, text: "Started timer." };
  }, { surface: "voice" });
  assert.equal(pausedV.pending, true);
  const cancelled = await runnerCancel.cancelPending();
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.errorCode, MS.ERROR_CODES.USER_CANCELLED);
  assert.equal(executedCancel.length, 2, "Step 3 must NOT run after Cancel");
  assert.equal(cancelled.results[2].cancelled, true);

  // 3. Atomic rollback on Step 2 failure stops Step 3 AND rolls back Step 1
  const runnerAtomic = MS.createPlanRunner();
  const undoLog = [];
  const atomicRes = await runnerAtomic.runSteps(
    [{ tool: "hydration" }, { tool: "set" }, { tool: "timer" }],
    async (step) => {
      if (step.tool === "hydration") return { ok: true, saved: true, verified: true, text: "Logged water", undo: async () => { undoLog.push("hydration"); return { ok: true }; } };
      if (step.tool === "set") return { ok: false, saved: false, reason: "validation", text: "Invalid reps" };
      throw new Error("Step 3 must never execute after Step 2 failure");
    },
    { atomic: true, stopOnError: true }
  );
  assert.equal(atomicRes.ok, false);
  assert.equal(atomicRes.haltedAt, 1);
  assert.equal(atomicRes.remainingCount, 1);
  assert.equal(atomicRes.rolledBack, true);
  assert.deepEqual(undoLog, ["hydration"]);

  // 4. Unified wire envelope preserves structured data/results/errorCode for Voice AND Text
  const wire = MS.formatWireEnvelope({
    tool: "coach_analyze",
    ok: true,
    saved: false,
    data: { periodA: { bestEstMax: 290 }, periodB: { bestEstMax: 235 } },
    text: "Bench improved +55 lb e1RM.",
  }, "voice");
  assert.equal(wire.ok, true);
  assert.equal(wire.data.periodA.bestEstMax, 290);
  assert.equal(wire.say, "Bench improved +55 lb e1RM.");

  // 5. Verify live-coach.js forwards structured data, clears pendingToolReview on on-screen Confirm/Cancel,
  //    resumes drainChangeTools on Confirm, clears queued mutations on Cancel, and guards claimed changes
  const liveSrc = readRepo("public/live-coach.js");
  assert.match(liveSrc, /result\.data !== undefined \? \{ data: result\.data \} : \{\}/);
  assert.match(liveSrc, /if \(yes && !current\.pendingToolReview && !current\.actionsDraining/);
  assert.match(liveSrc, /coach\.claimed_change_unexecuted/);
});
