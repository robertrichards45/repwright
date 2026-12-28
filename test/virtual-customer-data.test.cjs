const test = require("node:test"), assert = require("node:assert/strict");
const { runVirtualCustomerBatch, SYNTHETIC_ATHLETE_STATE } = require("../autonomous-virtual-customers.js");
test("the Coach under test and its evaluator both see the same saved workouts, runs and memory", async () => {
  const seen = {};
  const model = (name, reply) => ({name, complete:async o => { seen[name] = o; return JSON.stringify(reply); }});
  const scores = Object.fromEntries(["understanding","execution","complexity","context","memory","coaching","nutrition","personality","proactive","customerExperience"].map(k => [k, 1]));
  const out = await runVirtualCustomerBatch({count:1, maxTurns:1,
    customerModel:model("customer", {capability:"workout_analysis", style:"terse", goal:"Break a plateau", firstMessage:"Why are my runs stuck?"}),
    coachModel:model("coach", "Your last five runs were all hard."),
    evaluatorModel:model("evaluator", {pass:true, done:true, frustrated:false, scores, defect:null})});
  assert.equal(out.completedConversations, 1);
  for (const fact of [/3\.1 mi in 28:40/, /bench press 3 sets of 8/, /Remembered from earlier chats/, /7-day average/]) assert.match(seen.coach.system, fact);
  assert.equal(JSON.parse(seen.evaluator.messages[0].content).applicationState, SYNTHETIC_ATHLETE_STATE);
  assert.match(seen.evaluator.system, /never a defect/);
});
