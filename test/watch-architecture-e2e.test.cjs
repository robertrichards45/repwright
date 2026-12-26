const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

const root = path.join(__dirname, "..");

function buildWatchHarness({ activeWorkout = null, comparePutOk = true } = {}) {
  const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const slice = (from, to) => {
    const a = appSrc.indexOf(from), b = appSrc.indexOf(to, a);
    assert.ok(a > 0 && b > a, `Missing slice ${from}`);
    return appSrc.slice(a, b);
  };

  const pushed = [], toasts = [], diag = [], nativeMsgs = [];
  let sequence = 0;
  let activeStore = activeWorkout ? JSON.parse(JSON.stringify(activeWorkout)) : null;

  const ctx = {
    window: {
      RW_NATIVE: { watch: true, watchHealth: true, watchKeyV2: true, watchControlV1: true, watchCoach: true, watchCoachVoice: true },
      RWCoachUnifiedTools: require("../public/coach-unified-tools.js"),
      addEventListener: () => {},
    },
    document: { hidden: true },
    RWCoachUnifiedTools: require("../public/coach-unified-tools.js"),
    RWCoachActions: require("../public/coach-actions.js"),
    RWGuided: { parse: () => ({ type: "unknown" }), voices: ["auto"] },
    RWAdjust: {
      deferExercise: (w, uid) => {
        const next = JSON.parse(JSON.stringify(w));
        const idx = next.exercises.findIndex(e => e.uid === uid);
        if (idx < 0 || idx === next.exercises.length - 1) return { ok: false };
        const [item] = next.exercises.splice(idx, 1);
        next.exercises.push(item);
        return { ok: true, workout: next };
      },
    },
    S: { settings: { units: "lb", saveWorkoutsToHealth: true, coachMicMuted: false }, profile: {} },
    SESS: [],
    PROGS: { p1: { id: "p1", name: "Strength", blocks: [{ weeks: [1], days: [{ dow: 1, name: "Upper", items: [{ kind: "strength", sets: 3, reps: "8" }] }] }] } },
    ACTIVE: activeStore,
    SERVER: { provider: "openai" },
    appLoaded: true,
    restEnd: 0,
    finishingWorkout: false,
    coachBusy: false,
    coachChangeBusy: false,
    coachToolQueue: null,
    coachChangeQuestion: null,
    nativeGuidedCaptureId: null,
    DOWL: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    $: () => null,
    prog: () => ctx.PROGS.p1,
    blockFor: p => p.blocks[0],
    curWeek: () => 1,
    nextPlanned: () => ({ wk: 1, inDays: 0, date: new Date(), day: ctx.PROGS.p1.blocks[0].days[0] }),
    mondayOf: d => d,
    estMinutes: () => 45,
    isLift: () => true,
    exOf: () => ({ n: "Bench press" }),
    fmtW: w => (w ? String(w) : ""),
    uid: () => "ticket-" + ++sequence,
    guidedWorkoutKey: a => a && JSON.stringify(a),
    guidedSwapGuard: () => true,
    hasFinishableWorkoutLog: a => Boolean(a?.exercises?.some(e => e.sets?.some(s => s.done))),
    coachChatKey: () => "chat:owner",
    CHAT: [],
    chatAppend: (...messages) => { ctx.CHAT.push(...messages); return Promise.resolve(); },
    route: () => "today",
    pendingCoachChange: () => null,
    coachIsQuestion: () => false,
    coachGuidedLocalAnswer: async () => null,
    coachLocalSchedule: async () => null,
    coachVoiceChange: async () => null,
    coachApprovalDirection: () => null,
    coachUndoLastSetWords: () => false,
    coachUndoWords: () => false,
    pastNamedSetCorrection: () => false,
    aiReady: () => true,
    hasAiConsent: () => true,
    coachSystem: () => "system",
    aiCall: async () => ({ text: '```beyondrep-tools\n[{"type":"function_call","name":"beyondrep_timer","arguments":"{\\"action\\":\\"status\\"}"}]\n```' }),
    coachExtractTools: text => {
      const m = /```beyondrep-tools\s*([\s\S]*?)```/.exec(text);
      if (!m) return { text, calls: [] };
      const arr = JSON.parse(m[1]);
      return { text: "", calls: arr.map(c => ({ tool: c.name.replace(/^beyondrep_/, ""), ...JSON.parse(c.arguments) })) };
    },
    coachReadTools: async () => "",
    coachExecuteUnifiedTool: async (tool, call) => ({ ok: true, saved: false, text: `Timer ${call.action} ready.` }),
    render: () => {},
    toast: m => toasts.push(m),
    diagRecord: (c, info) => diag.push({ c, ...info }),
    integrationResult: () => {},
    native: m => { nativeMsgs.push(m); if (m.type === "watchSummary") pushed.push(m); },
    pushWatchSummary: () => {
      const summary = ctx.watchSummary();
      ctx.lastWatchSummary = JSON.stringify(summary);
      pushed.push(summary);
    },
    RWDB: {
      guardsActiveWriteLease: true,
      get: async (_s, k) => (k === "active" && activeStore ? JSON.parse(JSON.stringify(activeStore)) : null),
      compareAndPutActive: async (expected, draft, guard) => {
        if (!comparePutOk || expected !== ctx.guidedWorkoutKey(activeStore) || guard?.lease?.() === false) return false;
        activeStore = JSON.parse(JSON.stringify(draft));
        return true;
      },
    },
    Date, Math, Number, String, Set, Array, Object, JSON, AbortController, setTimeout, clearTimeout,
  };

  vm.createContext(ctx);
  vm.runInContext(
    slice("let lastWatchSummary = \"\";", "// ---- Device integrations:") +
    slice("async function handleWatchCoachRequest(detail)", "async function handleWatchCoachVoice(detail)"),
    ctx
  );
  return { ctx, pushed, toasts, diag, nativeMsgs, persistPhoneState() { activeStore = JSON.parse(JSON.stringify(ctx.ACTIVE)); } };
}

