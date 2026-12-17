// RW-16.05: Coach only says a set was logged after the dispatcher reports success.
const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const RWGuided = require("../public/guided-coach");

async function confirmWith(result) {
  const listeners = new Map(), spoken = [], shown = [];
  const e = {uid:"ride",kind:"cardio",name:"Bike",sets:[{id:"a"}]};
  const ACTIVE = {id:"workout",exercises:[e]};
  const options = new Map([["#guideSpoken",{checked:true}],["#guideConfirmationMic",{checked:false}]]);
  const S = {settings:{units:"lb"}};
  const window = {RW_NATIVE:{guidedCoach:true}, addEventListener:(k,h) => listeners.set(k,h),
    SpeechSynthesisUtterance:class {constructor(text){ this.text = text; }},
    speechSynthesis:{speak(cue){ spoken.push(cue.text); cue.onend?.(); },cancel(){}}};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),
    {window,document:{hidden:false,addEventListener(){},querySelector:k=>k === "#guidedStatus" ? {set textContent(t){ shown.push(t); }} : null},RWGuided,AbortController,Date,setTimeout:()=>0,clearTimeout(){}});
  let writes = 0;
  const guide = window.RWGuidedSession.install({
    state:() => ({S,ACTIVE,restEnd:0,SERVER:{online:false}}), currentSet:()=>({e,si:0,ei:0}),
    actionTarget:()=>"target", workoutTarget:()=>ACTIVE.id,
    dispatchAction:async () => { writes++; return result; },
    render(){}, saveState(){}, toast(){}, esc:x=>x, closeSheet(){}, native(){},
    sheet:()=>({querySelector:key=>{ if (!options.has(key)) options.set(key,{checked:false}); return options.get(key); }}),
  });
  guide.open();
  options.get("#guideStart").onclick();
  await guide.submit("I did ten minutes");
  await guide.submit("confirm");
  await new Promise(r => setImmediate(r));
  return {writes, last:shown.at(-1) || "", spoken};
}

test("a failed save is reported as a failure, never as logged", async () => {
  const storage = await confirmWith({ok:false,reason:"storage"});
  assert.equal(storage.writes,1);
  assert.match(storage.last,/couldn’t be saved/);
  assert.doesNotMatch(storage.last,/^Set saved\./);
  const changed = await confirmWith({ok:false,reason:"changed"});
  assert.match(changed.last,/changed or its values are invalid/);
  assert.doesNotMatch(changed.last,/^Set saved\./);
});

test("success is confirmed only after the dispatcher returns ok", async () => {
  const ok = await confirmWith({ok:true});
  assert.equal(ok.writes,1);
  assert.match(ok.last,/^Set saved\./);
});

test("every confirmation message in the guided session sits behind a result.ok check", () => {
  const src = readFileSync(require.resolve("../public/guided-session.js"),"utf8");
  for (const claim of ["Swapped to ", "Moved ", "Unmarked your last set", "Updated the last set", "Rest timer set.", "Added a set to", "Skipped "]) {
    const at = src.indexOf(claim);
    assert.ok(at > 0, claim);
    const before = src.slice(Math.max(0, src.lastIndexOf("dispatchAction(", at)), at);
    assert.match(before, /if \(!result\.ok\) return/, `${claim} is not guarded by a success check`);
  }
});

test("Guided future voice handoff exposes only its own pending plan review and never writes",async()=>{
  const options=new Map(), shown=[];
  const ACTIVE={id:"w",start:1,exercises:[]}, S={settings:{units:"lb"}};
  const window={RW_NATIVE:{guidedCoach:true},location:{hash:"#train"},addEventListener(){}};
  const document={hidden:false,addEventListener(){},querySelector(k){return k==="#guidedStatus"?{set textContent(t){shown.push(t);}}:null;}};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),
    {window,document,RWGuided,Date,AbortController,setTimeout:()=>0,clearTimeout(){}});
  let id="voice-review", fallback=0,writes=0;
  const g=window.RWGuidedSession.install({
    state:()=>({S,ACTIVE,restEnd:0,SERVER:{online:false}}),currentSet:()=>null,workoutTarget:()=>ACTIVE.id,
    render(){},saveState(){},toast(){},esc:x=>x,closeSheet(){},native(){},
    dispatchAction:async()=>{writes++;},changeTurn:async()=>{fallback++;},
    guidedPlanReview:async words=>words==="yes"?{text:"Nothing has been saved."}:
      {text:"Nothing has been saved. Tap Review plan change.",reviewId:id},
    voicePlanReview:()=>({id}),renderInlinePlanReview:key=>`<section data-review="${key}">Future plan review</section>`,
    sheet:()=>({querySelector:key=>{if(!options.has(key))options.set(key,{checked:false});return options.get(key);}})
  });
  g.open();await options.get("#guideStart").onclick();
  await g.submit("Change all my Barbell bench press to 8 reps going forward",undefined,false,{shortcut:true},true);
  assert.match(g.controls(),/data-review="voice-review">Future plan review/);
  await g.submit("yes",undefined,false,{shortcut:true},true);
  assert.match(shown.at(-1),/Nothing has been saved/);
  assert.equal(g.ownsPlanReview("other"),false);
  assert.equal(g.ownsPlanReview("voice-review"),true);
  document.hidden=true;
  assert.equal(g.ownsPlanReview("voice-review"),false);
  document.hidden=false;
  ACTIVE.start=2;
  assert.equal(g.ownsPlanReview("voice-review"),false);
  ACTIVE.start=1;
  id="other";
  assert.equal(g.ownsPlanReview("voice-review"),false);
  assert.doesNotMatch(g.controls(),/Future plan review/);
  assert.equal(writes,0);assert.equal(fallback,0);
});
