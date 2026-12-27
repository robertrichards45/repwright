"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAutonomousCoachLoop } = require("../autonomous-coach-loop");
const { runVirtualCustomerBatch } = require("../autonomous-virtual-customers");
const { createOwnerAutomationStore } = require("../owner-automation-store");
const { createRepairPipeline } = require("../repair-manager");

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rw-autonomous-coach-"));

test("adaptive virtual-customer cycle records bounded quality metrics and routes a verified weakness", async () => {
  const dir = temp();
  try {
    const ownerAutomation = createOwnerAutomationStore(dir);
    const pipeline = createRepairPipeline(dir, { ownerAutomation, github: { configured: false } });
    const loop = createAutonomousCoachLoop({
      directory: dir, enabled: true, approved: true, minIntervalMs: 1, intervalMs: 1,
      runVirtualCustomers: async () => ({
        generatedConversations: 1, completedConversations: 1, turns: 4,
        metrics: { understanding: .8, execution: .5, complexity: .7, context: .9, memory: .8, coaching: .6, nutrition: .7, personality: .9, proactive: .5, customerExperience: .6 },
        performance: { coachResponseLatencyMs: 420, p95CoachResponseLatencyMs: 510, apiCostPerWorkoutUsd: .03, measuredCoachResponses: 4 },
        frustrationRate: .25, verifiedDefects: 1, costUsd: .03, evaluator: "independent-evaluator-v1", customerModel: "virtual-customer-v1",
        findings: [{ verified: true, code: "coach.insight.generic", severity: "normal", feature: "coach", scenario: "indirect progress question", expectedBehavior: "Give a specific evidence-based insight.", regressionTest: "test/virtual-customer-regression.test.cjs" }],
      }),
      onVerifiedFinding: async finding => pipeline.submitDeveloperIssue({
        title: `Verified ${finding.scenario}`,
        description: `${finding.rootCause}: ${finding.evidence}`,
        category: "coach", priority: finding.severity, expected: finding.expectedBehavior, actual: finding.actualClass,
        acceptanceCriteria: [finding.regressionTest],
      }, { autoDispatch: false }),
    });
    const result = await loop.runOnce({ reason: "p0-demonstration" });
    assert.equal(result.ok, true);
    assert.equal(result.run.verifiedDefects, 1);
    assert.equal(result.state.metrics.runs, 1);
    assert.equal(result.state.metrics.quality.execution, .5);
    assert.equal(result.state.metrics.frustrationRate, .25);
    assert.equal(result.state.metrics.measurements.baseline.naturalLanguageUnderstanding, .8);
    assert.equal(result.state.metrics.measurements.latest.complexRequestExecution, .6);
    assert.equal(result.state.metrics.measurements.delta.voiceQualityResponsiveness, null);
    assert.equal(result.state.metrics.performance.baseline.coachResponseLatencyMs, 420);
    assert.equal(result.state.metrics.performance.latest.apiCostPerWorkoutUsd, .03);
    assert.equal(result.state.metrics.performance.delta.p95CoachResponseLatencyMs, 0);
    assert.equal(result.state.findings[0].scenario, "indirect progress question");
    assert.equal(Object.hasOwn(result.state.findings[0], "transcript"), false);
    assert.equal(Object.hasOwn(result.state.findings[0], "prompt"), false);
    assert.equal(pipeline.summary().jobs.length, 1);
    assert.equal(pipeline.summary().jobs[0].state, "investigating");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("loop resumes after a restart and never runs while paused or unapproved", async () => {
  const dir = temp();
  try {
    let calls = 0;
    const first = createAutonomousCoachLoop({ directory: dir, enabled: true, approved: true, runVirtualCustomers: async () => { calls++; return { generatedConversations: 1, completedConversations: 1, turns: 1 }; } });
    first.pause("owner test pause");
    assert.equal((await first.runOnce()).reason, "paused");
    const second = createAutonomousCoachLoop({ directory: dir, enabled: true, approved: true, runVirtualCustomers: async () => { calls++; return { completedConversations: 1 }; } });
    assert.equal(second.status().status, "paused");
    second.resume();
    assert.equal((await second.runOnce()).ok, true);
    assert.equal(calls, 1);
    const third = createAutonomousCoachLoop({ directory: dir, enabled: true, approved: true, runVirtualCustomers: async () => { calls++; return {}; } });
    third.configure({ approved: false });
    assert.equal((await third.runOnce()).reason, "disabled");
    assert.equal(calls, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("an interrupted run is recovered without replaying or exposing customer content", async () => {
  const dir = temp();
  try {
    const file = path.join(dir, "autonomous-coach-loop.json");
    fs.writeFileSync(file, JSON.stringify({ version: 1, control: { enabled: true, approved: true, paused: false, intervalMs: 1, dailyBudgetUsd: 2, autoRepair: false }, status: "running", currentRun: { id: "crashed", startedAt: 1 }, metrics: { runs: 0, conversations: 0, turns: 0, verifiedDefects: 0, repairs: 0, costUsd: 0, quality: {} }, history: [], findings: [], repairs: [] }));
    const loop = createAutonomousCoachLoop({ directory: dir, enabled: true, approved: true, runVirtualCustomers: async () => ({}) });
    const state = loop.status();
    assert.equal(state.status, "interrupted");
    assert.equal(state.interruptedRuns, 1);
    assert.equal(state.currentRun, null);
    assert.equal(JSON.stringify(state).includes("crashed"), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("independent virtual customer adapts its follow-up and evaluator classifies a capability gap", async () => {
  let customerCalls = 0;
  const customer = { name: "independent-customer-model", complete: async ({ messages }) => {
    customerCalls++;
    return customerCalls === 1
      ? { capability: "long_term_progress", style: "indirect", goal: "Understand why progress has stalled and what to change.", firstMessage: "I have been showing up, but the numbers aren't really moving. What am I missing?" }
      : { done: true, nextMessage: "That was vague. Can you look at my recent pattern and tell me what I should change first?", style: "corrective" };
  } };
  const coach = { name: "coach-model", complete: async () => "Keep training consistently and eat enough protein." };
  const evaluator = { name: "independent-evaluator-model", complete: async () => ({
    pass: false, done: false, frustrated: true,
    scores: { understanding: .2, execution: .1, complexity: .2, context: .1, memory: .1, coaching: .2, nutrition: .5, personality: .4, proactive: .1, customerExperience: .1 },
    defect: { verified: true, rootCause: "coaching_intelligence", code: "coach.insight.generic", feature: "coach", severity: "normal", scenario: "stalling-progress follow-up", expectedBehavior: "Analyze the supplied progress pattern and give a prioritized adjustment.", actualClass: "generic_without_analysis", evidence: "Independent evaluator marked the response unhelpful after the customer requested a concrete analysis.", regressionTest: "test/autonomous-coach-loop.test.cjs" },
  }) };
  const result = await runVirtualCustomerBatch({ customerModel: customer, coachModel: coach, evaluatorModel: evaluator, count: 1, maxTurns: 2, budgetUsd: 1, applicationState: "Synthetic history: recent loads unchanged across four completed exposures." });
  assert.equal(result.completedConversations, 1);
  assert.equal(customerCalls, 2);
  assert.equal(result.verifiedDefects, 1);
  assert.equal(result.findings[0].rootCause, "coaching_intelligence");
  assert.equal(result.findings[0].scenario, "stalling-progress follow-up");
  assert.equal(Object.hasOwn(result, "transcript"), false);
});

test("the simulated Coach gets production coaching principles without evaluator labels or hidden goals",async()=>{
  const rules=require("../public/coach-proactive").responseContract().domainRules;
  const firstMessage="My usual loop takes just as long despite a month of trying. How do I compare my runs?";
  let coachInput,verdictInput;
  const result=await runVirtualCustomerBatch({
    customerModel:{name:"customer",complete:async()=>({capability:"private-evaluator-tag",style:"private-style",goal:"hidden-marking-goal",firstMessage})},
    coachModel:{name:"coach",complete:async input=>{coachInput={system:input.system,first:input.messages[0].content};return "Compare your pace at a similar effort on the same route.";}},
    evaluatorModel:{name:"judge",complete:async input=>{verdictInput=input.messages[0].content;return {pass:true,done:true,
      scores:{understanding:1,execution:1,complexity:1,context:1,memory:1,coaching:1,nutrition:1,personality:1,proactive:1,customerExperience:1}};}},
    count:1,maxTurns:1,budgetUsd:1,applicationState:"Synthetic route data only"
  });
  assert.equal(result.completedConversations,1);
  assert.equal(coachInput.first,firstMessage);
  assert.doesNotMatch(coachInput.system,/private-evaluator-tag|private-style|hidden-marking-goal/);
  assert.match(verdictInput,/hidden-marking-goal/);
  assert.match(coachInput.system,/Synthetic route data only/);
  for(const key of ["activity","effort","analysis","form","recovery","programming"])assert.ok(rules[key] && coachInput.system.includes(rules[key]),key);
});

test("missing independent models fail closed as blocked, never as a successful empty run", async () => {
  const dir = temp();
  try {
    const loop = createAutonomousCoachLoop({
      directory: dir, enabled: true, approved: true, runVirtualCustomers: async () => ({ skipped: true, reason: "independent_models_unconfigured" }),
    });
    const result = await loop.runOnce();
    assert.equal(result.ok, false);
    assert.equal(result.run.reason, "independent_models_unconfigured");
    assert.equal(result.state.status, "blocked");
    assert.equal(result.state.metrics.runs, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("incomplete model output blocks the run instead of escaping as a false success", async () => {
  const customer = { name: "customer", complete: async () => ({ goal: "missing first message" }) };
  const coach = { name: "coach", complete: async () => "answer" };
  const evaluator = { name: "evaluator", complete: async () => ({}) };
  const result = await runVirtualCustomerBatch({ customerModel: customer, coachModel: coach, evaluatorModel: evaluator, count: 1, maxTurns: 1 });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "customer_invalid_output");
  assert.equal(result.completedConversations, 0);
});

test("structured virtual-customer responses request JSON and recover once from malformed output", async () => {
  const seen = [];
  let customerCalls = 0;
  const customer = { name: "customer", complete: async options => {
    seen.push(["customer", options.json]);
    customerCalls++;
    return customerCalls === 1 ? "{\"goal\":\"truncated" : { goal: "Understand my stalled progress.", firstMessage: "My lifts have stalled. What should I change first?", capability: "progression", style: "indirect" };
  } };
  const coach = { name: "coach", complete: async () => "Let's inspect your recent pattern and choose one change." };
  const evaluator = { name: "evaluator", complete: async options => { seen.push(["evaluator", options.json]); return { pass: true, done: true, scores: { understanding: .8, execution: .8, complexity: .8, context: .8, memory: .8, coaching: .8, nutrition: .8, personality: .8, proactive: .8, customerExperience: .8 } }; } };
  const result = await runVirtualCustomerBatch({ customerModel: customer, coachModel: coach, evaluatorModel: evaluator, count: 1, maxTurns: 1, budgetUsd: 1 });
  assert.equal(result.completedConversations, 1);
  assert.equal(customerCalls, 2);
  assert.ok(seen.every(([, json]) => json?.type === "json_schema" && json.strict === true));
});

test("virtual-customer runs measure real Coach latency and per-workout API cost", async () => {
  const customer = { name: "customer", complete: async () => ({ goal: "Review my workout", firstMessage: "Can you review today's workout?", capability: "workout_analysis", style: "curious" }) };
  const coach = { name: "coach", complete: async () => { await new Promise(resolve => setTimeout(resolve, 4)); return "I reviewed the workout and found one actionable change."; } };
  const evaluator = { name: "evaluator", complete: async () => ({ pass: true, done: true, frustrated: false, scores: { understanding: .8, execution: .8, complexity: .8, context: .8, memory: .8, coaching: .8, nutrition: .8, personality: .8, proactive: .8, customerExperience: .8 }, defect: null }) };
  const result = await runVirtualCustomerBatch({ customerModel: customer, coachModel: coach, evaluatorModel: evaluator, count: 1, maxTurns: 1, budgetUsd: 1 });
  assert.equal(result.completedConversations, 1);
  assert.equal(result.performance.measuredCoachResponses, 1);
  assert.ok(result.performance.coachResponseLatencyMs >= 1);
  assert.ok(result.performance.p95CoachResponseLatencyMs >= result.performance.coachResponseLatencyMs);
  assert.equal(result.performance.apiCostPerWorkoutUsd, 0);
});

test("evaluator score scale is explicit and rejects out-of-range output", async () => {
  const customer = { name: "customer", complete: async () => ({ goal: "Check progress", firstMessage: "Can you review my recent progress?", capability: "workout_analysis", style: "curious" }) };
  const coach = { name: "coach", complete: async () => "I reviewed the pattern and found one actionable change." };
  const evaluator = { name: "evaluator", complete: async () => ({
    pass: true, done: true, frustrated: false,
    scores: { understanding: 8, execution: 8, complexity: 8, context: 8, memory: 8, coaching: 8, nutrition: 8, personality: 8, proactive: 8, customerExperience: 8 },
    defect: null,
  }) };
  const result = await runVirtualCustomerBatch({ customerModel: customer, coachModel: coach, evaluatorModel: evaluator, count: 1, maxTurns: 1, budgetUsd: 1 });
  assert.equal(result.completedConversations, 0);
  assert.ok(result.failureReasons.some(reason => reason.startsWith("evaluator_invalid_output:score_out_of_range_")));
});

test("campaign progress is durable and resumes in bounded batches", async () => {
  const dir = temp();
  try {
    let calls = 0;
    const loop = createAutonomousCoachLoop({ directory: dir, enabled: true, approved: true, campaignTarget: 3, campaignBatchSize: 2, minIntervalMs: 1,
      runVirtualCustomers: async ({ count }) => { calls++; assert.equal(count, calls === 1 ? 2 : 1); return { generatedConversations: count, completedConversations: count, turns: count, costUsd: .01, metrics: {} }; } });
    await loop.runOnce({ reason: "campaign" });
    const first = loop.status().campaign;
    assert.equal(first.target, 3); assert.equal(first.completed, 2); assert.equal(first.status, "queued"); assert.equal(first.queued, 1); assert.equal(first.lastBatch.conversations, 2);
    const resumed = createAutonomousCoachLoop({ directory: dir, enabled: true, approved: true, campaignTarget: 3, campaignBatchSize: 2, minIntervalMs: 1,
      runVirtualCustomers: async ({ count }) => { assert.equal(count, 1); return { generatedConversations: 1, completedConversations: 1, turns: 1, costUsd: .01, metrics: {} }; } });
    await resumed.runOnce({ reason: "campaign-resume" });
    assert.equal(resumed.status().campaign.completed, 3);
    assert.equal(resumed.status().campaign.status, "completed");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("repair lifecycle metrics distinguish dispatch from verified integration", async () => {
  const dir = temp();
  try {
    const pipeline = createRepairPipeline(dir, { github: { configured: false } });
    const created = await pipeline.submitDeveloperIssue({
      title: "Autonomous Coach capability gap", description: "A fresh evaluator found a missing capability.",
      category: "coach", kind: "defect", confirmed: true, autonomous: true, autoDispatch: false,
    }, { autoDispatch: false });
    assert.equal(created.ok, true);
    let life = pipeline.summary().lifecycle;
    assert.deepEqual({ discovered: life.defectsDiscovered, confirmed: life.defectsConfirmed, queued: life.repairsQueued, assigned: life.repairsAssigned, merged: life.repairsMerged, deployed: life.repairsDeployed }, { discovered: 1, confirmed: 1, queued: 1, assigned: 0, merged: 0, deployed: 0 });
    const blocked = pipeline.recordVerification(created.jobId, { commitSha: "abcdef1", ciStatus: "passed", deploymentStatus: "verified" });
    assert.equal(blocked.ok, false);
    const verified = pipeline.recordVerification(created.jobId, {
      commitSha: "abcdef1", ciStatus: "passed", mergeStatus: "merged",
      independentVerification: { passed: true, evaluator: "fresh-evaluator", summary: "Unseen variation passed." },
      deploymentStatus: "verified", regressionTest: "test/fresh-variation.test.cjs",
    });
    assert.equal(verified.ok, true);
    life = pipeline.summary().lifecycle;
    assert.equal(life.codeChangesCompleted, 1);
    assert.equal(life.regressionTestsPassed, 1);
    assert.equal(life.independentlyVerifiedRepairs, 1);
    assert.equal(life.repairsMerged, 1);
    assert.equal(life.repairsDeployed, 1);
    assert.equal(life.failedRepairs, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("not-applicable null scores (such as nutrition on non-nutrition runs) remain null instead of coercing to 0", async () => {
  const customer = { name: "customer", complete: async () => ({ goal: "Adjust leg day", firstMessage: "Swap barbell squat for leg press.", capability: "workout_editing", style: "terse" }) };
  const coach = { name: "coach", complete: async () => "Prepared a swap from barbell squat to leg press." };
  const evaluator = { name: "evaluator", complete: async () => ({
    pass: true, done: true, frustrated: false,
    scores: { understanding: .9, execution: .9, complexity: .8, context: .9, memory: null, coaching: .9, nutrition: null, personality: .9, proactive: .8, customerExperience: .9 },
    defect: null,
  }) };
  const result = await runVirtualCustomerBatch({ customerModel: customer, coachModel: coach, evaluatorModel: evaluator, count: 1, maxTurns: 1, budgetUsd: 1 });
  assert.equal(result.completedConversations, 1);
  assert.equal(result.metrics.nutrition, null);
  assert.equal(result.metrics.memory, null);
  assert.equal(result.metrics.understanding, .9);
});

test("the virtual customer and independent reviewer retain the original constraints beyond two exchanges", async () => {
  const requests = ["I have only Wednesday and Friday free after my shifts. Rework my week.",
    "My home gym has dumbbells and a bench.", "What would you drop?", "Which day is best for the longer session?"];
  const followUps = [], reviews = [], coachTurns = [];
  let created = false;
  const result = await runVirtualCustomerBatch({
    customerModel: {name:"customer",complete:async ({messages}) => {
      if (!created) {
        created = true;
        return {goal:"Adjust my training",capability:"scheduling",style:"conversational",firstMessage:requests[0]};
      }
      followUps.push(JSON.parse(messages[0].content));
      return {done:false,nextMessage:requests[followUps.length],style:"conversational"};
    }},
    coachModel: {name:"coach",complete:async ({messages}) => {
      coachTurns.push(messages.map(m => m.content));
      return "Suggestion " + coachTurns.length;
    }},
    evaluatorModel: {name:"judge",complete:async ({messages}) => {
      reviews.push(JSON.parse(messages[0].content));
      return {pass:true,done:false,scores:{understanding:1,execution:null,complexity:1,context:1,memory:1,
        coaching:1,nutrition:null,personality:1,proactive:1,customerExperience:1}};
    }},
    maxTurns:4,count:1,budgetUsd:1,applicationState:"Synthetic workout"
  });
  assert.equal(result.completedConversations,1);
  assert.equal(result.turns,4);
  assert.equal(followUps.length,3);
  assert.equal(reviews.length,4);
  for (let i=0;i<reviews.length;i++) {
    assert.deepEqual(coachTurns[i].filter((_,j) => j%2===0),requests.slice(0,i+1));
    assert.deepEqual(reviews[i].exchange.filter(m=>m.role==="user").map(m=>m.content),requests.slice(0,i+1));
    assert.deepEqual(reviews[i].exchange.filter(m=>m.role==="assistant").map(m=>m.content),["Suggestion "+i,"Suggestion "+(i+1)].slice(i===0?1:0));
    if (i<followUps.length) {
      assert.deepEqual(followUps[i].customerMessages,requests.slice(0,i+1));
      assert.equal(followUps[i].latestCoachAnswer,"Suggestion "+(i+1));
    }
  }
  assert.equal(JSON.stringify(result).includes(requests[0]),false);
});
