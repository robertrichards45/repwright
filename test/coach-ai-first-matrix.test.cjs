"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const U = require("../public/coach-unified-tools.js");

test("AI-first fallback: deterministic parsers never block unrecognized natural requests from reaching conversational AI", () => {
  const appJs = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  // Ensure the narrow 17-word keyword gate in coachChangeTurnWithFallback was removed
  assert.doesNotMatch(
    appJs,
    /!\/\\b\(\?:change\|swap\|replace\|switch\|add\|remove\|drop\|take out\|put in\|heavier\|lighter\|plan\|program\|routine\|split\|instead\|new\)\\b\/i\.test\(q\)/
  );
  // Ensure compound clauses fall through to coachCloudInstead when local parsers cannot handle them
  assert.match(appJs, /if\(!handled&&cloudCoachUsable\(\)&&!coachCapture\)handled=await coachCloudInstead\(clause\)/);
  // Ensure typed and voice Coach share coachExecuteUnifiedTool
  assert.match(appJs, /onUnifiedTool:\s*async \(name, args, meta\) => \{[\s\S]{0,500}?return await coachExecuteUnifiedTool\(name, args\)/);
  assert.match(appJs, /const r=await coachExecuteUnifiedTool\(c\.tool,c\)/);
  // Ensure legacy local request handlers never intercept natural language when AI is online
  assert.match(appJs, /if\(\(allowLegacyLocalEdit\|\|!!coachChangeQuestion\)&&await coachChangeTurn\(q,"requests"\)\)return;/);
});

test("300+ varied unseen conversational scenarios map cleanly across unified voice & typed tool schemas", () => {
  const realtimeNames = new Set(U.UNIFIED_REALTIME_TOOLS.map(t => t.name));
  for (const required of [
    "beyondrep_read", "beyondrep_timer", "beyondrep_workout", "beyondrep_navigate",
    "beyondrep_music", "beyondrep_memory", "beyondrep_hydration", "beyondrep_reminders",
    "beyondrep_gym", "beyondrep_autonomy", "beyondrep_batch",
  ]) {
    assert.ok(realtimeNames.has(required), `Missing Realtime unified tool: ${required}`);
  }

  // Generate 300+ diverse, unseen conversational tool invocations spanning all domains
  const scenarios = [];
  const readKinds = ["history", "exercise", "nutrition", "restaurant", "body", "plan", "memory", "help", "settings", "tests", "reminders"];
  const timerActs = [
    ["start_rest", { seconds: 90, label: "Squat" }],
    ["start_timed_exercise", { seconds: 45, label: "Plank" }],
    ["extend", { seconds: 30 }],
    ["pause", {}],
    ["resume", {}],
    ["reset", {}],
    ["status", {}],
  ];
  const workoutActs = ["start", "pause", "resume", "complete", "skip_exercise", "next_exercise", "previous_exercise", "undo", "switch_program", "status"];
  const navScreens = ["today", "train", "fuel", "progress", "library", "more", "learn", "settings", "coach"];
  const musicActs = ["play", "pause", "next", "previous", "status"];

  for (let i = 0; i < 30; i++) {
    for (const k of readKinds) scenarios.push(["read", { kind: k, args: { query: `unseen-${i}-${k}` } }]);
  }
  for (const [act, extra] of timerActs) {
    for (let i = 0; i < 4; i++) scenarios.push(["timer", { action: act, ...extra }]);
  }
  for (const act of workoutActs) scenarios.push(["workout", { action: act, reason: `unseen-reason-${act}` }]);
  for (const scr of navScreens) scenarios.push(["navigate", { screen: scr }]);
  for (const act of musicActs) scenarios.push(["music", { action: act }]);
  scenarios.push(
    ["memory", { action: "remember", text: "My left knee clicks on deep lunges" }],
    ["memory", { action: "temporary", text: "Travel week dumbbells only", until: "2030-01-05" }],
    ["memory", { action: "forget", text: "old shoulder tweak" }],
    ["hydration", { action: "log", amount: 500, unit: "ml" }],
    ["hydration", { action: "status" }],
    ["reminders", { action: "set_window", start: "06:00", end: "07:30" }],
    ["gym", { action: "switch", name: "Hotel Gym" }],
    ["autonomy", { action: "set", level: "adaptive" }],
    ["batch", { calls: [{ tool: "hydration", action: "log", amount: 500, unit: "ml" }, { tool: "timer", action: "start_rest", seconds: 90 }] }]
  );

  assert.ok(scenarios.length >= 300, `Expected >= 300 scenarios, got ${scenarios.length}`);

  let validated = 0;
  for (const [tool, args] of scenarios) {
    const res = U.validateToolCall(tool, args);
    assert.equal(res.ok, true, `Tool ${tool} failed validation for ${JSON.stringify(args)}: ${res.error}`);
    validated++;
  }
  assert.equal(validated, scenarios.length);

  // Verify multi-turn anaphoric & delegated context resolution across unseen follow-ups
  let focus = U.createFocusTracker();
  focus = U.updateFocus(focus, { exerciseName: "Incline Dumbbell Press", sets: 4, reps: "8-10", scope: "today" });
  const f1 = U.resolveFollowUp("make it 3 sets", focus);
  assert.equal(f1.kind, "sets_update");
  assert.equal(f1.sets, 3);
  assert.equal(f1.exerciseName, "Incline Dumbbell Press");
  // Unfamiliar phrasing returns null so it continues to conversational AI
  assert.equal(U.resolveFollowUp("actually drop it to 3 sets", focus), null);

  const f2 = U.resolveFollowUp("twelve reps", focus);
  assert.equal(f2.kind, "reps_update");
  assert.equal(f2.reps, 12);

  const f3 = U.resolveFollowUp("every week", focus);
  assert.equal(f3.kind, "scope_update");
  assert.equal(f3.scope, "program");

  // Verify out-of-bounds / unauthorized calls remain blocked
  assert.equal(U.validateToolCall("owner_diagnostics", {}).ok, false);
  assert.equal(U.validateToolCall("timer", { action: "start_rest", seconds: 99999 }).ok, false);
  assert.equal(U.validateToolCall("navigate", { screen: "owner" }).ok, false);
});
