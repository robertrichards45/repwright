"use strict";

const { createVerify, X509Certificate } = require("node:crypto");

const SHIPPED_BUNDLE_ID = "com.robert.repwright";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTIFICATION_TYPE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

const PRODUCT_CATALOG = Object.freeze({
  "com.beyondrep.essential.monthly": { tier: "free", name: "Essential", billingPeriod: "monthly" },
  "com.beyondrep.pro.monthly": { tier: "pro", name: "Pro", billingPeriod: "monthly" },
  "com.beyondrep.pro.annual": { tier: "pro", name: "Pro Annual", billingPeriod: "annual" },
  "com.beyondrep.elite.monthly": { tier: "elite", name: "Elite", billingPeriod: "monthly" },
  "com.beyondrep.elite.annual": { tier: "elite", name: "Elite Annual", billingPeriod: "annual" },
});

const KNOWN_ASSN_V2_TYPES = Object.freeze(new Set([
  "CONSUMPTION_REQUEST",
  "DID_CHANGE_RENEWAL_PREF",
  "DID_CHANGE_RENEWAL_STATUS",
  "DID_FAIL_TO_RENEW",
  "DID_RENEW",
  "EXPIRED",
  "EXTERNAL_PURCHASE_TOKEN",
  "GRACE_PERIOD_EXPIRED",
  "METADATA_UPDATE",
  "MIGRATION",
  "OFFER_REDEEMED",
  "ONE_TIME_CHARGE",
  "PRICE_INCREASE",
  "REFUND",
  "REFUND_DECLINED",
  "REFUND_REVERSED",
  "RENEWAL_EXTENDED",
  "RENEWAL_EXTENSION",
  "RESCIND_CONSENT",
  "REVOKE",
  "SUBSCRIBED",
  "TEST",
]));

function base64UrlDecode(str) {
  const s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return Buffer.from(s + pad, "base64");
}

function derFromJoseRs(sigBuf) {
  if (!Buffer.isBuffer(sigBuf) || sigBuf.length !== 64) return sigBuf;
  const trim = b => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0 && (b[i + 1] & 0x80) === 0) i++;
    const sliced = b.subarray(i);
    return (sliced[0] & 0x80) ? Buffer.concat([Buffer.from([0x00]), sliced]) : sliced;
  };
  const r = trim(sigBuf.subarray(0, 32));
  const s = trim(sigBuf.subarray(32, 64));
  return Buffer.concat([
    Buffer.from([0x30, r.length + s.length + 4, 0x02, r.length]),
    r,
    Buffer.from([0x02, s.length]),
    s,
  ]);
}

function isProductionRuntime(env = process.env) {
  return env.NODE_ENV === "production" || Boolean(env.RAILWAY_ENVIRONMENT);
}

function normalizeUuid(value) {
  if (value === undefined || value === null || value === "") return null;
  const s = String(value).trim();
  return UUID_RE.test(s) ? s.toLowerCase() : null;
}

function normalizeEnvironment(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.toLowerCase() === "production") return "Production";
  if (s.toLowerCase() === "sandbox") return "Sandbox";
  return s;
}

function defaultAllowedEnvironments(env = process.env) {
  // App Review and TestFlight always sign purchases in Apple's Sandbox environment even against
  // the live production server. Accept verified Production and Sandbox transactions safely and
  // keep Sandbox isolated from production revenue/entitlement rollups in entitlement-store.js.
  const raw = env.RW_APPLE_ALLOWED_ENVS || "Production,Sandbox";
  return new Set(raw.split(",").map(s => normalizeEnvironment(s)).filter(Boolean));
}

// Apple Root CA - G3 (https://www.apple.com/certificateauthority/), the root of every StoreKit signature. Pinned by
// SHA-256 fingerprint so no certificate has to be configured; RW_APPLE_ROOT_CA_PEM still overrides it.
const APPLE_ROOT_G3_SHA256 = "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79";
// Developer certificates chain to Apple too. Only these marker extensions show that a chain belongs to App Store
// signing, as Apple's own server library checks (DER-encoded):
// leaf 1.2.840.113635.100.6.11.1, intermediate 1.2.840.113635.100.6.2.1.
const LEAF_OID = Buffer.from("060a2a864886f76364060b01", "hex");
const INTERMEDIATE_OID = Buffer.from("060a2a864886f76364060201", "hex");
const isAppleCert = cert => /^O=Apple Inc\.$/m.test(cert.subject);

