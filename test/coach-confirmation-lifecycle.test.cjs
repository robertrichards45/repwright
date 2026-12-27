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

// Use the real chat queue and approval-card lookup. Pause only the synthetic
// storage commit, after it captured its payload, to reproduce overlapping turns.
function pausedChat(){
  let stored=[],release,signal,seq=0,commits=0,account="chat:a",block=true;
  const writing=new Promise(r=>{signal=r;});
  const gate=new Promise(r=>{release=r;});
  const ctx=vm.createContext({CHAT:[],coachChangeHandlers:new Map(),coachChangeId:()=>"msg-"+(++seq),
    coachChatKey:()=>account,warnSave:err=>{throw err;},setTimeout,clearTimeout,
    RWDB:{get:async()=>structuredClone(stored),compareAndPutCoachChat:async(expected,next,key)=>{
      commits++;const copy=structuredClone(next);
      if(block){block=false;signal();await gate;}
      if(key!==account||expected!==JSON.stringify(stored))return {saved:false,current:structuredClone(stored)};
      stored=copy;return {saved:true};
    }}});
  vm.runInContext(extractRange(appJs,"function latestCoachChange()", "function coachChangeCard(")+
    "\nthis.pendingWrites=()=>chatUnsaved.length;",ctx);
  return {ctx,writing,release,read:()=>structuredClone(stored),commitCount:()=>commits,
    remote:msg=>stored.push(msg),switchAccount:()=>{account="chat:b";ctx.CHAT=[];stored=[];vm.runInContext("chatUnsaved=[];",ctx);}};
}

test("pending review survives a voice transcript write and a burst of 30 interleaved Coach turns",async()=>{
  const {ctx,writing,release,read,commitCount}=pausedChat();
  const first=ctx.chatAppend({role:"user",content:"voice request",via:"voice"});
  await writing;
  const burst=Array.from({length:30},(_,i)=>ctx.chatAppend({role:i%2?"user":"assistant",content:"turn "+i,via:i%3?"voice":"watch"}));
  ctx.coachChangeHandlers.set("approval",{});
  const last=ctx.chatAppend({role:"assistant",content:"Proposed edit",change:{id:"approval",status:"pending"}});
  release();
  assert((await Promise.all([first,...burst,last])).every(Boolean));
  assert.equal(read().length,32);
  assert.equal(commitCount(),2,"a combined save must not be replayed once per queued message");
  assert.equal(ctx.pendingCoachChange()?.id,"approval");
  assert.equal(ctx.pendingWrites(),0);
  assert.deepEqual(read().map(m=>m.content),["voice request",...Array.from({length:30},(_,i)=>"turn "+i),"Proposed edit"]);
  assert.equal(new Set(read().map(m=>m.mid)).size,32);
  ctx.pendingCoachChange().status="saved";
  await ctx.persistCoachChat();
  assert.equal(read().at(-1).change.status,"saved");
});

test("concurrent chat retry merges another window once and preserves the 200-message retention limit",async()=>{
  const {ctx,writing,release,read,remote}=pausedChat();
  const first=ctx.chatAppend({role:"assistant",content:"Older"});
  await writing;
  remote({mid:"remote",role:"assistant",content:"Other tab"});
  const next=ctx.chatAppend({role:"user",content:"Identical"},{role:"user",content:"Identical"});
  release();await Promise.all([first,next]);
  assert.deepEqual(read().map(m=>m.content),["Other tab","Older","Identical","Identical"]);
  await ctx.chatAppend(...Array.from({length:211},(_,i)=>({role:"user",content:"entry "+i})));
  assert.equal(read().length,200);
  assert.equal(read()[0].content,"entry 11");
  assert.equal(read().at(-1).content,"entry 210");
  assert.equal(ctx.pendingWrites(),0);
});

test("late chat commit never clears a different account's unsaved transcript",async()=>{
  const {ctx,writing,release,read,switchAccount}=pausedChat();
  const first=ctx.chatAppend({role:"user",content:"A only"});
  await writing;switchAccount();
  const second=ctx.chatAppend({role:"user",content:"B only"});
  release();assert.equal(await first,false);assert.equal(await second,true);
  assert.deepEqual(read().map(m=>m.content),["B only"]);
  assert.equal(ctx.pendingWrites(),0);
});

