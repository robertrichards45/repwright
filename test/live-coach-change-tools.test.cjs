// Coach-modification directive, Live Coach: the realtime model can only pass words to the app through two tools.
// The app validates, proposes and saves; the tool result says what to speak. Mocked provider, no network.
const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const {startCoachCall, CHANGE_TOOLS} = require("../live-coach");

const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";
const sessionFor = async body => {
  let session;
  await startCoachCall({name:"openai", key:"fixture"}, {sdp:offer, ...body}, async (url, req) => { session = JSON.parse(req.body.get("session")); return new Response(answer); });
  return session;
};

test("change tools are offered only when the app can handle them, and give the model no storage access", async () => {
  const plain = await sessionFor({});
  assert.equal(plain.tools, undefined);
  assert.doesNotMatch(plain.instructions, /beyondrep_change/);
  const withTools = await sessionFor({changes:true});
  assert.deepEqual(withTools.tools.map(t => t.name), ["beyondrep_change", "beyondrep_confirm"]);
  assert.equal(withTools.tool_choice, "auto");
  for (const tool of CHANGE_TOOLS) {
    assert.deepEqual(Object.keys(tool.parameters.properties).length, 1, "one string argument: words only");
    assert.equal(tool.parameters.additionalProperties, false);
  }
  assert.match(withTools.instructions, /Only say something is saved when the tool result says it saved/);
  assert.match(withTools.instructions, /except through the two BeyondRep tools/);
  assert.equal(withTools.model, plain.model, "no model change");
  assert.equal(withTools.max_output_tokens, plain.max_output_tokens);
  const withSet=await sessionFor({changes:true,setCapture:true});
  assert.deepEqual(withSet.tools.map(t=>t.name),["beyondrep_change","beyondrep_confirm","beyondrep_review_set","beyondrep_latest_set","beyondrep_review_feedback"]);
  assert.deepEqual(withSet.tools.find(tool=>tool.name==="beyondrep_latest_set").parameters.properties,{});
  assert.match(withSet.instructions,/instead of the opening workout context/);
  assert.match(withSet.instructions,/must tap Confirm set/);
  assert.equal(withSet.audio.output.voice,withTools.audio.output.voice);
});

test("the phone answers tool calls through the app and asks the model to speak the result", async () => {
  const listeners = new Map(), nodes = new Map(), timers = new Map(), sent = [], turns = [];
  let next = 0;
  let channelClosed = 0;
  const channel = {send(d) { sent.push(JSON.parse(d)); }, close() { channelClosed++; }};
  class Peer { createDataChannel() { return channel; } addTrack() {} async createOffer() { return {sdp:offer}; }
    async setLocalDescription(l) { this.localDescription = l; } async setRemoteDescription() { channel.onopen(); } close() {} }
  const track = {enabled:true, stop() {}}, stream = {getAudioTracks:() => [track], getTracks:() => [track]};
  const dialog = {isConnected:true, querySelector(sel) { if (!nodes.has(sel)) nodes.set(sel, {value:"marin", dataset:{}, pause() {}, async play() {}, setAttribute() {}}); return nodes.get(sel); }};
  let body, pendingPlan = null;
  const openedReviews = [];
  const changeTurn = async (words, options) => {
    turns.push([words, options.confirm]);
    if (words === "split all future cardio") {
      pendingPlan = {id:"plan-1",title:"Split upcoming cardio"};
      return {text:"Review the proposed splits before saving.", saved:false, pending:true};
    }
    return options.confirm ? {text:"Done. Your next sets are dumbbell bench press.", saved:true}
      : {text:"I’d swap bench press for dumbbell bench press for your 3 remaining sets. Want me to swap it?", pending:true};
  };
  // Open through the module's own API.
  const vmWindow = {RTCPeerConnection:Peer, addEventListener() {}, removeEventListener() {}};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"), "utf8"), {
    window:vmWindow, document:{body:{}, hidden:false, addEventListener:(e, h) => listeners.set(e, h), removeEventListener() {}},
    RTCPeerConnection:Peer, AbortController, setTimeout:(cb, ms) => { timers.set(++next, cb); return next; }, clearTimeout:id => timers.delete(id),
    MutationObserver:class { observe() {} disconnect() {} }, navigator:{mediaDevices:{getUserMedia:async () => stream}},
    fetch:async (url, req) => { body = JSON.parse(req.body); return new Response(answer); },
  });
  vmWindow.RWLiveCoach.open({sheet:() => dialog, passcode:"p", voice:"cedar", context:() => "", changeTurn,
    planReview:{get:() => pendingPlan, open:id => openedReviews.push(id)}});
  await nodes.get("#liveCoachStart").onclick();
  assert.equal(body.changes, true, "the phone tells the server it can handle change requests");
  assert.equal(sent.length, 0, "connecting still sends nothing billable");
  channel.onmessage({data:JSON.stringify({type:"response.function_call_arguments.done", name:"beyondrep_change", call_id:"c1",
    arguments:JSON.stringify({request:"someone is on the bench, swap it"})})});
  await new Promise(r => setImmediate(r));
  assert.deepEqual(turns[0], ["someone is on the bench, swap it", false]);
  assert.equal(sent[0].type, "conversation.item.create");
  assert.equal(sent[0].item.call_id, "c1");
  assert.deepEqual(JSON.parse(sent[0].item.output), {say:"I’d swap bench press for dumbbell bench press for your 3 remaining sets. Want me to swap it?", saved:false, awaitingAnswer:true});
  assert.equal(sent[1].type, "response.create");
  // A confirmation counts only with the athlete's own new answer (#1223): speech, then its transcript.
  for(const type of ["input_audio_buffer.speech_started","input_audio_buffer.speech_stopped","input_audio_buffer.committed"])
    channel.onmessage({data:JSON.stringify({type,item_id:"approval"})});
  channel.onmessage({data:JSON.stringify({type:"conversation.item.input_audio_transcription.completed",item_id:"approval",transcript:"yeah do it"})});
  const confirmation={data:JSON.stringify({type:"response.function_call_arguments.done", name:"beyondrep_confirm", call_id:"c2", arguments:JSON.stringify({heard:"yeah do it"})})};
  channel.onmessage(confirmation);
  channel.onmessage(confirmation);
  await new Promise(r => setImmediate(r));
  channel.onmessage(confirmation);
  await new Promise(r => setImmediate(r));
  assert.equal(turns.length,2,"a tool replay cannot repeat the confirm action");
  assert.equal(sent.filter(m=>m.type==="response.create").length,2,"a tool replay cannot request another model response");
  assert.deepEqual(turns[1], ["yeah do it", true]);
  assert.equal(JSON.parse(sent[2].item.output).saved, true);
  // Unknown tools and malformed arguments never reach the app.
  channel.onmessage({data:JSON.stringify({type:"response.function_call_arguments.done", name:"delete_everything", call_id:"c3", arguments:"{}"})});
  channel.onmessage({data:JSON.stringify({type:"response.function_call_arguments.done", name:"beyondrep_change", call_id:"c4", arguments:"not json"})});
  await new Promise(r => setImmediate(r));
  assert.equal(turns.length, 2);
  assert.equal(JSON.parse(sent[4].item.output).saved, false);
  assert.match(JSON.parse(sent[4].item.output).say, /couldn’t check that/);

  const panel = nodes.get("#liveCoachPlanReview");
  const planButton = nodes.get("#liveCoachOpenPlanReview");
  assert.equal(panel.hidden,true);
  channel.onmessage({data:JSON.stringify({type:"response.function_call_arguments.done",name:"beyondrep_change",
    call_id:"plan-review",arguments:JSON.stringify({request:"split all future cardio"})})});
  await new Promise(r=>setImmediate(r));
  assert.equal(panel.hidden,false,"a completed real-time tool updates the review panel");
  assert.equal(nodes.get("#liveCoachPlanReviewTitle").textContent,"Split upcoming cardio");
  assert.deepEqual(openedReviews,[],"staging does not leave the live call");
  planButton.onclick({isTrusted:false});
  pendingPlan={id:"plan-2",title:"A replacement review"};
  planButton.onclick({isTrusted:true});
  assert.deepEqual(openedReviews,[],"synthetic clicks and replaced cards never open a review");
  assert.equal(channelClosed,0);
  pendingPlan={id:"plan-1",title:"Split upcoming cardio"};
  planButton.onclick({isTrusted:true});
  assert.equal(channelClosed,1,"leave Live voice before opening the review");
  assert.deepEqual(openedReviews,["plan-1"]);
});