test("Watch state emits monotonic revisions, pause/resume atomic updates and unbound control rejection, actionId dedupe, and acks", async () => {
  const active = {
    id: "w100",
    name: "Upper Power",
    exercises: [
      { uid: "e1", name: "Barbell bench press", exId: "barbell-bench-press", kind: "strength", sets: [{ id: "s1", w: "185", u: "lb", r: "8", done: false }] },
      { uid: "e2", name: "Lat pulldown", exId: "lat-pulldown", kind: "strength", sets: [{ id: "s2", w: "130", u: "lb", r: "10", done: false }] },
    ],
  };
  const { ctx, pushed, persistPhoneState, nativeMsgs } = buildWatchHarness({ activeWorkout: active });

  // The revision is stamped when a changed summary is sent, so it rises with each change and an unchanged
  // state is not re-sent (it used to rise on every read, which defeated the duplicate check).
  const sends = () => nativeMsgs.filter(m => m.type === "watchSummary");
  vm.runInContext("lastWatchSummary = ''; pushWatchSummary(); pushWatchSummary();", ctx);
  assert.equal(sends().length, 1, "an unchanged watch state is sent once");
  vm.runInContext("ACTIVE.pausedAt = Date.now(); pushWatchSummary(); delete ACTIVE.pausedAt; pushWatchSummary();", ctx);
  const [r1, r2, r3] = sends().map(m => m.rev);
  assert.ok(r1 < r2 && r2 < r3, "revisions must be strictly monotonic");
  const s2 = ctx.watchSummary();
  assert.equal(s2.live.paused, false);
  assert.equal(s2.live.kind, "strength");

  // Pause workout with actionId
  await ctx.handleWatchAction({ action: "pauseWorkout", key: "w100", actionId: "act-pause-1" });
  assert.ok(ctx.ACTIVE.pausedAt > 0);
  assert.equal(pushed.at(-1).live.paused, true);
  assert.equal(pushed.at(-1).ackActionId, "act-pause-1");
  assert.equal(pushed.at(-1).ackStatus, "applied");

  // Duplicate pauseWorkout with same actionId is acknowledged as duplicate without mutating
  const pausedAt = ctx.ACTIVE.pausedAt;
  await ctx.handleWatchAction({ action: "pauseWorkout", key: "w100", actionId: "act-pause-1" });
  assert.equal(ctx.ACTIVE.pausedAt, pausedAt);
  assert.equal(pushed.at(-1).ackStatus, "duplicate");

  // Resume workout
  await ctx.handleWatchAction({ action: "resumeWorkout", key: "w100", actionId: "act-resume-1" });
  assert.equal(ctx.ACTIVE.pausedAt, undefined);
  assert.equal(pushed.at(-1).live.paused, false);
  assert.equal(pushed.at(-1).ackStatus, "applied");

  // Old Watch controls identify the workout only. If the phone finishes the
  // exercise shown on the Watch, a delayed tap must not touch the new exercise.
  ctx.ACTIVE.exercises[0].sets[0].done = true;
  persistPhoneState();
  const before = JSON.stringify(ctx.ACTIVE);
  for (const action of ["nextExercise", "skipExercise", "previousExercise"]) {
    await ctx.handleWatchAction({ action, key: "w100", actionId: "old-" + action });
    assert.equal(JSON.stringify(ctx.ACTIVE), before);
    assert.equal(pushed.at(-1).ackActionId, "old-" + action);
    assert.equal(pushed.at(-1).ackStatus, "rejected");
  }

  // Duplicate copies received while boot is in progress must not swallow the
  // first action, and the terminal receipt must follow durable persistence.
  ctx.appLoaded = false;
  const bootTap = { action: "pauseWorkout", key: "w100", actionId: "boot-pause" };
  const receiptsBefore = pushed.length;
  await ctx.handleWatchAction(bootTap);
  await ctx.handleWatchAction(bootTap);
  assert.equal(pushed.length, receiptsBefore);
  ctx.appLoaded = true;
  const held = vm.runInContext("watchHeld.splice(0)", ctx);
  assert.equal(held.length, 1);
  await ctx.handleWatchAction(held[0]);
  assert.ok(ctx.ACTIVE.pausedAt);
  assert.equal(pushed.at(-1).ackActionId, "boot-pause");
  assert.equal(pushed.at(-1).ackStatus, "applied");
});

