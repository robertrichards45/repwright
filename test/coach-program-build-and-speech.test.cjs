"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");
const RWCoachActions = require("../public/coach-actions.js");

const root = path.resolve(__dirname, "..");

test("continuous speech reliability: patient semantic_vad (low), interrupt_response, idle reset on speech_started, 1200-char transcript & carried turns", () => {
  const serverLive = fs.readFileSync(path.join(root, "live-coach.js"), "utf8");
  const clientLive = fs.readFileSync(path.join(root, "public/live-coach.js"), "utf8");
  const guidedNative = fs.readFileSync(path.join(root, "mobile/guided-native.ts"), "utf8");

  assert.match(serverLive, /type:"semantic_vad",\s*eagerness:"low",\s*create_response:true,\s*interrupt_response:false/);
  assert.match(clientLive, /case "conversation\.item\.input_audio_transcription\.completed":[\s\S]{0,1200}startIdleCountdown\(current\);/);
  assert.match(clientLive, /content\.trim\(\)\.slice\(0,1200\)/);
  assert.match(clientLive, /rolloverDeferCount/);
  assert.match(guidedNative, /slice\(0, 1200\)/);
});

test("beyondrep_program_build and op:new_plan validate and normalize 12-week multi-constraint requests", () => {
  const r1 = RWCoachUnifiedTools.validateToolCall("beyondrep_program_build", {
    name: "12-Week Shoulder-Safe Strength",
    goal: "strength",
    weeks: 12,
    daysPerWeek: 4,
    sessionMinutes: 60,
    split: "upperLower",
    experience: "intermediate",
    equipment: ["barbell", "dumbbell"],
    limitations: ["right shoulder"],
    excludeExercises: ["Overhead press"],
    includeExercises: ["Back squat"],
    deloadFrequency: 4,
    includeCardio: true,
    includeWarmupCooldown: true,
    notes: "Progressive overload with deload every 4th week",
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.tool, "program_build");
  assert.equal(r1.call.weeks, 12);
  assert.equal(r1.call.deloadFrequency, 4);

  const r2 = RWCoachUnifiedTools.validateToolCall("beyondrep_workout_edit", {
    scope: "program",
    operations: [{ op: "new_plan", goal: "hypertrophy", weeks: 8, days: 4, minutes: 50, outcome: "Build muscle" }],
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.tool, "program_build");
  assert.equal(r2.call.weeks, 8);
});

// Owner-reported (2026-12-21): "when I got everything set, it said it wasn't able to create the plan". The earlier
// program_build tool generated its own plan and saved it with RWDB.addImportedPlan, which only accepts pasted-plan-<sha>
// ids, so every save threw at confirmation. Its test mocked addImportedPlan to accept any id and mocked the exercise
// library with fields the real library doesn't have (kind, eq), so it passed while production always failed.
// program_build now goes to the app's own Builder, the same path as a new_plan change.
function newPlanHarness() {
  const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const slice = (from, to) => { const a = appSrc.indexOf(from), b = appSrc.indexOf(to, a); assert.ok(a > 0 && b > a, from); return appSrc.slice(a, b); };
  const opened = [], offered = [];
  const ctx = {
    window: {RWCoachUnifiedTools, RWBlackBox: {record: () => {}}}, RWCoachActions, RWCoachUnifiedTools,
    RW: {FITNESS_GOALS: {general: "General health and fitness", strength: "Get stronger", muscle: "Build muscle", fatloss: "Fat loss"},
      TRAINING_LEVELS: {new: "Beginner", intermediate: "Intermediate", advanced: "Advanced"},
      EQUIP: {bb: "Barbell", db: "Dumbbells", bk: "Exercise / spin bike", bd: "Resistance bands", bw: "Bodyweight only"}},
    FITNESS_LIMITS: {spine: "Spine loading", knee: "Knee stress", shoulder: "Shoulder stress", wrist: "Wrist stress", impact: "High-impact movements"},
    S: {profile: {goals: ["strength"], daysPerWeek: 4, sessionMin: 60, equipment: ["bb", "db"], limits: ["spine"]}, settings: {units: "lb"}, dayOverrides: {}},
    PROGS: {}, ACTIVE: null, EX: [],
    prog: () => ({id: "mine", name: "Robert's plan"}),
    premiumBridge: {openCoachBuilder: fields => opened.push(fields)},
    offerCoachChange: async (_q, meta, apply) => { offered.push(meta); meta.result = await apply(); },
    Date, Math, Number, String, Set, Array, Object, JSON,
  };
  vm.createContext(ctx);
  vm.runInContext(slice("// ---- one path for a new program", "function coachCloudChange(text) {") +
    slice("async function coachExecuteUnifiedTool(name, rawArgs = {})", '  if (c.tool === "command") {') + '\n  return { ok: false, saved: false, text: "Unsupported" };\n}', ctx);
  return {ctx, opened, offered, appSrc};
}

test("program_build: the AI's plan goes to the app's Builder with validated details, never a broken direct save", async () => {
  const {ctx, opened, offered, appSrc} = newPlanHarness();
  const built = await ctx.coachExecuteUnifiedTool("program_build", {
    name: "12-Week Strength", goal: "strength", weeks: 10, daysPerWeek: 4, sessionMinutes: 62, split: "upperLower", experience: "intermediate",
    equipment: ["bb", "db", "kettlebell-ish"], limitations: ["shoulder", "right shoulder"], excludeExercises: ["Overhead press"],
    includeExercises: ["Back squat"], deloadFrequency: 4, includeCardio: false, notes: "Progressive overload",
  });
  assert.equal(built.ok, true, built.text);
  assert.equal(built.pending, true);
  assert.equal(offered.length, 1);
  assert.match(offered[0].title, /Build a new plan: Get stronger · 4 days · 60 min/);
  assert.equal(offered[0].result.ok, true, offered[0].result.message);
  const f = JSON.parse(JSON.stringify(opened[0])); // out of the vm realm for deep comparisons
  assert.deepEqual({goal: f.goal, days: f.days, minutes: f.minutes, split: f.split, weeks: f.weeks, experience: f.experience},
    {goal: "strength", days: 4, minutes: 60, split: "upperLower", weeks: 10, experience: "intermediate"});
  assert.deepEqual(f.gear, ["bb", "db"]);
  assert.deepEqual(f.limits, ["spine", "shoulder"], "the athlete's own saved limitation is never dropped");
  assert.equal(f.avoid, "Overhead press");
  assert.equal(f.prefer, "Back squat");
  for (const kept of ["Progressive overload", "Equipment: kettlebell-ish.", "Limitation: right shoulder.", "No cardio.", "Deload every 4 weeks.", "Name: 12-Week Strength."])
    assert.ok(f.outcome.includes(kept), `nothing asked for is silently lost: ${kept}`);
  // The old direct save path is gone.
  const branch = appSrc.slice(appSrc.indexOf('if (c.tool === "program_build")'), appSrc.indexOf('if (c.tool === "workout_edit")'));
  assert.doesNotMatch(branch, /addImportedPlan|RWDB\.put|coach-prog-/);
});

test("program_build for someone else (forOther): their details apply, not the athlete's saved limitations", async () => {
  const {ctx, opened, offered} = newPlanHarness();
  await ctx.coachExecuteUnifiedTool("program_build", {goal: "fatloss", daysPerWeek: 3, sessionMinutes: 45, experience: "new", forOther: true, equipment: ["db", "bk"]});
  const f = JSON.parse(JSON.stringify(opened[0]));
  assert.equal(f.forOther, true);
  assert.deepEqual(f.limits, [], "the athlete's spine limitation is not forced onto someone else's plan");
  assert.deepEqual(f.gear, ["db", "bk"]);
  const rows = Object.fromEntries(offered[0].rows.map(r => [r.label, r.after]));
  assert.equal(rows.For, "Someone else (your own plan isn't changed)");
  assert.equal(rows.Limitations, "None");
  assert.match(offered[0].result.message, /Save for later or Save & start plan/);
});

test("the new_plan change and program_build share one path", () => {
  const {appSrc} = newPlanHarness();
  const fresh = appSrc.slice(appSrc.indexOf("  if (fresh) {"), appSrc.indexOf("// A change for the workout in progress"));
  assert.match(fresh, /coachNewPlanFields\(fresh\)/);
  assert.match(fresh, /coachNewPlanApply\(fields\)/);
  const builder = fs.readFileSync(path.join(root, "public/premium.js"), "utf8");
  assert.match(builder, /\.\.\.coachBuilderDetails\(fields\)\}/, "the Builder takes Coach's validated details");
});

test("program_build for wife (forOther + forPerson + name): neutral defaults, no owner leak, and targeted workout_edit isolation", async () => {
  const {ctx, opened, offered, appSrc} = newPlanHarness();
  ctx.PROGS = {
    mine: {id: "mine", name: "Robert's plan", weeksTotal: 4, blocks: [{name: "W1", weeks: [1], days: [{dow: 1, name: "Push", items: [{ex: "Barbell bench press", exId: "bench", kind: "strength", sets: 3, reps: "8"}]}]}]},
    wife1: {id: "wife1", name: "Wife's 12-Week Strength", forOther: true, forPerson: "wife", weeksTotal: 12, blocks: [{name: "W1", weeks: [1], days: [{dow: 1, name: "Full Body", items: [{ex: "Barbell bench press", exId: "bench", kind: "strength", sets: 3, reps: "10"}]}]}]},
  };
  await ctx.coachExecuteUnifiedTool("program_build", {
    name: "Wife's 12-Week Strength",
    forOther: true,
    forPerson: "wife",
    weeks: 12,
  });
  const f = JSON.parse(JSON.stringify(opened[0]));
  assert.equal(f.forOther, true);
  assert.equal(f.forPerson, "wife");
  assert.equal(f.name, "Wife's 12-Week Strength");
  assert.equal(f.goal, "general", "forOther must not inherit owner's strength goal");
  assert.equal(f.days, 3, "forOther must not inherit owner's 4 days/week");
  assert.equal(f.minutes, 45, "forOther must not inherit owner's 60-min session");
  assert.deepEqual(f.limits, [], "forOther must not inherit owner's spine limitation");

  const rows = Object.fromEntries(offered[0].rows.map(r => [r.label, r.after]));
  assert.equal(rows.Title, "Wife's 12-Week Strength");
  assert.equal(rows.For, "wife (your own plan isn't changed)");

  // Subsequent workout_edit targeting the wife's saved program must resolve to wife1, not owner's active plan
  const target = ctx.resolveCoachTargetProgram({programName: "wife"});
  assert.equal(target.id, "wife1");

  const builder = fs.readFileSync(path.join(root, "public/premium.js"), "utf8");
  assert.match(builder, /const logged = cfg\.forOther \? null :/);
  assert.match(builder, /plan\.forOther\|\|plan\.preferences\?\.forOther\?btn\("savePlanLater","Save program \(keep my plan active\)"\)/);
  assert.doesNotMatch(appSrc.slice(appSrc.indexOf("function resolveCoachTargetProgram"), appSrc.indexOf("function coachNewPlanFields")), /activateProgram/);
});


test("structured program edits do not guess an unknown or ambiguous target", async () => {
  const {ctx, offered} = newPlanHarness();
  const mine = {id:"mine",name:"My training"};
  const plan = {id:"wife1",name:"Strength 1",forPerson:"wife",forOther:true};
  ctx.PROGS = {mine, wife1:plan, wife2:{id:"wife2",name:"Strength 2",forPerson:"wife",forOther:true}};
  ctx.prog = () => mine;
  assert.equal(ctx.resolveCoachTargetProgram({}), mine);
  assert.equal(ctx.resolveCoachTargetProgram({programName:" Strength 1 "}), plan);
  assert.equal(ctx.resolveCoachTargetProgram({programId:"wife1",programName:"wife"}), plan);
  for (const target of [{programName:"wife"},{programName:"Strength"},{programName:"missing"},
    {programId:"missing"},{programId:"missing",programName:"Strength 1"},{programId:"mine",programName:"Strength 1"}]) {
    assert.equal(ctx.resolveCoachTargetProgram(target), null);
    const reply = await ctx.coachExecuteUnifiedTool("workout_edit",
      {scope:"today",operations:[{op:"remove",exercise:"Bench press"}],...target});
    assert.equal(reply.ok,false);
    assert.equal(reply.saved,false);
    assert.match(reply.text,/exact program title/);
  }
  assert.equal(offered.length,0);
});
