"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const proactive=require("../public/coach-proactive"),intel=require("../public/coach-intelligence");
const now=90*864e5, missed=[{wk:1,d:{name:"Upper",dow:1}}];
test("a short night gives one relevant next step even with an unlogged day",()=>{
  const state={recoveryCheckIn:{updatedAt:now-60000,sleepHours:4}};
  const {summary}=proactive.dailyBriefing({state,now,missed});
  assert.match(summary,/4h/);assert.match(summary,/reps/i);assert.doesNotMatch(summary,/missed|double up|stack|progress/i);
  const pain=proactive.dailyBriefing({state:{recoveryCheckIn:{...state.recoveryCheckIn,pain:true}},now,missed});
  assert.match(pain.summary,/pain/i);assert.doesNotMatch(pain.summary,/4h|missed|double up/);
});
test("an unlogged plan slot is not proof that someone skipped the visit",()=>{
  const result=intel.evaluateProactiveCoaching({missedWorkouts:missed,now}).topOpportunity;
  assert.match(result.message,/Upper/);
  for(const line of [result.message, result.actionPrompt, proactive.missedWorkoutRecovery({missed}).message,
    proactive.missedWorkoutRecovery({missed:[...missed,...missed]}).message]){
    assert.match(line,/unlogged|not logged|no log|no entry|nothing logged/i);
    assert.doesNotMatch(line,/you missed|sessions slipped/i);
  }
});
test("a future check-in cannot be used as last night's sleep",()=>{
  const state={recoveryCheckIn:{updatedAt:now+864e5,sleepHours:4}};
  assert.equal(proactive.preWorkoutReadiness({state,now}).level,"ready");
});
test("the briefing does not recommend increasing weight or catching up during a recovery warning",()=>{
  const sessions=[3,6,9,12].map(age=>({end:now-age*864e5,exercises:[{name:"Bench",exId:"bench",sets:[{w:135,u:"lb",t:"n",r:10,done:true,rpe:6}]}]}));
  const result=intel.evaluateProactiveCoaching({readiness:"ease",sessions,missedWorkouts:missed,now});
  assert.equal(result.opportunities.some(x=>["missed_workout","milestone","plateau","recommendation_followup"].includes(x.id)),false);
});
