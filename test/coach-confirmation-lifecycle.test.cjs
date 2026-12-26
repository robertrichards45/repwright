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
  const queueSlice = extractRange(appJs, "let coachConfirmInFlight=null;", "// Hybrid model routing");
  const confirmSlice = extractRange(appJs, "async function offerCoachChange(q, proposal, apply, say = null)", "async function undoCoachChange(id)");

  const posts = [];
  const toasts = [];
  const incidents = [];
  const diags = [];
  const programs = { p1: { id: "p1", blocks: [{ days: [] }], revisions: [{ at: 100 }] } };
  let idSeq = 0;

  const ctx = {
    Date, Math, JSON, Array, Object, Number, String, Boolean, Promise, Map, Set, AbortController, console, setTimeout, clearTimeout,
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
    coachCompound: null,
    coachChangeHandlers: new Map(),
    coachChangeId: () => `chg-${++idSeq}`,
    coachWorkoutTraceText: () => false,
    coachRecentRedFlag: () => null,
    coachRedFlagHoldText: () => "",
    pendingCoachChange: () => ctx.CHAT.findLast(m => m.change?.status === "pending")?.change || null,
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
  vm.runInContext(`${queueSlice}\n${confirmSlice}\nctxGetQueue = () => coachToolQueue; ctxSetQueue = v => { coachToolQueue = v; }; ctxInFlight=()=>coachConfirmInFlight;`, ctx);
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
  assert.equal(ctx.CHAT.at(-2).change.timing.mode, "normal");
  assert.equal(typeof ctx.CHAT.at(-2).change.timing.normalMs, "number");
  assert.equal(ctx.CHAT.at(-2).change.timing.recoveryMs, null);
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

  // 4. Stalled apply hits bounded timeout, aborts signal, fences concurrent confirmations, and never claims success on late settle
  let releaseLate, capturedSignal;
  await ctx.offerCoachChange("stall", { title: "Stalled write", scopeLabel: "Plan", rows: [] }, (_id, opts) => {
    capturedSignal = opts?.signal;
    return new Promise(resolve => { releaseLate = resolve; });
  });
  const id3 = ctx.CHAT.findLast(m => m.change?.status === "pending").change.id;
  const r3 = await ctx.confirmCoachChange(id3);
  assert.equal(r3.ok, false);
  assert.equal(r3.reason, "timeout");
  assert.equal(capturedSignal?.aborted, true);
  assert.equal(ctx.coachChangeBusy, false);
  assert.equal(ctx.CHAT.find(m => m.change?.id === id3).change.status, "unverified");
  assert.equal(ctx.CHAT.find(m => m.change?.id === id3).change.timing.mode, "emergency_timeout");
  assert.equal(typeof ctx.CHAT.find(m => m.change?.id === id3).change.timing.recoveryMs, "number");
  assert.equal(ctx.CHAT.find(m => m.change?.id === id3).change.timing.normalMs, null);
  assert.ok(incidents.some(i => i.code === "coach.confirm_timeout"));
  assert.ok(diags.some(d => d.code === "coach.confirm_timeout"));

  // Concurrent confirmation is blocked while the timed-out operation is still settling
  await ctx.offerCoachChange("concurrent", { title: "Concurrent change", scopeLabel: "Today", rows: [] }, async () => ({ ok: true, message: "Should wait" }));
  const id4 = ctx.CHAT.findLast(m => m.change?.status === "pending").change.id;
  const blocked = await ctx.confirmCoachChange(id4);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "reconciling");

  // Late settlement stays unverified and unblocks subsequent confirmations
  releaseLate({ ok: true, message: "Late finish" });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(ctx.CHAT.find(m => m.change?.id === id3).change.status, "unverified");
  assert.ok(diags.some(d => d.code === "coach.confirm_late_settle" && d.detail.lateOk === true));

  const r4 = await ctx.confirmCoachChange(id4);
  assert.equal(r4.ok, true);
});

test("coachToolQueue executes 26 consecutive modifications without dropping or stalling", async () => {
  const { ctx, posts } = buildConfirmationHarness();
  const calls = Array.from({ length: 26 }, (_, i) => ({ tool: "workout_edit", step: i + 1 }));
  await ctx.coachRunToolActions(calls);
  assert.equal(ctx.ctxGetQueue(), null);
  const executed = posts.filter(p => /^Executed \d+$/.test(p.content));
  assert.equal(executed.length, 26);
});

