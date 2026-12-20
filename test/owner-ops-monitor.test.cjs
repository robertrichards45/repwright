"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../owner-ops-monitor");

test("owner monitor stays quiet when healthy and surfaces actionable exceptions", () => {
  const ok = M.evaluateOperations({ dailyRequests: 100, dailyLimit: 1000, dailySpendUsd: 2.5, dailyBudgetUsd: 25 });
  assert.equal(ok.status, "healthy");
  assert.equal(ok.exceptionCount, 0);

  const warn = M.evaluateOperations({ dailyRequests: 850, dailyLimit: 1000, dailySpendUsd: 21, dailyBudgetUsd: 25 });
  assert.equal(warn.status, "attention");
  assert.equal(warn.alerts.length, 2);

  const crit = M.evaluateOperations({
    aiPaused: true,
    dailyRequests: 980,
    dailyLimit: 1000,
    errorCount1h: 6,
    requestCount1h: 30,
    openSupportTickets: 2,
  });
  assert.equal(crit.status, "action_required");
  assert.ok(crit.alerts.some(a => a.id === "ai_paused"));
  assert.ok(crit.alerts.some(a => a.id === "daily_req_crit"));
  assert.ok(crit.alerts.some(a => a.id === "error_spike"));
  assert.ok(crit.alerts.some(a => a.id === "support_backlog"));
});
