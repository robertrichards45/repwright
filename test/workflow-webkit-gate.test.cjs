"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

test("webkit-ui workflow runs on every PR to main without path-filter deadlocks and executes all 8 WebKit suites when UI changes", () => {
  const yml = fs.readFileSync(path.join(root, ".github/workflows/webkit-ui.yml"), "utf8");
  assert.doesNotMatch(yml, /^\s*paths\s*:/m, "on.pull_request/push must not use paths: which starves branch protection");
  assert.match(yml, /^\s*webkit:\s*$/m, "job name must remain webkit for branch protection");
  assert.match(yml, /Determine WebKit applicability/);
  assert.match(yml, /server\\\.js/);
  assert.match(yml, /package\(-lock\)\?\\\.json/);
  for (const script of [
    "test/gym_scan_accept.py",
    "test/field_size_accept.py",
    "test/premium_pass_accept.py",
    "test/coach_midworkout_resilience_accept.py",
    "test/storage_reconnect_accept.py",
    "test/event_form_draft_accept.py",
    "test/ui_polish_accept.py",
    "test/gate_u_emulated_accept.py",
  ]) {
    assert.ok(yml.includes(`python ${script}`), `missing WebKit acceptance script: ${script}`);
  }
});

test("full-browser workflow runs on every PR to main without path-filter deadlocks", () => {
  const yml = fs.readFileSync(path.join(root, ".github/workflows/full-browser.yml"), "utf8");
  assert.doesNotMatch(yml, /^\s*paths\s*:/m, "full-browser on.pull_request must not use paths: which starves branch protection");
  assert.match(yml, /^\s*acceptance:\s*$/m, "job name must remain acceptance for branch protection");
  assert.match(yml, /Determine browser acceptance applicability/);
});
