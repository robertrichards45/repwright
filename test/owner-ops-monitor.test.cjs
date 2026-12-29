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


test("unavailable counters and configuration are not reported as verified healthy", () => {
  const missing = M.evaluateOperations({dailyRequests:null,dailyLimit:100,providerConfigured:false,coverageLimited:true});
  assert.equal(missing.status,"action_required");
  assert.ok(missing.alerts.some(a=>a.id==="provider_unconfigured"));
  assert.ok(missing.alerts.some(a=>a.id==="monitor_coverage"));
  assert.ok(!missing.alerts.some(a=>a.id.startsWith("daily_req")));
  const bounded=M.evaluateOperations({openSupportTickets:500,coverageLimited:true});
  assert.equal(bounded.status,"attention");
  assert.match(bounded.alerts.find(a=>a.id==="support_backlog").title,/500\+/);
});

test("unavailable spending ledger is a distinct critical owner alert even when the provider is configured",()=>{
  const unavailable=M.evaluateOperations({providerConfigured:true,budgetStorageAvailable:false});
  assert.equal(unavailable.status,"action_required");
  assert(unavailable.alerts.some(alert=>alert.id==="budget_storage_unavailable"&&alert.severity==="critical"));
  assert.equal(M.evaluateOperations({providerConfigured:true,budgetStorageAvailable:true}).status,"healthy");
});
