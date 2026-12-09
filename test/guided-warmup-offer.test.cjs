// BR3-28.01: Guided Coach starts at the right phase.
const test = require("node:test");
const assert = require("node:assert");
const P = require("../public/workout-phases.js");
const G = require("../public/guided-coach.js");
const workout = (extra = {}) => ({exercises:[{kind:"strength", sets:[{t:"n", done:false}, {t:"n", done:false}]}], ...extra});
const next = w => ({e:w.exercises[0], si:0});

test("no plan warm-up: optional general warm-up first, never claims work was done", () => {
  const w = workout(), cue = P.nextGuidedCue(w, next(w));
  assert.strictEqual(cue.phase, "warmup"); assert.strictEqual(cue.general, true);
  assert.match(cue.message, /optional warm-up/); assert.match(cue.message, /skip warm-up/);
  assert.strictEqual(P.records(w).warmup, undefined);
});
test("offer off, a recorded skip, started work, intervals and runs: no general offer", () => {
  const w = workout();
  assert.strictEqual(P.nextGuidedCue(w, next(w), Date.now(), {offerGeneral:false}), null);
  const skipped = workout({prePost:{version:1, warmup:{status:"skipped", category:"general", at:1}}});
  assert.strictEqual(P.nextGuidedCue(skipped, next(skipped)), null);
  const started = workout(); started.exercises[0].sets[0] = {t:"n", done:true, w:"135", r:"8"};
  assert.strictEqual(P.nextGuidedCue(started, next(started))?.phase, undefined);
  assert.strictEqual(P.nextGuidedCue(workout({interval:{}}), next(workout())), null);
  assert.strictEqual(P.nextGuidedCue(workout({outdoorRun:{}}), next(workout())), null);
});
test("planned warm-up keeps its own cue and note", () => {
  const w = workout({warmupNote:"5 min bike"}), cue = P.nextGuidedCue(w, next(w));
  assert.match(cue.message, /planned warm-up/); assert.strictEqual(cue.showNote, true); assert.ok(!cue.general);
});
test("after the final set, guided cool-down is optional and a saved target still takes precedence", () => {
  const w = workout(); w.exercises[0].sets.forEach(z => { z.done = true; z.w = "135"; z.r = "8"; });
  const cue = P.nextGuidedCue(w, null);
  assert.strictEqual(cue.phase, "cooldown");
  assert.strictEqual(cue.general, true);
  assert.match(cue.message, /finish your workout/);
  assert.strictEqual(P.records(w).cooldown, undefined);
  w.phaseTargets={version:1,cooldown:4};
  assert.match(P.nextGuidedCue(w,null).message,/planned cool-down.*4 minutes/);
});
test("'I already warmed up' asks for minutes; it never records a guess", () => {
  for (const t of ["I already warmed up", "already warmed up", "I warmed up at home"])
    assert.deepStrictEqual(G.parse(t), {type:"workout_phase_finished", phase:"warmup"}, t);
  assert.strictEqual(G.parse("warmed up the engine").type, "question");
});

function guidedRampFixture({rows, spoken=false}={}){
  const {readFileSync}=require("node:fs");
  const {runInNewContext}=require("node:vm");
  const e={uid:"bench",kind:"strength",name:"Barbell bench press",target:{sets:3,reps:"8"},sets:rows||[
    {id:"work",t:"n",done:false,r:"",w:"155",u:"lb"}
  ]};
  const active={id:"ramp",start:1700000000000,exercises:[e]};
  const model={ACTIVE:active,restEnd:0,restPaused:false,S:{voiceStyle:"calm",voiceEngine:"coral",settings:{
    units:"lb",guidedWarmupOffer:false,guideSpoken:spoken,aiConsent:true,aiConsentProvider:"openai"
  }},SERVER:{online:true,ai:true,provider:"openai",guidedCueLookup:false}};
  const document={hidden:false,addEventListener(){},querySelector:()=>null},requests=[],writes=[];
  const window={RWGuided:G,RWWorkoutPhases:P,addEventListener(){}};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
    window,document,RWGuided:G,AbortController,AbortSignal,clearTimeout,setTimeout,
    fetch:async(...args)=>{requests.push(args);throw Error("fixture has no provider");},
  });
  const guide=window.RWGuidedSession.install({
    state:()=>model,currentSet:()=>{const si=e.sets.findIndex(z=>!z.done);return si<0?null:{e,si};},
    setNumber:()=>1, previousLoad:()=>null, workoutTarget:()=>active.id, actionTarget:(_work,next)=>next.e.sets[next.si].id,
    dispatchAction:async action=>{writes.push(action);return {ok:false};},render(){},esc:String,native(){},toast(){},
  });
  return {guide,e,active,model,document,requests,writes};
}

test("exercise ramp is offered only on an exact regular lift row with no phase, pending or timer",async()=>{
  const {guide,e,active,model,document,writes}=guidedRampFixture();
  assert.equal(guide.canOfferExerciseRamp(),false);
  assert.equal(guide.startRequested(active),true);
  assert.equal(guide.canOfferExerciseRamp(),true);
  for(const [object,key,value] of [
    [active,"warmupNote","Easy 5 minute walk"],[active,"phaseTimer",{}],[active,"interval",{}],
    [active,"outdoorRun",{}],[model,"restEnd",Date.now()+30000],[model,"restPaused",true],
    [active,"restPausedMs",25000],[document,"hidden",true],[e,"kind","cardio"],[e,"assisted",true],
    [e,"timed",true],[e,"sides",true],[e,"group","superset"],[e.sets[0],"t","w"],[e.sets[0],"side","L"],
    [active,"start",active.start+1],
  ]){
    const previous=object[key];
    object[key]=value;
    assert.equal(guide.canOfferExerciseRamp(),false,key);
    if(previous===undefined)delete object[key];else object[key]=previous;
    assert.equal(guide.canOfferExerciseRamp(),true,key);
  }
  const release=guide.holdConversation();
  assert.equal(guide.canOfferExerciseRamp(),false);
  release({quietHandoff:true});
  await guide.submit("I did six at 135 pounds");
  assert.match(guide.controls(),/Confirm or cancel/);
  assert.equal(guide.canOfferExerciseRamp(),false);
  assert.deepEqual(writes,[]);
});

test("a warm-up row cue uses only its own values and makes no automatic provider call",()=>{
  const rows=[{id:"w1",t:"w",done:false,r:"5",w:"20",u:"kg"},{id:"w2",t:"w",done:false,r:"",w:""},
    {id:"work",t:"n",done:false,r:"",w:"155",u:"lb"}];
  const {guide,active,requests,writes}=guidedRampFixture({rows,spoken:true});
  assert.equal(guide.startRequested(active),true);
  assert.match(guide.controls(),/Next up, Barbell bench press, warm-up set 1\. Aim for 5 reps\. Load 20 kilograms\./);
  assert.doesNotMatch(guide.controls(),/155|8 reps/);
  assert.equal(guide.canOfferExerciseRamp(),false);
  assert.equal(rows[0].done,false);
  rows[0].done=true; // simulate a later, independently completed set
  guide.nextCue();
  assert.match(guide.controls(),/Next up, Barbell bench press, warm-up set 2\./);
  assert.doesNotMatch(guide.controls(),/Aim for|Load|155|8 reps/);
  assert.equal(rows[1].done,false);
  assert.deepEqual(requests,[]);
  assert.deepEqual(writes,[]);
});
