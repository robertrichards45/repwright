"use strict";

const path = require("node:path");
const { runAutomatedRepairAgent } = require("../repair-agent");

async function main() {
  const repoRoot = path.resolve(__dirname, "..");
  const jobId = process.env.REPAIR_JOB_ID || "";
  const code = process.env.REPAIR_ISSUE_CODE || "app.error";
  const feature = process.env.REPAIR_FEATURE || "app";
  const issueNumber = process.env.REPAIR_ISSUE_NUMBER ? Number(process.env.REPAIR_ISSUE_NUMBER) : null;

  if (!jobId) {
    console.log("REPAIR_JOB_ID not set; skipping repair agent run.");
    return;
  }

  const res = await runAutomatedRepairAgent({
    repoRoot,
    job: { id: jobId, code, feature, issueNumber, label: `${feature}:${code}` },
    apiKey: process.env.OPENAI_API_KEY || "",
    dryRun: true,
  });

  console.log(JSON.stringify({
    ok: res.ok,
    rootCause: res.rootCause,
    branch: res.branch,
    regressionTest: res.regressionTest,
    costUsd: res.costUsd,
  }));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
