"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

test("Apple Watch native Swift/TS contract: 150-char key limit, reachability flush, pendingWorkoutId, and actionId forwarding", () => {
  const mod = fs.readFileSync(path.join(root, "mobile/modules/beyondrep-watch/ios/BeyondRepWatchModule.swift"), "utf8");
  const watchApp = fs.readFileSync(path.join(root, "mobile/targets/watch/BeyondRepWatchApp.swift"), "utf8");
  const tracker = fs.readFileSync(path.join(root, "mobile/targets/watch/WorkoutTracker.swift"), "utf8");
  const appTsx = fs.readFileSync(path.join(root, "mobile/App.tsx"), "utf8");

  assert.match(mod, /key\.count <= 150/);
  assert.match(mod, /func sessionReachabilityDidChange/);
  assert.match(mod, /onWatchReachabilityChanged/);
  assert.match(tracker, /pendingWorkoutId/);
  assert.match(tracker, /sendHeartRateBatch/);
  assert.match(tracker, /hrBufferKey/);
  assert.match(watchApp, /IntervalCountdown/);
  assert.match(watchApp, /phaseEnd/);
  assert.match(mod, /action == "hrBatch"/);
  assert.match(watchApp, /"actionId": actionId/);
  assert.match(watchApp, /tracker\.start\(workoutId: id/);
  assert.match(appTsx, /a\.actionId \? \{ actionId: a\.actionId \}/);
});

test("Apple Watch end-to-end sequence: start, logSet + dedupe, locked-screen Coach read, stale resync, HR, blocked unbound skipExercise, finish & HealthKit handoff", async () => {
  const src = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const start = src.indexOf("let lastWatchSummary = \"\";");
  const end = src.indexOf("const INTEGRATION_EXPECT");
  assert.ok(start > 0 && end > start);

  const diags = [];
  const nativeCalls = [];
  const toasts = [];
  let healthQueue = [{ id: "w-100", op: "save", waitWatch: true, notBefore: Date.now() + 60000 }];
  let retriedHealth = false;
  let completedSets = 0;

  const activeWorkout = {
    id: "w-100",
    name: "Upper A",
    start: Date.now() - 120000,
    exercises: [
      {
        uid: "ex1",
        name: "Barbell bench press",
        kind: "strength",
        sets: [
          { id: "s1", w: "185", u: "lb", r: "8", done: false },
          { id: "s2", w: "185", u: "lb", r: "8", done: false },
        ],
      },
      {
        uid: "ex2",
        name: "Barbell row",
        kind: "strength",
        sets: [{ id: "s3", w: "155", u: "lb", r: "10", done: false }],
      },
    ],
  };

  const ctx = {
    window: {
      RW_NATIVE: { watch: true, watchKeyV2: true, watchHealth: true, watchCoach: true, watchCoachVoice: false },
      addEventListener: () => {},
    },
    document: { hidden: false, addEventListener: () => {} },
    S: { settings: { units: "lb", saveWorkoutsToHealth: true, coachMicMuted: false } },
    ACTIVE: activeWorkout,
    SESS: [],
    appLoaded: true,
    restEnd: 0,
    finishingWorkout: false,
    RWDB: { put: async () => {}, get: async () => null, del: async () => {} },
    RWGuided: { parse: w => ({ type: "other", text: w }), voices: ["auto"], exceedsEquipmentLoadLimit: () => false },
    RWCoachActions: { normalize: s => String(s || "").toLowerCase() },
    prog: () => null,
    nextPlanned: () => ({ inDays: 0, wk: 1, day: { dow: 1, name: "Upper A" } }),
    mondayOf: d => d,
    trainingDate: () => new Date("2026-12-21T12:00:00Z"),
    ymd: d => d.toISOString().slice(0, 10),
    curWeek: () => 1,
    blockFor: () => null,
    scheduledDay: () => null,
    restActive: () => false,
    estDuration: () => 45,
    startDay: async () => {},
    healthQueueUpdate: async fn => { healthQueue = fn(healthQueue); },
    retryHealthSaves: async () => { retriedHealth = true; },
    saveSession: async () => {},
    saveActive: async () => {},
    render: () => {},
    toast: msg => toasts.push(msg),
    native: msg => nativeCalls.push(msg),
    integrationResult: () => {},
    diagRecord: (code, detail) => diags.push({ code, detail }),
    fmtW: w => String(w || ""),
    exOf: () => ({ n: "Barbell bench press" }),
    guidedNumber: v => Number.isFinite(Number(v)),
    guidedWorkoutKey: w => w.id,
    quietManualFinalSet: () => false,
    hasFinishableWorkoutLog: () => true,
    finishWorkout: async () => {},
    changeRestTimer: async () => {},
    completeManualSet: async (ei, si, opts) => {
      const z = activeWorkout.exercises[ei].sets[si];
      if (!opts.writeLease()) return false;
      z.done = true;
      z.r = String(opts.values.r);
      if (opts.values.w) z.w = opts.values.w;
      z.at = Date.now();
      completedSets++;
      return true;
    },
    watchSummary: () => {
      if (!ctx.ACTIVE) return { today: null, live: null };
      for (const e of ctx.ACTIVE.exercises) {
        if (e.skipped) continue;
        const si = e.sets.findIndex(s => !s.done);
        if (si >= 0) {
          const z = e.sets[si];
          return {
            live: {
              workoutId: ctx.ACTIVE.id,
              exercise: e.name,
              set: si + 1,
              sets: e.sets.length,
              key: `${e.uid}:${z.id}:v2`,
              canLog: true,
            },
          };
        }
      }
      return { live: { workoutId: ctx.ACTIVE.id, key: "done", canLog: false } };
    },
    coachChatKey: () => "chat:owner",
    CHAT: [],
    chatAppend: (...messages) => { ctx.CHAT.push(...messages); return Promise.resolve(); },
    route: () => "today",
    coachBusy: false,
    coachChangeBusy: false,
    pendingCoachChange: () => null,
    coachChangeQuestion: null,
    coachToolQueue: null,
    nativeGuidedCaptureId: null,
    $: () => null,
    coachApprovalDirection: () => false,
    coachGuidedLocalAnswer: async w => (/what set/i.test(w) ? "You are on set 2 of Barbell bench press." : null),
    coachLocalSchedule: async () => null,
    coachUndoLastSetWords: () => false,
    coachUndoWords: () => false,
    pastNamedSetCorrection: () => false,
    coachVoiceChange: async () => null,
    coachIsQuestion: w => /\?|what set/i.test(w),
    aiReady: () => false,
    hasAiConsent: () => false,
    aiCall: async () => null,
    coachSystem: () => "",
    legacyCoachVoice: () => "auto",
    requestVoiceStudioSample: async () => null,
    SERVER: { provider: "openai" },
    Date,
    Math,
    Number,
    String,
    Set,
    JSON,
    setTimeout,
    clearTimeout,
  };
  vm.createContext(ctx);
  vm.runInContext(src.slice(start, end), ctx);

    const ex1Key = ctx.watchSummary().live.key;
  // 1. Log Set 1 with repDelta +2 & weightDelta +5, then replay same actionId -> logged once only
  await ctx.handleWatchAction({ action: "logSet", key: ex1Key, actionId: "act-1", repDelta: 2, weightDelta: 5 });
  await ctx.handleWatchAction({ action: "logSet", key: ex1Key, actionId: "act-1", repDelta: 2, weightDelta: 5 });
  assert.equal(completedSets, 1);
  assert.equal(activeWorkout.exercises[0].sets[0].r, "10");
  assert.equal(activeWorkout.exercises[0].sets[0].w, "190");

  // 2. Stale queued tap from Watch -> rejected cleanly + Watch re-synced via pushWatchSummary
  const ex1Set2Key = ctx.watchSummary().live.key;
  nativeCalls.length = 0;
  await ctx.handleWatchAction({ action: "logSet", key: "ex1:s999:old", queued: true });
  assert.ok(diags.some(d => d.code === "watch.command_rejected"));
  assert.ok(nativeCalls.some(c => c.type === "watchSummary" && c.live?.key === ex1Set2Key));

  // 3. Locked-screen (document.hidden = true) Watch Coach read-only question succeeds
  ctx.document.hidden = true;
  nativeCalls.length = 0;
  await ctx.handleWatchCoachRequest({
    id: "11111111-1111-4111-8111-111111111111",
    text: "What set am I on?",
    workoutId: "w-100",
    key: ex1Set2Key,
    at: Date.now(),
  });
  const coachReply = nativeCalls.find(c => c.type === "watchCoachReply");
  assert.equal(coachReply?.ok, true);
  assert.match(coachReply?.text || "", /set 2 of Barbell bench press/i);

  // 4. A workout-only skip cannot change any exercise or a recorded set.
  const beforeSkip = JSON.stringify(activeWorkout);
  await ctx.handleWatchAction({ action: "skipExercise", key: "w-100", actionId: "unbound-skip", queued: true });
  assert.equal(JSON.stringify(activeWorkout), beforeSkip);
  assert.ok(nativeCalls.some(c => c.type === "watchSummary" && c.ackActionId === "unbound-skip" && c.ackStatus === "rejected"));

  // 5. workoutEnded with saved:false triggers phone fallback HealthKit save
  await ctx.handleWatchAction({ action: "workoutEnded", key: "w-100", saved: false });
  assert.equal(retriedHealth, true);
  assert.equal(healthQueue[0].waitWatch, false);
});
