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
  assert.doesNotMatch(storage.last,/^(Logged|Got it)/);
  const changed = await confirmWith({ok:false,reason:"changed"});
  assert.match(changed.last,/changed or its values are invalid/);
  assert.doesNotMatch(changed.last,/^(Logged|Got it)/);
});

test("success is confirmed only after the dispatcher returns ok", async () => {
  const ok = await confirmWith({ok:true});
  assert.equal(ok.writes,1);
  assert.match(ok.last,/^(Logged|Got it)/);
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
