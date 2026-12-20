"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../public/subscriptions");
const { resolveEntitlements } = require("../account-entitlements");

test("subscription tiers cover Essential, Pro, and Elite with transparent disclosures", () => {
  assert.deepEqual(S.TIERS.map(t => t.id), ["essential", "pro", "elite"]);
  assert.deepEqual(S.TIERS.map(t => t.priceLabel), ["Free", "$9.99/month", "$19.99/month"]);
  assert.equal(S.TIERS[1].productId, "com.beyondrep.pro.monthly");
  assert.equal(S.TIERS[2].productId, "com.beyondrep.elite.monthly");
  const free = S.formatEntitlementStatus({ tier: "free" });
  assert.match(free.renewalDisclosure, /auto-renew through Apple/i);
  assert.match(free.renewalDisclosure, /24 hours/);

  const pro = S.formatEntitlementStatus({ tier: "pro", source: "store", familyShared: true });
  assert.equal(pro.familyShared, true);
  assert.match(pro.familyPrivacyNote, /remain strictly private/i);
});

test("lifetime Elite tester access is preserved and never auto-converted to paid", () => {
  const now = Date.UTC(2026, 11, 19);
  const identity = { subject: "tester-1", verified: true };
  const account = { subject: "tester-1", status: "active" };
  const grants = [
    { kind: "complimentary", subject: "tester-1", status: "active", approved: true, tier: "elite", startsAt: now - 1000, expiresAt: null, lifetime: true },
    { kind: "store", subject: "tester-1", status: "active", verifiedTransaction: true, tier: "pro", startsAt: now - 1000, expiresAt: now + 86400000 },
  ];
  const resolved = resolveEntitlements({ identity, account, grants, now });
  assert.equal(resolved.tier, "elite");
  assert.equal(resolved.source, "complimentary");

  const status = S.formatEntitlementStatus({ ...resolved, lifetime: true });
  assert.equal(status.isLifetimeElite, true);
  assert.equal(status.autoConvertedToPaid, false);
  assert.match(status.renewalDisclosure, /Lifetime Elite/i);
});

test("Family Sharing strictly isolates personal fitness data and account deletion summarizes scope", () => {
  assert.equal(S.FAMILY_SHARING_PRIVACY.sharesEntitlementOnly, true);
  assert.ok(S.FAMILY_SHARING_PRIVACY.isolatedData.some(x => /Coach memory/i.test(x)));
  const del = S.buildAccountDeletionSummary({ workoutsCount: 12, memoriesCount: 8 });
  assert.equal(del.requiresConfirmation, true);
  assert.ok(del.deletes.some(d => /12 sessions/.test(d)));
  assert.match(del.appleBillingNote, /Apple Account Subscriptions/i);
});