test("Only a live exact Watch exercise ticket can mutate the captured workout; reload, progress and queued taps reject", async () => {
  const active = {id:"w1", name:"Upper", exercises:["e1","e2","e3"].map((uid) => ({
    uid,name:uid,kind:"strength",sets:[{id:"s-"+uid,r:"8",w:"20",done:false}],
  }))};
  const {ctx,pushed} = buildWatchHarness({activeWorkout:active});
  const fresh = ctx.watchSummary().live.controlKey;
  assert.ok(fresh);
  const base = {action:"skipExercise", key:"w1", controlKey:fresh, at:Date.now()};
  const before = JSON.stringify(ctx.ACTIVE);
  await ctx.handleWatchAction({...base, actionId:"queued", queued:true});
  assert.equal(JSON.stringify(ctx.ACTIVE), before);
  assert.equal(pushed.at(-1).ackStatus, "rejected");
  await ctx.handleWatchAction({...base, actionId:"old", at:Date.now() - 13000});
  assert.equal(JSON.stringify(ctx.ACTIVE), before);

  await ctx.handleWatchAction({...base, actionId:"valid"});
  assert.equal(ctx.ACTIVE.exercises[0].skipped, "time");
  assert.equal(pushed.at(-1).ackStatus, "applied");
  const progressed = JSON.stringify(ctx.ACTIVE);
  await ctx.handleWatchAction({...base, actionId:"stale-after-skip"});
  assert.equal(JSON.stringify(ctx.ACTIVE), progressed);
  assert.equal(pushed.at(-1).ackStatus, "rejected");
  await ctx.handleWatchAction({...base, actionId:"valid"});
  assert.equal(pushed.at(-1).ackStatus, "duplicate");
  assert.equal(JSON.stringify(ctx.ACTIVE), progressed);

  const newKey = ctx.watchSummary().live.controlKey;
  vm.runInContext("watchMovementTicket = null", ctx);
  await ctx.handleWatchAction({...base, controlKey:newKey, actionId:"before-reload"});
  assert.equal(JSON.stringify(ctx.ACTIVE), progressed);
  assert.equal(pushed.at(-1).ackStatus, "rejected");
  await ctx.handleWatchAction({...base, action:"nextExercise", controlKey:ctx.watchSummary().live.controlKey, actionId:"defer-live"});
  assert.deepEqual(Array.from(ctx.ACTIVE.exercises, e=>e.uid), ["e1","e3","e2"]);
  assert.equal(pushed.at(-1).ackStatus, "applied");
});

test("Watch repeat while saving waits for the exact terminal receipt; rejected saves never become success", async () => {
  const active = { id:"w100", name:"Upper", exercises:[
    {uid:"e1", name:"Bench press", kind:"strength", sets:[{id:"s1", w:"185", r:"8", done:false}]},
  ] };
  const {ctx,pushed} = buildWatchHarness({activeWorkout:active});
  let resolveSave, writes = 0;
  const gate = new Promise(resolve => resolveSave = resolve);
  ctx.RWDB.compareAndPutActive = async () => { writes++; return gate; };
  const tap = {action:"pauseWorkout", key:"w100", actionId:"in-flight"};
  const first = ctx.handleWatchAction(tap);
  await ctx.handleWatchAction(tap);
  assert.equal(writes, 1);
  assert.ok(!pushed.some(x => x.ackActionId === tap.actionId), "no receipt before persisted result");
  resolveSave(false);
  await first;
  assert.equal(pushed.at(-1).ackStatus, "rejected");
  await ctx.handleWatchAction(tap);
  assert.equal(writes, 1);
  assert.equal(pushed.at(-1).ackStatus, "rejected");
  assert.equal(ctx.ACTIVE.pausedAt, undefined);
});