// Owner report 2026-12-18: the realtime session transcribes the athlete's words so the app can carry both sides
// of the conversation across a restarted call.
test("live sessions request input transcription", async () => {
  const s = await sessionFor({});
  assert.equal(typeof s.audio.input.transcription.model, "string");
  assert.ok(s.audio.input.transcription.model.length > 0);
});

test("voice gives activity-specific guidance before asking for details, with long workout context",async()=>{
  const rules=require("../public/coach-proactive").responseContract().domainRules;
  const live=await sessionFor({context:"x".repeat(21000),changes:true,unifiedTools:true});
  assert.doesNotMatch(live.instructions,/strength coach talking to one lifter/);
  for(const key of ["activity","effort","analysis","form","recovery","programming"]){
    assert.ok(rules[key] && live.instructions.includes(rules[key]),key);
    assert.ok(live.instructions.indexOf(rules[key])<live.instructions.indexOf("# Workout context"));
  }
  assert.match(rules.activity,/pace/);
  assert.match(rules.effort,/effort/);
});

test("Live Coach sends the complete bounded context including late safety and review information",async()=>{
  // A large context that fits the room left after the rules and tools goes whole (20,000 characters; the tool list grew
  // with #1284's abilities, and the data gets what is left of the 16,384-token limit).
  const context="x".repeat(20000)+"\nRestriction and pending review: do not apply until approved.";
  const session=await sessionFor({context,unifiedTools:true});
  assert(session.instructions.includes(context));
  // A very long history no longer refuses the call (owner bug: a long history couldn't start Live Coach). The app sends
  // safety, pending reviews and conversation state first, so fitting keeps the start and points Coach to beyondrep_read.
  const long="Restriction and pending review: do not apply until approved.\n"+Array.from({length:3000},(_,i)=>"session "+i+" "+"x".repeat(20)).join("\n");
  const fitted=await sessionFor({context:long,unifiedTools:true});
  assert(fitted.instructions.includes("Restriction and pending review: do not apply until approved."));
  assert.match(fitted.instructions,/Shortened to fit: use beyondrep_read/);
  const app=require("node:fs").readFileSync(require.resolve("../public/app.js"),"utf8");
  const voice=app.slice(app.indexOf("function coachVoiceSystem("),app.indexOf("\n}\n",app.indexOf("function coachVoiceSystem(")));
  const facts=voice.match(/const facts = \[([^\]]*)\]/)[1].split(",").map(x=>x.trim());
  assert.ok(facts.indexOf("state")<facts.indexOf("logged") && facts.indexOf("state")<facts.indexOf("context.slice(0"), facts.join(","));
});
