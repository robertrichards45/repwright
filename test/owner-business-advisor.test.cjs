const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { buildBusinessSummary, buildCommandCenterData, answerOwnerAdvisorQuestion } = require("../owner-business-advisor");

test("buildBusinessSummary separates actuals from estimates and flags AI margin/support exceptions", () => {
  const healthy = buildBusinessSummary({ activeSubscribers: 100, lifetimeGrants: 5, aiSpendUsd: 50, openTickets: 1 });
  assert.strictEqual(healthy.actuals.activeSubscribers, 100);
  assert.strictEqual(healthy.estimates.grossMonthlyRevenueUsd, 1499);
  assert.strictEqual(healthy.advisories[0].id, "ops_steady");

  const alertCase = buildBusinessSummary({ activeSubscribers: 10, lifetimeGrants: 0, aiSpendUsd: 80, openTickets: 6 });
  assert.ok(alertCase.advisories.some(a => a.id === "ai_margin_watch"));
  assert.ok(alertCase.advisories.some(a => a.id === "support_escalation"));
});

test("app.js wires Owner Center ops alerts, customer support inbox, and Lifetime Elite controls", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(app, /id="ownerOpsAlerts"/);
  assert.match(app, /id="ownerSupportSection"/);
  assert.match(app, /id="ownerEntitlementsSection"/);
  assert.match(app, /api\/owner\/feedback\/status/);
  assert.match(app, /api\/owner\/entitlements\/grant/);
  assert.match(app, /api\/owner\/entitlements\/revoke/);
});

test("StoreKit purchase/restore bridge and Owner businessSummary are wired end-to-end", () => {
  const swift = fs.readFileSync(path.join(__dirname, "..", "mobile", "modules", "beyondrep-storekit", "ios", "BeyondRepStoreKitModule.swift"), "utf8");
  const mobileApp = fs.readFileSync(path.join(__dirname, "..", "mobile", "App.tsx"), "utf8");
  const srv = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

  assert.match(swift, /Self\.signed\(transaction, verification\.jwsRepresentation\)/);
  assert.match(mobileApp, /case 'storekitPurchase':/);
  assert.match(mobileApp, /case 'storekitRestore':/);
  assert.match(app, /planButton\("com\.beyondrep\.pro\.monthly"/);
  assert.match(app, /id="storekitRestoreBtn"/);
  assert.match(srv, /buildBusinessSummary\(/);
});

test("buildCommandCenterData, answerOwnerAdvisorQuestion, and RWOwnerCommandCenter render all 10 domains", async () => {
  const cc = buildCommandCenterData({
    period: "30d",
    entitlementsSummary: {
      subscriptions: [
        { subject: "u1", tier: "pro", status: "active", productId: "com.beyondrep.pro.monthly" },
        { subject: "u2", tier: "elite", status: "active", productId: "com.beyondrep.elite.monthly", familyShared: true },
      ],
      grants: [{ id: "g1", subject: "f1", tier: "elite", kind: "lifetime", status: "active", reason: "Founding tester" }],
    },
    budgetStatus: { totalUsd: 12.5, globalCapUsd: 100, paused: false },
    repairPipeline: { counts: { active: 1, completed: 2, criticalActive: 0, reopened: 0, awaitingApproval: 1 }, dailyCostUsd: 0.4, monthlyCostUsd: 1.2, limits: { dailyCostCeilingUsd: 5 }, jobs: [] },
    automationSummary: { launchStatus: "clear", pendingApprovalsCount: 1, approvals: [], regressionRegistry: [] },
  });

  assert.strictEqual(cc.executive.activeSubscribers, 2);
  assert.strictEqual(cc.executive.proSubscribers, 1);
  assert.strictEqual(cc.executive.eliteSubscribers, 1);
  assert.strictEqual(cc.executive.lifetimeEliteAccounts, 1);
  assert.strictEqual(cc.financials.estimates.mrrUsd, 34.98);
  assert.strictEqual(cc.subscribers.family, 1);

  const ans = await answerOwnerAdvisorQuestion({ question: "How is my business doing today?", commandCenterData: cc });
  assert.strictEqual(ans.ok, true);
  assert.match(ans.answer, /29\.98/);

  // Load client RWOwnerCommandCenter and render every tab
  const mod = require("../public/owner-command-center.js");
  assert.strictEqual(mod.SECTIONS.length, 10);
  for (const sec of mod.SECTIONS) {
    const html = mod.render({
      ownerData: { overview: { coachSuccess: 96, aiResponseMs: 1100, aiResponseP95Ms: 2200, testers: 4, activeTesters: 2 } },
      ownerOpsExtra: { commandCenter: cc, automation: cc.automation },
      state: { tab: sec.id, period: "30d", advisorMessages: [{ role: "user", text: "Status?" }, { role: "assistant", text: "Healthy" }] },
    });
    assert.match(html, /id="ownerCommandCenter"/);
  }
});