function includeTypedCoach(ctx){
  const requests=[],drafts=[],toasts=[];
  Object.assign(ctx,{window:{},navigator:{},document:{createElement:()=>({})},$:()=>null,coachBusy:false,
    coachToolRun:null,coachModelTier:()=>"standard",coachSystem:()=>"test",render:()=>{},route:()=>"coach",
    coachExtractTools:text=>({text,calls:[]}),coachReadTools:async()=>"",coachFirstPassRecovery:async()=>null,
    coachToolsFromChangeBlock:()=>null,coachScheduleRoute:()=>null,coachCloudChange:content=>({content}),
    COACH_CLAIMED_CHANGE:{test:()=>false},coachDraftStore:q=>drafts.push(q),toast:s=>toasts.push(s),
    aiCall:async body=>{requests.push(body);return {text:"Your next set is ready."};}});
  vm.runInContext(extractRange(appJs,"let coachFailure = null;","function openWorkoutEditor("),ctx);
  return {requests,drafts,toasts};
}

test("typed follow-up waits for an overlapping local receipt instead of discarding it as another tab",async()=>{
  const {ctx,writing,release,read}=pausedChat();
  const {requests,drafts,toasts}=includeTypedCoach(ctx);
  const saving=ctx.chatAppend({role:"assistant",content:"Cancelled",via:"voice"});
  await writing;
  const asking=ctx.askCloudCoach("What is next?");
  await new Promise(setImmediate);
  assert.equal(requests.length,0);
  release();await Promise.all([saving,asking]);
  assert.deepEqual(read().map(m=>m.content),["Cancelled","What is next?","Your next set is ready."]);
  assert.equal(requests.length,1);
  assert.deepEqual(drafts,[]);
  assert.deepEqual(toasts,[]);
});

test("a lost chat storage callback returns the typed draft and never starts a model request",async()=>{
  const {ctx,writing,release,read}=pausedChat();
  const {requests,drafts}=includeTypedCoach(ctx);
  ctx.setTimeout=f=>setTimeout(f,5);
  const saving=ctx.chatAppend({role:"assistant",content:"Still saving",via:"voice"});
  await writing;
  await ctx.askCloudCoach("Review the next lift");
  assert.deepEqual(drafts,["Review the next lift"]);
  assert.equal(requests.length,0);
  assert.equal(ctx.coachBusy,false);
  assert.equal(ctx.CHAT[0]?.content,"Still saving");
  release();await saving;
  assert.equal(read()[0].content,"Still saving");
});

test("a temporary device-storage error can recover on the next question without losing the saved review",async()=>{
  const {ctx,release,read}=pausedChat();
  const {requests,drafts}=includeTypedCoach(ctx);
  release();
  const write=ctx.RWDB.compareAndPutCoachChat;
  ctx.warnSave=()=>{};
  ctx.RWDB.compareAndPutCoachChat=async()=>{throw Error("temporary storage failure");};
  assert.equal(await ctx.chatAppend({role:"assistant",content:"Review pending"}),false);
  assert.equal(ctx.pendingWrites(),1);
  ctx.RWDB.compareAndPutCoachChat=write;
  await ctx.askCloudCoach("What next?");
  assert.equal(requests.length,1);
  assert.equal(ctx.pendingWrites(),0);
  assert.deepEqual(read().map(m=>m.content),["Review pending","What next?","Your next set is ready."]);
  assert.deepEqual(drafts,[]);
});

