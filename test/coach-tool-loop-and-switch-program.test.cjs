"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const RWCoachUnifiedTools = require("../public/coach-unified-tools.js");
const RWCapabilities = require("../public/coach-capabilities.js");
const RWUnifiedHealth = require("../public/unified-health.js");
const RWHydration = require("../public/hydration.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("beyondrep_workout switch_program verifies real S.activeProgramId, detects ambiguity, and rolls back on storage failure", async () => {
  const kv = new Map();
  let failSave = false;
  const state = { activeProgramId: "p1", settings: { units: "lb" } };
  kv.set("state", JSON.parse(JSON.stringify(state)));

  const activateSlice = sliceBetween(appJs, "function activateSavedProgramId(", "function renderLibraryMyPrograms(");
  const execSlice = sliceBetween(appJs, "async function coachExecuteUnifiedTool(", "const COACH_READS");

  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools },
    RWDB: {
      isArchivedPlan: () => false,
      get: async (_store, key) => {
        if (key === "state" && failSave) return { activeProgramId: "p2", settings: { units: "lb" } };
        return JSON.parse(JSON.stringify(kv.get(key) ?? null));
      },
    },
    S: state,
    PROGS: {
      p1: { id: "p1", name: "Strength Base" },
      p2: { id: "p2", name: "Hypertrophy Upper/Lower" },
      p3: { id: "p3", name: "Hypertrophy Push Pull Legs" },
    },
    ACTIVE: null,
    CHAT: [],
    saveState: async () => {
      if (!failSave) kv.set("state", JSON.parse(JSON.stringify(ctx.S)));
    },
    render: () => {},
    pendingCoachChange: () => null,
    coachChangeQuestion: null,
  });
  vm.runInContext(activateSlice + "\n" + execSlice, ctx);

  // Ambiguous partial match refuses instead of guessing
  const amb = await ctx.coachExecuteUnifiedTool("workout", { action: "switch_program", reason: "Hypertrophy" });
  assert.equal(amb.ok, false);
  assert.equal(amb.saved, false);
  assert.equal(amb.needsInput, true);
  assert.equal(ctx.S.activeProgramId, "p1");

  // Exact/unique match succeeds and verifies S.activeProgramId
  const ok = await ctx.coachExecuteUnifiedTool("workout", { action: "switch_program", reason: "Hypertrophy Upper/Lower" });
  assert.equal(ok.ok, true);
  assert.equal(ok.saved, true);
  assert.equal(ctx.S.activeProgramId, "p2");
  assert.equal(kv.get("state").activeProgramId, "p2");
  assert.equal(ctx.S.settings.previousProgramId, "p1");

  // Storage mismatch fails closed and rolls back in-memory S.activeProgramId
  failSave = true;
  const fail = await ctx.coachExecuteUnifiedTool("workout", { action: "switch_program", reason: "Hypertrophy Push Pull Legs" });
  assert.equal(fail.ok, false);
  assert.equal(fail.saved, false);
  assert.equal(ctx.S.activeProgramId, "p2");
  assert.equal(ctx.S.settings.previousProgramId, "p1");
});

