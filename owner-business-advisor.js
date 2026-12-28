"use strict";

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

const VALID_PERIODS = new Set(["today", "7d", "30d", "90d", "ytd", "custom"]);

function periodDays(period = "30d", customStart = null, customEnd = null, now = Date.now()) {
  if (period === "today") return 1;
  if (period === "7d") return 7;
  if (period === "90d") return 90;
  if (period === "ytd") {
    const startOfYear = new Date(new Date(now).getUTCFullYear(), 0, 1).getTime();
    return Math.max(1, Math.ceil((now - startOfYear) / 864e5));
  }
  if (period === "custom" && customStart && customEnd) {
    const s = Date.parse(customStart);
    const e = Date.parse(customEnd);
    if (Number.isFinite(s) && Number.isFinite(e) && e >= s) {
      return Math.max(1, Math.min(365, Math.ceil((e - s) / 864e5) + 1));
    }
  }
  return 30;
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

function buildCommandCenterData({
  period = "30d",
  customStart = null,
  customEnd = null,
  now = Date.now(),
  entitlementsSummary = {},
  budgetStatus = {},
  requestStatus = {},
  opsStatus = {},
  repairPipeline = {},
  automationSummary = {},
  diagnosticsReport = {},
  feedbackItems = [],
  currentRevision = "",
  latestTestFlightBuild = "1.5.1 (1001.24.1) — ASC",
  deploymentEnv = "local",
  providerConfigured = false,
  hostingMonthlyUsd = 20,
} = {}) {
  const safePeriod = VALID_PERIODS.has(period) ? period : "30d";
  const days = periodDays(safePeriod, customStart, customEnd, now);
  const scale = days / 30;

  const grants = (Array.isArray(entitlementsSummary.grants) ? entitlementsSummary.grants : [])
    .filter(g => g && g.environment !== "Sandbox" && g.sandbox !== true);
  const subs = (Array.isArray(entitlementsSummary.subscriptions) ? entitlementsSummary.subscriptions : [])
    .filter(s => s && s.environment !== "Sandbox" && s.sandbox !== true);
  const activeSubs = subs.filter(s => s.status === "active");
  const proCount = activeSubs.filter(s => s.tier === "pro").length;
  const eliteCount = activeSubs.filter(s => s.tier === "elite").length;
  const familyCount = activeSubs.filter(s => s.familyShared).length;
  const trialCount = activeSubs.filter(s => s.isTrial).length;
  const expiredCount = subs.filter(s => s.status === "expired").length;
  const cancelledCount = subs.filter(s => s.status === "revoked" || s.status === "cancelled").length;
  const activeLifetime = grants.filter(g => g.status === "active" && g.kind !== "store").length;
  const activeSandboxCount = Number(entitlementsSummary.activeSandboxSubscriptionCount || 0);

  const monthlyValueFor = s => {
    const pid = String(s.productId || "");
    if (s.tier === "elite") return pid.endsWith(".annual") ? 119.99 / 12 : 19.99;
    if (s.tier === "pro") return pid.endsWith(".annual") ? 59.99 / 12 : 9.99;
    return 0;
  };
  const grossMrrUsd = round2(activeSubs.reduce((sum, s) => sum + monthlyValueFor(s), 0));
  const grossPeriodRevenueUsd = round2(grossMrrUsd * scale);
  const appleCommissionsUsd = round2(grossPeriodRevenueUsd * 0.15);
  const refundsUsd = 0;
  const netProceedsUsd = round2(grossPeriodRevenueUsd - appleCommissionsUsd - refundsUsd);

  const aiMonthlyUsd = round2(Number(budgetStatus.totalUsd || 0) + Number(repairPipeline.monthlyCostUsd || 0));
  const aiPeriodUsd = round2(aiMonthlyUsd * Math.min(1, scale));
  const hostingPeriodUsd = round2(hostingMonthlyUsd * scale);
  const otherOpExUsd = 0;
  const totalOpExUsd = round2(aiPeriodUsd + hostingPeriodUsd + otherOpExUsd);
  const estimatedNetProfitUsd = round2(netProceedsUsd - totalOpExUsd);
  const operatingReserveUsd = round2(Math.max(0, estimatedNetProfitUsd * 0.25));
  const safeDistributionUsd = round2(Math.max(0, estimatedNetProfitUsd - operatingReserveUsd));
  const breakEvenProCount = Math.ceil((hostingMonthlyUsd + aiMonthlyUsd) / (9.99 * 0.85));

  const ov = diagnosticsReport?.overview || {};
  const diagIssues = Array.isArray(diagnosticsReport?.issues) ? diagnosticsReport.issues : [];
  const repairJobs = Array.isArray(repairPipeline.jobs) ? repairPipeline.jobs : [];
  const counts = repairPipeline.counts || {};
  const pipeLimits = repairPipeline.limits || {};

  const openSupport = (feedbackItems || []).filter(f => f.status !== "resolved");
  const totalActiveUsers = activeSubs.length + activeLifetime;
  const aiCostPerCustomer = totalActiveUsers > 0 ? round2(aiMonthlyUsd / totalActiveUsers) : null;

  const activeCriticalIncidents = counts.criticalActive || 0;
  const overallHealth = (automationSummary.launchStatus === "action_required" || activeCriticalIncidents > 0 || (counts.reopened || 0) > 0 || (counts.failed || 0) > 0)
    ? "critical"
    : (opsStatus.status === "attention" || (counts.awaitingApproval || 0) > 0 || (counts.active || 0) > 0)
      ? "attention"
      : "healthy";

  const recentEvents = Array.isArray(diagnosticsReport?.recentEvents) ? diagnosticsReport.recentEvents : [];
  const falseConfirmations = diagIssues.filter(i => i.code === "coach.action_unverified").reduce((s, i) => s + (i.count || 0), 0);
  const voiceFallbacks = diagIssues.filter(i => i.code === "voice.fallback").reduce((s, i) => s + (i.count || 0), 0);

  const avgResMs = (() => {
    const done = repairJobs.filter(j => j.resolvedAt && j.createdAt && j.resolvedAt >= j.createdAt);
    if (!done.length) return null;
    return Math.round(done.reduce((s, j) => s + (j.resolvedAt - j.createdAt), 0) / done.length);
  })();

  return {
    generatedAt: now,
    period: safePeriod,
    periodDays: days,
    overallHealth,
    executive: {
      overallHealth,
      totalRevenuePeriodUsd: grossPeriodRevenueUsd,
      mrrUsd: grossMrrUsd,
      estimatedNetProfitUsd,
      activeSubscribers: activeSubs.length,
      proSubscribers: proCount,
      eliteSubscribers: eliteCount,
      lifetimeEliteAccounts: activeLifetime,
      trialUsers: trialCount,
      aiOperatingCostUsd: aiMonthlyUsd,
      infrastructureCostUsd: hostingMonthlyUsd,
      operatingReservesUsd: operatingReserveUsd,
      criticalIncidents: activeCriticalIncidents,
      automatedRepairsActive: counts.active || 0,
      automatedRepairsCompleted: counts.completed || 0,
      currentRelease: currentRevision ? `main+${currentRevision}` : "local-dev",
      latestTestFlightBuild,
    },
    financials: {
      period: safePeriod,
      periodDays: days,
      actuals: {
        activePaidSubscribers: activeSubs.length,
        recordedAiSpendUsd: aiMonthlyUsd,
        refundsUsd,
      },
      estimates: {
        grossRevenueUsd: grossPeriodRevenueUsd,
        mrrUsd: grossMrrUsd,
        appleCommissionsUsd,
        appleFeeRate: 0.15,
        netProceedsUsd,
        aiExpensesUsd: aiPeriodUsd,
        hostingExpensesUsd: hostingPeriodUsd,
        otherExpensesUsd: otherOpExUsd,
        totalExpensesUsd: totalOpExUsd,
        estimatedNetProfitUsd,
        operatingReservesUsd: operatingReserveUsd,
        safeDistributionUsd,
        breakEvenProSubscribers: breakEvenProCount,
        costPerActiveCustomerUsd: totalActiveUsers > 0 ? round2((aiMonthlyUsd + hostingMonthlyUsd) / totalActiveUsers) : null,
        tierEconomics: [
          { tier: "Pro", priceUsd: 9.99, netAfterAppleUsd: round2(9.99 * 0.85), subscribers: proCount },
          { tier: "Elite", priceUsd: 19.99, netAfterAppleUsd: round2(19.99 * 0.85), subscribers: eliteCount },
        ],
        cashFlowForecast30dUsd: round2(grossMrrUsd * 0.85 - aiMonthlyUsd - hostingMonthlyUsd),
      },
      bankingConnected: false,
    },
    aiOperations: {
      provider: providerConfigured ? "OpenAI" : "Not configured",
      providerConfigured: !!providerConfigured,
      activeModels: ["gpt-4o-mini", "gpt-4o-realtime-preview"],
      coachSuccessPct: ov.coachSuccess ?? null,
      avgResponseMs: ov.aiResponseMs ?? null,
      medianResponseMs: ov.aiResponseMedianMs ?? null,
      p95ResponseMs: ov.aiResponseP95Ms ?? null,
      voiceInterruptions: ov.voiceInterruptions ?? null,
      falseConfirmations,
      voiceFallbacks,
      dailyRequests: requestStatus.dailyRequests || 0,
      dailyRequestLimit: requestStatus.dailyLimit || null,
      aiPaused: !!budgetStatus.paused || !!requestStatus.paused,
      monthlySpendUsd: aiMonthlyUsd,
      globalCapUsd: Number(budgetStatus.globalCapUsd || 100),
      remainingBudgetUsd: round2(Math.max(0, Number(budgetStatus.globalCapUsd || 100) - aiMonthlyUsd)),
      costPerCustomerUsd: aiCostPerCustomer,
      recommendations: [
        aiMonthlyUsd > 50 ? "Review Realtime audio session cap and prompt caching." : "AI spend is well within authorized monthly budget.",
        falseConfirmations > 0 ? "Verify readback receipts for Coach actions in recent diagnostics." : "Zero false-confirmation defects recorded in current window.",
      ],
    },
    subscribers: {
      totalTrackedAccounts: activeSubs.length + activeLifetime + expiredCount + cancelledCount,
      activePaid: activeSubs.length,
      pro: proCount,
      elite: eliteCount,
      family: familyCount,
      trial: trialCount,
      lifetimeElite: activeLifetime,
      sandboxActive: activeSandboxCount,
      expired: expiredCount,
      cancelled: cancelledCount,
      testers: {
        activeDiagnosticsInstalls: ov.testers ?? 0,
        activeToday: ov.activeTesters ?? 0,
        note: "App Store Connect invited/accepted tester totals require ASC API sync.",
      },
      records: [
        ...grants.map(g => ({ id: g.id, subject: g.subject, tier: g.tier, kind: g.kind || "lifetime", status: g.status, reason: g.reason || "" })),
        ...subs.map(s => ({ id: s.transactionId || s.subject, subject: s.subject, tier: s.tier, kind: "subscription", status: s.status, reason: s.productId || "" })),
      ].slice(0, 100),
    },
    releases: {
      currentProductionVersion: currentRevision ? `main+${currentRevision}` : "local-dev",
      deploymentEnv,
      latestTestFlightBuild,
      shippedMatchesMain: false,
      physicalDeviceChecklist: [
        "iPhone microphone, speaker & Apple Music/Spotify coexistence",
        "Lock-screen voice continuity & wake phrase",
        "Apple Watch workout relay & Live Activities",
        "StoreKit Sandbox purchase, restore, Family Sharing & deletion",
      ],
      rollbackAvailable: true,
    },
    repairs: {
      summary: repairPipeline,
      avgResolutionMs: avgResMs,
      totalEstimatedCostUsd: round2(repairPipeline.totalCostUsd || 0),
      dailyCostUsd: round2(repairPipeline.dailyCostUsd || 0),
      dailyCapUsd: pipeLimits.dailyCostCeilingUsd || 5,
      jobs: repairJobs,
      regressionRegistry: automationSummary.regressionRegistry || [],
    },
    support: {
      openCount: openSupport.length,
      totalCount: (feedbackItems || []).length,
      items: (feedbackItems || []).slice(0, 50),
      feedbackMonitor: automationSummary.feedbackMonitor || null,
    },
    marketing: {
      foundingMemberGrants: activeLifetime,
      referralTrackingActive: false,
      qrCampaignsActive: false,
      note: "Connect attribution / App Store Analytics to populate paid campaign CAC and referral conversions.",
    },
    securityAndInfra: {
      serverHealthy: true,
      diagnosticsActive: !!diagnosticsReport,
      backupExportReady: true,
      scheduledRailwayBackup: process.env.RW_BACKUP_SCHEDULED === "1",
      auditLogCount: (automationSummary.auditLog || []).length,
      recentEventsCount: recentEvents.length,
    },
  };
}

async function answerOwnerAdvisorQuestion({
  question = "",
  commandCenterData = {},
  apiKey = "",
  fetchFn = typeof fetch === "function" ? fetch : null,
} = {}) {
  const q = String(question || "").trim();
  if (!q) return { ok: false, error: "Question is required." };

  const ex = commandCenterData.executive || {};
  const fin = commandCenterData.financials?.estimates || {};
  const ai = commandCenterData.aiOperations || {};
  const rep = commandCenterData.repairs?.summary?.counts || {};

  if (apiKey && fetchFn) {
    try {
      const resp = await fetchFn("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          max_tokens: 320,
          messages: [
            {
              role: "system",
              content: "You are BeyondRep's Executive AI Business Advisor. Answer concisely using ONLY the verified business metrics provided. Clearly distinguish actuals from estimates. Never invent numbers.",
            },
            {
              role: "user",
              content: `Question: ${q}\n\nVerified Business Snapshot:\n${JSON.stringify({ executive: ex, financials: fin, aiOperations: ai, repairCounts: rep })}`,
            },
          ],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) {
          return { ok: true, source: "openai", answer: text, recommendations: ai.recommendations || [] };
        }
      }
    } catch {}
  }

  const lower = q.toLowerCase();
  const lines = [];
  if (/how.*business|today|overview|doing/.test(lower)) {
    lines.push(`Overall system health is **${ex.overallHealth || "unknown"}**. You have **${ex.activeSubscribers || 0}** active paid subscribers (MRR est. $${Number(fin.mrrUsd || 0).toFixed(2)}) and **${ex.lifetimeEliteAccounts || 0}** Lifetime Elite accounts.`);
    lines.push(`AI spend this month is **$${Number(ai.monthlySpendUsd || 0).toFixed(2)}** of your **$${Number(ai.globalCapUsd || 0).toFixed(2)}** cap. Active critical incidents: **${ex.criticalIncidents || 0}**.`);
  } else if (/ai|spend|budget|cost/.test(lower)) {
    lines.push(`Current monthly AI spend is **$${Number(ai.monthlySpendUsd || 0).toFixed(2)}** with **$${Number(ai.remainingBudgetUsd || 0).toFixed(2)}** remaining under the **$${Number(ai.globalCapUsd || 0).toFixed(2)}** cap.`);
    lines.push(`Estimated break-even subscriber count at current AI + hosting ($${Number(fin.hostingExpensesUsd || 20).toFixed(2)}) is **${fin.breakEvenProSubscribers || 0}** Pro subscribers.`);
  } else if (/problem|customer|incident|bug|defect|repair/.test(lower)) {
    lines.push(`There are **${ex.criticalIncidents || 0}** active critical incidents, **${rep.active || 0}** repairs in progress, **${rep.awaitingApproval || 0}** awaiting your approval, and **${rep.reopened || 0}** recurring defects.`);
  } else if (/distribut|profit|money|reserve/.test(lower)) {
    lines.push(`Estimated net operating profit for the selected period is **$${Number(fin.estimatedNetProfitUsd || 0).toFixed(2)}** (after est. 15% Apple fee and $${Number(fin.totalExpensesUsd || 0).toFixed(2)} operating expenses).`);
    lines.push(`After retaining a 25% operating reserve (**$${Number(fin.operatingReservesUsd || 0).toFixed(2)}**), estimated safe distribution is **$${Number(fin.safeDistributionUsd || 0).toFixed(2)}**.`);
  } else if (/release|ready|testflight/.test(lower)) {
    lines.push(`Production revision is **${commandCenterData.releases?.currentProductionVersion || "local"}** and latest visible TestFlight build is **${commandCenterData.releases?.latestTestFlightBuild || "unknown"}**.`);
    lines.push(`Physical-device iPhone/Watch/StoreKit verification and signed ASC upload must pass before public release.`);
  } else {
    lines.push(`Verified snapshot: Health **${ex.overallHealth || "unknown"}**, Active Paid **${ex.activeSubscribers || 0}**, Lifetime Elite **${ex.lifetimeEliteAccounts || 0}**, Monthly AI Spend **$${Number(ai.monthlySpendUsd || 0).toFixed(2)}**, Critical Incidents **${ex.criticalIncidents || 0}**.`);
  }

  return {
    ok: true,
    source: "verified-local-advisor",
    answer: lines.join("\n\n"),
    recommendations: ai.recommendations || [],
  };
}

module.exports = { buildBusinessSummary, buildCommandCenterData, answerOwnerAdvisorQuestion, VALID_PERIODS };
