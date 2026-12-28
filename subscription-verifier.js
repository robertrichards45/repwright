"use strict";

const { createVerify, X509Certificate } = require("node:crypto");

const SHIPPED_BUNDLE_ID = "com.robert.repwright";

// Apple Root CA - G3 (https://www.apple.com/certificateauthority/), the root of every StoreKit signature. Pinned by
// SHA-256 fingerprint so no certificate has to be configured; RW_APPLE_ROOT_CA_PEM still overrides it.
const APPLE_ROOT_G3_SHA256 = "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79";
// Many Apple certificates (developer certificates included) chain to the same root. Only these marker extensions show
// that a chain belongs to App Store signing, exactly as Apple's own server library checks:
// leaf 1.2.840.113635.100.6.11.1, intermediate 1.2.840.113635.100.6.2.1 (DER-encoded below).
const LEAF_OID = Buffer.from("060a2a864886f7636406" + "0b01", "hex");
const INTERMEDIATE_OID = Buffer.from("060a2a864886f7636406" + "0201", "hex");

const PRODUCT_CATALOG = Object.freeze({
  "com.beyondrep.essential.monthly": { tier: "free", name: "Essential" },
  "com.beyondrep.pro.monthly": { tier: "pro", name: "Pro" },
  "com.beyondrep.pro.annual": { tier: "pro", name: "Pro Annual" },
  "com.beyondrep.elite.monthly": { tier: "elite", name: "Elite" },
  "com.beyondrep.elite.annual": { tier: "elite", name: "Elite Annual" },
});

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

function verifyX5cChain(x5c, trustedRootCaPem, nowMs = Date.now()) {
  if (!Array.isArray(x5c) || x5c.length < 1 || x5c.length > 5) {
    return { ok: false, error: "Invalid Apple x5c certificate chain." };
  }
  try {
    const rootCert = trustedRootCaPem ? new X509Certificate(trustedRootCaPem) : null;
    const appleRoot = !rootCert || rootCert.fingerprint256 === APPLE_ROOT_G3_SHA256;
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
    const anchored = rootCert
      ? top.fingerprint256 === rootCert.fingerprint256 || top.verify(rootCert.publicKey)
      : top.fingerprint256 === APPLE_ROOT_G3_SHA256;
    if (!anchored) {
      return { ok: false, error: "Apple x5c chain is not anchored to trusted Apple Root CA." };
    }
    if (appleRoot && (certs.length < 2 || !certs[0].raw.includes(LEAF_OID) || !certs[1].raw.includes(INTERMEDIATE_OID))) {
      return { ok: false, error: "Certificate chain is not an App Store signing chain." };
    }
    // ES256 means a P-256 key. An RSA key could also be made to contain the marker bytes checked below.
    const leafKey = certs[0].publicKey;
    if (leafKey.asymmetricKeyType !== "ec" || leafKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      return { ok: false, error: "Apple signing certificate must use an ES256 key." };
    }
    return { ok: true, publicKey: certs[0].publicKey };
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
    // App Review and TestFlight buy in Apple's sandbox against this same production server, so both are accepted.
    // Sandbox grants are stored as such and never counted as paying subscribers.
    allowedEnvironments = new Set(
      (process.env.RW_APPLE_ALLOWED_ENVS || "Production,Sandbox")
        .split(",").map(s => s.trim()).filter(Boolean)
    ),
    allowPublicKeyOverride = !isProductionRuntime(),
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

  const env = String(payload.environment || "").trim();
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

  const revoked = payload.revocationDate != null;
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

  return {
    ok: true,
    statusCode: 200,
    productId,
    bundleId,
    environment: env,
    tier: active ? product.tier : "free",
    status: revoked ? "revoked" : expired ? "expired" : inGrace ? "grace_period" : "active",
    transactionId,
    originalTransactionId: payload.originalTransactionId ? String(payload.originalTransactionId) : transactionId,
    expiresAtMs,
    purchaseDateMs: Number.isSafeInteger(payload.purchaseDate) ? payload.purchaseDate : null,
    appAccountToken: typeof payload.appAccountToken === "string" ? payload.appAccountToken.toLowerCase() : null,
    familyShared: payload.inAppOwnershipType === "FAMILY_SHARED",
    active,
  };
}

const ACCESS_NOTIFICATIONS = new Set([
  "SUBSCRIBED",
  "OFFER_REDEEMED",
  "DID_RENEW",
  "DID_CHANGE_RENEWAL_PREF",
  "DID_FAIL_TO_RENEW",
  "RENEWAL_EXTENDED",
  "EXPIRED",
  "GRACE_PERIOD_EXPIRED",
  "REVOKE",
  "REFUND",
  "REFUND_REVERSED",
]);

function parseAppleServerNotification(
  body,
  {
    nowMs = Date.now(),
    trustedPublicKeyPem = isProductionRuntime() ? null : (process.env.RW_APPLE_JWS_PUBLIC_KEY || null),
    trustedRootCaPem = process.env.RW_APPLE_ROOT_CA_PEM || null,
    expectedBundleId = process.env.RW_APPLE_BUNDLE_ID || SHIPPED_BUNDLE_ID,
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
  if (!notificationType) return { ok: false, statusCode: 400, error: "Apple notificationType is required." };
  // Apple retries anything but a 200 for days. A genuine notice that changes nobody's access (TEST, auto-renew switched
  // off, price notices, types added later) is acknowledged and left alone.
  if (!ACCESS_NOTIFICATIONS.has(notificationType)) {
    return { ok: true, statusCode: 200, ignored: true, notificationType, subtype };
  }

  const txResult = verifyTransactionPayload(
    { signedTransactionInfo: note.data?.signedTransactionInfo },
    { nowMs, trustedPublicKeyPem, trustedRootCaPem, expectedBundleId, allowPublicKeyOverride }
  );
  if (!txResult.ok) return txResult;

  const isRevoked = notificationType === "REVOKE" || notificationType === "REFUND" || txResult.status === "revoked";
  let expiresAtMs = txResult.expiresAtMs;
  let inGrace = false;
  if (!isRevoked && notificationType === "DID_FAIL_TO_RENEW" && subtype === "GRACE_PERIOD") {
    // The paid period is over; the signed renewal info says how long Apple keeps access open while it retries the card.
    const renewal = verifyAppleJws(note.data?.signedRenewalInfo, { trustedPublicKeyPem, trustedRootCaPem, nowMs, allowPublicKeyOverride });
    const graceEnd = renewal.ok && renewal.payload.originalTransactionId === txResult.originalTransactionId
      ? Number(renewal.payload.gracePeriodExpiresDate) : NaN;
    if (Number.isSafeInteger(graceEnd) && graceEnd > nowMs) { inGrace = true; expiresAtMs = Math.max(expiresAtMs, graceEnd); }
  }
  const active = !isRevoked && (txResult.active || inGrace);

  return {
    ...txResult,
    notificationType,
    subtype,
    expiresAtMs,
    status: isRevoked ? "revoked" : inGrace ? "grace_period" : txResult.status,
    tier: active ? PRODUCT_CATALOG[txResult.productId].tier : "free",
    active,
  };
}

module.exports = {
  SHIPPED_BUNDLE_ID,
  PRODUCT_CATALOG,
  APPLE_ROOT_G3_SHA256,
  isProductionRuntime,
  verifyAppleJws,
  verifyTransactionPayload,
  parseAppleServerNotification,
};
