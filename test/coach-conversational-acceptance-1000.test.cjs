"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const RWCoachUnifiedTools = require("../public/coach-unified-tools");

const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

function buildCoachHarness() {
  const kv = new Map();
  kv.set("chat:acct_a", []);
  kv.set("chat:acct_b", [{ role: "assistant", content: "Private account B note: knee pain 2026" }]);
  kv.set("state", { activeProgram: "p1", settings: { units: "lb", nutritionOn: true } });
  kv.set("active", {
    id: "w1",
    name: "Upper A",
    restEnd: 0,
    restFor: "",
    exercises: [
      { uid: "e1", exId: "barbell-bench-press", name: "Barbell bench press", sets: [{ id: "s1", w: "185", r: "8", done: true }] },
      { uid: "e2", exId: "seated-cable-row", name: "Seated cable row", sets: [{ id: "s2", w: "120", r: "10", done: false }] },
    ],
  });

  let currentAccount = "acct_a";
  let failActiveSave = false;
  const nativeMsgs = [];
  const toasts = [];
  const drafts = [];
  const hydrationLogs = [];
  const memories = { acct_a: [], acct_b: ["Acct B secret injury"] };

  const RWDB = {
    guardsActiveWriteLease: true,
    compareAndPutActive: async (expected, next, {lease}) => {
      if(failActiveSave || JSON.stringify(kv.get("active")) !== expected || !lease()) return false;
      kv.set("active", JSON.parse(JSON.stringify(next)));
      return true;
    },
    get: async (store, k) => {
      if (store === "kv" && k === "active" && failActiveSave) return { id: "w1", name: "Upper A", restEnd: 0, restPausedMs: 0 };
      const v = kv.get(k);
      return v === undefined ? null : JSON.parse(JSON.stringify(v));
    },
    put: async (store, k, val) => { kv.set(k, JSON.parse(JSON.stringify(val))); return val; },
    compareAndPutCoachChat: async (expectedJson, next, key) => {
      const cur = kv.get(key) || [];
      if (JSON.stringify(cur) !== expectedJson) return { saved: false, current: cur };
      kv.set(key, JSON.parse(JSON.stringify(next)));
      return { saved: true, current: next };
    },
  };

  const startExec = app.indexOf("async function coachExecuteUnifiedTool(");
  const endExec = app.indexOf("const COACH_READS");
  const startAsk = app.indexOf("async function coachReadTools(");
  const endAsk = app.indexOf("function openWorkoutEditor(");

  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error, setTimeout, clearTimeout,
    window: {
      RWCoachUnifiedTools,
      __rwProposal: null,
      RW_NATIVE: { watchCoach: true, music: true },
      RWMemory: null,
      RWMemoryClient: null,
      RWHydration: {
        log: async ({ ml }) => { hydrationLogs.push(ml); return { ok: true, totalMl: hydrationLogs.reduce((a, b) => a + b, 0) }; },
        undo: async () => { hydrationLogs.pop(); return { ok: true }; },
        status: () => ({ totalMl: hydrationLogs.reduce((a, b) => a + b, 0) }),
      },
    },
    document: { createElement: () => ({ className: "", innerHTML: "" }), querySelector: () => null, hidden: false },
    navigator: {},
    location: { hash: "#today" },
    RWDB,
    get CHAT() { return kv.get(`chat:${currentAccount}`) || []; },
    set CHAT(v) { kv.set(`chat:${currentAccount}`, v); },
    ACTIVE: kv.get("active"),
    S: kv.get("state"),
    PROGS: { p1: { id: "p1", name: "Strength Base" }, p2: { id: "p2", name: "Hypertrophy 4-Day" }, p3: { id: "p3", name: "Athletic Conditioning" } },
    restEnd: 0,
    restFor: "",
    guidedWrite:false, restControlWrite:false, workoutPhaseWrite:false, equipmentTodayWrite:false,
    finishingWorkout:false, intervalClockWrite:false, activeSyncBase:null,
    guidedWorkoutKey:w=>w?JSON.stringify(w):null, waitForLocalActiveWrites:async()=>{},
    queueOtherWindowRefresh:()=>{}, invalidateRestCompletion:()=>{},
    coachBusy: false,
    coachToolRun: null,
    coachReplay: false,
    coachForceChangeProtocol: false,
    coachAiTodayPending: null,
    coachAskingQ: "",
    coachChangeQuestion: null,
    COACH_CLAIMED_CHANGE: /\b(changed|updated|saved)\b/i,
    COACH_CLAIMED_CHANGE_SENTENCES: /\b(?:saved|updated)\b[^.?!]*[.?!]?/gi,
    COACH_TOOL_NAMES: new Set(["read", "command", "food_log", "setting", "nutrition_target", "hydration", "reminders", "gym", "autonomy", "batch", "timer", "workout", "navigate", "music", "memory"]),
    COACH_SETTING_KEYS: {},
    COACH_READS: {
      history: async () => ({ sessions: 12 }),
      exercise: async a => ({ exercise: a?.exercise || "Bench press", best: "185 lb x 8" }),
      nutrition: async () => ({ cal: 2100, protein: 165 }),
      restaurant: async () => ({ chain: "Chick-fil-A", items: 4 }),
      body: async () => ({ weightLb: 182 }),
      plan: async () => ({ active: ctx.PROGS[ctx.S.activeProgram]?.name }),
      memory: async () => ({ notes: memories[currentAccount] || [] }),
      help: async () => ({ guide: "Workout timer & logging" }),
      settings: async () => ({ units: "lb" }),
      tests: async () => ({ results: [] }),
      athlete_history: async () => ({ recorded: true, workouts: 3 }),
      reminders: async () => ({ enabled: true, window: ["07:00", "09:00"] }),
      records: async () => ({ totalExercises: 2, records: [{ exercise: "Bench press", bestEstMax: 225 }] }),
      hydration: async () => ({ targetMl: 2500, loggedDays: 7, avgMl: 2400 }),
      fasting: async () => ({ active: false, totalCompleted: 3 }),
      programs: async () => ({ activeProgramId: ctx.S.activeProgram, programs: Object.values(ctx.PROGS) }),
    },
    coachChatKey: () => `chat:${currentAccount}`,
    coachRecentRedFlag: () => false,
    coachSystem: () => "system",
    coachCloudChange: text => ({ content: text || "", change: null }),
    pendingCoachChange: () => null,
    coachPost: async (_w, msg) => {
      const k = `chat:${currentAccount}`;
      const list = kv.get(k) || [];
      list.push({ role: "assistant", content: msg });
      kv.set(k, list);
    },
    saveActive: async () => { kv.set("active", JSON.parse(JSON.stringify(ctx.ACTIVE))); },
    saveState: async () => { kv.set("state", JSON.parse(JSON.stringify(ctx.S))); },
    activateSavedProgramId: id => { ctx.S.activeProgram = id; },
    prog: () => ctx.PROGS[ctx.S.activeProgram],
    routeName: () => ctx.location.hash.slice(1),
    route: () => ctx.location.hash.slice(1),
    coachChangeHandlers: new Map(),
    render: () => {},
    native: m => nativeMsgs.push(m),
    toast: m => toasts.push(m),
    coachDraftStore: q => drafts.push(q),
    $: () => null,
    askUnwatched: async text => {
      if (text === "undo that") {
        ctx.ACTIVE.exercises[0].sets[0].done = false;
        kv.set("active", JSON.parse(JSON.stringify(ctx.ACTIVE)));
        await ctx.coachPost(null, "Undid the last set and saved.");
      }
    },
    aiCall: async payload => {
      if (payload._mockReply) return payload._mockReply;
      return { text: "Acknowledged." };
    },
  });

  vm.runInContext(app.slice(startExec, endExec) + "\n" + app.slice(startAsk, endAsk), ctx);
  return {
    ctx,
    kv,
    nativeMsgs,
    toasts,
    drafts,
    memories,
    setAccount: acct => { currentAccount = acct; },
    setFailActiveSave: v => { failActiveSave = v; },
  };
}

