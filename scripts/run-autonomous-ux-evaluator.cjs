"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { normalizeUxReport } = require("../autonomous-ux-evaluator");

const root = path.resolve(__dirname, "..");
const output = path.resolve(process.env.UX_REPORT_FILE || path.join(root, "ux-report.json"));
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const run = spawnSync(python, [path.join(root, "scripts", "run-autonomous-ux-browser.py")], { cwd: root, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
if (run.status !== 0) {
  console.error((run.stderr || run.stdout || "UX browser evaluator failed").slice(-3000));
  process.exit(1);
}
let raw;
try { raw = JSON.parse((run.stdout || "").trim().split(/\r?\n/).at(-1)); }
catch { console.error("UX browser evaluator did not return structured JSON."); process.exit(1); }
const report = normalizeUxReport(raw);
if (!report.ok) { console.error(report.error); process.exit(1); }
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ ok: true, campaignId: report.campaignId, sessions: report.sessions.length, findings: report.findings.length, metrics: report.metrics }));
