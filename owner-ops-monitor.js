"use strict";

// Exception-based Owner Center Operations & AI Cost-Control Monitor.
// Surfaces ONLY actionable exceptions (budget thresholds, error spikes, provider
// outages, expiring beta/tester grants) so the owner can manage BeyondRep
// without daily manual monitoring. Never exposes user health or chat data.

const WARN_RATIO = 0.8;
const CRIT_RATIO = 0.95;

function evaluateOperations({
  dailyRequests = 0,
  dailyLimit = 0,
  dailySpendUsd = 0,
  dailyBudgetUsd = 0,
  providerHealthy = true,
  providerConfigured = null,
  coverageLimited = false,
  aiPaused = false,
  budgetStorageAvailable = true,
  errorCount1h = 0,
  requestCount1h = 0,
  openSupportTickets = 0,
  expiringGrantsCount = 0,
} = {}) {
  const alerts = [];

  if (budgetStorageAvailable === false) {
    alerts.push({ id: "budget_storage_unavailable", severity: "critical", title: "AI spending ledger unavailable", action: "Restore or repair the verified spending ledger; do not reset it to bypass the allowance." });
  }
  if (aiPaused) {
    alerts.push({ id: "ai_paused", severity: "critical", title: "AI is currently paused", action: "Check emergency switch or provider quota in Owner Center." });
  } else if (providerConfigured === false) {
    alerts.push({ id: "provider_unconfigured", severity: "critical", title: "AI provider is not configured", action: "Check server-side provider configuration in Owner Center." });
  } else if (!providerHealthy) {
    alerts.push({ id: "provider_down", severity: "critical", title: "AI provider health check failing", action: "Verify OpenAI API key, billing, and status." });
  }

  if (dailyLimit > 0 && Number.isFinite(dailyRequests)) {
    const ratio = dailyRequests / dailyLimit;
    if (ratio >= CRIT_RATIO) {
      alerts.push({ id: "daily_req_crit", severity: "critical", title: `Daily AI request cap at ${Math.round(ratio * 100)}% (${dailyRequests}/${dailyLimit})`, action: "Review per-account limits or raise daily cap if expected traffic." });
    } else if (ratio >= WARN_RATIO) {
      alerts.push({ id: "daily_req_warn", severity: "warning", title: `Daily AI request cap at ${Math.round(ratio * 100)}% (${dailyRequests}/${dailyLimit})`, action: "Monitor request growth today." });
    }
  }

  if (dailyBudgetUsd > 0) {
    const ratio = dailySpendUsd / dailyBudgetUsd;
    if (ratio >= CRIT_RATIO) {
      alerts.push({ id: "spend_crit", severity: "critical", title: `Daily AI spend at $${dailySpendUsd.toFixed(2)} / $${dailyBudgetUsd.toFixed(2)}`, action: "Confirm budget or enable tighter model routing." });
    } else if (ratio >= WARN_RATIO) {
      alerts.push({ id: "spend_warn", severity: "warning", title: `Daily AI spend at ${Math.round(ratio * 100)}% ($${dailySpendUsd.toFixed(2)})`, action: "Watch high-cost Realtime/strong-tier usage." });
    }
  }

  if (requestCount1h >= 20 && errorCount1h / requestCount1h >= 0.15) {
    alerts.push({ id: "error_spike", severity: "critical", title: `High AI/app error rate (${errorCount1h}/${requestCount1h} in 1h)`, action: "Inspect sanitized diagnostics log." });
  }

  if (openSupportTickets > 0) {
    alerts.push({ id: "support_backlog", severity: "info", title: `${openSupportTickets === 500 ? "500+" : openSupportTickets} open tester/user report${openSupportTickets === 1 ? "" : "s"}`, action: "Review in Owner Center → Feedback." });
  }

  if (expiringGrantsCount > 0) {
    alerts.push({ id: "grants_expiring", severity: "info", title: `${expiringGrantsCount} beta/tester grant${expiringGrantsCount === 1 ? "" : "s"} expiring soon`, action: "Renew or transition in Owner Center." });
  }

  if (coverageLimited) {
    alerts.push({ id: "monitor_coverage", severity: "info", title: "Operational coverage is limited", action: "Request limits reflect this server process; provider health, actual daily spend, error rate, grant expiry and durable budget enforcement have not been verified." });
  }
  const hasCritical = alerts.some(a => a.severity === "critical");
  const hasWarning = alerts.some(a => a.severity === "warning");

  return {
    status: hasCritical ? "action_required" : (hasWarning || coverageLimited) ? "attention" : "healthy",
    exceptionCount: alerts.length,
    alerts,
  };
}

module.exports = { evaluateOperations, WARN_RATIO, CRIT_RATIO };
