"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createUxCampaign, normalizeUxReport } = require("../autonomous-ux-evaluator");
const { createAutonomousUxLedger } = require("../autonomous-ux-ledger");
const uxBrowser = fs.readFileSync(path.resolve(__dirname, "../scripts/run-autonomous-ux-browser.py"), "utf8");

test("UX campaigns vary independent personas and task order", () => {
  const a = createUxCampaign({ seed: 11, count: 4 });
  const b = createUxCampaign({ seed: 12, count: 4 });
  assert.equal(a.profiles.length, 4);
  assert.notDeepEqual(a.profiles.map(p => p.id), b.profiles.map(p => p.id));
  assert.ok(a.profiles.every(p => p.tasks.length === 3 && p.viewport.length === 2));
});

test("UX normalization measures workflow evidence and routes only observed failures", () => {
  const report = normalizeUxReport({ campaignId: "ux_test", sessions: [
    { personaId: "novice", taskId: "open_more", feature: "navigation", completed: true, durationMs: 1000, taps: 2, navigationErrors: 0, frustrationSignals: 0, accessibilityViolations: [], overflow: [], persistentStateVerified: true, evidence: "browser task open_more" },
    { personaId: "small_screen", taskId: "open_train", feature: "workout", completed: false, durationMs: 1200, taps: 4, navigationErrors: 1, frustrationSignals: 1, accessibilityViolations: ["button#start"], overflow: ["div"], persistentStateVerified: false, evidence: "browser task open_train" },
  ]});
  assert.equal(report.ok, true);
  assert.equal(report.metrics.taskCompletionRate, 0.5);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].actualClass, "accessibility_violation");
  assert.match(report.findings[0].evidence, /small-targets=button#start/);

  const focused = normalizeUxReport({ campaignId: "ux_focus", sessions: [{ personaId: "p", taskId: "t", feature: "settings", completed: true, durationMs: 1, taps: 1, navigationErrors: 0, frustrationSignals: 0, accessibilityViolations: [], overflow: [], persistentStateVerified: true, focusSelector: "#weekChip", focusTargetPass: false, evidence: "focus target" }] });
  assert.equal(focused.findings[0].actualClass, "focus_target_failed");
  assert.equal(focused.metrics.accessibilityPassRate, 0);
  assert.ok(!JSON.stringify(report).includes("customer@example.com"));
});

test("UX ledger persists aggregate metrics for Owner Center", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-ux-ledger-"));
  try {
    const ledger = createAutonomousUxLedger(dir);
    const saved = ledger.record({ campaignId: "ux_saved", sessions: [{ personaId: "p", taskId: "t", feature: "navigation", completed: true, durationMs: 1, taps: 1, navigationErrors: 0, frustrationSignals: 0, accessibilityViolations: [], overflow: [], persistentStateVerified: true, evidence: "browser task t" }] });
    assert.equal(saved.ok, true);
    const restored = createAutonomousUxLedger(dir).status();
    assert.equal(restored.campaigns, 1);
    assert.equal(restored.metrics.taskCompletionRate, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("browser UX evaluator uses deterministic navigation and ignores inline controls", () => {
  assert.match(uxBrowser, /nav\.tabs a\[href\]/);
  assert.doesNotMatch(uxBrowser, /main a\[href\^='#'\]/);
  assert.match(uxBrowser, /:not\(\[type=checkbox\]\):not\(\[type=radio\]\)/);
  assert.match(uxBrowser, /:not\(\.fp-link\):not\(\.fp-inline\)/);
  assert.match(uxBrowser, /e\.tagName === 'A' && s\.display === 'inline'/);
  assert.match(uxBrowser, /\.settings-shortcuts,\.fuel-tools,\.lib-chips/);
});
