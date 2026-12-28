// BeyondRep Subscription Presentation, Family Sharing Privacy, and Account Deletion Helpers (UMD).
// Pricing and billing transactions are governed by Apple StoreKit / server entitlements;
// this module never grants entitlements or alters server-approved tier rules.
(function (root) {
  "use strict";

  // Plan structure & fallback reference copy. On iOS, live localized prices, subscription lengths,
  // and introductory-offer (7-day Pro trial) eligibility always come from StoreKit Product.products(for:).
  // AI allowances match plan-limits.js and monthly AI fair-use caps on the server.
  const TIERS = Object.freeze([
    {
      id: "essential",
      name: "Essential",
      priceLabel: "Free",
      productId: null,
      summary: "Complete workout logging, plans, timers, Apple Watch companion, offline backups, and a taste of the AI Coach.",
      features: [
        "Unlimited workout logging & rest timers",
        "Saved training programs & exercise library",
        "Offline-first storage & manual backups",
        "Apple Watch workout companion",
        "Try the AI Coach: 5 messages a week",
      ],
    },
    {
      id: "pro",
      name: "Pro",
      priceLabel: "$9.99/month",
      productId: "com.beyondrep.pro.monthly",
      annualPriceLabel: "$59.99/year",
      annualProductId: "com.beyondrep.pro.annual",
      annualSavingsLabel: "Save 50%",
      trialLabel: "7-day free trial (eligible new subscribers)",
      summary: "Full AI Coach by text and voice messages (monthly fair-use AI cap applies), proactive briefings, adaptive scheduling, and nutrition insights.",
      features: [
        "Everything in Essential",
        "Full AI Coach — typed & voice messages (monthly fair-use cap)",
        "Proactive daily & weekly briefings",
        "Adaptive shift-friendly scheduling",
      ],
    },
    {
      id: "elite",
      name: "Elite",
      priceLabel: "$19.99/month",
      productId: "com.beyondrep.elite.monthly",
      annualPriceLabel: "$119.99/year",
      annualProductId: "com.beyondrep.elite.annual",
      annualSavingsLabel: "Save 50%",
      summary: "Talk to your Coach hands-free while you train: a live voice coach in your ear, plus everything in Pro (monthly fair-use AI cap applies).",
      features: [
        "Hands-free live voice Coach during workouts",
        "Up to 60 live voice sessions a month (within monthly AI fair-use cap)",
        "Everything in Pro",
      ],
    },
  ]);

  const AUTO_RENEWAL_DISCLOSURE =
    "Payment is charged to your Apple Account at confirmation of purchase. Subscriptions automatically renew for the same price and period unless canceled at least 24 hours before the end of the current period. Manage or cancel anytime in Apple Account Subscriptions.";

  const AI_CAP_DISCLOSURE =
    "All plans include a monthly AI fair-use cap. If you reach your monthly cap, cloud AI features pause until the 1st of the next month (or until you upgrade). Workout logging, saved plans, timers, Apple Health sync, and on-device controls keep working normally.";

  const FAMILY_SHARING_PRIVACY = Object.freeze({
    supported: true,
    sharesEntitlementOnly: true,
    note: "Family Sharing shares subscription eligibility only. Personal workouts, health metrics, and Coach memory remain strictly private to your account.",
    isolatedData: Object.freeze([
      "Coach memory & conversation summaries",
      "Workout history & personal records",
      "Apple Health & wearable metrics",
      "Nutrition & body measurements",
    ]),
  });

  function formatPeriodLabel(unit, value = 1) {
    const n = Number.isInteger(value) && value > 0 ? value : 1;
    const u = String(unit || "").toLowerCase();
    if (!["day", "week", "month", "year"].includes(u)) return "";
    return n === 1 ? `1 ${u}` : `${n} ${u}s`;
  }

  function formatShortPeriod(unit, value = 1) {
    const n = Number.isInteger(value) && value > 0 ? value : 1;
    const u = String(unit || "").toLowerCase();
    if (u === "year" && n === 1) return "year";
    if (u === "month" && n === 1) return "month";
    if (u === "week" && n === 1) return "week";
    if (u === "day" && n === 1) return "day";
    return formatPeriodLabel(u, n);
  }

  // Only show the 7-day Pro free trial when StoreKit explicitly confirms isEligibleForIntroOffer === true.
  function formatIntroTrialText(storeProduct) {
    if (!storeProduct || storeProduct.isEligibleForIntroOffer !== true) return "";
    const intro = storeProduct.introOffer;
    if (intro && intro.paymentMode === "freeTrial") {
      const len = formatPeriodLabel(intro.periodUnit, intro.periodValue * (intro.periodCount || 1));
      if (len) return `${len} free trial`;
    }
    if (String(storeProduct.id || "").startsWith("com.beyondrep.pro.")) {
      return "7-day free trial";
    }
    return "";
  }

  function formatStoreKitButtonLabel({ productId, fallbackName, storeProduct, loading = false } = {}) {
    if (storeProduct && storeProduct.displayPrice) {
      const period = formatShortPeriod(
        storeProduct.subscriptionPeriodUnit || (String(productId).endsWith(".annual") ? "year" : "month"),
        storeProduct.subscriptionPeriodValue || 1
      );
      const trial = formatIntroTrialText(storeProduct);
      const pricePart = `${storeProduct.displayPrice}/${period}`;
      return trial
        ? `${fallbackName} — ${trial}, then ${pricePart}`
        : `${fallbackName} (${pricePart})`;
    }
    if (loading) return `${fallbackName} (Loading App Store price…)`;
    return `${fallbackName} (Price unavailable)`;
  }

  function formatEntitlementStatus({
    tier = "free",
    source = "none",
    familyShared = false,
    lifetime = false,
    expiresAt = null,
    environment = null,
    sandbox = false,
    autoRenewStatus = null,
  } = {}) {
    const isLifetimeElite = tier === "elite" && (lifetime === true || source === "complimentary" || source === "founder");
    const isSandbox = sandbox === true || environment === "Sandbox";
    const badge = isLifetimeElite
      ? "Lifetime Elite"
      : tier === "elite"
        ? `Elite${isSandbox ? " (Sandbox)" : ""}`
        : tier === "pro"
          ? `Pro${isSandbox ? " (Sandbox)" : ""}`
          : "Essential (Free)";
    const expiryDate = expiresAt ? new Date(expiresAt).toLocaleDateString() : "";
    const renewTail = autoRenewStatus === false && expiryDate
      ? ` Auto-renew is off; access remains active through ${expiryDate}.`
      : expiryDate
        ? ` Current period ends ${expiryDate}.`
        : "";
    return {
      tier,
      source,
      badge,
      isLifetimeElite,
      isSandbox,
      familyShared: !!familyShared,
      autoRenewStatus: autoRenewStatus === true ? true : autoRenewStatus === false ? false : null,
      autoConvertedToPaid: false,
      renewalDisclosure: isLifetimeElite
        ? "Complimentary Lifetime Elite access (account-bound, non-transferable, independent of App Store billing)."
        : tier === "free"
          ? "No active paid subscription. Subscriptions auto-renew through Apple unless canceled at least 24 hours before the end of the current period."
          : `Active ${tier.toUpperCase()} access${familyShared ? " via Family Sharing" : ""}${isSandbox ? " (App Store Sandbox test purchase)" : ""}. Manage or cancel anytime in Apple Account Subscriptions.${renewTail}`,
      familyPrivacyNote: FAMILY_SHARING_PRIVACY.note,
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
        "Every cloud backup copy in your account",
      ],
      appleBillingNote: "Deleting your BeyondRep account removes your app data immediately. Active App Store subscriptions must still be canceled in Apple Account Subscriptions.",
    };
  }

  // Normalizes native StoreKit bridge events into receipt lists for server verification.
  // Never trusts client-side tier/entitlement claims.
  function decodeStoreKitResult(detail) {
    if (!detail || typeof detail !== "object" || Array.isArray(detail)) return null;
    const op = detail.op;
    if (op !== "purchase" && op !== "restore" && op !== "update" && op !== "unfinished") return null;
    const validReceipt = r => typeof r === "string" && r.length > 0 && r.length <= 12000;

    if (op === "purchase" || (op === "update" && detail.result && !Array.isArray(detail.results))) {
      const res = detail.result;
      if (!res || typeof res !== "object") return null;
      if (res.status === "cancelled" || res.status === "pending" || res.status === "failed") {
        return { state: res.status, receipts: [], error: typeof res.error === "string" ? res.error : "" };
      }
      if (res.status === "purchased") {
        if (!validReceipt(res.signedTransactionInfo)) return null;
        return { state: "verify", receipts: [res.signedTransactionInfo] };
      }
      return null;
    }

    if (op === "restore") {
      if (detail.restoreStatus !== undefined && !["completed", "failed", "unavailable"].includes(detail.restoreStatus)) {
        return null;
      }
      if (detail.restoreStatus === "failed" || detail.restoreStatus === "unavailable") {
        return { state: "failed", receipts: [], error: typeof detail.error === "string" ? detail.error : "" };
      }
      const list = Array.isArray(detail.results) ? detail.results : null;
      if (!list) return null;
      if (list.length === 0) return { state: "empty", receipts: [] };
      const seen = new Set();
      const receipts = [];
      let sawPurchasedMissingReceipt = false;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        if (item.status === "purchased") {
          if (validReceipt(item.signedTransactionInfo)) {
            if (!seen.has(item.signedTransactionInfo)) {
              seen.add(item.signedTransactionInfo);
              receipts.push(item.signedTransactionInfo);
            }
          } else {
            sawPurchasedMissingReceipt = true;
          }
        }
      }
      if (!receipts.length) {
        return { state: sawPurchasedMissingReceipt ? "failed" : "empty", receipts: [] };
      }
      return { state: "verify", receipts };
    }

    // op === "unfinished" or batched op === "update"
    const list = Array.isArray(detail.results) ? detail.results : [];
    const seen = new Set();
    const receipts = [];
    for (const item of list) {
      if (item && typeof item === "object" && item.status === "purchased" && validReceipt(item.signedTransactionInfo)) {
        if (!seen.has(item.signedTransactionInfo)) {
          seen.add(item.signedTransactionInfo);
          receipts.push(item.signedTransactionInfo);
        }
      }
    }
    return receipts.length ? { state: "verify", receipts } : { state: "empty", receipts: [] };
  }

  const api = Object.freeze({
    TIERS,
    AUTO_RENEWAL_DISCLOSURE,
    AI_CAP_DISCLOSURE,
    FAMILY_SHARING_PRIVACY,
    formatPeriodLabel,
    formatShortPeriod,
    formatIntroTrialText,
    formatStoreKitButtonLabel,
    formatEntitlementStatus,
    buildAccountDeletionSummary,
    decodeStoreKitResult,
  });

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWSubscriptions = api;
})(typeof window !== "undefined" ? window : globalThis);
