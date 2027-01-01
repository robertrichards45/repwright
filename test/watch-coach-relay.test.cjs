const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require("node:path").join(__dirname,"../public/app.js"),"utf8");
const relay = source.slice(source.indexOf("let watchCoachBusy = false;"),source.indexOf('// Lock Screen and Dynamic Island card'));
const id = "01234567-89ab-4cde-8f01-23456789abcd";
function harness(overrides = {}) {
  const replies = [], acks = [], calls = [], listener = {};
  const ctx = {window:{RW_NATIVE:{watchCoach:true},addEventListener:(name,fn)=>listener[name]=fn},document:{hidden:false},
    appLoaded:true,S:{settings:{}},ACTIVE:{id:"workout"},coachBusy:false,coachChangeBusy:false,coachChangeQuestion:null,
    coachToolQueue:null,nativeGuidedCaptureId:null,pendingCoachChange:()=>null,$:()=>null,coachChatKey:()=>"chat:owner",CHAT:[],chatAppend:(...m)=>{ctx.CHAT.push(...m);return Promise.resolve();},route:()=>"today",
    watchSummary:()=>({live:{key:"exercise:set"}}),native:m=>(m.type==="watchCoachAck"?acks:replies).push(m),
    RWGuided:{parse:()=>({type:"unknown"})},RWCoachActions:{normalize:s=>s},coachApprovalDirection:()=>null,
    coachGuidedLocalAnswer:async()=>null,coachLocalSchedule:async()=>null,
    pastNamedSetCorrection:()=>null,coachUndoLastSetWords:w=>w==="take back my last set",coachUndoWords:w=>w==="put it back how it was",
    coachVoiceChange:async (words,opts)=>{calls.push(words);assert.equal(opts.localOnly,true);assert.equal(opts.watchGuard(),true);return {text:"Review ready",pending:true}},
    coachIsQuestion:()=>true,aiReady:()=>false,hasAiConsent:()=>false, SERVER:{provider:"openai"},
    AbortController,setTimeout:(fn,ms)=>{const t=setTimeout(fn,ms);if(ms===60000)t.unref();return t;},clearTimeout, ...overrides};
  vm.createContext(ctx);vm.runInContext(relay,ctx);
  return {ctx,replies,acks,calls,run:(patch={})=>ctx.handleWatchCoachRequest({id,text:"replace squats",workoutId:"workout",key:"exercise:set",at:Date.now(),...patch})};
}
test("request is routed to shared Coach; a prepared change can be confirmed on the Watch or the phone",async()=>{
  const h=harness();await h.run();assert.equal(h.calls.length,1);assert.match(h.replies[0].text,/confirm on your iPhone/);assert.equal(h.replies[0].ok,false);
  assert.equal(h.acks.length,1,"the page acknowledges at once, before the shell times out");
});
test("the reply names the change waiting for a yes, so the Watch can show Confirm and Cancel",async()=>{
  let waiting=null;
  const h=harness({pendingCoachChange:()=>waiting,coachVoiceChange:async()=>{waiting={id:"chg-1",title:"Add Saturday workout"};return {text:"Ready to add Saturday",pending:true,reviewId:"chg-1"}}});
  await h.run();
  assert.equal(h.replies[0].confirmId,"chg-1");assert.equal(h.replies[0].confirmTitle,"Add Saturday workout");
});
test("Phone-created reviews cannot be confirmed on the Watch; wrist-origin offers are single-use and scoped",async()=>{
  const fresh="98765432-fedc-4bab-a890-0123456789ab";
  for(const mode of ["apply","cancel","unrelated","locked","stale","changed","sheet","background","replaced"]){
    let change=null,hits=0, scope="chat:owner";
    const h=harness({coachChatKey:()=>scope,pendingCoachChange:()=>change?.status==="pending"?change:null,
      coachVoiceChange:async()=>{change={id:"review-1",status:"pending"};return {text:"Review ready",pending:true,reviewId:change.id}},
      confirmCoachChangeOnce:async()=>{hits++;change.status="saved";return {ok:true}},
      cancelCoachChangeOnce:async()=>{hits++;change.status="cancelled"},route:()=>"today",render:()=>{}});
    if(mode==="unrelated")change={id:"review-1",status:"pending"}; else await h.run();
    if(mode==="locked")scope="chat:locked";
    if(mode==="changed")h.ctx.ACTIVE={id:"different"};
    if(mode==="sheet")h.ctx.$=()=>({});
    if(mode==="background")h.ctx.document.hidden=true;
    if(mode==="replaced")change={...change};
    const details={id:fresh,text:"Confirm",changeId:"review-1",answer:mode==="cancel"?"cancel":"confirm",...(mode==="stale"?{at:0}:{})};
    await h.run(details);
    assert.equal(hits,["apply","cancel"].includes(mode)?1:0,mode);
    if(mode==="apply"){
      assert.equal(h.replies.at(-1).text,"Saved.");
      await h.run({...details,id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"});
      assert.equal(hits,1);
    }
  }
});
test("With the iPhone in the background, Watch questions still work but change requests cannot write",async()=>{
  const h=harness({document:{hidden:true},coachIsQuestion:w=>w.endsWith("?"),coachGuidedLocalAnswer:async()=> "Three sets."});
  await h.run();assert.equal(h.calls.length,0);assert.equal(h.replies[0].ok,false);
  await h.run({id:"dddddddd-dddd-4ddd-8ddd-dddddddddddd",text:"How many sets?"});
  assert.equal(h.replies.at(-1).text,"Three sets.");assert.equal(h.calls.length,0);
});
test("unreviewed undo commands from Watch cannot reach the phone mutation dispatcher",async()=>{
  for(const words of ["undo the last set","undo that","take back my last set","put it back how it was"]){
    const h=harness();await h.run({text:words});
    assert.equal(h.calls.length,0);
    assert.match(h.replies[0].text,/iPhone/);
    assert.equal(h.replies[0].ok,false);
  }
});
test("past-set corrections from Watch are blocked before reaching mutation dispatcher",async()=>{
  const h=harness({pastNamedSetCorrection:w=>/change set \d+/i.test(w)});
  await h.run({text:"change set 1 to 200"});
  assert.equal(h.calls.length,0);
  assert.equal(h.replies[0].ok,false);
  assert.match(h.replies[0].text,/iPhone/);
});
test("read-only AI questions on Watch answer cleanly without mutating workout state",async()=>{
  const h=harness({
    coachVoiceChange:async()=>null,
    coachIsQuestion:()=>true,
    aiReady:()=>true,
    hasAiConsent:()=>true,
    coachSystem:()=>"",
    aiCall:async()=>({text:"Keep your chest up and drive through mid-foot."}),
  });
  await h.run({text:"why do my knees cave on squats?"});
  assert.equal(h.calls.length,0);
  assert.equal(h.replies[0].ok,true);
  assert.match(h.replies[0].text,/chest up/);
});
test("duplicate request cannot be executed twice",async()=>{
  const h=harness();await h.run();await h.run();assert.equal(h.calls.length,1);assert.equal(h.replies.length,1);
});
test("stale workout, changed set or old timestamp cannot write",async()=>{
  for (const patch of [{workoutId:"old"},{key:"old:set"},{at:Date.now()-20000}]) {
    const h=harness();await h.run(patch);assert.equal(h.calls.length,0);assert.equal(h.replies[0].ok,false);
  }
});
test("Watch relay expires at exactly 20 seconds, including clock skew",async()=>{
  const now=1800000000000;
  for(const delta of [-20001,-20000,-19999,19999,20000,20001]){
    const h=harness({Date:class extends Date{static now(){return now;}}});
    await h.run({at:now+delta});
    assert.equal(h.calls.length,Math.abs(delta)<20000?1:0,String(delta));
  }
});
test("mute, pending review, locked account or busy Coach cannot write",async()=>{
  for(const patch of [{S:{settings:{coachMicMuted:true}}},{pendingCoachChange:()=>({id:"review"})},{coachChatKey:()=>"chat:locked"},{coachBusy:true}]){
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
  // The watch talks to Coach directly now (owner request 2026-12-21: one tap, then talk); the iPhone relay below stays
  // for watches still on an older build.
  const voice=read("mobile/targets/watch/VoiceCoach.swift");
  assert.match(voice,/URL\(string: origin \+ "\/api\/watch-coach"\)/);
  assert.match(voice,/TextFieldLink\(prompt: Text\("Type to Coach"\)\)/, "typing stays available in a quiet room");
  assert.doesNotMatch(watch,/inputFocused = true/, "focusing a TextField from code does nothing on watchOS");
  assert.match(phone,/"changeId": changeId/);
  assert.match(bridge,/case 'watchCoachAck'/);
  assert.doesNotMatch(bridge,/answerWatchCoachDirect|watchCoachCtx|watchCoachContext/);
  assert.doesNotMatch(read("mobile/watch-native.ts"),/answerWatchCoachDirect|\/api\/ai/);
  assert.doesNotMatch(source,/watchCoachContext|pushWatchCoachContext/);
  assert.match(bridge,/watchCoachUnavailable\(request.id\)/);
  assert.doesNotMatch(bridge,/ready\.current && ref\.current && AppState\.currentState === 'active'\) emitGuided\('rw-watch-coach-request'/, "the iPhone doesn't have to be open in front");
  // A spoken request is live only: never queued for later.
  const send=voice.slice(voice.indexOf("  private func send(_ fields"),voice.indexOf("  private static func message("));
  // Streamed since 2026-12-23: a live data task on a default (not background) session, answered while the person waits.
  assert.match(send,/stream\.start\(req\)/);assert.doesNotMatch(send,/transferUserInfo/);
  assert.match(voice,/URLSession\(configuration: \.default, delegate: self/);assert.doesNotMatch(voice,/URLSessionConfiguration\.background/);
  assert.match(phone,/onWatchCoachRequest/);assert.match(phone,/completeCoachRequest/);
  assert.match(phone,/"workoutEnded", "skipRest", "skipExercise", "finishWorkout"/);
  assert.match(bridge,/case 'watchCoachReply'/);assert.match(bridge,/watchCoach: /);
});
test("spoken response uses selected AI voice and exact confirmed text, once only",async()=>{
  const calls=[];
  const h=harness({coachGuidedLocalAnswer:async()=>"Three sets remain.", aiReady:()=>true,hasAiConsent:()=>true,
    S:{settings:{coachIntensity:"high",coachAdultLanguage:false},voiceStyle:"drill"}, legacyCoachVoice:()=>"ash",
    RWGuided:{parse:()=>({type:"unknown"}),voices:["ash"]},
    btoa:s=>Buffer.from(s,"binary").toString("base64"),
    requestVoiceStudioSample:async(options,signal)=>{calls.push(options);assert.equal(signal.aborted,false);return {size:4,arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer}}});
  h.ctx.window.RW_NATIVE.watchCoachVoice=true;
  await h.run({text:"how many sets remain?"});
  const answer=h.replies.find(m=>m.type==="watchCoachReply");
  assert.equal(answer.speakable,true);
  await h.ctx.handleWatchCoachVoice({id});
  assert.equal(calls.length,1);
  assert.equal(calls[0].text,answer.text);
  assert.equal(calls[0].style,"drill");assert.equal(calls[0].voice,"ash");assert.equal(calls[0].intensity,"high");
  assert.equal(h.replies.at(-1).audio,"AQIDBA==");
  await h.ctx.handleWatchCoachVoice({id});assert.equal(calls.length,1);assert.ok(h.replies.at(-1).error);
});
test("stale, unconsented and invalid audio never trigger system speech or repeat the workout write",async()=>{
  for(const mode of ["scope","consent","oversize","invalid-id"]){
    let calls=0,scope="chat:owner";
    const h=harness({coachGuidedLocalAnswer:async()=>"A confirmed answer.",coachChatKey:()=>scope,aiReady:()=>true,
      hasAiConsent:()=>mode!=="consent",legacyCoachVoice:()=>"ash",RWGuided:{parse:()=>({type:"unknown"}),voices:["ash"]},
      requestVoiceStudioSample:async()=>{calls++;return {size:2097153}},btoa:()=>{throw Error("must not encode")}});
    h.ctx.window.RW_NATIVE.watchCoachVoice=true;await h.run();
    if(mode==="scope")scope="chat:other";
    await h.ctx.handleWatchCoachVoice({id:mode==="invalid-id"?"bad":id});
    assert.equal(calls,mode==="oversize"?1:0);assert.equal(h.calls.length,0);
    const text=h.replies.find(m=>m.type==="watchCoachReply");assert.equal(text.text,"A confirmed answer.");
    assert.ok(!h.replies.some(m=>m.audio));
  }
});
test("native voice chunks stay bounded, playback uses AI bytes, and stop clears memory",()=>{
  const read=p=>fs.readFileSync(require("node:path").join(__dirname,"..",p),"utf8");
  const watch=read("mobile/targets/watch/BeyondRepWatchApp.swift"),phone=read("mobile/modules/beyondrep-watch/ios/BeyondRepWatchModule.swift");
  // The watch plays the chosen Coach voice itself (bounded), never a system voice.
  const voice=read("mobile/targets/watch/VoiceCoach.swift");
  assert.match(voice,/AVAudioPlayer\(data: data\)/);assert.match(voice,/data\.count <= 2_097_152/);
  assert.match(voice,/"\/api\/guided-voice"/);assert.doesNotMatch(voice,/AVSpeechSynthesizer/);
  assert.match(phone,/offset \+ 49152/);
  assert.match(phone,/bytes.count <= 2097152/);assert.match(phone,/voiceClip = nil/);
  assert.doesNotMatch(watch,/AVSpeechSynthesizer/);
});
test("Watch Coach uses the same conversation as the iPhone chat and saves the exchange to it", async () => {
  let sent = null;
  const earlier = [{role:"user",content:"I want to train Saturdays now"},{role:"assistant",content:"Got it, Saturdays it is."}];
  const h = harness({
    coachVoiceChange:async()=>null, aiReady:()=>true, hasAiConsent:()=>true, coachSystem:()=>"",
    CHAT:[...earlier],
    aiCall:async req=>{sent=req.messages;return {text:"Yes, your Saturday workout is Lower A."};},
  });
  h.ctx.window.RWMemory = {outboundChat:m=>m};
  await h.run({text:"what's on Saturday?"});
  assert.equal(h.replies[0].ok, true);
  assert.equal(JSON.stringify(sent.slice(0, 2)), JSON.stringify(earlier), "earlier chat turns go with the watch request");
  assert.equal(JSON.stringify(sent.at(-1)), JSON.stringify({role:"user", content:"what's on Saturday?"}));
  const saved = h.ctx.CHAT.slice(-2);
  assert.equal(JSON.stringify(saved.map(m => [m.role, m.content, m.via])), JSON.stringify([["user","what's on Saturday?","watch"],["assistant","Yes, your Saturday workout is Lower A.","watch"]]));
});
test("a watch exchange is not saved into a different or locked chat", async () => {
  for (const key of ["chat:locked"]) {
    const h = harness({coachVoiceChange:async()=>null, aiReady:()=>true, hasAiConsent:()=>true, coachSystem:()=>"",
      aiCall:async()=>({text:"Answer."})});
    h.ctx.coachChatKey = () => key;
    await h.run({text:"how long should I rest?"});
    assert.equal(h.ctx.CHAT.length, 0);
  }
});
test("the watch sends requests the AI marks for the iPhone to its Coach and keeps set logging on its own path", () => {
  const swift = fs.readFileSync(require("node:path").join(__dirname,"../mobile/targets/watch/VoiceCoach.swift"),"utf8");
  // Only what the AI marks phone:true goes to the iPhone (questions are answered on the watch, owner report 2026-12-23).
  assert.match(swift, /\(action\["type"\] as\? String \?\? "none"\) == "none", json\["phone"\] as\? Bool == true, json\["safety"\] as\? Bool != true,\s+json\["checked"\] == nil, !heard\.isEmpty, phoneReachable/);
  assert.match(swift, /"action": "coachRequest"/);
  assert.match(swift, /message\["changeId"\] = change\.id; message\["answer"\] = answer/);
  // Workout controls (log set and the rest) still go through the watch's own checks, before any iPhone routing.
  assert.ok(swift.indexOf("askPhone(heard, fallback:") < swift.indexOf("let result = PhoneLink.shared.performVoice(action)"));
  assert.match(swift, /Button \{ voice\.answerChange\(true\) \}/);
});
test("a change the full Coach prepares from a watch request can be confirmed on the watch", async () => {
  let waiting = null;
  const h = harness({
    coachVoiceChange:async()=>null, coachIsQuestion:()=>false, aiReady:()=>true, hasAiConsent:()=>true, coachSystem:()=>"",
    aiCall:async()=>({text:"tools"}),
    coachExtractTools:()=>({text:"", calls:[{tool:"plan_edit"}]}),
    pendingCoachChange:()=>waiting,
    coachExecuteUnifiedTool:async()=>{ waiting = {id:"chg-9", title:"Swap squats for leg press", status:"pending"}; return {text:"Ready to swap squats for leg press.", pending:true}; },
    confirmCoachChangeOnce:async()=>{ waiting.status = "saved"; const w = waiting; waiting = null; w.status = "saved"; return {ok:true}; },
  });
  await h.run({text:"swap squats for leg press"});
  const first = h.replies.at(-1);
  assert.equal(first.confirmId, "chg-9");
  assert.match(first.text, /Confirm it here or on your iPhone/);
  const saved = waiting;
  await h.run({id:"11111111-2222-4333-8444-555555555555", text:"Confirm", changeId:"chg-9", answer:"confirm"});
  assert.equal(saved.status, "saved");
  assert.equal(h.replies.at(-1).ok, true);
});

function watchActions(overrides={}) {
  return harness({coachVoiceChange:async()=>null,coachIsQuestion:()=>false,aiReady:()=>true,hasAiConsent:()=>true,
    coachSystem:()=>"",diagRecord:()=>{},aiCall:async()=>({text:"tools"}),
    coachExtractTools:()=>({text:"Everything saved.",calls:[{tool:"timer"}]}),...overrides});
}

test("a failed or missing Watch receipt cannot become a success or reuse the model's claim",async()=>{
  for (const receipt of [undefined,{ok:false,saved:false,text:"Timer unavailable."},{ok:true,question:true,text:"Which timer?"}]) {
    const h=watchActions({coachExecuteUnifiedTool:async()=>receipt});
    await h.run();
    assert.equal(h.replies.length,1);
    assert.equal(h.replies[0].ok,false);
    assert.doesNotMatch(h.replies[0].text,/Everything saved/);
    assert.doesNotMatch(JSON.stringify(h.ctx.CHAT),/Everything saved/);
  }
});

test("Watch stops on an unverified step and identifies any unattempted actions",async()=>{
  for(const failAt of [1,2,4]){
    const ids=[];
    const h=watchActions({coachExtractTools:()=>({text:"Done.",calls:[1,2,3,4].map(id=>({tool:"timer",id}))}),
      coachExecuteUnifiedTool:async(_,call)=>{
        ids.push(call.id);
        return call.id===failAt ? {ok:false,text:"Could not verify."} : {ok:true,saved:true,text:"Verified "+call.id};
      }});
    await h.run();
    assert.deepEqual(ids,[1,2,3].slice(0,failAt));
    assert.equal(h.replies[0].ok,false);
    assert.match(h.replies[0].text,/not attempted/i);
    assert.match(h.ctx.CHAT.at(-1).content,/not attempted/i);
  }
});

test("Watch discards a stale read before another model request or answer reaches a different account",async()=>{
  for (const phase of ["read","reply","action","saving"]) {
    let account="chat:owner",requests=0;
    const h=watchActions({coachChatKey:()=>account,aiCall:async()=>{
      if (++requests===2 && phase==="reply") account="chat:other";
      return {text:requests===1?"lookup":"Sensitive reply"};
    },coachExtractTools:text=>text==="lookup"?{text:"",calls:[{tool:"read"}]}:
      {text,calls:phase==="action"?[{tool:"timer"}]:[]},
      coachReadTools:async()=>{if(phase==="read")account="chat:other";return "Original data";},
      coachExecuteUnifiedTool:async()=>{account="chat:other";return {ok:true,text:"Sensitive receipt"};},
      chatAppend:async()=>{if(phase==="saving")account="chat:other";}});
    await h.run();
    assert.equal(requests,phase==="read"?1:2,phase);
    assert.equal(h.replies[0].ok,false,phase);
    assert.doesNotMatch(h.replies[0].text,/Sensitive/,phase);
  }
});

test("a Watch read and edit must produce an action after reading, then execute exactly once",async()=>{
  for(const keep of [true,false]) {
    let count=0,calls=0;
    const action={tool:"timer",action:"extend",seconds:30};
    const h=watchActions({
      aiCall:async()=>({text:++count===1?"read":"after"}),
      coachExtractTools:text=>({text:"Saved it.",calls:text==="read"?[{tool:"read"},action]:keep?[action]:[]}),
      coachReadTools:async()=>"Resting now",
      coachExecuteUnifiedTool:async()=>{calls++;return {ok:true,saved:true,text:"Added 30 seconds."};}
    });
    await h.run();
    assert.equal(calls,keep?1:0);
    assert.equal(h.replies[0].ok,keep);
    assert.doesNotMatch(h.replies[0].text,/Saved it/);
    assert.match(h.replies[0].text,keep?/Added 30 seconds/:/Nothing was applied/);
  }
});