test("confirmation fence covers slow program readback and receipt; queued changes cannot bypass it", async () => {
  const {ctx, programs}=buildConfirmationHarness();
  const record={id:"p1",blocks:[{days:[{name:"Push",items:[{exId:"bench",sets:4}]}]}],revisions:[{at:200}]};
  programs.p1=record;
  let finishRead, readStarted, finishReceipt, receiptStarted;
  const reading=new Promise(r=>{readStarted=r});
  const receipt=new Promise(r=>{receiptStarted=r});
  ctx.RWDB.get=()=>{readStarted();return new Promise(r=>{finishRead=r});};
  const originalPost=ctx.coachPost;
  ctx.coachPost=async (...args)=>{if(args[1]==="Saved program."){receiptStarted();await new Promise(r=>{finishReceipt=r});}return originalPost(...args);};
  await ctx.offerCoachChange("plan",{title:"Change plan"},async()=>({ok:true,message:"Saved program.",undo:{type:"program",programId:"p1",after:JSON.stringify(record)}}));
  const first=ctx.CHAT.at(-1).change.id;
  const saving=ctx.confirmCoachChange(first);
  await reading;
  let applied=0;
  await ctx.offerCoachChange("next",{title:"Next change"},async()=>{applied++;return {ok:true,message:"Saved next."};});
  const second=ctx.CHAT.at(-1).change.id;
  assert.equal((await ctx.confirmCoachChange(second)).reason,"reconciling");
  await ctx.coachRunToolActions([{tool:"workout_edit",step:1}]);
  assert.equal(ctx.ctxGetQueue().rest.length,1);
  finishRead(record);
  await receipt;
  assert.equal((await ctx.confirmCoachChange(second)).reason,"reconciling");
  assert.equal(applied,0);
  finishReceipt();
  assert.equal((await saving).ok,true);
  assert.equal((await ctx.confirmCoachChange(second)).ok,true);
  assert.equal(applied,1);
});

test("permanently stalled write cancels both queues and never authorizes another mutation",async()=>{
  const {ctx,posts}=buildConfirmationHarness();
  ctx.window.__rwCoachConfirmTimeoutMs=15;
  let continueCount=0;
  ctx.coachRunCompoundNext=async()=>{continueCount++;};
  await ctx.offerCoachChange("stall",{title:"Unresponsive save"},()=>new Promise(()=>{}));
  const first=ctx.CHAT.at(-1).change.id;
  ctx.ctxSetQueue({rest:[{tool:"workout_edit",step:1}],at:Date.now(),draining:false});
  ctx.coachCompound={rest:["next"],at:Date.now()};
  assert.equal((await ctx.confirmCoachChange(first)).reason,"timeout");
  assert.equal(ctx.ctxGetQueue(),null);
  assert.equal(ctx.coachCompound,null);
  assert.equal(continueCount,0);
  assert.ok(posts.some(p=>p.content.includes("close and reopen BeyondRep")));
  let wrote=false;
  await ctx.offerCoachChange("next",{title:"Next"},async()=>{wrote=true;return {ok:true,message:"Saved"};});
  assert.equal((await ctx.confirmCoachChange(ctx.CHAT.at(-1).change.id)).reason,"reconciling");
  assert.equal(wrote,false);
});

test("never-returning independent readback stops the batch and releases a completed write safely",async()=>{
  const {ctx}=buildConfirmationHarness();
  ctx.window.__rwCoachConfirmTimeoutMs=15;
  ctx.RWDB.get=()=>new Promise(()=>{});
  await ctx.offerCoachChange("plan",{title:"Plan"},async()=>({ok:true,message:"Saved plan.",undo:{type:"program",programId:"p1",after:JSON.stringify({blocks:[]})}}));
  const first=ctx.CHAT.at(-1).change.id;
  ctx.ctxSetQueue({rest:[{tool:"workout_edit",step:1}],at:Date.now(),draining:false});
  assert.equal((await ctx.confirmCoachChange(first)).reason,"unverified");
  assert.equal(ctx.ctxGetQueue(),null);
  assert.equal(ctx.ctxInFlight(),null);
  assert.equal(ctx.CHAT.find(m=>m.change?.id===first).change.status,"unverified");
  await ctx.offerCoachChange("next",{title:"Next"},async()=>({ok:true,message:"Saved next."}));
  assert.equal((await ctx.confirmCoachChange(ctx.CHAT.at(-1).change.id)).ok,true);
});

test("a delayed automatic receipt never confirms a newer plan review",async()=>{
  const {ctx}=buildConfirmationHarness();
  const actions=[];let resume;
  const post=ctx.coachPost;
  ctx.coachPost=async(q,text,extra)=>{
    const msg=await post(q,text,extra);
    if(q==="routine")await new Promise(r=>{resume=r;});
    return msg;
  };
  ctx.coachAutoApplies=p=>!!p.routine;
  const routine=ctx.offerCoachChange("routine",{title:"Rest",routine:true},async()=>{actions.push("routine");return {ok:true};});
  await new Promise(setImmediate);
  await ctx.offerCoachChange("plan",{title:"Replace plan"},async()=>{actions.push("plan");return {ok:true};});
  resume();await routine;
  assert.deepEqual(actions,[]);
  assert.equal(ctx.CHAT.at(-1).change.status,"pending");
});

test("a delayed write cannot report into a different chat or trigger navigation",async()=>{
  const {ctx,posts}=buildConfirmationHarness();
  let release,after=0;
  await ctx.offerCoachChange("plan",{title:"Original plan"},()=>new Promise(r=>{release=r;}));
  const request=ctx.confirmCoachChange(ctx.CHAT.at(-1).change.id);
  await new Promise(setImmediate);
  ctx.CHAT=[];
  release({ok:true,message:"This belongs to another chat",after:()=>after++});
  assert.equal((await request).ok,false);
  assert.equal(ctx.CHAT.length,0);
  assert.equal(posts.length,1);
  assert.equal(after,0);
  assert.equal(ctx.ctxInFlight(),null);
});
