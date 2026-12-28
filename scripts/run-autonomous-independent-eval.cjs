"use strict";

const {
  SYNTHETIC_ATHLETE_STATE,
  createOpenAITextAdapter,
  runVirtualCustomerBatch,
} = require("../autonomous-virtual-customers");

function buildRepairEvalApplicationState(issueCode = "routine Coach defect", attempt = 1) {
  return [
    SYNTHETIC_ATHLETE_STATE,
    `Fresh unseen repair verification for ${issueCode} (attempt ${attempt}). Challenge the changed capability with a natural paraphrase and judge whether the intended behavior is fulfilled using only the saved records above.`,
  ].join("\n\n");
}

async function main() {
  const key = process.env.OPENAI_API_KEY || "";
  const customer = createOpenAITextAdapter({ key, model: "gpt-4.1-mini", role: "repair-customer", timeoutMs: 15000 });
  const coach = createOpenAITextAdapter({ key, model: "gpt-4.1", role: "repair-coach", timeoutMs: 15000 });
  const evaluator = createOpenAITextAdapter({ key, model: "gpt-4.1-mini", role: "repair-evaluator", timeoutMs: 15000 });
  const issueCode = process.env.REPAIR_ISSUE_CODE || "routine Coach defect";
  let result = null;
  const attempts = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const applicationState = buildRepairEvalApplicationState(issueCode, attempt + 1);
    result = await runVirtualCustomerBatch({
      customerModel: customer,
      coachModel: coach,
      evaluatorModel: evaluator,
      count: 1,
      maxTurns: 2,
      budgetUsd: 0.3,
      applicationState,
    });
    attempts.push({
      completed: result.completedConversations,
      turns: result.turns,
      failures: result.failures || 0,
      failureReasons: (result.failureReasons || []).map(reason => String(reason).slice(0, 120)),
      verifiedDefects: result.verifiedDefects || 0,
      costUsd: result.costUsd,
    });
    if (!result.skipped && result.completedConversations >= 1 && !result.failures && !(result.verifiedDefects > 0)) break;
  }
  console.log(JSON.stringify({ ...attempts.at(-1), attempts }));
  if (!result || result.skipped || result.completedConversations < 1 || result.failures || result.verifiedDefects > 0) process.exitCode = 1;
}

module.exports = { buildRepairEvalApplicationState, main };

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
