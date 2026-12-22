"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("UNIFIED_REALTIME_TOOLS schemas are valid, safe, and wired to validateToolCall + app.js", () => {
  const { UNIFIED_REALTIME_TOOLS, READ_KINDS, validateToolCall } = require("../public/coach-unified-tools");
  const app = read("public/app.js");

  assert.ok(Array.isArray(UNIFIED_REALTIME_TOOLS) && UNIFIED_REALTIME_TOOLS.length >= 17);
  const caps = read("public/coach-capabilities.js");
  assert.equal(/via:\s*"command"/.test(caps), false, "Zero legacy via:\"command\" entries may remain in coach-capabilities.js");
  for (const tool of UNIFIED_REALTIME_TOOLS) {
    assert.equal(tool.type, "function");
    assert.match(tool.name, /^beyondrep_[a-z_]+$/);
    assert.ok(tool.name === "beyondrep_owner_dev" || !/owner|admin|sql|eval|exec/i.test(tool.name), `Unsafe tool exposed: ${tool.name}`);
    const shortName = tool.name.replace(/^beyondrep_/, "");
    assert.ok(
      app.includes(`c.tool === "${shortName}"`) || app.includes(`c.tool==="${shortName}"`),
      `Tool "${shortName}" is missing handler wiring in public/app.js`
    );
  }

  for (const kind of READ_KINDS) {
    const v = validateToolCall("beyondrep_read", { kind });
    assert.equal(v.ok, true, `READ_KINDS "${kind}" failed validateToolCall`);
    assert.ok(
      new RegExp(`\\b${kind}\\s*(?:\\([^)]*\\)|:)`).test(app.slice(app.indexOf("const COACH_READS"), app.indexOf("async function coachReadTools"))),
      `READ_KINDS "${kind}" missing reader in COACH_READS`
    );
  }
});

test("askCloudCoach passes unifiedTools:true on initial, read-follow-up, and retry turns", () => {
  const app = read("public/app.js");
  const start = app.indexOf("async function askCloudCoach(q)");
  const end = app.indexOf("function openWorkoutEditor(", start);
  const body = app.slice(start, end);
  const matches = body.match(/unifiedTools:\s*true/g) || [];
  assert.ok(matches.length >= 3, `Expected >= 3 unifiedTools:true calls in askCloudCoach, found ${matches.length}`);
});

test("Architecture guard: legacy phrase-regex counts in coach-actions.js and coach-intent.js do not grow", () => {
  // Enforce AGENTS.md permanent rule: new Coach NLU capabilities must use structured AI tools,
  // not new hardcoded phrase-matching regexes. Counts may decrease as legacy parsers are retired.
  const actions = read("public/coach-actions.js");
  const intent = read("public/coach-intent.js");
  const actionRegexCount = (actions.match(/\.test\(/g) || []).length;
  const intentRegexCount = (intent.match(/\.test\(/g) || []).length;

  assert.ok(
    actionRegexCount <= 665,
    `coach-actions.js .test( regex count grew from 665 baseline to ${actionRegexCount}; add structured AI tools instead of phrase regexes`
  );
  assert.ok(
    intentRegexCount <= 105,
    `coach-intent.js .test( regex count grew from 105 baseline to ${intentRegexCount}; add structured AI tools instead of phrase regexes`
  );
});

test("Ordinary natural-language requests pass through CoachActions/CoachIntent to AI without false interception", () => {
  const actions = require("../public/coach-actions");
  const intent = require("../public/coach-intent");
  const naturalRequests = [
    "I'm exhausted from work today, can we adjust my week?",
    "Move Friday's cardio to today and swap elliptical for bike",
    "My knees feel beat up after yesterday, let's ease up on squats",
    "Can you explain why my bench press stalled this month?",
    "I only have dumbbells and a pull-up bar at this hotel",
  ];
  for (const q of naturalRequests) {
    assert.equal(actions.parseStartTodayWorkout(q), null, `False start interception on: ${q}`);
    assert.equal(actions.isUnsupportedWorkoutStart(q), false, `False unsupported-start rejection on: ${q}`);
    const classified = intent.classify(q);
    assert.ok(!classified || !classified.handled, `Premature intent block on: ${q}`);
  }
});

test("Architectural contract: unified tools never convert back to coachRunCommand or allow beyondrep_command", () => {
  const appSrc = read("public/app.js");
  const tools = require("../public/coach-unified-tools.js");

  const execStart = appSrc.indexOf("async function coachExecuteUnifiedTool(name, rawArgs = {})");
  const execEnd = appSrc.indexOf("function coachExtractTools(text){", execStart);
  assert.ok(execStart > 0 && execEnd > execStart, "coachExecuteUnifiedTool block not found");
  const execBody = appSrc.slice(execStart, execEnd);
  assert.doesNotMatch(execBody, /coachRunCommand\s*\(/, "coachExecuteUnifiedTool must never call coachRunCommand");

  const actionStart = appSrc.indexOf("async function coachRunToolAction(c)");
  const actionEnd = appSrc.indexOf("async function coachRunToolActions(calls)", actionStart);
  assert.ok(actionStart > 0 && actionEnd > actionStart, "coachRunToolAction block not found");
  const actionBody = appSrc.slice(actionStart, actionEnd);
  assert.doesNotMatch(actionBody, /coachRunCommand\s*\(/, "coachRunToolAction must never call coachRunCommand");

  const cmdCheck = tools.validateToolCall("beyondrep_command", { text: "add a day" });
  assert.equal(cmdCheck.ok, false, "beyondrep_command must fail closed");

  for (const def of tools.UNIFIED_REALTIME_TOOLS) {
    const short = def.name.replace(/^beyondrep_/, "");
    assert.ok(execBody.includes(`if (c.tool === "${short}")`), `Missing executor for ${def.name}`);
  }
});
