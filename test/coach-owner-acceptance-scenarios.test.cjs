const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

const root = path.join(__dirname, "..");
const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");
const RWCoachActions = require("../public/coach-actions.js");

function buildCoachExecutorHarness({ initialProgs, activeId = "p5", activeWorkout = null, failComparePut = false, corruptReadback = false } = {}) {
  const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const slice = (from, to) => {
    const a = appSrc.indexOf(from), b = appSrc.indexOf(to, a);
    assert.ok(a > 0 && b > a, `Missing slice ${from}`);
    return appSrc.slice(a, b);
  };

  const progStore = new Map(Object.entries(initialProgs || {}).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
  const kvStore = new Map([["state", { activeProgram: activeId, coachMemory: [{ id: "m1", text: "Prefer 90s rest" }], profile: { goals: ["strength"], daysPerWeek: 5, sessionMin: 60 }, settings: { units: "lb", nutritionOn: true } }]]);
  let activeStore = activeWorkout ? JSON.parse(JSON.stringify(activeWorkout)) : null;
  const offers = [], renders = [], watchSyncs = [], nutritionCalls = [], foodLogs = [], foodEdits = [], profileCalls = [], memoryCalls = [];

  const PROGS = Object.fromEntries([...progStore.entries()].map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
  const ctx = {
    window: { RWCoachUnifiedTools, RWBlackBox: { record: () => {} }, RWMemory: { remove: (list, text) => ({ removed: list.some(x => x.text === text), list: list.filter(x => x.text !== text) }) } },
    RWCoachUnifiedTools,
    SESS:[], coachPlanMovementIssue:()=>null, coachPlanMovementPolicy:()=>"", coachCardioScheduleGuard:()=>({}),
    coachKnownExercises:()=>ctx.EX,
    RWCoachActions,
    RW: { FITNESS_GOALS: { strength: "Get stronger", general: "General health", muscle: "Build muscle" }, TRAINING_LEVELS: { new: "Beginner", intermediate: "Intermediate" }, EQUIP: { db: "Dumbbells", bw: "Bodyweight", bk: "Spin bike", el: "Elliptical" } },
    FITNESS_LIMITS: { knee: "Knee stress", shoulder: "Shoulder stress", spine: "Spine loading" },
    EX: [
      { id: "elliptical-steady", n: "Elliptical — steady", kind: "cardio", p: "cardio" },
      { id: "spin-bike-steady", n: "Spin bike — steady", kind: "cardio", p: "cardio" },
      { id: "barbell-bench-press", n: "Barbell bench press", kind: "strength", p: "push" },
    ],
    PROGS,
    S: kvStore.get("state"),
    ACTIVE: activeStore,
    CHAT: [],
    lastWatchSummary: "",
    prog: () => PROGS[activeId] || null,
    blockFor: (p, wk) => p?.blocks?.find(b => b.weeks?.includes(wk)) || p?.blocks?.[0],
    curWeek: () => 1,
    trainingDate: () => new Date("2026-12-21T12:00:00Z"),
    ymd: d => d.toISOString().slice(0, 10),
    uid: () => `u_${Math.random().toString(36).slice(2, 8)}`,
    guidedWorkoutKey: a => a?.id || "active",
    guidedSwapGuard: () => true,
    nextOpenSet: () => {
      if (!ctx.ACTIVE?.exercises?.length) return null;
      const ei = ctx.ACTIVE.exercises.findIndex(e => !e.skipped && e.sets?.some(s => !s.done));
      return ei >= 0 ? { ei, e: ctx.ACTIVE.exercises[ei] } : null;
    },
    render: () => { renders.push(Date.now()); },
    pushWatchSummary: () => { watchSyncs.push(Date.now()); },
    saveState: async () => { kvStore.set("state", JSON.parse(JSON.stringify(ctx.S))); },
    pendingCoachChange: () => offers.at(-1) || null,
    offerCoachChange: async (_q, meta, applyFn) => {
      const rec = { ...meta, result: await applyFn() };
      offers.push(rec);
      return rec;
    },
    RWDB: {
      get: async (store, key) => {
        if (store === "programs") {
          if (corruptReadback) return { id: key, corrupted: true };
          return progStore.has(key) ? JSON.parse(JSON.stringify(progStore.get(key))) : null;
        }
        if (store === "kv" && key === "active") return ctx.ACTIVE ? JSON.parse(JSON.stringify(ctx.ACTIVE)) : null;
        return kvStore.has(key) ? JSON.parse(JSON.stringify(kvStore.get(key))) : null;
      },
      put: async (store, key, val) => {
        if (store === "programs") progStore.set(key, JSON.parse(JSON.stringify(val)));
        else kvStore.set(key, JSON.parse(JSON.stringify(val)));
      },
      compareAndPutProgram: async (id, _exp, next) => {
        if (failComparePut) return false;
        progStore.set(id, JSON.parse(JSON.stringify(next)));
        return true;
      },
      compareAndPutActive: async (_exp, draft) => {
        ctx.ACTIVE = JSON.parse(JSON.stringify(draft));
        return true;
      },
      putStatePreservingBody: async next => { kvStore.set("state", JSON.parse(JSON.stringify(next))); },
    },
    coachNutrition: async (_q, req) => { nutritionCalls.push(req); },
    coachToolFoodLog: async req => { foodLogs.push(req); },
    coachFoodLogEdit: async (_q, req) => { foodEdits.push(req); },
    coachProfileFields: async (_q, req) => { profileCalls.push(req); },
    coachMemoryTurn: async (_q, text, parsed) => { memoryCalls.push({ text, parsed }); },
    // The real plan editor and the real verified program write (add_day and plan_edit save through them).
    DOWL: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    route: () => "coach",
    editBuf: null,
    planEditSaving: false,
    releaseUntouchedPlanDraft: () => {},
    snapshot: (p, label) => { p.revisions = [{ at: Date.now(), label }, ...(p.revisions || [])]; },
    Date, Math, Number, String, Set, Array, Object, JSON,
  };
  ctx.RWDB.programLockConflict = () => null;
  ctx.RWDB.compareAndPutScheduledProgram = async (id, expected, next, guard) =>
    guard.matchesOccurrence(progStore.get(id), kvStore.get("state"),ctx.SESS,ctx.ACTIVE)
      && ctx.RWDB.compareAndPutProgram(id, expected, next);

  vm.createContext(ctx);
  vm.runInContext(
    slice("const dayFor = (p, wk, dow) =>", "\n") + "\n" + slice("const dayHasWork = d =>", "\n") + "\n" + slice("const scheduledDayFor = (p, wk, dow) =>", "\n") + "\n" +
    slice("async function coachProgramWrite(programId, expected, blocks, label", "async function coachSessionWrite(") +
    slice("async function coachPlanEdit(c) {", "// ---- one path for a new program") +
    slice("function resolveCoachTargetProgram(c = {})", "function coachCloudChange(text) {") +
    slice("async function coachExecuteUnifiedTool(name, rawArgs = {})", "function coachExtractTools(text){") +
    "\n;globalThis.__runTool = coachExecuteUnifiedTool;",
    ctx
  );
  return { ctx, progStore, offers, renders, watchSyncs, nutritionCalls, foodLogs, foodEdits, profileCalls, memoryCalls };
}

function fiveDayProgram() {
  return {
    id: "p5",
    name: "5-Day Lifting",
    weeksTotal: 8,
    blocks: [{
      name: "Block 1",
      weeks: [1, 2, 3, 4],
      days: [
        { dow: 1, name: "Upper A", items: [{ uid: "x1", ex: "Barbell bench press", exId: "barbell-bench-press", kind: "strength", sets: 4, reps: "6-8" }] },
        { dow: 2, name: "Lower A", items: [{ uid: "x2", ex: "Back squat", exId: "back-squat", kind: "strength", sets: 4, reps: "5" }] },
        { dow: 3, name: "Push", items: [{ uid: "x3", ex: "Overhead press", exId: "overhead-press", kind: "strength", sets: 3, reps: "8" }] },
        { dow: 4, name: "Pull", items: [{ uid: "x4", ex: "Barbell row", exId: "barbell-row", kind: "strength", sets: 4, reps: "8" }] },
        { dow: 5, name: "Lower B", items: [{ uid: "x5", ex: "Romanian deadlift", exId: "romanian-deadlift", kind: "strength", sets: 3, reps: "8-10" }] },
      ],
    }],
  };
}

test("Scenario A: add 6th Saturday cardio day (20m elliptical + 15m bike) to 5-day program without rebuilding or touching Sunday", async () => {
  const { ctx, progStore, offers, watchSyncs } = buildCoachExecutorHarness({ initialProgs: { p5: fiveDayProgram() } });
  const call = RWCoachUnifiedTools.validateToolCall("beyondrep_schedule", {
    action: "add_day",
    toDay: "saturday",
    name: "Cardio",
    workoutType: "cardio",
    scope: "program",
    exercises: [
      { exercise: "Elliptical — steady", minutes: 20 },
      { exercise: "Spin bike — steady", minutes: 15 },
    ],
  });
  assert.equal(call.ok, true, call.error);
  const res = await ctx.__runTool("schedule", call.call);
  assert.equal(res.ok, true, res.text);
  assert.equal(offers[0].result.ok, true, offers[0].result.message);
  assert.ok(watchSyncs.length >= 1);

  const saved = progStore.get("p5");
  const days = saved.blocks[0].days;
  assert.equal(days.length, 6, "6 training days exist");
  assert.equal(days.some(d => d.dow === 0), false, "Sunday remains rest day");
  assert.deepEqual(days.slice(0, 5).map(d => d.name), ["Upper A", "Lower A", "Push", "Pull", "Lower B"], "original 5 days preserved");
  const sat = days.find(d => d.dow === 6);
  assert.equal(sat.name, "Cardio");
  assert.equal(sat.items.length, 2);
  assert.equal(sat.items[0].ex, "Elliptical — steady");
  assert.equal(sat.items[0].reps, "20 min");
  assert.equal(sat.items[1].ex, "Spin bike — steady");
  assert.equal(sat.items[1].reps, "15 min");
});

test("Scenario L: persistence failure or readback mismatch fails closed and never reports saved success", async () => {
  const h1 = buildCoachExecutorHarness({ initialProgs: { p5: fiveDayProgram() }, failComparePut: true });
  await h1.ctx.__runTool("schedule", {
    action: "add_day",
    toDay: "saturday",
    scope: "program",
    exercises: [{ exercise: "Elliptical — steady", minutes: 20 }],
  });
  assert.equal(h1.offers[0].result.ok, false);
  assert.equal(h1.offers[0].result.stale, true);

  const h2 = buildCoachExecutorHarness({ initialProgs: { p5: fiveDayProgram() }, corruptReadback: true });
  await h2.ctx.__runTool("schedule", {
    action: "add_day",
    toDay: "saturday",
    scope: "program",
    exercises: [{ exercise: "Elliptical — steady", minutes: 20 }],
  });
  assert.equal(h2.offers[0].result.ok, false);
  assert.equal(h2.offers[0].result.reason, "unverified");
});

test("Scenarios F, G, H: structured nutrition, profile, set logging/correction, and skip_exercise execute without coachRunCommand", async () => {
  const active = {
    id: "act1",
    name: "Upper A",
    exercises: [
      { uid: "e1", name: "Barbell bench press", sets: [{ id: "s1", w: "185", u: "lb", r: "8", done: false }, { id: "s2", w: "185", u: "lb", r: "8", done: false }] },
      { uid: "e2", name: "Lat pulldown", sets: [{ id: "s3", w: "130", u: "lb", r: "10", done: false }] },
    ],
  };
  const h = buildCoachExecutorHarness({ initialProgs: { p5: fiveDayProgram() }, activeWorkout: active });

  // Log set directly
  const logRes = await h.ctx.__runTool("set", { action: "log", exercise: "Barbell bench press", weight: 190, reps: 8, unit: "lb" });
  assert.equal(logRes.ok, true);
  assert.equal(logRes.saved, true);
  assert.equal(h.ctx.ACTIVE.exercises[0].sets[0].w, "190");
  assert.equal(h.ctx.ACTIVE.exercises[0].sets[0].done, true);

  // Correct last set directly
  const corrRes = await h.ctx.__runTool("set", { action: "correct", exercise: "Barbell bench press", weight: 195, reps: 6, unit: "lb" });
  assert.equal(corrRes.ok, true);
  assert.equal(h.ctx.ACTIVE.exercises[0].sets[0].w, "195");
  assert.equal(h.ctx.ACTIVE.exercises[0].sets[0].r, "6");

  // Skip active exercise directly
  const skipRes = await h.ctx.__runTool("workout", { action: "skip_exercise" });
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.saved, true);
  assert.equal(h.ctx.ACTIVE.exercises[0].skipped, "busy");

  // Nutrition log_entry, edit, set_targets
  await h.ctx.__runTool("nutrition", { action: "log_entry", foodName: "Chicken bowl", meal: "lunch", calories: 600, protein: 50 });
  // The diary logger takes a list of items (a flat object used to log nothing).
  assert.equal(h.foodLogs[0].items[0].name, "Chicken bowl");
  assert.equal(h.foodLogs[0].items[0].cal, 600);
  await h.ctx.__runTool("nutrition", { action: "edit", foodName: "Chicken bowl", quantity: 0.5 });
  assert.equal(h.foodEdits[0].servings, 0.5);
  await h.ctx.__runTool("nutrition", { action: "set_targets", calGoal: 2400, proteinGoal: 180 });
  // Mapped to the fields the Nutrition planner reads.
  assert.equal(h.nutritionCalls[0].protein.value, 180);
  assert.equal(h.nutritionCalls[0].calories.value, 2400);

  // Profile daysPerWeek & units
  await h.ctx.__runTool("profile", { daysPerWeek: 6, units: "kg" });
  assert.equal(h.offers.at(-1).result.ok, true);
  assert.equal(h.ctx.S.profile.daysPerWeek, 6);
  assert.equal(h.ctx.S.settings.units, "kg");
});

test("coachExtractTools unwraps OpenAI native function_call items and live-coach routes all unified tools including program_build", () => {
  const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const liveSrc = fs.readFileSync(path.join(root, "public/live-coach.js"), "utf8");
  const start = appSrc.indexOf("const COACH_TOOL_NAMES=");
  const end = appSrc.indexOf("let coachFocusState =", start);
  const extStart = appSrc.indexOf("function coachExtractTools(text){");
  const extEnd = appSrc.indexOf("function coachToolsFromChangeBlock(", extStart);
  const registry = require(path.join(root, "public/coach-unified-tools.js"));
  const ctx = vm.createContext({ Set, Array, Object, JSON, String, window: { RWCoachUnifiedTools: registry } });
  vm.runInContext(appSrc.slice(start, end) + "\n" + appSrc.slice(extStart, extEnd) + "\n;globalThis.__ext = coachExtractTools; globalThis.__names = COACH_TOOL_NAMES;", ctx);

  assert.equal(ctx.__names.has("program_build"), true);
  assert.equal(ctx.__names.has("owner_dev"), true);
  for (const tool of registry.UNIFIED_REALTIME_TOOLS) assert.equal(ctx.__names.has(tool.name.replace(/^beyondrep_/, "")), true, `typed chat reads ${tool.name}`);
  const editOut = ctx.__ext('```beyondrep-tools\n[{"tool":"plan_edit","scope":"program","days":[{"day":"Saturday","items":[{"exercise":"Rowing machine — steady","minutes":30}]}]}]\n```');
  assert.equal(editOut.calls.length, 1);
  assert.equal(editOut.calls[0].tool, "plan_edit");

  const raw = 'Done!\n```beyondrep-tools\n[{"type":"function_call","name":"beyondrep_schedule","arguments":"{\\"action\\":\\"add_day\\",\\"toDay\\":\\"saturday\\",\\"scope\\":\\"program\\",\\"exercises\\":[{\\"exercise\\":\\"Elliptical — steady\\",\\"minutes\\":20}]}"}]\n```';
  const out = ctx.__ext(raw);
  assert.equal(out.text, "Done!");
  assert.equal(out.calls.length, 1);
  assert.equal(out.calls[0].tool, "schedule");
  assert.equal(out.calls[0].action, "add_day");
  assert.equal(out.calls[0].toDay, "saturday");
  assert.equal(out.calls[0].exercises[0].minutes, 20);

  const progOut = ctx.__ext('```beyondrep-tools\n[{"type":"function_call","name":"beyondrep_program_build","arguments":"{\\"goal\\":\\"strength\\",\\"weeks\\":12}"}]\n```');
  assert.equal(progOut.calls.length, 1);
  assert.equal(progOut.calls[0].tool, "program_build");
  assert.equal(progOut.calls[0].weeks, 12);

  assert.match(liveSrc, /onUnifiedTool&&\/\^beyondrep_\[a-z_\]\+\$\/\.test\(data\.name\)/);
});

test("Coach's set tool saves only the numbers the person said, on the exercise they named (Dot's voice finding)", async () => {
  const active = () => ({
    id: "act2", name: "Upper B",
    exercises: [
      { uid: "e1", name: "Incline bench press", sets: [{ id: "a1", w: "135", u: "lb", r: "8", done: false }] },
      { uid: "e2", name: "Bench press", sets: [{ id: "b1", w: "185", u: "lb", r: "8", done: true, at: 1000 }, { id: "b2", w: "185", u: "lb", r: "8", done: false }] },
      { uid: "e3", name: "Lat pulldown", sets: [{ id: "c1", w: "130", u: "lb", r: "10", done: true, at: 5000 }, { id: "c2", w: "130", u: "lb", r: "10", done: false }] },
    ],
  });
  const run = async (words, args, workout = active()) => {
    const h = buildCoachExecutorHarness({ initialProgs: { p5: fiveDayProgram() }, activeWorkout: workout });
    h.ctx.window.RWSpokenNumbers = require("../public/spoken-numbers.js");
    vm.runInContext(`coachSetWords = ${JSON.stringify(words)};`, h.ctx);
    return { h, res: await h.ctx.__runTool("set", args) };
  };
  // The AI's numbers differ from what was said: nothing saved.
  let { h, res } = await run("bench press, 6 at 175", { action: "log", exercise: "Bench press", reps: 8, weight: 175 });
  assert.equal(res.saved, false);
  assert.match(res.text, /nothing was logged/i);
  assert.equal(h.ctx.ACTIVE.exercises[1].sets[1].done, false);
  // The right numbers on "Bench press" go to Bench press, not to "Incline bench press" listed first.
  ({ h, res } = await run("bench press, 6 at 175", { action: "log", exercise: "Bench press", reps: 6, weight: 175 }));
  assert.equal(res.saved, true);
  assert.deepEqual([h.ctx.ACTIVE.exercises[1].sets[1].r, h.ctx.ACTIVE.exercises[1].sets[1].w], ["6", "175"]);
  assert.equal(h.ctx.ACTIVE.exercises[0].sets[0].done, false);
  // A partial name that fits two exercises goes to the one up next when it is one of them…
  ({ h, res } = await run("bench, 6 at 175", { action: "log", exercise: "bench", reps: 6, weight: 175 }));
  assert.equal(res.saved, true);
  assert.equal(h.ctx.ACTIVE.exercises[0].sets[0].r, "6");
  // …and is asked about, not guessed, when it isn't.
  const pulldownNext = active();
  pulldownNext.exercises[0].sets[0].done = true;
  pulldownNext.exercises[1].sets[1].done = true;
  ({ res } = await run("bench, 6 at 175", { action: "log", exercise: "bench", reps: 6, weight: 175 }, pulldownNext));
  assert.equal(res.saved, false);
  assert.match(res.text, /More than one exercise matches/);
  // "Correct my last set" corrects the set finished most recently (Lat pulldown), not the first exercise with a done set.
  ({ h, res } = await run("my last set was 9 reps", { action: "correct", reps: 9 }));
  assert.equal(res.saved, true);
  assert.equal(h.ctx.ACTIVE.exercises[2].sets[0].r, "9");
  assert.equal(h.ctx.ACTIVE.exercises[1].sets[0].r, "8");
});

test("typed replies reject the entire tool batch when its arguments are corrupt or change the specified tool",()=>{
  const s=fs.readFileSync(path.join(root,"public/app.js"),"utf8");
  const ctx=vm.createContext({window:{RWCoachUnifiedTools:require("../public/coach-unified-tools")}});
  vm.runInContext(s.slice(s.indexOf("const COACH_TOOL_NAMES="),s.indexOf("let coachFocusState ="))+
    "\n"+s.slice(s.indexOf("function coachExtractTools(text){"),s.indexOf("function coachToolsFromChangeBlock(")),ctx);
  for(const c of [{type:"function_call",name:"beyondrep_read",arguments:'{"kind":'},
    {function:{name:"beyondrep_read",arguments:"[]"}},{read:{tool:"timer"}},{type:"function_call",name:"beyondrep_read",arguments:'{"tool":"timer"}'}]){
    const out=ctx.coachExtractTools('Saved.\n```beyondrep-tools\n'+JSON.stringify([{tool:"timer",action:"stop"},c])+'\n```');
    assert.equal(out.calls.length,0);
    assert.doesNotMatch(out.text,/Saved\.|\{|\}/);
    assert.match(out.text,/couldn.t/i);
  }
});
