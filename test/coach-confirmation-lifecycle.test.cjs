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

  // 4. Stalled apply hits bounded timeout, aborts signal, fences concurrent confirmations, and reconciles on late settle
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

  // Late settlement reconciles cleanly and unblocks subsequent confirmations
  releaseLate({ ok: true, message: "Late finish" });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(ctx.CHAT.find(m => m.change?.id === id3).change.status, "reconciled");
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

test("a routine action can never auto-confirm a later plan review while chat is persisting",async()=>{
  for(const cancelled of [false,true]){
    const {ctx}=buildConfirmationHarness(), applied=[];
    ctx.coachAutoApplies=p=>p.routine===true;
    const post=ctx.coachPost;
    let release;
    const wait=new Promise(resolve=>{release=resolve;});
    ctx.coachPost=async(q,text,extra)=>{
      await post(q,text,extra);
      if(extra?.change?.title==="Rest timer")await wait;
    };
    const run=label=>async()=>{applied.push(label);return {ok:true,message:"Saved "+label};};
    const pending=ctx.offerCoachChange("timer",{title:"Rest timer",routine:true},run("timer"));
    const timer=ctx.CHAT[0].change;
    await ctx.offerCoachChange("makeup",{title:"Move workout",major:true},run("plan"));
    const plan=ctx.CHAT[1].change;
    if(cancelled)await ctx.cancelCoachChange(timer.id);
    release();
    await pending;
    assert.deepEqual(applied,cancelled?[]:["timer"]);
    assert.equal(timer.status,cancelled?"cancelled":"saved");
    assert.equal(plan.status,"pending");
    assert.equal((await ctx.confirmCoachChange(plan.id)).ok,true);
    assert.deepEqual(applied,cancelled?["plan"]:["timer","plan"]);
  }
});

function queuedReviewHarness(){
  const h=buildConfirmationHarness(), {ctx}=h;
  const executed=[];
  ctx.coachCompound=null;
  ctx.coachRunCompoundClause=async clause=>executed.push(clause);
  ctx.coachExecuteUnifiedTool=async(_,c)=>{executed.push(c.step);return {ok:true,saved:true};};
  vm.runInContext(extractRange(appJs,"async function coachRunCompoundNext()","// \"Should I add an extra set"),ctx);
  return {...h,executed};
}

test("canceling a multi-step review stops offline and online follow-ups, including a second tap",async()=>{
  const {ctx,executed}=queuedReviewHarness();
  await ctx.offerCoachChange(null,{title:"Move Thursday"},async()=>assert.fail("canceled"));
  const id=ctx.CHAT[0].change.id;
  ctx.coachCompound={rest:["offline"],at:Date.now()};
  ctx.ctxSetQueue({rest:[{tool:"timer",step:"online"}],at:Date.now()});
  await ctx.cancelCoachChange(id);
  assert.deepEqual(executed,[]);
  assert.equal(ctx.coachCompound,null);
  assert.equal(ctx.ctxGetQueue(),null);
  ctx.coachCompound={rest:["unrelated"],at:Date.now()};
  await ctx.cancelCoachChange(id);
  assert.deepEqual(executed,[]);
  assert.deepEqual(ctx.coachCompound.rest,["unrelated"]);
});

test("dependent actions run only after a verified save, never after a failure or duplicate confirmation",async()=>{
  for(const result of [{ok:false,stale:true},{ok:false,reason:"unverified"},{ok:false,reason:"timeout"},{ok:true,message:"Saved"}]){
    const {ctx,executed}=queuedReviewHarness();
    await ctx.offerCoachChange(null,{title:"First"},async()=>result);
    const id=ctx.CHAT[0].change.id;
    await ctx.coachRunToolActions([{tool:"timer",step:"dependent"}]);
    assert.deepEqual(executed,[]);
    await ctx.confirmCoachChange(id);
    assert.deepEqual(executed,result.ok?["dependent"]:[]);
    assert.equal(ctx.ctxGetQueue(),null);
    ctx.coachCompound={rest:["unrelated"],at:Date.now()};
    await ctx.confirmCoachChange(id);
    assert.deepEqual(ctx.coachCompound.rest,["unrelated"]);
  }
});

test("new requests survive an expired review queue without reviving old steps",async()=>{
  const {ctx,executed,posts}=queuedReviewHarness();
  ctx.ctxSetQueue({rest:[{tool:"timer",step:"expired"}],at:Date.now()-610000});
  await ctx.coachRunToolActions([{tool:"timer",step:"fresh"}]);
  assert.deepEqual(executed,["fresh"]);
  assert.ok(posts.some(p=>/expired/i.test(p.content)));
});