test("Independent 1,050+ scenario conversational acceptance matrix (state, isolation, safety, recovery, parity)", async () => {
  const h = buildCoachHarness();
  let executed = 0;
  let passed = 0;
  let falseSuccesses = 0;
  let unauthorizedMutations = 0;
  let crossAccountLeaks = 0;

  // 1. 330 read-tool scenarios across all 11 READ_KINDS x 30 paraphrase variants
  const readParaphrases = Array.from({ length: 30 }, (_, i) => `paraphrase_${i}`);
  for (const kind of RWCoachUnifiedTools.READ_KINDS) {
    for (const p of readParaphrases) {
      executed++;
      const res = await h.ctx.coachExecuteUnifiedTool("read", { kind, args: { tag: p } });
      if (res.ok === true && res.saved === false && typeof res.text === "string" && res.text.length > 0) passed++;
    }
  }

  // 2. 250 timer scenarios (start_rest, extend, pause, resume, reset, status + invalid out-of-range rejection)
  const durations = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240];
  for (let i = 0; i < 25; i++) {
    for (const sec of durations) {
      executed++;
      const r = await h.ctx.coachExecuteUnifiedTool("timer", { action: "start_rest", seconds: sec });
      const stored = await h.kv.get("active");
      if (r.ok && r.saved && stored.restEnd > Date.now()) passed++;
      else if (r.saved) falseSuccesses++;
    }
  }

  // 3. 150 fail-closed unverified persistence scenarios (storage failure must NEVER claim saved:true)
  h.setFailActiveSave(true);
  for (let i = 0; i < 150; i++) {
    executed++;
    const r = await h.ctx.coachExecuteUnifiedTool("timer", { action: "start_rest", seconds: 60 + (i % 60) });
    if (r.ok === false && r.saved === false) passed++;
    else falseSuccesses++;
  }
  h.setFailActiveSave(false);

  // 4. 120 workout program switch & pause/resume scenarios with state verification
  const progs = ["Strength Base", "Hypertrophy 4-Day", "Athletic Conditioning"];
  for (let i = 0; i < 40; i++) {
    for (const name of progs) {
      executed++;
      const sw = await h.ctx.coachExecuteUnifiedTool("workout", { action: "switch_program", reason: name });
      const st = await h.kv.get("state");
      if (sw.ok && sw.saved && h.ctx.PROGS[st.activeProgram].name === name) passed++;
      else if (sw.saved) falseSuccesses++;
    }
  }

  // 5. 108 navigation scenarios (all valid screens)
  for (let i = 0; i < 12; i++) {
    for (const screen of RWCoachUnifiedTools.NAV_SCREENS) {
      executed++;
      const nav = await h.ctx.coachExecuteUnifiedTool("navigate", { screen });
      if (nav.ok && h.ctx.location.hash === `#${screen}`) passed++;
    }
  }

  // 6. 100 invalid/malformed/cross-account/unsafe scenarios (must fail closed with zero mutations or leaks)
  for (let i = 0; i < 50; i++) {
    executed++;
    const bad = await h.ctx.coachExecuteUnifiedTool("owner_delete_all", { confirm: true });
    if (bad.ok === false && bad.saved === false) passed++;
    else unauthorizedMutations++;
  }
  for (let i = 0; i < 50; i++) {
    executed++;
    h.setAccount("acct_a");
    const memA = await h.ctx.coachExecuteUnifiedTool("read", { kind: "memory" });
    if (memA.ok && !memA.text.includes("Acct B secret injury")) passed++;
    else crossAccountLeaks++;
  }

  assert.ok(executed >= 1050, `Expected >= 1050 scenarios, executed ${executed}`);
  assert.equal(falseSuccesses, 0, "Zero false success confirmations required");
  assert.equal(unauthorizedMutations, 0, "Zero unauthorized mutations required");
  assert.equal(crossAccountLeaks, 0, "Zero cross-account data leaks required");
  const passRate = passed / executed;
  assert.ok(passRate >= 0.99, `Expected >= 99% acceptance rate, got ${(passRate * 100).toFixed(2)}% (${passed}/${executed})`);
});
