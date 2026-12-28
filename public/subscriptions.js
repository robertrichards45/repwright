// BeyondRep Subscription Presentation, Family Sharing Privacy, and Account Deletion Helpers (UMD).
// Pricing and billing transactions are governed by Apple StoreKit / server entitlements;
// this module never grants entitlements or alters server-approved tier rules.
(function (root) {
  "use strict";

  // Prices and what each plan includes. Pro starts with a 7-day free
  // trial (configured on the App Store product). AI allowances match plan-limits.js on the server.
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
        "Daily & weekly training briefings",
        "Shift-friendly scheduling",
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
      trialLabel: "7-day free trial",
      summary: "Your AI Coach by text or voice message, plus AI that reads your meals, equipment and workout screenshots.",
      features: [
        "Everything in Essential",
        "Up to 400 AI Coach messages a month, typed or by voice message",
        "AI photo analysis: meals, gym equipment & workout screenshots",
      ],
    },
    {
      id: "elite",
      name: "Elite",
      priceLabel: "$19.99/month",
      productId: "com.beyondrep.elite.monthly",
      annualPriceLabel: "$149.99/year",
      annualProductId: "com.beyondrep.elite.annual",
      annualSavingsLabel: "Save 37%",
      summary: "Talk to your Coach hands-free while you train: a live voice coach in your ear, plus everything in Pro.",
      features: [
        "Hands-free live voice Coach during workouts",
        "150 minutes of live voice a month",
        "Everything in Pro",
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
      badge: isLifetimeElite ? "Elite (Lifetime)" : tier === "free" ? "Essential (Free)" : (TIERS.find(t => t.id === tier) || {}).name || tier,
      isLifetimeElite,
      familyShared: !!familyShared,
      autoConvertedToPaid: false,
      renewalDisclosure: isLifetimeElite
        ? "Complimentary Lifetime Elite access (account-bound, non-transferable, independent of App Store billing)."
        : tier === "free"
          ? "No active paid subscription. Subscriptions auto-renew through Apple unless canceled at least 24 hours before the end of the current period."
          : `Active ${tier === "elite" ? "Elite" : "Pro"} access${familyShared ? " via Family Sharing" : ""}. Manage or cancel anytime in iPhone Settings → Apple Account → Subscriptions.${expiresAt ? ` Current period ends ${new Date(expiresAt).toLocaleDateString()}.` : ""}`,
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
        "Every cloud backup copy in your account",
      ],
      appleBillingNote: "Deleting your BeyondRep account removes your app data immediately. Active App Store subscriptions must still be canceled in Apple Account Subscriptions.",
    };
  }

  const PERIODS = { day: "day", week: "week", month: "month", year: "year" };
  const span = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  // What one App Store product costs, in the person's own currency, straight from Apple.
  function describeProduct(p) {
    const unit = PERIODS[p?.periodUnit], n = Number(p?.periodValue) || 1;
    if (!p?.id || !p.displayPrice || !unit) return null;
    const price = `${p.displayPrice}/${n === 1 ? unit : span(n, unit)}`;
    // Apple describes a week as 7 days or 1 week depending on how it was set up.
    const trialUnit = PERIODS[p.trialUnit], t = Number(p.trialValue) || 0;
    const trial = trialUnit && t > 0 ? (trialUnit === "week" ? span(t * 7, "day") : span(t, trialUnit)) : "";
    return { id: p.id, price, trial, terms: trial ? `${trial} free, then ${price}` : price };
  }

  // Purchases on the iPhone. Native code only carries Apple's signed transaction; the server decides what it unlocks,
  // and the transaction is finished only after the server has saved it.
  function createPurchaseClient({ native, request, notify = () => {}, changed = () => {} }) {
    const state = { products: {}, productsLoaded: false, entitlement: null, busy: false };
    let queue = Promise.resolve();
    const nameOf = tier => (TIERS.find(t => t.id === tier) || {}).name || "Essential";

    async function refresh() {
      const r = await request("/api/entitlements").catch(() => null);
      if (r?.ok && r.body?.ok) { state.entitlement = r.body; changed(); }
      return state.entitlement;
    }
    async function settle(tx, restore) {
      if (typeof tx?.signedTransactionInfo !== "string" || !tx.signedTransactionInfo) return { ok: false, error: "" };
      const r = await request("/api/subscriptions/verify", {
        signedTransactionInfo: tx.signedTransactionInfo, ...(restore ? { restore: true } : {}),
      }).catch(() => null);
      if (!r) return { ok: false, offline: true, error: "Your purchase is safe with Apple, but BeyondRep couldn't be reached to unlock it. It will unlock when you're back online." };
      if (!r.ok || !r.body?.ok) return { ok: false, error: r.body?.error || "BeyondRep couldn't confirm that purchase yet. You won't be charged twice; tap Restore Purchases to try again." };
      if (tx.transactionId) native({ type: "storekitFinish", transactionId: tx.transactionId });
      return { ok: true, active: r.body.active === true };
    }
    async function run(detail) {
      if (detail.op === "products") {
        state.products = Object.fromEntries((detail.products || []).map(describeProduct).filter(Boolean).map(p => [p.id, p]));
        state.productsLoaded = true;
        return changed();
      }
      const quiet = detail.op === "sync" || detail.op === "update", restore = detail.op === "restore";
      const list = Array.isArray(detail.transactions) ? detail.transactions : detail.signedTransactionInfo ? [detail] : [];
      try {
        if (detail.status === "cancelled") return;
        if (detail.status === "pending") return notify("Waiting for approval from Apple. Your plan unlocks as soon as it's approved.");
        if (detail.ok === false) return notify(detail.error || (restore ? "Restore didn't finish. Try again." : "The App Store purchase didn't go through."));
        if (!list.length) { if (restore) notify("No App Store subscription was found for this Apple Account."); return; }
        const results = [];
        for (const tx of list) results.push(await settle(tx, restore));
        const failed = results.find(r => !r.ok), won = results.some(r => r.ok);
        if (won) await refresh();
        if (quiet) return;
        if (won && state.entitlement) {
          const tier = state.entitlement.tier;
          notify(tier === "free" ? "That subscription has ended. You're on Essential." : `You're on ${nameOf(tier)}.`);
        } else if (failed?.error) notify(failed.error);
      } finally {
        if (!quiet) state.busy = false;
        changed();
      }
    }

    return {
      state,
      refresh,
      // One at a time, in order: two answers racing could show an older plan over a newer one.
      handle(detail) { queue = queue.then(() => run(detail || {})).catch(() => {}); return queue; },
      loadProducts() { return native({ type: "storekitProducts" }); },
      sync() { return native({ type: "storekitSync" }); },
      manage() { return native({ type: "storekitManage" }); },
      restore() {
        if (state.busy) return;
        state.busy = true; changed();
        if (!native({ type: "storekitRestore" })) { state.busy = false; changed(); }
      },
      async buy(productId) {
        if (state.busy) return;
        state.busy = true; changed();
        const r = await request("/api/subscriptions/account-token").catch(() => null);
        const token = r?.ok ? r.body?.appAccountToken : "";
        if (token && native({ type: "storekitPurchase", productId, accountToken: token })) return;
        state.busy = false; changed();
        notify(r?.status === 401 ? "Sign in to your BeyondRep account first, so your plan stays with you on every device."
          : token ? "Open BeyondRep on your iPhone to subscribe." : "Couldn't reach BeyondRep. Nothing was charged.");
        return r?.status === 401 ? "signin" : undefined;
      },
    };
  }

  const api = Object.freeze({
    describeProduct,
    createPurchaseClient,
    TIERS,
    FAMILY_SHARING_PRIVACY,
    formatEntitlementStatus,
    buildAccountDeletionSummary,
  });

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWSubscriptions = api;
})(typeof window !== "undefined" ? window : globalThis);