test("askCloudCoach runs read-only coach_analyze before follow-up turn, feeds APP DATA back, and deduplicates actions", async () => {
  const kv = new Map();
  kv.set("chat:owner", []);
  const aiRequests = [];
  const actionLog = [];

  const extractSlice = sliceBetween(appJs, "function coachExtractTools(", "const coachToolDay=");
  const readAskSlice = sliceBetween(appJs, "async function coachReadTools(", "function openWorkoutEditor(");

  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error, setTimeout, clearTimeout,
    window: { RWCoachUnifiedTools, __rwProposal: null },
    document: { createElement: () => ({ className: "", innerHTML: "" }), querySelector: () => null },
    navigator: {},
    location: { hash: "#coach" },
    RWDB: {
      get: async (_store, key) => JSON.parse(JSON.stringify(kv.get(key) ?? null)),
      compareAndPutCoachChat: async (expected, next, key) => {
        if (JSON.stringify(kv.get(key) ?? []) !== expected) return { saved: false, current: kv.get(key) ?? [] };
        kv.set(key, JSON.parse(JSON.stringify(next)));
        return { saved: true, current: next };
      },
    },
    CHAT: [],
    ACTIVE: null,
    S: { settings: { units: "lb" } },
    COACH_TOOL_NAMES: new Set(["read", "coach_analyze", "navigate", "timer", "schedule", "memory", "settings", "plan_edit"]),
    COACH_SETTING_KEYS: { units: v => v === "lb" || v === "kg" },
    COACH_READS: {},
    COACH_CLAIMED_CHANGE: /\b(saved|updated|changed)\b/i,
    COACH_CLAIMED_CHANGE_SENTENCES: /\b(?:saved|updated)\b[^.?!]*[.?!]?/gi,
    coachBusy: false,
    coachToolRun: null,
    coachReplay: false,
    coachForceChangeProtocol: false,
    coachAiTodayPending: null,
    coachAskingQ: "",
    coachChangeQuestion: null,
    coachChatKey: () => "chat:owner",
    coachRecentRedFlag: () => false,
    coachSystem: () => "system",
    coachCloudChange: text => ({ content: text || "", change: null }),
    coachScheduleRoute: () => null,
    pendingCoachChange: () => null,
    coachChangeHandlers: new Map(),
    coachPost: async (_w, msg) => { ctx.CHAT.push({ role: "assistant", content: msg }); kv.set("chat:owner", JSON.parse(JSON.stringify(ctx.CHAT))); },
    coachExecuteUnifiedTool: async (tool, call) => {
      actionLog.push({ tool, call: JSON.parse(JSON.stringify(call)) });
      if (tool === "coach_analyze") {
        return { ok: true, saved: false, data: { trend: "steady", avgPaceMinPerMi: 9.2 }, text: "Steady 9.2 min/mi pace across 3 runs." };
      }
      return { ok: true, saved: false, text: `Opened ${call.screen}.` };
    },
    render: () => {},
    toast: () => {},
    coachDraftStore: () => {},
    $: () => null,
    aiCall: async payload => {
      aiRequests.push(payload);
      if (aiRequests.length === 1) {
        return { text: '```beyondrep-tools\n[{"tool":"coach_analyze","mode":"performance_review"},{"tool":"navigate","screen":"progress"}]\n```' };
      }
      return { text: 'Your running pace averaged 9.2 min/mi across 3 runs.\n```beyondrep-tools\n[{"tool":"navigate","screen":"progress"}]\n```' };
    },
  });
  vm.runInContext(extractSlice + "\n" + readAskSlice, ctx);

  await ctx.askCloudCoach("How has my running been lately? Open Progress too.");

  // Model received APP DATA from read-only coach_analyze on turn 2
  assert.equal(aiRequests.length, 2);
  assert.match(aiRequests[1].messages.at(-1).content, /APP DATA.*coach_analyze\(performance_review\).*9\.2/s);
  // coach_analyze ran ONCE (during read phase, not re-run in action phase)
  assert.equal(actionLog.filter(x => x.tool === "coach_analyze").length, 1);
  // navigate was deduplicated across turn 1 and turn 2 so it only ran ONCE
  assert.equal(actionLog.filter(x => x.tool === "navigate").length, 1);
  // Invented unified tool fences (beyondrep-schedule, beyondrep-memory) extract cleanly instead of leaking raw JSON
  const extracted = ctx.coachExtractTools('Sure.\n```beyondrep-memory\n{"action":"remember","text":"avoid box jumps"}\n```');
  assert.equal(extracted.text, "Sure.");
  assert.deepEqual(JSON.parse(JSON.stringify(extracted.calls)), [{ tool: "memory", action: "remember", text: "avoid box jumps" }]);
});

test("waterOzForDay and unified-health surface real logged hydration and targets to Coach", () => {
  const helperSlice = sliceBetween(appJs, "function waterOzForDay(", "function coachSystem(");
  const today = "2026-12-27";
  const waterState = RWHydration.add(RWHydration.add(RWHydration.clean({}), today, 473, "w1", 1), today, 237, "w2", 2);
  const ctx = vm.createContext({
    Math, Number, Array,
    window: { RWHydration },
    WATER: waterState,
  });
  vm.runInContext(helperSlice, ctx);

  const oz = ctx.waterOzForDay(today);
  assert.equal(oz, 24);
  assert.equal(ctx.waterOzForDay("2026-12-26"), null);

  const snap = RWUnifiedHealth.buildUnifiedHealthSnapshot({
    sessions: [],
    foodByDay: { [today]: [{ name: "Oats", cal: 350, protein: 25 }] },
    day: today,
    targets: { cal: 2200, protein: 160 },
    hydrationOz: oz,
  });
  const line = RWUnifiedHealth.coachSummaryLine(snap);
  assert.match(line, /Hydration: 24 oz/);
});

