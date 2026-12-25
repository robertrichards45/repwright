"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createGitHubRepairAdapter } = require("../repair-manager");
const { normalizeUxReport } = require("../autonomous-ux-evaluator");

const reportFile = path.resolve(process.env.UX_REPORT_FILE || path.join(__dirname, "..", "ux-report.json"));
const raw = JSON.parse(fs.readFileSync(reportFile, "utf8"));
const report = normalizeUxReport(raw);
if (!report.ok) { console.error(report.error); process.exit(1); }
const gh = createGitHubRepairAdapter({ token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "" });
const maxFindings = Math.max(0, Math.min(3, Number(process.env.UX_MAX_REPAIRS) || 3));

(async () => {
  const routed = [];
  for (const finding of report.findings.slice(0, maxFindings)) {
    const jobId = `${report.campaignId}.${finding.code}.${finding.scenario}`.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 64);
    const title = `[Autonomous UX] ${finding.scenario}`.replace(/[\r\n]/g, " ").slice(0, 120);
    const body = [
      `Sanitized UX job: \`${jobId}\``,
      `Feature: \`${finding.feature}\``,
      `Category: \`${finding.rootCause}\``,
      `Evidence: ${finding.evidence}`,
      `Expected: ${finding.expectedBehavior}`,
      `Actual: ${finding.actualClass}`,
      `Root cause category: ${finding.rootCause}`,
      "",
      "This finding came from an independent Playwright browser session. No customer content, credentials or page text was included.",
    ].join("\n");
    const selectorMatch = String(finding.evidence || "").match(/(?:^|[;, ])([a-z][a-z0-9_-]*#[a-z0-9_-]+)/i);
    const uxFocusSelector = selectorMatch ? selectorMatch[1] : "";
    const issue = await gh.createIssue({ title, body, labels: ["autonomous-repair", "autonomous-ux", "priority:normal"] });
    if (!issue.ok) { routed.push({ code: finding.code, status: "issue_failed" }); continue; }
    const dispatch = await gh.dispatchWorkflow({
      workflow: "autonomous-repair-live.yml", ref: "main",
      inputs: {
        job_id: jobId,
        issue_code: finding.code,
        feature: finding.feature,
        issue_number: String(issue.issueNumber),
        priority: "normal",
        root_cause: `${finding.rootCause}: ${finding.evidence}. Expected: ${finding.expectedBehavior}. Actual: ${finding.actualClass}.`,
        // The shared UX smoke test is evidence about the evaluator, not a
        // defect-specific regression. Let the repair agent author a real one.
        ...(finding.regressionTest && !/autonomous-ux-evaluator/i.test(finding.regressionTest) ? { regression_test: finding.regressionTest } : {}),
        ...(uxFocusSelector ? { ux_focus_selector: uxFocusSelector } : {}),
      },
    });
    routed.push({ code: finding.code, issueNumber: issue.issueNumber, status: dispatch.ok ? "repair_dispatched" : "dispatch_failed" });
  }
  console.log(JSON.stringify({ ok: true, campaignId: report.campaignId, metrics: report.metrics, routed }));
  if (!gh.configured && report.findings.length) process.exitCode = 2;
})().catch(error => { console.error(error.message); process.exit(1); });
