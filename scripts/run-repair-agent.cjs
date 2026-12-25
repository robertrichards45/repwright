"use strict";

const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { runAutomatedRepairAgent, createOpenAIPatchStrategy } = require("../repair-agent");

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
    job: { id: jobId, code, feature, issueNumber, label: `${feature}:${code}`, rootCause: process.env.REPAIR_ROOT_CAUSE || "Independently confirmed routine defect; inspect the repository before changing code.", regressionTest: process.env.REPAIR_REGRESSION_TEST || null },
    apiKey: process.env.OPENAI_API_KEY || "",
    regressionTestFile: process.env.REPAIR_REGRESSION_TEST || null,
    requireRegressionEdit: true,
    patchStrategy: createOpenAIPatchStrategy({ apiKey: process.env.OPENAI_API_KEY || "", model: process.env.REPAIR_MODEL || "gpt-4.1" }),
    dryRun: true,
  });

  if (res.ok && res.patchedFiles?.length) {
    const branch = res.branch;
    execFileSync("git", ["switch", "-c", branch], { cwd: repoRoot, stdio: "ignore" });
    execFileSync("git", ["add", "--", ...res.patchedFiles], { cwd: repoRoot, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "BeyondRep Autonomous Repair"], { cwd: repoRoot, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "autonomous-repair@users.noreply.github.com"], { cwd: repoRoot, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", `Autonomous repair: ${code}`], { cwd: repoRoot, stdio: "ignore" });
    execFileSync("git", ["push", "--set-upstream", "origin", branch], { cwd: repoRoot, stdio: "ignore" });
    if (process.env.GITHUB_OUTPUT) {
      require("node:fs").appendFileSync(process.env.GITHUB_OUTPUT, `branch=${branch}\nroot_cause=${String(res.rootCause || "").replace(/[\r\n]/g, " ").slice(0, 240)}\nregression_test=${res.regressionTest || ""}\n`);
    }
  }

  console.log(JSON.stringify({
    ok: res.ok,
    error: res.error || null,
    rootCause: res.rootCause,
    branch: res.branch,
    regressionTest: res.regressionTest,
    costUsd: res.costUsd,
    auditSteps: Array.isArray(res.auditLog) ? res.auditLog.map(step => step.step).slice(0, 20) : [],
    verification: res.verification ? { ok: res.verification.ok === true, error: String(res.verification.error || "").slice(0, 240), output: String(res.verification.output || "").slice(-1200) } : null,
  }));

  if (!res.ok || !res.patchedFiles?.length || !res.regressionTest) process.exitCode = 1;
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