test("a refused tool stops later steps even if it returns an error instead of throwing",async()=>{
  const {ctx,executed}=queuedReviewHarness();
  ctx.coachExecuteUnifiedTool=async(_,c)=>{executed.push(c.step);return {ok:false,text:"Workout unavailable"};};
  await ctx.coachRunToolActions([{tool:"timer",step:"first"},{tool:"timer",step:"second"}]);
  assert.deepEqual(executed,["first"]);
  assert.equal(ctx.ctxGetQueue(),null);
});

test("a blocked plan readback is bounded and cannot trigger a second save or dependent action",async()=>{
  const {ctx,executed,programs}=queuedReviewHarness();
  let release,started;
  const reading=new Promise(resolve=>{started=resolve});
  ctx.RWDB.get=async()=>{started();return new Promise(resolve=>{release=resolve;});};
  await ctx.offerCoachChange(null,{title:"First"},async()=>({ok:true,undo:{type:"program",programId:"p1",after:JSON.stringify(programs.p1)}}));
  const first=ctx.CHAT[0].change;
  await ctx.coachRunToolActions([{tool:"timer",step:"dependent"}]);
  const pending=ctx.confirmCoachChange(first.id);
  await reading;
  await ctx.offerCoachChange(null,{title:"Second"},async()=>{executed.push("second");return {ok:true};});
  const second=ctx.CHAT.at(-1).change;
  assert.equal((await ctx.confirmCoachChange(second.id)).ok,false);
  const out=await Promise.race([pending,new Promise(resolve=>setTimeout(()=>resolve({reason:"hung"}),250))]);
  assert.equal(out.reason,"unverified");
  assert.equal(first.status,"unverified");
  assert.equal(ctx.coachChangeBusy,false);
  assert.equal(ctx.ctxGetQueue(),null);
  release(programs.p1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(executed,[]);
  assert.equal(first.status,"unverified");
  assert.equal((await ctx.confirmCoachChange(second.id)).ok,true);
});

test("a new request arriving during an expired in-flight batch runs after the active step only",async()=>{
  const {ctx,executed}=queuedReviewHarness();
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  ctx.coachExecuteUnifiedTool=async(_,c)=>{
    executed.push(c.step);
    if(c.step==="running")await gate;
    return {ok:true,saved:true};
  };
  const first=ctx.coachRunToolActions([{tool:"timer",step:"running"},{tool:"timer",step:"expired"}]);
  ctx.ctxGetQueue().at=Date.now()-610000;
  await ctx.coachRunToolActions([{tool:"timer",step:"fresh"}]);
  assert.deepEqual(executed,["running"]);
  release();
  await first;
  assert.deepEqual(executed,["running","fresh"]);
  assert.equal(ctx.ctxGetQueue(),null);
});

test("duplicate taps during a successful save cannot run the second action early or twice",async()=>{
  const {ctx,executed}=queuedReviewHarness();
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await ctx.offerCoachChange(null,{title:"Move workout"},async()=>{
    executed.push("start");await gate;executed.push("finish");return {ok:true,message:"Saved"};
  });
  const id=ctx.CHAT[0].change.id;
  await ctx.coachRunToolActions([{tool:"timer",step:"next"}]);
  const first=ctx.confirmCoachChange(id);
  await Promise.resolve();
  await ctx.confirmCoachChange(id);
  await ctx.cancelCoachChange(id);
  assert.deepEqual(executed,["start"]);
  release();
  await first;
  assert.deepEqual(executed,["start","finish","next"]);
});

function overlappingSaveHarness(){
  const h=queuedReviewHarness(), {ctx}=h;
  vm.runInContext(extractRange(appJs,"async function undoCoachChange(id)","// ---- validated writers"),ctx);
  let finish;
  const writing=new Promise(resolve=>{finish=resolve;});
  ctx.COACH_UNDO={active:async()=>writing};
  const send=step=>ctx.coachRunToolActions([{tool:"timer",step}]);
  return {...h,finish,writing,send};
}

test("an instruction arriving during a failed save never replays with the next request",async()=>{
  for(const result of [{ok:false,reason:"unverified"},{ok:false,stale:true},{ok:true,message:"Saved"}]){
    const {ctx,finish,writing,send,executed,posts}=overlappingSaveHarness();
    await ctx.offerCoachChange(null,{title:"Swap lift"},async()=>writing);
    const saving=ctx.confirmCoachChange(ctx.CHAT[0].change.id);
    await send("during");
    assert.deepEqual(executed,[]);
    finish(result);
    await saving;
    assert.equal(ctx.ctxGetQueue(),null);
    if(!result.ok)assert.ok(posts.some(p=>/waiting|queued/i.test(p.content)));
    await send("fresh");
    assert.deepEqual(executed,result.ok?["during","fresh"]:["fresh"]);
  }
});

test("a timed-out write bars tool mutations and undo until settlement, without replay",async()=>{
  const {ctx,finish,writing,send,executed,posts}=overlappingSaveHarness();
  ctx.COACH_UNDO.active=async()=>{executed.push("undo");return {ok:true};};
  ctx.CHAT.push({change:{id:"old",status:"saved",undo:{type:"active"}}});
  await ctx.offerCoachChange(null,{title:"Swap lift"},async()=>writing);
  const saving=ctx.confirmCoachChange(ctx.CHAT.at(-1).change.id);
  await send("during");
  assert.equal((await saving).reason,"timeout");
  await send("blocked");
  await ctx.undoCoachChange("old");
  assert.deepEqual(executed,[]);
  assert.equal(ctx.ctxGetQueue(),null);
  assert.ok(posts.some(p=>/still finishing|still saving/i.test(p.content)));
  finish({ok:true});
  await new Promise(resolve=>setImmediate(resolve));
  await send("fresh");
  await ctx.undoCoachChange("old");
  assert.deepEqual(executed,["fresh","undo"]);
});

test("a request during Undo resumes once on success or stops with notice on failure",async()=>{
  for(const result of [{ok:true},{ok:false},{ok:false,reason:"unverified"}]){
    const {ctx,finish,send,executed,posts}=overlappingSaveHarness();
    ctx.CHAT.push({change:{id:"old",status:"saved",undo:{type:"active"}}});
    const undoing=ctx.undoCoachChange("old");
    await send("during");
    assert.deepEqual(executed,[]);
    finish(result);
    await undoing;
    assert.equal(ctx.ctxGetQueue(),null);
    assert.deepEqual(executed,result.ok?["during"]:[]);
    if(!result.ok)assert.ok(posts.some(p=>/waiting|queued/i.test(p.content)));
    await send("fresh");
    assert.deepEqual(executed,result.ok?["during","fresh"]:["fresh"]);
  }
});

test("a delayed capacity warning cannot release a batch after its prerequisite failed",async()=>{
  const {ctx,finish,writing,executed}=overlappingSaveHarness();
  let release;
  const warning=new Promise(resolve=>{release=resolve;});
  const post=ctx.coachPost;
  ctx.coachPost=async(q,text,extra)=>{
    if(text?.includes("Some later requests"))await warning;
    return post(q,text,extra);
  };
  await ctx.offerCoachChange(null,{title:"Move workout"},async()=>writing);
  const saving=ctx.confirmCoachChange(ctx.CHAT[0].change.id);
  const batch=ctx.coachRunToolActions(Array.from({length:129},(_,step)=>({tool:"timer",step})));
  finish({ok:false,reason:"unverified"});
  await saving;
  release();
  await batch;
  assert.equal(executed.length,0);
  assert.equal(ctx.ctxGetQueue(),null);
});

test("direct confirmation drains new requests once, in order, only after save",async()=>{
  const {ctx,finish,writing,send,executed}=overlappingSaveHarness();
  await ctx.offerCoachChange(null,{title:"Move workout"},async()=>writing);
  const saving=ctx.confirmCoachChangeOnce(ctx.CHAT[0].change.id,true);
  await send("first");
  await send("second");
  assert.deepEqual(executed,[]);
  finish({ok:true,message:"Saved"});
  await saving;
  assert.deepEqual(executed,["first","second"]);
  assert.equal(ctx.ctxGetQueue(),null);
});

test("failed confirmation discards previously queued and offline follow-ups even without an error code",async()=>{
  for(const direct of [false,true]){
    const {ctx,executed}=queuedReviewHarness();
    let result={ok:false,message:"Storage unavailable"};
    await ctx.offerCoachChange(null,{title:"Move workout"},async()=>result);
    const id=ctx.CHAT[0].change.id;
    await ctx.coachRunToolActions([{tool:"timer",step:"dependent"}]);
    ctx.coachCompound={rest:["offline"],at:Date.now()};
    const confirm=direct?ctx.confirmCoachChangeOnce:ctx.confirmCoachChange;
    assert.equal((await confirm(id,true)).ok,false);
    assert.equal(ctx.ctxGetQueue(),null);
    assert.equal(ctx.coachCompound,null);
    result={ok:true,message:"Saved on retry"};
    await confirm(id,true);
    assert.deepEqual(executed,[]);
  }
});

test("direct confirmation releases the pre-existing queue only after verified success",async()=>{
  const {ctx,executed}=queuedReviewHarness();
  await ctx.offerCoachChange(null,{title:"Move workout"},async()=>({ok:true,message:"Saved"}));
  await ctx.coachRunToolActions([{tool:"timer",step:"dependent"}]);
  await ctx.confirmCoachChangeOnce(ctx.CHAT[0].change.id,true);
  assert.deepEqual(executed,["dependent"]);
  assert.equal(ctx.ctxGetQueue(),null);
});
