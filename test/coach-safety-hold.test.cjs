// Warning-sign hold (real-AI finding c023, 2026-12-19): after "my heart is pounding… I feel faint", Coach saved an extra
// set. The hold gates actions, not phrases: load-adding AI tools are refused, review cards aren't applied, phone-side
// shortcuts don't run, and offline the warning sign is answered and recorded.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const body = name => { const i = app.indexOf(name); assert.ok(i > 0, name); return app.slice(i, i + 4000); };

test("load-adding unified tools are refused before any dispatch while a warning sign is held", () => {
  const exec = body("async function coachExecuteUnifiedTool(");
  assert.ok(exec.indexOf("coachToolAddsLoad(c) ? coachRecentRedFlag()") > 0 && exec.indexOf("coachToolAddsLoad(c) ? coachRecentRedFlag()") < exec.indexOf('if (c.tool === "read")'));
  const tools = new Set(U.UNIFIED_REALTIME_TOOLS.map(t => t.name.replace(/^beyondrep_/, "")));
  for (const t of ["workout_edit", "plan_edit", "plan_create", "program_build", "batch"]) {
    assert.ok(tools.has(t), `${t} still exists`);
    assert.match(app, new RegExp(`COACH_LOAD_TOOLS=new Set\\(\\[[^\\]]*"${t}"`));
  }
  // Actions that add training are held; finishing, pausing and status are not.
  const m = /const COACH_LOAD_ACTIONS=(\{[^;]*\});/.exec(app); const actions = Function(`return ${m[1]}`)();
  for (const a of ["start", "resume", "next_exercise"]) assert.ok(actions.workout.includes(a), a);
  for (const a of ["complete", "pause", "status"]) assert.ok(!actions.workout.includes(a), a);
  assert.deepEqual(actions.timer, ["start_timed_exercise"]);
});

test("review cards aren't applied, phone-side shortcuts don't run, offline warning signs are answered", () => {
  const confirm = body("async function confirmCoachChangeOnce(");
  assert.match(confirm, /const heldFlag = typeof coachRedFlagHoldText === "function" \? coachRecentRedFlag\(\) : null;\s*if \(heldFlag\) \{\s*message\.change\.status = "cancelled"/);
  const turn = app.slice(app.indexOf("&&await coachSafetyHold(q))return;"), app.indexOf("&&await coachSafetyHold(q))return;") + 1500);
  assert.match(turn, /const offlineFlag=.*COACH_RED_FLAG\.exec/);
  assert.match(turn, /if\(heldFlag\)\{\s*if\(cloudCoachUsable\(\)\)\{await askCloudCoach\(q\);return;\}/);
  assert.match(app, /function coachRedFlagHoldText\(flag\)\{[\s\S]{0,400}won't add to your workout[\s\S]{0,300}emergency services/);
});
