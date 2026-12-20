const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require("node:path").join(__dirname,"../public/app.js"),"utf8");
const relay = source.slice(source.indexOf("let watchCoachBusy = false;"),source.indexOf('// Lock Screen and Dynamic Island card'));
const id = "01234567-89ab-4cde-8f01-23456789abcd";
function harness(overrides = {}) {
  const replies = [], calls = [], listener = {};
  const ctx = {window:{RW_NATIVE:{watchCoach:true},addEventListener:(name,fn)=>listener[name]=fn},document:{hidden:false},
    appLoaded:true,S:{settings:{}},ACTIVE:{id:"workout"},coachBusy:false,coachChangeBusy:false,coachChangeQuestion:null,
    coachToolQueue:null,nativeGuidedCaptureId:null,pendingCoachChange:()=>null,$:()=>null,coachChatKey:()=>"chat:owner",
    watchSummary:()=>({live:{key:"exercise:set"}}),native:m=>replies.push(m),
    RWGuided:{parse:()=>({type:"unknown"})},RWCoachActions:{normalize:s=>s},coachApprovalDirection:()=>null,
    coachGuidedLocalAnswer:async()=>null,coachLocalSchedule:async()=>null,
    coachVoiceChange:async (words,opts)=>{calls.push(words);assert.equal(opts.localOnly,true);assert.equal(opts.watchGuard(),true);return {text:"Review ready",pending:true}},
    coachIsQuestion:()=>true,aiReady:()=>false,hasAiConsent:()=>false, SERVER:{provider:"openai"},
    AbortController,setTimeout,clearTimeout, ...overrides};
  vm.createContext(ctx);vm.runInContext(relay,ctx);
  return {ctx,replies,calls,run:(patch={})=>ctx.handleWatchCoachRequest({id,text:"replace squats",workoutId:"workout",key:"exercise:set",at:Date.now(),...patch})};
}
test("request is routed to shared Coach and review remains on phone",async()=>{
  const h=harness();await h.run();assert.equal(h.calls.length,1);assert.match(h.replies[0].text,/Review and confirm on your iPhone/);assert.equal(h.replies[0].ok,false);
});
test("duplicate request cannot be executed twice",async()=>{
  const h=harness();await h.run();await h.run();assert.equal(h.calls.length,1);assert.equal(h.replies.length,1);
});
test("stale workout, changed set or old timestamp cannot write",async()=>{
  for (const patch of [{workoutId:"old"},{key:"old:set"},{at:Date.now()-20000}]) {
    const h=harness();await h.run(patch);assert.equal(h.calls.length,0);assert.equal(h.replies[0].ok,false);
  }
});
test("background, mute, pending review, locked account or busy Coach cannot write",async()=>{
  for(const patch of [{document:{hidden:true}},{S:{settings:{coachMicMuted:true}}},{pendingCoachChange:()=>({id:"review"})},{coachChatKey:()=>"chat:locked"},{coachBusy:true}]){
    const h=harness(patch);await h.run();assert.equal(h.calls.length,0);assert.equal(h.replies[0].ok,false);
  }
});
test("spoken approval never confirms a phone review",async()=>{
  const h=harness({RWGuided:{parse:()=>({type:"confirm"})}});await h.run({text:"yes"});assert.equal(h.calls.length,0);assert.equal(h.replies[0].ok,false);
});
test("read-only local answer requires no provider and does not edit",async()=>{
  const h=harness({coachGuidedLocalAnswer:async()=>"3 sets remain."});await h.run({text:"how many sets left?"});assert.equal(h.calls.length,0);assert.equal(h.replies[0].text,"3 sets remain.");assert.equal(h.replies[0].ok,true);
});
test("context changes while awaiting local read are rejected",async()=>{
  const h=harness();h.ctx.coachGuidedLocalAnswer=async()=>{h.ctx.ACTIVE={id:"new"};return null};await h.run();assert.equal(h.calls.length,0);assert.equal(h.replies[0].ok,false);
});
test("no provider consent means no AI question request",async()=>{
  let count=0;const h=harness({coachVoiceChange:async()=>null,aiReady:()=>true,aiCall:async()=>{count++}});await h.run({text:"why do I need rest?"});assert.equal(count,0);assert.equal(h.replies[0].ok,false);
});
test("consented AI question returns text only; tool payload is rejected",async()=>{
  for(const response of ["Rest lets you recover.","beyondrep-tools malicious"]) {
    const h=harness({coachVoiceChange:async()=>null,aiReady:()=>true,hasAiConsent:()=>true,coachSystem:()=>"",aiCall:async(_b,_w,o)=>{assert.equal(o.interactive,false);return {text:response}}});
    await h.run({text:"why rest?"});assert.equal(h.replies[0].ok,!response.includes("tools"));
  }
});
test("native relay is explicit, live only, and retains existing watch controls",()=>{
  const read=p=>fs.readFileSync(require("node:path").join(__dirname,"..",p),"utf8");
  const watch=read("mobile/targets/watch/BeyondRepWatchApp.swift"), phone=read("mobile/modules/beyondrep-watch/ios/BeyondRepWatchModule.swift"), bridge=read("mobile/App.tsx");
  assert.match(watch,/Label\("Talk to Coach", systemImage: "mic.fill"\)/);
  assert.match(watch,/TextField\("Ask Coach…"/);
  const send=watch.slice(watch.indexOf("func sendCoach("),watch.indexOf("// Live heart rate"));
  assert.match(send,/sendMessage/);assert.doesNotMatch(send,/transferUserInfo/);
  assert.match(phone,/onWatchCoachRequest/);assert.match(phone,/completeCoachRequest/);
  assert.match(phone,/"workoutEnded", "skipRest", "skipExercise", "finishWorkout"/);
  assert.match(bridge,/case 'watchCoachReply'/);assert.match(bridge,/watchCoach: /);
});