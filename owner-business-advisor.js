"use strict";

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function buildBusinessSummary({
  activeSubscribers = 0,
  lifetimeGrants = 0,
  aiSpendUsd = 0,
  hostingUsd = 20,
  arpuUsd = 14.99,
  appleFeeRate = 0.15,
  openTickets = 0,
} = {}) {
  const paid = Math.max(0, Number(activeSubscribers) || 0);
  const lifetime = Math.max(0, Number(lifetimeGrants) || 0);
  const aiCost = Math.max(0, Number(aiSpendUsd) || 0);
  const hosting = Math.max(0, Number(hostingUsd) || 0);

  const grossMonthlyRevenueUsd = round2(paid * arpuUsd);
  const netProceedsUsd = round2(grossMonthlyRevenueUsd * (1 - appleFeeRate));
  const totalOperatingExpenseUsd = round2(aiCost + hosting);
  const estimatedMonthlyProfitUsd = round2(netProceedsUsd - totalOperatingExpenseUsd);
  const reserveRecommendationUsd = round2(Math.max(0, estimatedMonthlyProfitUsd * 0.25));
  const aiCostPerActiveUserUsd = (paid + lifetime) > 0 ? round2(aiCost / (paid + lifetime)) : null;

  const advisories = [];
  if (paid > 0 && aiCost > netProceedsUsd * 0.4) {
    advisories.push({
      id: "ai_margin_watch",
      severity: "warning",
      title: "AI spend exceeds 40% of estimated net subscription proceeds",
      recommendation: "Tighten context budgeting or model routing for high-volume tiers.",
    });
  }
  if (openTickets >= 5) {
    advisories.push({
      id: "support_escalation",
      severity: "attention",
      title: `${openTickets} open customer support tickets`,
      recommendation: "Triage top recurring issues in Owner Center -> Customer Support.",
    });
  }
  if (!advisories.length) {
    advisories.push({
      id: "ops_steady",
      severity: "info",
      title: "Operations within normal thresholds",
      recommendation: "No manual intervention needed today.",
    });
  }

  return {
    actuals: {
      activeSubscribers: paid,
      lifetimeGrants: lifetime,
      recordedAiSpendUsd: round2(aiCost),
      openSupportTickets: openTickets,
    },
    estimates: {
      assumedArpuUsd: arpuUsd,
      assumedAppleFeeRate: appleFeeRate,
      grossMonthlyRevenueUsd,
      netProceedsUsd,
      estimatedHostingUsd: hosting,
      totalOperatingExpenseUsd,
      estimatedMonthlyProfitUsd,
      reserveRecommendationUsd,
      aiCostPerActiveUserUsd,
    },
    advisories,
  };
}

module.exports = { buildBusinessSummary };