test("beyondrep_schedule add_day resolves today/tomorrow and weekdays, and capabilities prompt avoids disabled command tool", async () => {
  const promptText = RWCapabilities.prompt();
  assert.doesNotMatch(promptText, /"tool":"command"/);
  assert.match(promptText, /"tool":"memory"/);
  assert.match(promptText, /"tool":"body"/);
  assert.match(promptText, /"tool":"coach_analyze"/);

  const execSlice = sliceBetween(appJs, "async function coachExecuteUnifiedTool(", "const COACH_READS");
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools },
    RWDB: {},
    RWCoachActions: { dayHasWork: d => Boolean(d?.items?.length) },
    S: { settings: { units: "lb" } },
    ACTIVE: null,
    CHAT: [],
    prog: () => ({ id: "p1", name: "Plan", blocks: [{ weeks: [1], days: [{ dow: 1, name: "Upper", items: [{ ex: "Bench" }] }] }] }),
    blockFor: p => p.blocks[0],
    curWeek: () => 1,
    trainingDate: () => new Date("2026-12-27T12:00:00Z"), // Sunday (dow 0)
    pendingCoachChange: () => null,
    coachChangeQuestion: null,
  });
  vm.runInContext(execSlice, ctx);

  // "today" resolves to Sunday (a rest day) and asks what contents they want rather than failing weekday lookup
  const todayRes = await ctx.coachExecuteUnifiedTool("schedule", { action: "add_day", toDay: "today" });
  assert.equal(todayRes.needsInput, true);
  assert.match(todayRes.text, /sunday/i);

  // "tomorrow" resolves to Monday (occupied by "Upper") and reports the existing workout accurately
  const tomorrowRes = await ctx.coachExecuteUnifiedTool("schedule", { action: "add_day", toDay: "tomorrow" });
  assert.equal(tomorrowRes.needsInput, true);
  assert.match(tomorrowRes.text, /monday.*Upper/i);
});

test("coachEasierTodayPick keeps rest read-only and persists recovery check-in signals when starting a short easier workout", async () => {
  let saved = 0;
  let opened = 0;
  const pickSlice = sliceBetween(appJs, "async function coachEasierTodayPick(", "async function coachResume(");
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Boolean,
    S: { settings: { units: "lb" } },
    ACTIVE: null,
    todayPick: { minutes: 45 },
    todayDraft: { old: true },
    saveState: async () => { saved++; },
    openTodayWorkout: () => { opened++; return "opened"; },
    coachPost: async (_q, msg) => msg,
  });
  vm.runInContext(pickSlice, ctx);

  // "rest" leaves state untouched and preserves exact "Nothing changed" guarantee
  const restMsg = await ctx.coachEasierTodayPick(null, { feel: { sleep: "poor", soreness: "some" } }, "rest");
  assert.equal(saved, 0);
  assert.equal(ctx.S.recoveryCheckIn, undefined);
  assert.match(restMsg, /Nothing changed/);

  // "short" persists recovery check-in signals and opens the shorter easier workout builder
  const shortRes = await ctx.coachEasierTodayPick(null, { feel: { sleep: "poor", soreness: "some" } }, "short");
  assert.equal(shortRes, "opened");
  assert.equal(opened, 1);
  assert.equal(saved, 1);
  assert.ok(ctx.S.recoveryCheckIn);
  assert.equal(ctx.S.recoveryCheckIn.sleepHours, 5);
  assert.equal(ctx.S.recoveryCheckIn.fatigue, 4);
  assert.equal(ctx.S.recoveryCheckIn.soreness, 4);
  assert.equal(ctx.todayPick.feeling, "tired");
  assert.equal(ctx.todayPick.minutes, 30);
});