function parseRootCaCertificates(trustedRootCaPem) {
  if (!trustedRootCaPem) return [];
  const normalized = String(trustedRootCaPem).replace(/\\n/g, "\n").trim();
  const blocks = normalized.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  if (blocks && blocks.length) {
    return blocks.map(b => new X509Certificate(b));
  }
  return [new X509Certificate(normalized)];
}

function verifyX5cChain(x5c, trustedRootCaPem, nowMs = Date.now()) {
  if (!Array.isArray(x5c) || x5c.length < 1 || x5c.length > 5) {
    return { ok: false, error: "Invalid Apple x5c certificate chain." };
  }
  try {
    const rootCerts = parseRootCaCertificates(trustedRootCaPem);
    if (trustedRootCaPem && !rootCerts.length) {
      return { ok: false, error: "Apple Root CA trust anchor (RW_APPLE_ROOT_CA_PEM) is invalid." };
    }
    const certs = x5c.map(b64 => new X509Certificate(Buffer.from(String(b64), "base64")));
    for (const c of certs) {
      const from = Date.parse(c.validFrom), to = Date.parse(c.validTo);
      if (Number.isFinite(from) && nowMs < from) return { ok: false, error: "Apple certificate is not yet valid." };
      if (Number.isFinite(to) && nowMs > to) return { ok: false, error: "Apple certificate has expired." };
    }
    for (let i = 0; i < certs.length - 1; i++) {
      if (!certs[i].verify(certs[i + 1].publicKey)) {
        return { ok: false, error: "Apple x5c intermediate signature verification failed." };
      }
    }
    const top = certs[certs.length - 1];
    const anchor = rootCerts.length
      ? rootCerts.find(rootCert => top.fingerprint256 === rootCert.fingerprint256 || top.verify(rootCert.publicKey))
      : top.fingerprint256 === APPLE_ROOT_G3_SHA256 ? top : null;
    if (!anchor) {
      return { ok: false, error: "Apple x5c chain is not anchored to trusted Apple Root CA." };
    }
    // ES256 means a P-256 key. An RSA key could also be made to contain the marker bytes checked below.
    const leafKey = certs[0].publicKey;
    if (leafKey.asymmetricKeyType !== "ec" || leafKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      return { ok: false, error: "Apple signing certificate must use an ES256 key." };
    }
    if (isAppleCert(anchor) && (certs.length < 2 || !certs[0].raw.includes(LEAF_OID) || !certs[1].raw.includes(INTERMEDIATE_OID))) {
      return { ok: false, error: "Certificate chain is not an App Store signing chain." };
    }
    return { ok: true, publicKey: leafKey };
  } catch {
    return { ok: false, error: "Invalid x5c certificate chain in JWS header." };
  }
}

function verifyAppleJws(jws, { trustedPublicKeyPem = null, trustedRootCaPem = null, nowMs = Date.now(), allowPublicKeyOverride = !isProductionRuntime() } = {}) {
  if (typeof jws !== "string" || jws.split(".").length !== 3) {
    return { ok: false, error: "Malformed JWS token." };
  }
  const [h64, p64, s64] = jws.split(".");
  let header, payload;
  try {
    header = JSON.parse(base64UrlDecode(h64).toString("utf8"));
    payload = JSON.parse(base64UrlDecode(p64).toString("utf8"));
  } catch {
    return { ok: false, error: "Invalid JWS JSON encoding." };
  }
  if (!header || header.alg !== "ES256") {
    return { ok: false, error: "Unsupported JWS signing algorithm (ES256 required)." };
  }

  let verifyKey = null;
  if (Array.isArray(header.x5c) && header.x5c.length >= 1) {
    const chain = verifyX5cChain(header.x5c, trustedRootCaPem, nowMs);
    if (!chain.ok) return chain;
    verifyKey = chain.publicKey;
  } else if (allowPublicKeyOverride && trustedPublicKeyPem) {
    verifyKey = trustedPublicKeyPem;
  } else {
    return { ok: false, error: "Apple x5c certificate chain anchored to Apple Root CA is required." };
  }

  try {
    const signingInput = Buffer.from(`${h64}.${p64}`, "utf8");
    const sigRaw = base64UrlDecode(s64);
    const sigDer = sigRaw.length === 64 ? derFromJoseRs(sigRaw) : sigRaw;
    const verifier = createVerify("SHA256");
    verifier.update(signingInput);
    verifier.end();
    if (!verifier.verify(verifyKey, sigDer)) {
      return { ok: false, error: "JWS cryptographic signature verification failed." };
    }
  } catch {
    return { ok: false, error: "JWS signature verification error." };
  }

  return { ok: true, header, payload };
}

