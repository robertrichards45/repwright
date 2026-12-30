"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {analyzePerformance}=require("../public/coach-intelligence");
const {completeForFeature,selectProvider}=require("../ai-provider");
const day=86400000,now=day*90;
function visit(age,w,r,rpe,props={}) {
  return {end:now-age*day,exercises:[{kind:"strength",name:"Bench",exId:"bench",sets:[{t:"n",done:true,w,r,u:"lb",rpe}],...props}]};
}
const past={kind:"increase_load",at:now-20*day,exId:"bench",recommendedLoad:140,unit:"lb",minReps:8};
const outcome=(rec,...sessions)=>analyzePerformance({now,recommendations:[rec],sessions}).recommendationOutcomes[0];
test("follow-up reports the latest comparable result with the pre-change baseline, not the first return visit",()=>{
  const x=outcome(past,visit(30,135,8,8),visit(16,140,5,10),visit(3,140,8,8));
  assert.equal(x.outcome,"effective");
  assert.match(x.evidence,/135 lb × 8.*140 lb × 8/);
  assert.equal(x.evaluatedAt,now-3*day);
  assert.equal(outcome(past,visit(30,135,8,8),visit(17,140,8,8),visit(3,140,6,10)).outcome,"ineffective");
});
test("no evidence of effort, an unspecified change or attendance alone cannot prove an intervention worked",()=>{
  for(const k of ["deload","reduce_load","adjustment"])assert.equal(outcome({...past,kind:k},visit(1,140,8)).outcome,"pending");
  assert.equal(outcome(past,visit(2,137.5,8,8)).outcome,"pending","never attempted the agreed weight");
});
test("future and completion-only entries, assistance and a different load basis cannot establish progress",()=>{
  for(const other of [visit(-1,140,8,7),{...visit(1,140,8,7),completionOnly:true},visit(1,140,8,7,{assisted:true}),visit(1,140,8,7,{loadBasis:"each"})]){
    const x=outcome(past,visit(30,135,8,8,{loadBasis:"total"}),other);
    assert.equal(x.outcome,"pending");
  }
});
test("a bounded conversational turn reserves space for the answer, other models and planning retain their defaults",async()=>{
  for(const [feature,model,expected] of [["dialogue","gpt-6-luna","low"],["dialogue-strong","gpt-6-luna","low"],["training-plan","gpt-6-luna",undefined],["vision","gpt-6-luna",undefined],["dialogue","other",undefined]]){
    const calls=[];
    const text=await completeForFeature(selectProvider({OPENAI_API_KEY:"fixture",OPENAI_MODEL:model}),feature,
      {system:"Workout",messages:[{role:"user",content:"What would you change on my second visit?"}],maxTokens:950},
      async(url,req)=>{calls.push(JSON.parse(req.body));return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:"Reply"}]}]});},{});
    assert.equal(calls.length,1);
    assert.equal(calls[0].max_output_tokens,950);
    assert.equal(calls[0].reasoning?.effort,expected);
    assert.equal(text,"Reply");
  }
});
test("a measured follow-up surfaces with evidence and is suppressed on cooldown",()=>{
  const {evaluateProactiveCoaching}=require("../public/coach-intelligence");
  const input={now,sessions:[visit(30,135,8,8),visit(3,140,8,8)],decisions:[past]};
  const result=evaluateProactiveCoaching(input);
  assert.equal(result.topOpportunity.id,"recommendation_followup");
  assert.match(result.topOpportunity.message,/135 lb × 8.*140 lb × 8/);
  assert.ok(!evaluateProactiveCoaching({...input,cooldowns:{recommendation_followup:now-100}}).opportunities.some(r=>r.id==="recommendation_followup"));
});
test("lighter back-off work cannot hide the attempted target or dilute its effort",()=>{
  const trial=visit(3,140,8,10);
  trial.exercises[0].sets.push({done:true,t:"n",w:130,u:"lb",r:15,rpe:5});
  const row=outcome(past,visit(30,135,8,8),trial);
  assert.equal(row.outcome,"ineffective");assert.match(row.evidence,/140 lb × 8/);
  const unclear=visit(3,140,8,8);
  delete unclear.exercises[0].sets[0].u;
  assert.equal(outcome(past,visit(30,135,8,8),unclear).outcome,"pending");
});
test("the Today follow-up and the briefing use the athlete's selected units",()=>{
  const {evaluateProactiveCoaching}=require("../public/coach-intelligence");
  const result=evaluateProactiveCoaching({units:"kg",now,sessions:[visit(30,135,8,8),visit(3,140,8,8)],decisions:[past]});
  assert.match(result.topOpportunity.message,/63.5 kg/);
});
test("a verified increase becomes unsuitable after repeated high-effort declines without claiming the target was attempted",()=>{
  const baseline=visit(30,135,8,8),first=visit(10,120,8,9.5),second=visit(2,120,8,10);
  const rec={...past,verified:true};
  assert.equal(outcome(rec,baseline,first).outcome,"pending");
  assert.equal(outcome(rec,baseline,first,visit(1,135,8,7)).outcome,"pending");
  const r=outcome(rec,baseline,first,second);
  assert.equal(r.outcome,"ineffective");
  assert.match(r.evidence,/no recorded attempt/i);
  assert.doesNotMatch(r.evidence,/140 lb ×/);
});
test("monthly and Today reviews agree on a verified result and exclude future sessions",()=>{
  const {generateMonthlyReview}=require("../public/coach-intelligence");
  const summary=generateMonthlyReview({now,sessions:[visit(30,135,8,8),visit(3,140,8,8),visit(-1,140,6,10)],decisions:[past]});
  assert.deepEqual(summary.decisionSummary,{total:1,effective:1,ineffective:0});
  assert.equal(summary.completedLast28d,1);
});
test("an easier back-off set can't turn a failed recovery at the prescribed load into a success",()=>{
  for(const kind of ["reduce_load","deload"]){
    const rec={...past,kind,recommendedLoad:125}, failed=visit(3,125,5,10);
    failed.exercises[0].sets.push({done:true,t:"n",w:115,u:"lb",r:15,rpe:8});
    const row=outcome(rec,visit(30,135,8,8),failed);
    assert.equal(row.outcome,"ineffective",kind);assert.match(row.evidence,/125 lb × 5/);
    assert.equal(outcome(rec,visit(30,135,8,8),visit(3,125,8,7)).outcome,"effective",kind);
    assert.equal(outcome(rec,visit(30,135,8,8),visit(3,115,15,8)).outcome,"pending","the prescribed load was never attempted");
  }
});
