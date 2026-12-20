"use strict";

const PRODUCT_CATALOG = Object.freeze({
  "com.beyondrep.essential.monthly": { tier: "free", name: "Essential" },
  "com.beyondrep.pro.monthly": { tier: "pro", name: "Pro" },
  "com.beyondrep.pro.annual": { tier: "pro", name: "Pro Annual" },
  "com.beyondrep.elite.monthly": { tier: "elite", name: "Elite" },
  "com.beyondrep.elite.annual": { tier: "elite", name: "Elite Annual" },
});

function verifyTransactionPayload(payload, { nowMs = Date.now() } = {}) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "Invalid transaction payload." };
  }
  const productId = String(payload.productId || "").trim();
  const product = PRODUCT_CATALOG[productId];
  if (!product) {
    return { ok: false, error: "Unknown subscription productId." };
  }
  const transactionId = String(payload.transactionId || "").trim();
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(transactionId)) {
    return { ok: false, error: "Valid transactionId is required." };
  }
  const revoked = payload.revocationDate != null || payload.revoked === true;
  const expiresAtMs = Number.isFinite(payload.expiresDateMs) ? Number(payload.expiresDateMs) : nowMs + 30 * 86400_000;
  const inGrace = payload.inBillingGracePeriod === true && expiresAtMs + 16 * 86400_000 > nowMs;
  const expired = !inGrace && expiresAtMs <= nowMs;
  const active = !revoked && !expired;

  return {
    ok: true,
    productId,
    tier: active ? product.tier : "free",
    status: revoked ? "revoked" : expired ? "expired" : inGrace ? "grace_period" : "active",
    transactionId,
    originalTransactionId: payload.originalTransactionId ? String(payload.originalTransactionId) : transactionId,
    expiresAtMs,
    familyShared: payload.inAppOwnershipType === "FAMILY_SHARED" || payload.familyShared === true,
    active,
  };
}

function parseAppleServerNotification(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid Apple notification payload." };
  }
  const notificationType = String(body.notificationType || "").trim();
  const subtype = String(body.subtype || "").trim();
  const allowed = new Set([
    "SUBSCRIBED",
    "DID_RENEW",
    "DID_CHANGE_RENEWAL_PREF",
    "DID_FAIL_TO_RENEW",
    "EXPIRED",
    "REVOKE",
    "REFUND",
    "GRACE_PERIOD_EXPIRED",
  ]);
  if (!allowed.has(notificationType)) {
    return { ok: false, error: "Unsupported Apple notificationType." };
  }
  const tx = body.transaction && typeof body.transaction === "object" ? body.transaction : null;
  if (!tx) return { ok: false, error: "Missing transaction metadata." };
  const verified = verifyTransactionPayload({
    ...tx,
    revoked: notificationType === "REVOKE" || notificationType === "REFUND",
    inBillingGracePeriod: notificationType === "DID_FAIL_TO_RENEW" && subtype === "GRACE_PERIOD",
  });
  return { ...verified, notificationType, subtype };
}

module.exports = {
  PRODUCT_CATALOG,
  verifyTransactionPayload,
  parseAppleServerNotification,
};
