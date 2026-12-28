"use strict";
// Runs every test/*.test.cjs. A new test only needs its own file: nothing has to be added to a shared list, which used
// to make every pair of open pull requests conflict in package.json.
const fs = require("node:fs"), path = require("node:path");
const { spawnSync } = require("node:child_process");
const ROOT = path.join(__dirname, "..");
// Not part of `npm test`, with the reason. Keep this short: a test here protects nothing on a pull request.
const SEPARATE = Object.freeze({
  "autonomous-coach-loop.test.cjs": "runs first, as pretest",
  "autonomous-ux-evaluator.test.cjs": "npm run test:autonomous",
  "extreme-pressure-phase-two.test.cjs": "npm run test:pressure2",
});
function unitTests(dir = path.join(ROOT, "test")) {
  return fs.readdirSync(dir).filter(f => f.endsWith(".test.cjs") && !Object.hasOwn(SEPARATE, f)).sort().map(f => `test/${f}`);
}
if (require.main === module) {
  const files = unitTests();
  if (files.length < 200) { console.error(`Only ${files.length} test files found; expected at least 200.`); process.exit(1); }
  const run = spawnSync(process.execPath, ["--test", ...process.argv.slice(2), ...files], { cwd: ROOT, stdio: "inherit" });
  process.exit(run.status ?? 1);
}
module.exports = { unitTests, SEPARATE };
