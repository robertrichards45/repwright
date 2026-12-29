/* Ported from #1284 (coach-five-gaps-closure): control actions, historical reasoning and verification. Its recovery
 * and multi-step sections test #1284's own runner, which the release replaced with its own queue and recovery. */


const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const U = require("../public/coach-unified-tools.js");
const CI = require("../public/coach-intelligence.js");

const readRepo = rel => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

test("Pillar 1 (Unrestricted Control): schema validates all newly expanded control actions & rejects invalid inputs", () => {
  // Exact tool registry: 27 since #1301 added beyondrep_my_workouts; 28 with beyondrep_review (answer the waiting card
  // in the athlete's words, owner report 2026-12-29).
  assert.equal(U.UNIFIED_REALTIME_TOOLS.length, 28);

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
  // (#1284's raised server and voice limits are not ported; the release fits requests to COACH_LIMITS and the voice limit.)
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