function verifyTransactionPayload(
  body,
  {
    nowMs = Date.now(),
    trustedPublicKeyPem = isProductionRuntime() ? null : (process.env.RW_APPLE_JWS_PUBLIC_KEY || null),
    trustedRootCaPem = process.env.RW_APPLE_ROOT_CA_PEM || null,
    expectedBundleId = process.env.RW_APPLE_BUNDLE_ID || SHIPPED_BUNDLE_ID,
    allowedEnvironments = defaultAllowedEnvironments(),
    allowPublicKeyOverride = !isProductionRuntime(),
    expectedAppAccountToken = null,
    requireAppAccountToken = false,
  } = {}
) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, statusCode: 400, error: "Invalid subscription payload." };
  }
  const jws = body.signedTransactionInfo;
  if (typeof jws !== "string" || !jws.trim()) {
    return {
      ok: false,
      statusCode: 403,
      error: "Cryptographically signed Apple transaction (signedTransactionInfo) is required.",
    };
  }

  const verifiedJws = verifyAppleJws(jws, { trustedPublicKeyPem, trustedRootCaPem, nowMs, allowPublicKeyOverride });
  if (!verifiedJws.ok) {
    return { ok: false, statusCode: 403, error: verifiedJws.error };
  }

  const payload = verifiedJws.payload;
  const bundleId = String(payload.bundleId || "").trim();
  if (expectedBundleId && bundleId !== expectedBundleId) {
    return { ok: false, statusCode: 403, error: "Transaction bundleId does not match BeyondRep." };
  }

  const env = normalizeEnvironment(payload.environment);
  if (!allowedEnvironments.has(env)) {
    return { ok: false, statusCode: 403, error: "Disallowed App Store environment." };
  }

  const productId = String(payload.productId || "").trim();
  const product = PRODUCT_CATALOG[productId];
  if (!product) {
    return { ok: false, statusCode: 400, error: "Unknown subscription productId." };
  }

  const transactionId = String(payload.transactionId || "").trim();
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(transactionId)) {
    return { ok: false, statusCode: 400, error: "Valid signed transactionId is required." };
  }

  const originalTransactionId = payload.originalTransactionId
    ? String(payload.originalTransactionId).trim()
    : transactionId;
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(originalTransactionId)) {
    return { ok: false, statusCode: 400, error: "Valid signed originalTransactionId is required." };
  }

  if (payload.appAccountToken !== undefined && payload.appAccountToken !== null && payload.appAccountToken !== "") {
    if (!normalizeUuid(payload.appAccountToken)) {
      return { ok: false, statusCode: 400, error: "Signed appAccountToken must be a valid UUID." };
    }
  }
  const appAccountToken = normalizeUuid(payload.appAccountToken);
  const expectedToken = normalizeUuid(expectedAppAccountToken);
  if (requireAppAccountToken && !appAccountToken) {
    return { ok: false, statusCode: 403, error: "Signed appAccountToken is required for account-scoped purchases." };
  }
  if (expectedToken && appAccountToken && appAccountToken !== expectedToken) {
    return { ok: false, statusCode: 403, error: "Transaction appAccountToken does not match this BeyondRep account." };
  }
  if (expectedToken && requireAppAccountToken && !appAccountToken) {
    return { ok: false, statusCode: 403, error: "Transaction is missing an account token." };
  }

  let revocationDateMs = null;
  if (payload.revocationDate !== undefined && payload.revocationDate !== null) {
    if (!Number.isFinite(Number(payload.revocationDate))) {
      return { ok: false, statusCode: 400, error: "Signed revocationDate is invalid." };
    }
    revocationDateMs = Number(payload.revocationDate);
  }
  const revoked = revocationDateMs !== null;

  const purchaseDateMs = Number.isFinite(payload.purchaseDate)
    ? Number(payload.purchaseDate)
    : Number.isFinite(payload.purchaseDateMs)
      ? Number(payload.purchaseDateMs)
      : null;

  const expiresAtMs = Number.isFinite(payload.expiresDate)
    ? Number(payload.expiresDate)
    : Number.isFinite(payload.expiresDateMs)
      ? Number(payload.expiresDateMs)
      : null;
  if (expiresAtMs === null) {
    return { ok: false, statusCode: 400, error: "Signed expiration date is required." };
  }

  const inGrace = payload.inBillingGracePeriod === true && expiresAtMs + 16 * 86400_000 > nowMs;
  const expired = !inGrace && expiresAtMs <= nowMs;
  const active = !revoked && !expired;
  const inAppOwnershipType = String(payload.inAppOwnershipType || "PURCHASED").trim();
  const offerType = Number.isInteger(payload.offerType) ? payload.offerType : null;

  return {
    ok: true,
    statusCode: 200,
    productId,
    billingPeriod: product.billingPeriod || "monthly",
    bundleId,
    environment: env,
    isSandbox: env === "Sandbox",
    tier: active ? product.tier : "free",
    status: revoked ? "revoked" : expired ? "expired" : inGrace ? "grace_period" : "active",
    transactionId,
    originalTransactionId,
    purchaseDateMs,
    expiresAtMs,
    revocationDateMs,
    appAccountToken,
    inAppOwnershipType,
    familyShared: inAppOwnershipType === "FAMILY_SHARED",
    offerType,
    isTrial: offerType === 1,
    active,
  };
}

