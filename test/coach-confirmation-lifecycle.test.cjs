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
    // Defined outside the slice below in the release (how many read rounds one answer may take).
    COACH_READ_ROUNDS:3,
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

test("a repair that asks for a read returns to the same evidence loop and cannot save a blank response",async()=>{
  const r=await exerciseTimerReply(["Which exercise is it?",
    '```beyondrep-tools\n[{"tool":"read","name":"today"}]\n```',
    "The break is for rows."],"Use the information in my session to explain what is next.");
  assert.equal(r.sent.length,3);
  assert.ok(r.sent[2].messages.at(-1).content.includes('"restFor":"Row"'));
  assert.equal(r.writes.length,0);
});

test("an incomplete action in a read response must cancel earlier staged actions before any write",async()=>{
  for(const tail of ['[{"type":"function_call","name":"beyondrep_read","arguments":"bad"}]','[{"tool":"timer",']){
    const r=await exerciseTimerReply([
      '```beyondrep-tools\n[{"tool":"read","name":"today"},{"tool":"timer","action":"extend","seconds":30}]\n```',
      "Saved.\n```beyondrep-tools\n"+tail+"\n```"]);
    assert.equal(r.writes.length,0);
    assert.equal(r.added,0);
    assert.equal(r.alerts.length,0);
    assert.equal(r.sent.length,2);
  }
});

test("a short request for balance gets a first adjustment without a questionnaire loop or silent change",async()=>{
  const r=await exerciseTimerReply(["How many days? What equipment do you have? How many sets?",
    "Replace the second press with three sets of rows to cover your back."],"Balance my week");
  assert.equal(r.sent.length,2);
  assert.ok(r.sent[1].messages.at(-1).content.includes("RECOVERY REQUEST"));
  assert.equal(r.writes.length,0);
});
