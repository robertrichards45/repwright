"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");

function extractRange(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0 && e > s, `missing slice ${startMarker} .. ${endMarker}`);
  return src.slice(s, e);
}

function buildConfirmationHarness() {
  const queueSlice = extractRange(appJs, "let coachToolQueue=null;", "// Hybrid model routing");
  const confirmSlice = extractRange(appJs, "async function offerCoachChange(q, proposal, apply, say = null)", "async function undoCoachChange(id)");

  const posts = [];
  const toasts = [];
  const incidents = [];
  const diags = [];
  const programs = { p1: { id: "p1", blocks: [{ days: [] }], revisions: [{ at: 100 }] } };
  let idSeq = 0;

  const ctx = {
    Date, Math, JSON, Array, Object, Number, String, Boolean, Promise, Map, Set, console, setTimeout, clearTimeout,
    window: { __rwCoachConfirmTimeoutMs: 60 },
    CHAT: [],
    S: { settings: { coachAutoApply: false } },
    ACTIVE: null,
    COACH_TOOL_NAMES: new Set(["workout_edit", "plan_edit", "nutrition", "timer", "settings"]),
    coachAutoApplies: () => false,
    coachCapture: null,
    coachReplay: false,
    coachChangeBusy: false,
    coachChangeQuestion: null,
    coachChangeHandlers: new Map(),
    coachChangeId: () => `chg-${++idSeq}`,
    coachWorkoutTraceText: () => false,
    coachRecentRedFlag: () => null,
    coachRedFlagHoldText: () => "",
    pendingCoachChange: () => ctx.CHAT.find(m => m.change?.status === "pending")?.change || null,
    coachPost: async (_q, text, extra = {}) => {
      const msg = { role: "assistant", content: text, ...extra };
      ctx.CHAT.push(msg);
      posts.push(msg);
      return msg;
    },
    coachRunCompoundNext: async () => {},
    coachExecuteUnifiedTool: async (_tool, c) => ({ ok: true, saved: true, text: `Executed ${c.step}` }),
    RWDB: {
      get: async (store, key) => (store === "programs" ? programs[key] || null : null),
      coachTroubleshooting: async () => null,
    },
    route: () => "coach",
    render: () => {},
    toast: m => toasts.push(m),
    noteIncident: (code, detail) => incidents.push({ code, detail }),
    diagRecord: (code, detail) => diags.push({ code, detail }),
  };

  vm.createContext(ctx);
  vm.runInContext(`${queueSlice}\n${confirmSlice}\nctxGetQueue = () => coachToolQueue; ctxSetQueue = v => { coachToolQueue = v; };`, ctx);
  return { ctx, posts, toasts, incidents, diags, programs };
}

test("confirmation lifecycle records correlationId, stage timings, handles duplicate ack, rejection, and bounded timeout", async () => {
  const { ctx, toasts, incidents, diags } = buildConfirmationHarness();

  // 1. Single confirmation with verified completion
  await ctx.offerCoachChange("swap", { title: "Swap Bench", scopeLabel: "Today", rows: [] }, async () => ({
    ok: true,
    message: "Saved Swap Bench.",
  }));
  const id1 = ctx.CHAT.at(-1).change.id;
  const r1 = await ctx.confirmCoachChange(id1);
  assert.equal(r1.ok, true);
  assert.equal(ctx.CHAT.at(-2).change.status, "saved");
  assert.match(ctx.CHAT.at(-2).change.timing.correlationId, /^cc-/);
  assert.equal(typeof ctx.CHAT.at(-2).change.timing.totalMs, "number");
  assert.equal(ctx.coachChangeBusy, false);

  // 2. Duplicate confirmation is rejected cleanly without double execution
  const dup = await ctx.confirmCoachChange(id1);
  assert.equal(dup.ok, false);
  assert.ok(toasts.some(t => /expired/i.test(t)));

  // 3. Rejection clears pending queue and never runs queued actions
  await ctx.offerCoachChange("first", { title: "Queued step", scopeLabel: "Today", rows: [] }, async () => ({ ok: true, message: "Should not run" }));
  ctx.ctxSetQueue({ rest: [{ tool: "timer", step: 1 }], at: Date.now(), draining: false });
  const id2 = ctx.CHAT.findLast(m => m.change?.status === "pending").change.id;
  await ctx.cancelCoachChange(id2);
  assert.equal(ctx.ctxGetQueue(), null);
  assert.equal(ctx.CHAT.find(m => m.change?.id === id2).change.status, "cancelled");

  // 4. Stalled apply hits bounded timeout, resets coachChangeBusy, and marks unverified instead of hanging
  await ctx.offerCoachChange("stall", { title: "Stalled write", scopeLabel: "Plan", rows: [] }, () => new Promise(() => {}));
  const id3 = ctx.CHAT.findLast(m => m.change?.status === "pending").change.id;
  const r3 = await ctx.confirmCoachChange(id3);
  assert.equal(r3.ok, false);
  assert.equal(r3.reason, "timeout");
  assert.equal(ctx.coachChangeBusy, false);
  assert.equal(ctx.CHAT.find(m => m.change?.id === id3).change.status, "unverified");
  assert.ok(incidents.some(i => i.code === "coach.confirm_timeout"));
  assert.ok(diags.some(d => d.code === "coach.confirm_timeout"));
});

test("coachToolQueue executes 26 consecutive modifications without dropping or stalling", async () => {
  const { ctx, posts } = buildConfirmationHarness();
  const calls = Array.from({ length: 26 }, (_, i) => ({ tool: "workout_edit", step: i + 1 }));
  await ctx.coachRunToolActions(calls);
  assert.equal(ctx.ctxGetQueue(), null);
  const executed = posts.filter(p => /^Executed \d+$/.test(p.content));
  assert.equal(executed.length, 26);
});
