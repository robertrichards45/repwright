const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const T = require("../public/coach-unified-tools.js");

const root = path.join(__dirname, "..");

test("all 27 unified tools have valid schemas, executor branches, and reject invalid parameters", () => {
  assert.equal(T.UNIFIED_REALTIME_TOOLS.length, 28); // + beyondrep_my_workouts (#1301), + beyondrep_review (answer a waiting card, 2026-12-29)
  const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  for (const def of T.UNIFIED_REALTIME_TOOLS) {
    const short = def.name.replace(/^beyondrep_/, "");
    assert.ok(appSrc.includes(`if (c.tool === "${short}")`), `missing executor branch for ${def.name}`);
  }

  // Invalid inputs must fail closed with { ok: false, error }
  assert.equal(T.validateToolCall("beyondrep_timer", { action: "explode" }).ok, false);
  assert.equal(T.validateToolCall("beyondrep_workout", { action: "delete_all" }).ok, false);
  assert.equal(T.validateToolCall("beyondrep_navigate", { screen: "unknown_screen" }).ok, false);
  assert.equal(T.validateToolCall("beyondrep_hydration", { action: "log", amount: -5 }).ok, false);
  assert.equal(T.validateToolCall("beyondrep_body", { action: "log", metric: "weight", value: 99999 }).ok, false);
  assert.equal(T.validateToolCall("beyondrep_workout_edit", { scope: "program", operations: [] }).ok, false);
  assert.equal(T.validateToolCall("beyondrep_schedule", { action: "teleport" }).ok, false);
  assert.equal(T.validateToolCall("beyondrep_autonomy", { action: "set", level: "root" }).ok, false);
  assert.equal(T.validateToolCall("beyondrep_plan_edit", { days: [{ day: "saturday", items: [{ exercise: "Elliptical — steady", minutes: 20 }] }] }).ok, false, "plan_edit never assumes the scope");
  assert.equal(T.validateToolCall("beyondrep_plan_edit", { scope: "program", days: [{ day: "saturday", items: [{ exercise: "Elliptical — steady", bpm: 140 }] }] }).ok, false, "unknown fields are reported, not dropped");
});

test("valid parameter calls across all 25 tools validate cleanly and preserve target-program context", () => {
  const validCalls = [
    ["beyondrep_read", { kind: "plan" }],
    ["beyondrep_timer", { action: "start_rest", seconds: 90 }],
    ["beyondrep_workout", { action: "pause" }],
    ["beyondrep_navigate", { screen: "library" }],
    ["beyondrep_music", { action: "pause" }],
    ["beyondrep_memory", { action: "remember", text: "Avoid behind-the-neck press", category: "safety" }],
    ["beyondrep_hydration", { action: "log", amount: 16, unit: "oz" }],
    ["beyondrep_reminders", { action: "status" }],
    ["beyondrep_gym", { action: "list" }],
    ["beyondrep_autonomy", { action: "get" }],
    ["beyondrep_body", { action: "log", metric: "weight", value: 185.5, unit: "lb" }],
    ["beyondrep_workout_edit", { scope: "program", programName: "Wife's 12-Week Strength", operations: [{ op: "swap", from: "Barbell bench press", to: "Dumbbell bench press" }] }],
    ["beyondrep_program_build", { name: "Wife's 12-Week Strength", forOther: true, forPerson: "wife", goal: "strength", weeks: 12, daysPerWeek: 3, sessionMinutes: 45, experience: "new", equipment: ["db", "bw"] }],
    ["beyondrep_schedule", { action: "move_day", fromDay: "friday", toDay: "today", scope: "week" }],
    ["beyondrep_set", { action: "log", exercise: "Back squat", reps: 8, weight: 225, unit: "lb" }],
    ["beyondrep_nutrition", { action: "log_saved", foodName: "Greek yogurt", meal: "breakfast", quantity: 1 }],
    ["beyondrep_profile", { goal: "strength" }],
    ["beyondrep_owner_dev", { action: "status" }],
    ["beyondrep_problem_report", { category: "voice", summary: "The selected voice did not sound right.", includeTechnical: true }],
    ["beyondrep_batch", { calls: [{ tool: "beyondrep_read", kind: "plan" }, { tool: "beyondrep_hydration", action: "status" }] }],
    ["beyondrep_plan_edit", { scope: "program", days: [{ day: "saturday", name: "Cardio", items: [{ exercise: "Elliptical — steady", minutes: 20 }, { exercise: "Spin bike — steady", minutes: 15 }] }] }],
    ["beyondrep_settings", { changes: [{ key: "appearance", value: "light" }, { key: "accentColor", value: "cobalt" }, { key: "plates", value: [45, 25, 10, 5] }] }],
    ["beyondrep_history_edit", { workout: { date: "yesterday" }, operations: [{ op: "set_set", exercise: "Barbell bench press", set: 2, weight: 185, reps: 8 }] }],
    ["beyondrep_food_edit", { op: "update", date: "yesterday", food: "Oatmeal", set: { cal: 320, protein: 11 } }],
    ["beyondrep_plan_create", { name: "Six-week base", weeks: 6, start: "next_monday", days: [{ day: "monday", items: [{ exercise: "Back squat", sets: 3, reps: "5" }] }] }],
  ];
  for (const [name, args] of validCalls) {
    const res = T.validateToolCall(name, args);
    assert.equal(res.ok, true, `${name} failed validation: ${res.error}`);
  }
  const edit = T.validateToolCall("beyondrep_workout_edit", validCalls[11][1]);
  assert.equal(edit.call.programName, "Wife's 12-Week Strength");
});

test("forOther planning surfaces assumed defaults transparently and disambiguates duplicate saved program names", () => {
  const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const premiumSrc = fs.readFileSync(path.join(root, "public/premium.js"), "utf8");
  assert.match(appSrc, /if \(f\.assumed\?\.length\) rows\.push\(\{label:"Assumed defaults"/);
  assert.match(appSrc, /"Dumbbells & bodyweight \(assumed default\)"/);
  assert.match(premiumSrc, /gear:\["db","bw"\]/);
  assert.match(premiumSrc, /while \(existingNames\.has\(`\$\{rawName\} \(\$\{n\}\)`\.toLowerCase\(\)\)\) n\+\+;/);
});
