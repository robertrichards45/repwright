"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict"),vm=require("node:vm");
const app=require("node:fs").readFileSync(require.resolve("../public/app.js"),"utf8");
const take=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
const code=take("let peerWorkoutChimeMuted=","let cardioChime = null;")+
  take("function drawPhaseReached(","let reminderMinute=")+
  take("function restCompletionText(","function ownsForegroundRest(")+
  take("function ownsCardioCompletion(","function drawCardioCompletion(");
async function after(outcome){
  const row={done:true,at:2,min:3},exercise={sets:[row]},workout={exercises:[exercise]},banner={};
  const context={S:{settings:{sound:true}},RWDB:{readTimerChimeSetting:async()=>false},cardioChime:null,
    ACTIVE:workout,restCompletion:{workout,outcome},cardioCompletion:{workout,exercise,row,at:2,minutes:3,outcome},
    phaseAlarm:{key:"same",outcome},livePhaseCue:()=>({message:"Time reached."}),phaseCueStamp:()=>"same",
    restEnd:0,pausedLiftingRestMs:()=>false,$:()=>banner,drawCardioCompletion:()=>{}};
  return vm.runInNewContext(code+
   ';(async()=>{refreshWorkoutChimePolicyFromPeer();await peerWorkoutChimeProbe;drawPhaseReached();return [$("#phaseReached").textContent,restCompletionText(ACTIVE),cardioCompletionText(ACTIVE)]})()',context);
}
test("a media timeout followed by a confirmed peer mute leaves both facts visible for warm-up, rest and cardio",async()=>{
  for(const message of await after("unavailable")){
    assert.match(message,/couldn.t start the chime/i);
    assert.match(message,/Timer chimes were turned off in another window/);
  }
});
test("a later sound setting cannot turn a successful timer into a failure",async()=>{
  for(const message of await after("media"))assert.doesNotMatch(message,/turned off|couldn.t start/);
});
