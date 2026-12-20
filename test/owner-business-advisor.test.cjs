const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { buildBusinessSummary } = require("../owner-business-advisor");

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

  assert.match(swift, /signedTransactionInfo.*jwsRepresentation/);
  assert.match(mobileApp, /case 'storekitPurchase':/);
  assert.match(mobileApp, /case 'storekitRestore':/);
  assert.match(app, /data-storekit-buy="com\.beyondrep\.pro\.monthly"/);
  assert.match(app, /id="storekitRestoreBtn"/);
  assert.match(srv, /buildBusinessSummary\(/);
});