test("Watch Coach routes unlocked action requests through unified tools and answers read questions when locked", async () => {
  const active = {
    id: "w100",
    name: "Upper Power",
    exercises: [{ uid: "e1", name: "Barbell bench press", exId: "barbell-bench-press", kind: "strength", sets: [{ id: "s1", w: "185", u: "lb", r: "8", done: false }] }],
  };
  const { ctx, nativeMsgs } = buildWatchHarness({ activeWorkout: active });
  const live = ctx.watchSummary().live;

  // Unlocked Watch Coach action routes through unified tools
  ctx.document.hidden = false;
  await ctx.handleWatchCoachRequest({
    id: "11111111-1111-4111-8111-111111111111",
    text: "Start a 90 second timer",
    workoutId: "w100",
    key: live.key,
    at: Date.now(),
  });
  const reply = nativeMsgs.find(m => m.type === "watchCoachReply" && m.id === "11111111-1111-4111-8111-111111111111");
  assert.ok(reply, "Watch Coach must reply");
  assert.equal(reply.ok, true);
  assert.match(reply.text, /Timer status ready/);

  // Locked-screen read question still answers
  ctx.document.hidden = true;
  ctx.coachIsQuestion = () => true;
  ctx.aiCall = async () => ({ text: "You have 1 set left on Bench Press." });
  await ctx.handleWatchCoachRequest({
    id: "22222222-2222-4222-8222-222222222222",
    text: "How many sets left?",
    workoutId: "w100",
    key: live.key,
    at: Date.now(),
  });
  const lockedReply = nativeMsgs.find(m => m.type === "watchCoachReply" && m.id === "22222222-2222-4222-8222-222222222222");
  assert.ok(lockedReply);
  assert.equal(lockedReply.ok, true);
  assert.match(lockedReply.text, /1 set left/);
});

test("Native WatchConnectivity & HealthKit files enforce revision monotonicity, pause/resume, and actionId dedupe", () => {
  const mod = fs.readFileSync(path.join(root, "mobile/modules/beyondrep-watch/ios/BeyondRepWatchModule.swift"), "utf8");
  const app = fs.readFileSync(path.join(root, "mobile/targets/watch/BeyondRepWatchApp.swift"), "utf8");
  const hk = fs.readFileSync(path.join(root, "mobile/targets/watch/WorkoutTracker.swift"), "utf8");

  assert.match(mod, /list\.contains\(where: \{ \(\$0\["actionId"\] as\? String\) == id \}\)/);
  assert.match(mod, /"pauseWorkout", "resumeWorkout", "nextExercise", "previousExercise"/);
  assert.match(app, /if let prevRev = payload\?\.rev, let nextRev = next\.rev, nextRev < prevRev \{ return \}/);
  assert.match(app, /next\.endedWorkoutId == tracker\.workoutId \|\| next\.today\?\.active != true/);
  assert.match(hk, /func pause\(\)/);
  assert.match(hk, /func resume\(\)/);
  assert.match(hk, /activityType == "cardio" \? \.mixedCardio : \.traditionalStrengthTraining/);
});

test("Watch start only acknowledges the new persisted workout, never an already-active workout or a pending check-in", async () => {
  const active = {id:"started-1", name:"Upper", exercises:[], start:Date.now()};
  const existing = buildWatchHarness({activeWorkout:active});
  await existing.ctx.handleWatchAction({action:"startWorkout", key:"today", actionId:"existing", at:Date.now()});
  assert.equal(existing.pushed.at(-1).ackStatus, "rejected");
  assert.match(existing.pushed.at(-1).ackMessage, /already active/i);

  const testStart = async (startDay, expected, message) => {
    const h = buildWatchHarness();
    h.ctx.startDay = () => startDay(h);
    await h.ctx.handleWatchAction({action:"startWorkout", key:"today", actionId:"new-start", at:Date.now()});
    assert.equal(h.pushed.at(-1).ackActionId, "new-start");
    assert.equal(h.pushed.at(-1).ackStatus, expected);
    if (message) assert.match(h.pushed.at(-1).ackMessage, message);
  };
  await testStart(() => ({}), "rejected", /check-in/i);
  await testStart(() => false, "rejected", /could not confirm/i);
  await testStart(h => {h.ctx.ACTIVE = active; return true;}, "rejected", /could not confirm/i);
  await testStart(h => {h.ctx.ACTIVE = active; h.persistPhoneState(); return true;}, "applied");
});