function verifyRenewalInfo(
  signedRenewalInfo,
  { nowMs, trustedPublicKeyPem, trustedRootCaPem, allowPublicKeyOverride }
) {
  if (typeof signedRenewalInfo !== "string" || !signedRenewalInfo.trim()) return { ok: true, payload: null };
  const verified = verifyAppleJws(signedRenewalInfo, { trustedPublicKeyPem, trustedRootCaPem, nowMs, allowPublicKeyOverride });
  if (!verified.ok) return { ok: false, statusCode: 403, error: verified.error };
  const p = verified.payload || {};
  const autoRenewStatus = p.autoRenewStatus === 1 ? true : p.autoRenewStatus === 0 ? false : null;
  const autoRenewProductId = typeof p.autoRenewProductId === "string" && p.autoRenewProductId.trim()
    ? p.autoRenewProductId.trim()
    : null;
  const gracePeriodExpiresDateMs = Number.isFinite(p.gracePeriodExpiresDate)
    ? Number(p.gracePeriodExpiresDate)
    : null;
  const expirationIntent = Number.isInteger(p.expirationIntent) ? p.expirationIntent : null;
  const offerType = Number.isInteger(p.offerType) ? p.offerType : null;
  return {
    ok: true,
    payload: {
      autoRenewStatus,
      autoRenewProductId,
      gracePeriodExpiresDateMs,
      expirationIntent,
      offerType,
      originalTransactionId: p.originalTransactionId ? String(p.originalTransactionId).trim() : null,
      productId: p.productId ? String(p.productId).trim() : null,
    },
  };
}

