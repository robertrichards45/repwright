const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const RWGuided = require("../public/guided-coach");
const {guidedSpeech} = require("../coach-voice");

test("literal check-ins recognize a finished set without treating gym chatter as a log", () => {
  assert.deepEqual(RWGuided.parse("OK Coach, I finished my set. I did six"), {
    type:"set", reps:6, load:null, unit:null, bodyweight:false,
  });
  assert.equal(RWGuided.parse("I did six at 135 pounds").load, 135);
  assert.equal(RWGuided.parse("Did you finish six sets?").type, "question");
  assert.equal(RWGuided.parse("What’s next?").type, "next");
  assert.equal(RWGuided.parse("confirm weight").type, "confirm");
  assert.equal(RWGuided.parse("I did ten minutes").minutes, 10);
});

test("workout coach honors the saved voice ahead of the legacy Live Coach choice", () => {
  assert.equal(RWGuided.preferredVoice({voiceEngine:"cedar",liveCoachVoice:"coral"}), "cedar");
  assert.equal(RWGuided.preferredVoice({liveCoachVoice:"coral"}), "coral");
  assert.equal(RWGuided.preferredVoice({voiceEngine:"device",liveCoachVoice:"coral"}), "marin");
});

test("weight coaching limits increments and holds increases when clear reps slow", () => {
  const set = {w:"225", u:"lb", r:"6", rpe:"7"};
  const reps = [0.5, 0.55, 0.89, 0.95].map(ascent => ({ascent}));
  const camera = RWGuided.cameraEvidence({reps, trackedPct:90});
  assert.equal(camera.slowing, true);
  assert.equal(RWGuided.cameraEvidence({reps, trackedPct:65}), null);
  assert.equal(RWGuided.loadProposal(set,true,camera), null);
  assert.deepEqual(RWGuided.loadProposal(set,false,camera), {weight:215, unit:"lb", step:10});
  assert.deepEqual(RWGuided.loadProposal({...set,w:"100"},true,null), {weight:105,unit:"lb",step:5});
  assert.equal(RWGuided.loadProposal({...set,w:"10"},true,null), null);
});

test("guided check-in requires confirmation, uses the active set, and saves an accepted load for the next workout", async () => {
  const S = {settings:{units:"lb"},voiceStyle:"intense",voiceEngine:"cedar"};
  const z = {id:"set-1", t:"n", w:"100", r:"", u:"lb"};
  const next = {id:"set-2", t:"n", w:"100", r:"", u:"lb"};
  const e = {uid:"exercise-1", exId:"bench", name:"Bench press", kind:"strength", target:{reps:"6–8"}, sets:[z,next]};
  const ACTIVE = {id:"workout",programId:"p",exercises:[e]};
  const state = {S, ACTIVE, SERVER:{online:false}, restEnd:0};
  const ui = new Map();
  const nodes = {querySelector(selector) {
    if (!ui.has(selector)) ui.set(selector, {checked:false});
    return ui.get(selector);
  }};
  const window = {addEventListener() {}};
  const document = {hidden:false, addEventListener() {}, querySelector:() => null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"), "utf8"), {window,document,RWGuided});
  const guide = window.RWGuidedSession.install({
    state:() => state,
    currentSet:() => z.done ? {e, ei:0, si:1} : {e, ei:0, si:0},
    setNumber:(_,i) => i+1,
    previousLoad:() => 100,
    completeSet:async (_,si,options) => {
      assert.equal(options.usePlaceholders, false);
      const set = e.sets[si];
      set.done = true; set.at = Date.now(); set.rpe = "7";
    },
    saveState:async () => {}, render() {}, sheet:() => nodes, closeSheet() {}, toast() {}, esc:x=>x, native() {},
  });
  guide.open();
  ui.get("#guideStart").onclick();
  assert.equal(S.voiceStyle, "intense");
  assert.equal(S.voiceEngine, "cedar");
  guide.reviewCamera(e, z, {trackedPct:90,reps:[.5,.55,.89,.95].map(ascent => ({ascent}))});
  assert.match(guide.controls(), /slowed down/);
  await guide.submit("too hard");
  await guide.submit("confirm weight");
  assert.equal(S.guidedLoads, undefined);
  await guide.submit("I did six");
  assert.equal(z.done, undefined);
  await guide.submit("confirm set");
  assert.equal(z.done, true);
  assert.equal(z.r, "6");
  assert.match(guide.controls(), /About right/);
  await guide.submit("too hard");
  assert.equal(S.guidedLoads, undefined);
  await guide.submit("confirm weight");
  assert.equal(S.guidedLoads.p.bench.weight, 95);
  const later = {programId:"p", exercises:[{exId:"bench",kind:"strength",sets:[{t:"n",w:""},{t:"w",w:""}]}]};
  guide.applySaved(later,S.guidedLoads,"lb");
  assert.equal(later.exercises[0].sets[0].w,"95");
  assert.equal(later.exercises[0].sets[1].w,"");
  assert.equal(next.w,"100");
  guide.forgetLoad(e);
  assert.equal(S.guidedLoads.p.bench, undefined);
});

test("guided speech generates the actual cue with the selected coaching tone", async () => {
  const provider = {key:"fixture"};
  const result = await guidedSpeech(provider,"intense","cedar","Rest is over. Bench press, set two.", async (url, req) => {
    assert.equal(url, "https://api.openai.com/v1/audio/speech");
    const body = JSON.parse(req.body);
    assert.equal(body.input,"Rest is over. Bench press, set two.");
    assert.equal(body.voice,"cedar");
    assert.match(body.instructions,/project hard and loud/i);
    return new Response("mock audio");
  });
  assert.equal(result.toString(),"mock audio");
  assert.equal(await guidedSpeech(provider,"calm","unknown","Test",() => assert.fail("Unexpected request")),null);
});
