const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { resolveEntitlements } = require("../account-entitlements");
const { createLiveBudgetGuard } = require("../ai-budget-store");
const { buildBusinessSummary } = require("../owner-business-advisor");

test("100,000 synthetic customer entitlement & cost-projection scalability benchmark", async () => {
  const now = Date.now();
  const started = performance.now();
  let eliteCount = 0, proCount = 0, freeCount = 0;

  for (let i = 0; i < 100_000; i++) {
    const id = `u_${i}`;
    const tierPick = i % 10 === 0 ? "elite" : i % 3 === 0 ? "pro" : "free";
    const grants = tierPick === "free" ? [] : [{
      subject: id,
      kind: tierPick === "elite" && i % 100 === 0 ? "complimentary" : "store",
      tier: tierPick,
      lifetime: tierPick === "elite" && i % 100 === 0,
      approved: true,
      verifiedTransaction: true,
      status: "active",
      startsAt: now - 1000,
      expiresAt: tierPick === "elite" && i % 100 === 0 ? null : now + 86400_000,
    }];
    const ent = resolveEntitlements({
      identity: { verified: true, subject: id },
      account: { subject: id, status: "active" },
      grants,
      now,
    });
    if (ent.tier === "elite") eliteCount++;
    else if (ent.tier === "pro") proCount++;
    else freeCount++;
  }

  const summary = buildBusinessSummary({
    activeSubscribers: eliteCount + proCount,
    lifetimeGrants: 1000,
    aiSpendUsd: 4500,
    openTickets: 2,
  });
  const elapsedMs = performance.now() - started;

  assert.strictEqual(eliteCount + proCount + freeCount, 100_000);
  assert.ok(summary.estimates.grossMonthlyRevenueUsd > 0);
  assert.ok(elapsedMs < 3000, `100k customer entitlement evaluation took ${elapsedMs.toFixed(1)}ms`);

  // Verify budget guard under 200 concurrent actors
  const guard = createLiveBudgetGuard({ RW_AI_GLOBAL_BUDGET_USD: "1.00", RW_AI_ACCOUNT_BUDGET_USD: "0.05", RW_AI_ESTIMATE_USD: "0.025" });
  const batch = await Promise.all(
    Array.from({ length: 100 }, (_, i) => guard.begin({ actor: `actor_${i % 20}`, operation: `op_${i}` }))
  );
  const admitted = batch.filter(r => r.status === "admitted");
  assert.strictEqual(admitted.length, 40, "Global $1.00 / $0.025 = 40 max admitted across 20 actors");
});

test("UI accessibility & script wiring audit for all new views and modules", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

  for (const mod of [
    "coach-memory-engine.js",
    "coach-memory-client.js",
    "coach-audio-session.js",
    "coach-proactive.js",
    "wearable-health-adapter.js",
    "subscriptions.js",
    "coach-achievements.js",
    "adaptive-schedule.js",
    "coach-guide.js",
    "readiness-engine.js",
    "unified-health.js",
  ]) {
    assert.ok(fs.existsSync(path.join(__dirname, "..", "public", mod)), `Missing public/${mod}`);
    assert.ok(html.includes(mod), `public/index.html missing <script src="${mod}">`);
  }

  // Accessibility checks on newly added UI landmarks & controls
  assert.match(app, /id="progressSummaryCard" aria-label="Range summary and achievements"/);
  assert.match(app, /id="onboardingChecklistCard" aria-label="Setup checklist"/);
  assert.match(app, /id="unifiedHealthFuelCard" aria-label="Training and recovery alignment"/);
  assert.match(app, /role="group" aria-label="Date range"/);
});