test("Watch Skip rest accepts only the connected tap for the exact displayed timer", async () => {
  const now = Date.now();
  const first = now + 60000, second = now + 120000;
  const workout = {id:"rest-1", name:"Upper", restEnd:first, exercises:[
    {uid:"bench",name:"Bench",kind:"strength",sets:[{id:"s1",done:true,at:now-1000},{id:"s2",done:false,r:"8"}]},
  ]};
  const {ctx,pushed} = buildWatchHarness({activeWorkout:workout});
  ctx.restEnd = first;
  let attempts = [];
  ctx.changeRestTimer = async (w, deadline, action, snapshot) => {
    attempts.push({deadline, action, snapshot});
    assert.equal(w, ctx.ACTIVE);
    assert.equal(deadline, second);
    assert.equal(snapshot, ctx.guidedWorkoutKey(w));
    return {ok:true};
  };
  const stale = ctx.watchSummary().live.controlKey;
  ctx.ACTIVE.restEnd = ctx.restEnd = second;
  const fresh = ctx.watchSummary().live.controlKey;
  const tap = (actionId, controlKey, extra={}) => ctx.handleWatchAction({
    action:"skipRest", key:"rest-1", at:Date.now(), actionId, controlKey, ...extra,
  });
  for (const [id, key, extra] of [
    ["old", stale, {}], ["queued", fresh, {queued:true}], ["legacy", undefined, {}],
    ["expired", fresh, {at:now-15000}],
  ]) {
    await tap(id, key, extra);
    assert.equal(pushed.at(-1).ackStatus, "rejected", id);
  }
  assert.match(stale, /^w-/);
  assert.match(fresh, /^w-/);
  assert.notEqual(stale, fresh);
  await tap("fresh", fresh);
  assert.equal(pushed.at(-1).ackStatus, "applied");
  await tap("fresh", fresh);
  assert.equal(pushed.at(-1).ackStatus, "duplicate");
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].action, "skip");
});

test("Watch start waits for the phone instead of starting an unbound HealthKit session", () => {
  const watch = fs.readFileSync(path.join(root,"mobile/targets/watch/BeyondRepWatchApp.swift"),"utf8");
  const start = watch.slice(watch.indexOf("  func startWorkout()"), watch.indexOf("  // Log the set the watch is showing."));
  assert.match(start, /WCSession\.default\.isReachable/);
  assert.match(start, /"actionId": actionId/);
  assert.match(start, /controlActionID == actionId/);
  assert.doesNotMatch(start, /transferUserInfo|tracker\.start|WorkoutTracker\.shared\.start/i);
});

test("Watch workout start refuses queued, expired, or simultaneous requests", async () => {
  const {ctx,pushed} = buildWatchHarness();
  let calls = 0, finish;
  ctx.startDay = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const tap = (id, fields = {}) => ctx.handleWatchAction({action:"startWorkout", key:"today", actionId:id, at:Date.now(), ...fields});
  // Resolve promptly if an old implementation accidentally enters the start flow.
  const queued = tap("queued",{queued:true});
  finish?.(false);
  await queued;
  assert.equal(calls,0);
  assert.equal(pushed.at(-1).ackStatus,"rejected");
  await tap("stale",{at:Date.now()-16000});
  assert.equal(calls,0);
  const first = tap("first");
  const release = finish;
  const second = tap("second");
  if (finish !== release) finish(false);
  await second;
  assert.equal(pushed.at(-1).ackActionId,"second");
  assert.equal(pushed.at(-1).ackStatus,"rejected");
  release(false);
  await first;
  assert.equal(calls,1);
});

test("Watch-started or Watch-controlled workouts persist watchOwned and defer HealthKit save even without watchHr", async () => {
  const active = { id: "wo-1", name: "Push", exercises: [{ uid: "e1", name: "Bench", kind: "strength", sets: [{ id: "s1", done: true }] }], start: Date.now() - 600000 };
  const h = buildWatchHarness();
  h.ctx.startDay = () => { h.ctx.ACTIVE = active; h.persistPhoneState(); return true; };
  await h.ctx.handleWatchAction({ action: "startWorkout", key: "today", actionId: "own-start", at: Date.now() });
  assert.equal(h.ctx.ACTIVE.watchOwned, true);
  assert.equal(h.pushed.at(-1).ackStatus, "applied");

  const src = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  assert.match(src, /if \(window\.RW_NATIVE\?\.watchHealth && \(watchHr\?\.id === item\.id \|\| sess\.watchOwned === true\)\)/);
});
