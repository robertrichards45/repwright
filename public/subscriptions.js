// BeyondRep Subscription Presentation, Family Sharing Privacy, and Account Deletion Helpers (UMD).
// Pricing and billing transactions are governed by Apple StoreKit / server entitlements;
// this module never grants entitlements or alters server-approved tier rules.
(function (root) {
  "use strict";

  const TIERS = Object.freeze([
    {
      id: "essential",
      name: "Essential",
      priceLabel: "Free",
      productId: null,
      summary: "Complete workout logging, plans, timers, Apple Watch companion, and offline backups.",
      features: [
        "Unlimited workout logging & rest timers",
        "Saved training programs & exercise library",
        "Offline-first storage & manual backups",
        "Apple Watch workout companion",
      ],
    },
    {
      id: "pro",
      name: "Pro",
      priceLabel: "$9.99/month",
      productId: "com.beyondrep.pro.monthly",
      summary: "Adds AI Coach chat, proactive briefings, adaptive scheduling, and nutrition insights.",
      features: [
        "Everything in Essential",
        "AI Coach typed & voice conversations",
        "Proactive daily & weekly briefings",
        "Adaptive shift-friendly scheduling",
      ],
    },
    {
      id: "elite",
      name: "Elite",
      priceLabel: "$19.99/month",
      productId: "com.beyondrep.elite.monthly",
      summary: "Full hands-free Realtime Live Coach, persistent cross-device memory, and priority AI access.",
      features: [
        "Everything in Pro",
        "Hands-free Realtime Live Voice Coach",
        "Persistent cross-device Coach memory",
        "Priority AI capacity & advanced analytics",
      ],
    },
  ]);

  const FAMILY_SHARING_PRIVACY = Object.freeze({
    supported: true,
    sharesEntitlementOnly: true,
    isolatedData: Object.freeze([
      "Coach memory & conversation summaries",
      "Workout history & personal records",
      "Apple Health & wearable metrics",
      "Nutrition & body measurements",
    ]),
  });

  function formatEntitlementStatus({ tier = "free", source = "none", familyShared = false, lifetime = false, expiresAt = null } = {}) {
    const isLifetimeElite = tier === "elite" && (lifetime === true || source === "complimentary" || source === "founder");
    return {
      tier,
      source,
      isLifetimeElite,
      familyShared: !!familyShared,
      autoConvertedToPaid: false,
      renewalDisclosure: isLifetimeElite
        ? "Complimentary Lifetime Elite access (account-bound, non-transferable, independent of App Store billing)."
        : tier === "free"
          ? "No active paid subscription. Subscriptions auto-renew through Apple unless canceled at least 24 hours before the end of the current period."
          : `Active ${tier.toUpperCase()} access${familyShared ? " via Family Sharing" : ""}. Manage or cancel anytime in iPhone Settings → Apple Account → Subscriptions.${expiresAt ? ` Current period ends ${new Date(expiresAt).toLocaleDateString()}.` : ""}`,
      familyPrivacyNote: "Family Sharing shares subscription eligibility only. Personal workouts, health metrics, and Coach memory remain strictly private to your account.",
    };
  }

  function buildAccountDeletionSummary({ workoutsCount = 0, memoriesCount = 0 } = {}) {
    return {
      requiresConfirmation: true,
      deletes: [
        "Account credentials & active device sessions",
        `Coach memory & conversation summaries (${memoriesCount} items)`,
        `Workout history & saved plans (${workoutsCount} sessions)`,
        "Nutrition, hydration, body measurements, and private notes",
      ],
      appleBillingNote: "Deleting your BeyondRep account removes your app data immediately. Active App Store subscriptions must still be canceled in Apple Account Subscriptions.",
    };
  }

  // The native bridge delivers {op, result} or {op, results}. A native success
  // carries a receipt for the server, never authority to change local tier.
  function decodeStoreKitResult(detail) {
    if (!detail || typeof detail !== "object") return null;
    const message = value => typeof value === "string" ? value.trim().slice(0, 240) : "";
    const receipt = value => value?.status === "purchased" &&
      typeof value.signedTransactionInfo === "string" && value.signedTransactionInfo.length > 0 &&
      value.signedTransactionInfo.length <= 12000 ? value.signedTransactionInfo : null;
    if (detail.op === "purchase") {
      const result = detail.result;
      if (result?.status === "cancelled") return { state:"cancelled", receipts:[] };
      if (result?.status === "pending") return { state:"pending", receipts:[] };
      if (result?.status === "failed") return { state:"failed", receipts:[], message:message(result.error) };
      const signed = receipt(result);
      return signed ? { state:"verify", receipts:[signed] } : null;
    }
    if (detail.op === "restore") {
      if (detail.restoreStatus === "unavailable") return { state:"failed", receipts:[], message:"Restoring purchases is unavailable in this build." };
      if (detail.restoreStatus === "failed") return { state:"failed", receipts:[], message:"Could not restore purchases from the App Store. Please try again." };
      if (detail.restoreStatus !== undefined && detail.restoreStatus !== "completed") return null;
      if (!Array.isArray(detail.results) || detail.results.length > 100) return null;
      const receipts = [...new Set(detail.results.map(receipt).filter(Boolean))];
      if (receipts.length) return { state:"verify", receipts };
      if (!detail.results.length) return { state:"empty", receipts:[] };
      return { state:"failed", receipts:[], message:"The App Store did not return a verifiable purchase. Please try again." };
    }
    return null;
  }

  const api = Object.freeze({
    TIERS,
    decodeStoreKitResult,
    FAMILY_SHARING_PRIVACY,
    formatEntitlementStatus,
    buildAccountDeletionSummary,
  });

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWSubscriptions = api;
})(typeof window !== "undefined" ? window : globalThis);