function parseAppleServerNotification(
  body,
  {
    nowMs = Date.now(),
    trustedPublicKeyPem = isProductionRuntime() ? null : (process.env.RW_APPLE_JWS_PUBLIC_KEY || null),
    trustedRootCaPem = process.env.RW_APPLE_ROOT_CA_PEM || null,
    expectedBundleId = process.env.RW_APPLE_BUNDLE_ID || SHIPPED_BUNDLE_ID,
    allowedEnvironments = defaultAllowedEnvironments(),
    allowPublicKeyOverride = !isProductionRuntime(),
  } = {}
) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, statusCode: 400, error: "Invalid Apple notification payload." };
  }
  if (typeof body.signedPayload !== "string" || !body.signedPayload.trim()) {
    return { ok: false, statusCode: 403, error: "Apple-signed signedPayload JWS is required." };
  }
  const outer = verifyAppleJws(body.signedPayload, { trustedPublicKeyPem, trustedRootCaPem, nowMs, allowPublicKeyOverride });
  if (!outer.ok) return { ok: false, statusCode: 403, error: outer.error };

  const note = outer.payload || {};
  const notificationType = String(note.notificationType || "").trim();
  const subtype = String(note.subtype || "").trim();
  const notificationUUID = typeof note.notificationUUID === "string" && note.notificationUUID.trim()
    ? note.notificationUUID.trim().slice(0, 128)
    : null;
  const signedDateMs = Number.isFinite(note.signedDate) ? Number(note.signedDate) : null;

  if (!NOTIFICATION_TYPE_RE.test(notificationType)) {
    return { ok: false, statusCode: 400, error: "Invalid Apple notificationType." };
  }

  const data = note.data && typeof note.data === "object" ? note.data : {};
  const outerBundleId = String(data.bundleId || "").trim();
  if (outerBundleId && expectedBundleId && outerBundleId !== expectedBundleId) {
    return { ok: false, statusCode: 403, error: "Notification bundleId does not match BeyondRep." };
  }

  const outerEnv = normalizeEnvironment(data.environment || note.environment || "");
  if (outerEnv && !allowedEnvironments.has(outerEnv)) {
    return { ok: false, statusCode: 403, error: "Disallowed App Store environment." };
  }

  // TEST notifications are sent by App Store Server API test endpoint with no signedTransactionInfo.
  if (notificationType === "TEST") {
    const env = outerEnv || "Sandbox";
    return {
      ok: true,
      statusCode: 200,
      action: "noop",
      notificationType,
      subtype,
      notificationUUID,
      signedDateMs,
      bundleId: outerBundleId || expectedBundleId,
      environment: env,
      isSandbox: env === "Sandbox",
      active: null,
    };
  }

  const renewalCheck = verifyRenewalInfo(data.signedRenewalInfo, {
    nowMs,
    trustedPublicKeyPem,
    trustedRootCaPem,
    allowPublicKeyOverride,
  });
  if (!renewalCheck.ok) return renewalCheck;
  const renewalInfo = renewalCheck.payload;

  const stateChangingTypes = new Set([
    "SUBSCRIBED",
    "DID_RENEW",
    "DID_CHANGE_RENEWAL_PREF",
    "DID_CHANGE_RENEWAL_STATUS",
    "DID_FAIL_TO_RENEW",
    "OFFER_REDEEMED",
    "RENEWAL_EXTENDED",
    "EXPIRED",
    "GRACE_PERIOD_EXPIRED",
    "REVOKE",
    "REFUND",
    "REFUND_REVERSED",
  ]);

  const signedTx = data.signedTransactionInfo;
  const hasSignedTx = typeof signedTx === "string" && signedTx.trim().length > 0;

  // Informational / ack-only ASSN V2 notifications (including EXTERNAL_PURCHASE_TOKEN,
  // RENEWAL_EXTENSION, REFUND_DECLINED, PRICE_INCREASE, CONSUMPTION_REQUEST, ONE_TIME_CHARGE,
  // METADATA_UPDATE, MIGRATION, RESCIND_CONSENT, and any future Apple notification types).
  if (!stateChangingTypes.has(notificationType)) {
    let txSummary = {};
    if (hasSignedTx) {
      const txCheck = verifyTransactionPayload(
        { signedTransactionInfo: signedTx },
        { nowMs, trustedPublicKeyPem, trustedRootCaPem, expectedBundleId, allowedEnvironments, allowPublicKeyOverride }
      );
      if (!txCheck.ok) return txCheck;
      if (outerEnv && txCheck.environment !== outerEnv) {
        return { ok: false, statusCode: 403, error: "Notification environment does not match signed transaction." };
      }
      txSummary = txCheck;
    }
    const env = txSummary.environment || outerEnv || "Production";
    return {
      ...txSummary,
      ok: true,
      statusCode: 200,
      action: "ack",
      notificationType,
      subtype,
      notificationUUID,
      signedDateMs,
      knownNotificationType: KNOWN_ASSN_V2_TYPES.has(notificationType),
      bundleId: txSummary.bundleId || outerBundleId || expectedBundleId,
      environment: env,
      isSandbox: env === "Sandbox",
      ...(renewalInfo ? { autoRenewStatus: renewalInfo.autoRenewStatus, autoRenewProductId: renewalInfo.autoRenewProductId } : {}),
    };
  }

  // State-changing ASSN V2 notifications require a cryptographically verified transaction payload.
  const txResult = verifyTransactionPayload(
    { signedTransactionInfo: signedTx },
    { nowMs, trustedPublicKeyPem, trustedRootCaPem, expectedBundleId, allowedEnvironments, allowPublicKeyOverride }
  );
  if (!txResult.ok) return txResult;
  if (outerEnv && txResult.environment !== outerEnv) {
    return { ok: false, statusCode: 403, error: "Notification environment does not match signed transaction." };
  }

  const base = {
    ...txResult,
    notificationType,
    subtype,
    notificationUUID,
    signedDateMs,
    autoRenewStatus: renewalInfo ? renewalInfo.autoRenewStatus : null,
    autoRenewProductId: renewalInfo ? renewalInfo.autoRenewProductId : null,
  };

  if (notificationType === "REVOKE" || notificationType === "REFUND") {
    return {
      ...base,
      action: "revoke",
      status: "revoked",
      tier: "free",
      active: false,
    };
  }

  if (notificationType === "REFUND_REVERSED") {
    const expired = txResult.expiresAtMs <= nowMs;
    const active = !expired;
    return {
      ...base,
      action: "refund_reversed",
      status: active ? "active" : "expired",
      tier: active ? PRODUCT_CATALOG[txResult.productId].tier : "free",
      active,
    };
  }

  if (notificationType === "EXPIRED" || notificationType === "GRACE_PERIOD_EXPIRED") {
    return {
      ...base,
      action: "expire",
      status: "expired",
      tier: "free",
      active: false,
    };
  }

  if (notificationType === "DID_CHANGE_RENEWAL_STATUS") {
    const autoRenewStatus =
      subtype === "AUTO_RENEW_ENABLED"
        ? true
        : subtype === "AUTO_RENEW_DISABLED"
          ? false
          : renewalInfo
            ? renewalInfo.autoRenewStatus
            : null;
    // Turning auto-renew off never revokes an active paid billing period early.
    return {
      ...base,
      action: "renewal_status",
      autoRenewStatus,
    };
  }

  if (notificationType === "DID_CHANGE_RENEWAL_PREF") {
    if (subtype === "UPGRADE") {
      return {
        ...base,
        action: txResult.active ? "activate" : "expire",
      };
    }
    return {
      ...base,
      action: "renewal_pref",
    };
  }

  if (notificationType === "DID_FAIL_TO_RENEW") {
    if (subtype === "GRACE_PERIOD") {
      const graceExp =
        renewalInfo?.gracePeriodExpiresDateMs && renewalInfo.gracePeriodExpiresDateMs > nowMs
          ? renewalInfo.gracePeriodExpiresDateMs
          : Math.max(txResult.expiresAtMs, nowMs) + 16 * 86400_000;
      return {
        ...base,
        action: "activate",
        status: "grace_period",
        tier: PRODUCT_CATALOG[txResult.productId].tier,
        expiresAtMs: graceExp,
        active: true,
      };
    }
    if (txResult.active) {
      return {
        ...base,
        action: "ack",
      };
    }
    return {
      ...base,
      action: "expire",
      status: "expired",
      tier: "free",
      active: false,
    };
  }

  // SUBSCRIBED, DID_RENEW, OFFER_REDEEMED, RENEWAL_EXTENDED
  if (txResult.status === "revoked") {
    return {
      ...base,
      action: "revoke",
      status: "revoked",
      tier: "free",
      active: false,
    };
  }
  return {
    ...base,
    action: txResult.active ? "activate" : "expire",
  };
}

module.exports = {
  SHIPPED_BUNDLE_ID,
  PRODUCT_CATALOG,
  KNOWN_ASSN_V2_TYPES,
  isProductionRuntime,
  normalizeUuid,
  normalizeEnvironment,
  defaultAllowedEnvironments,
  verifyAppleJws,
  verifyTransactionPayload,
  parseAppleServerNotification,
};