async function exerciseTimerReply(rounds,question="Give me thirty more seconds on the current rest period."){
  const {ctx,release}=pausedChat();release();
  const {drafts}=includeTypedCoach(ctx);
  const before=Date.now()+120000;
  const sent=[],alerts=[],writes=[];
  let workout={id:"timer-test",restEnd:before,restFor:"Row"};
  const get=ctx.RWDB.get;
  Object.assign(ctx.RWDB,{
    guardsActiveWriteLease:true,
    get:(store,key)=>key==="active"?structuredClone(workout):get(store,key),
    compareAndPutActive:async(expected,draft,tx)=>{
      if(!tx.lease()||JSON.stringify(workout)!==expected)return false;
      workout=structuredClone(draft);writes.push(workout.restEnd);return true;
    },
  });
  Object.assign(ctx,{ACTIVE:structuredClone(workout),COACH_TOOL_NAMES:new Set(["timer","read"]),
    COACH_READS:{today:()=>({restFor:"Row"})},guidedWrite:false,workoutPhaseWrite:false,equipmentTodayWrite:false,
    finishingWorkout:false,intervalClockWrite:false,coachChangeQuestion:null,coachRecentRedFlag:()=>null,
    guidedWorkoutKey:JSON.stringify,waitForLocalActiveWrites:async()=>{},invalidateRestCompletion:()=>{},
    native:event=>alerts.push(event),coachPost:async(_,content)=>ctx.chatAppend({role:"assistant",content}),
    COACH_CLAIMED_CHANGE_SENTENCES:/never matches this fixture/g,
    aiCall:async request=>{sent.push(request);return {text:rounds[sent.length-1]};}});
  ctx.window.RWCoachUnifiedTools=require("../public/coach-unified-tools");
  ctx.window.RWProactive=require("../public/coach-proactive");
  const code=extractRange(appJs,"async function coachExecuteUnifiedTool(","const COACH_READS={")+
    extractRange(appJs,"async function coachReadTools(","// Hybrid model routing")+
    extractRange(appJs,"async function coachFirstPassRecovery(","// The schedule tool call");
  vm.runInContext(code,ctx);
  await ctx.askCloudCoach(question);
  assert.deepEqual(drafts,[]);
  return {sent,alerts,writes,added:workout.restEnd-before};
}

test("a question alongside a structured timer edit cannot trigger a second edit through intake recovery",async()=>{
  const change='\n```beyondrep-tools\n[{"tool":"timer","action":"extend","seconds":30}]\n```';
  const r=await exerciseTimerReply(["Anything else?"+change,"Here you go."+change]);
  assert.equal(r.added,30000);
  assert.equal(r.writes.length,1);
  assert.equal(r.alerts.length,1);
  assert.equal(r.sent.length,1);
});

test("the same timer extension echoed after a read runs once even when argument order changes",async()=>{
  const r=await exerciseTimerReply([
    '```beyondrep-tools\n[{"tool":"read","name":"today"},{"tool":"timer","action":"extend","seconds":30}]\n```',
    '```beyondrep-tools\n[{"seconds":30,"action":"extend","tool":"timer"}]\n```']);
  assert.equal(r.sent.length,2);
  assert.equal(r.added,30000);
  assert.equal(r.writes.length,1);
  assert.equal(r.alerts.length,1);
});

test("when Coach asks for information it just read, the recovery request retains the actual device evidence",async()=>{
  const r=await exerciseTimerReply([
    '```beyondrep-tools\n[{"tool":"read","name":"today"}]\n```',
    "What lift is your rest timer for?", "Your rest is for rows."],
    "Use my workout to tell me what this break is for.");
  assert.equal(r.sent.length,3);
  assert.ok(r.sent[2].messages.some(m=>m.content.includes('"restFor":"Row"')));
  assert.equal(r.writes.length,0);
});

test("a read follow-up preserves additional and intentionally repeated actions in the same response",async()=>{
  const r=await exerciseTimerReply([
    '```beyondrep-tools\n[{"tool":"read","name":"today"},{"tool":"timer","action":"extend","seconds":30}]\n```',
    '```beyondrep-tools\n[{"tool":"timer","action":"extend","seconds":30},{"tool":"timer","action":"extend","seconds":30},{"tool":"timer","action":"extend","seconds":10}]\n```'],
    "Check my timer, give me two thirty-second extensions and then add ten more seconds.");
  assert.equal(r.sent.length,2);
  assert.equal(r.added,70000);
  assert.equal(r.writes.length,3);
  assert.equal(r.alerts.length,3);
});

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
