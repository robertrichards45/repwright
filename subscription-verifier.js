"use strict";

const { createVerify, X509Certificate } = require("node:crypto");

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

function verifyAppleJws(jws, { trustedPublicKeyPem = null, trustedRootCaPem = null } = {}) {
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

  let verifyKey = trustedPublicKeyPem || null;
  if (!verifyKey && Array.isArray(header.x5c) && header.x5c.length >= 1) {
    try {
      const leafDer = Buffer.from(String(header.x5c[0]), "base64");
      const leafCert = new X509Certificate(leafDer);
      if (trustedRootCaPem) {
        const rootCert = new X509Certificate(trustedRootCaPem);
        if (!leafCert.verify(rootCert.publicKey) && leafCert.fingerprint256 !== rootCert.fingerprint256) {
          return { ok: false, error: "Apple x5c certificate chain failed trust verification." };
        }
      } else {
        // Without a pinned Apple Root CA (external production config), do not blindly trust self-signed x5c.
        return { ok: false, error: "Apple Root CA trust anchor not configured." };
      }
      verifyKey = leafCert.publicKey;
    } catch {
      return { ok: false, error: "Invalid x5c certificate in JWS header." };
    }
  }

  if (!verifyKey) {
    return { ok: false, error: "No trusted cryptographic verification key available." };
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
    trustedPublicKeyPem = process.env.RW_APPLE_JWS_PUBLIC_KEY || null,
    trustedRootCaPem = process.env.RW_APPLE_ROOT_CA_PEM || null,
    expectedBundleId = process.env.RW_APPLE_BUNDLE_ID || "com.beyondrep.app",
    allowedEnvironments = new Set(
      (process.env.RW_APPLE_ALLOWED_ENVS || "Production,Sandbox").split(",").map(s => s.trim()).filter(Boolean)
    ),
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

  const verifiedJws = verifyAppleJws(jws, { trustedPublicKeyPem, trustedRootCaPem });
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
    familyShared: payload.inAppOwnershipType === "FAMILY_SHARED",
    active,
  };
}

function parseAppleServerNotification(
  body,
  {
    nowMs = Date.now(),
    trustedPublicKeyPem = process.env.RW_APPLE_JWS_PUBLIC_KEY || null,
    trustedRootCaPem = process.env.RW_APPLE_ROOT_CA_PEM || null,
    expectedBundleId = process.env.RW_APPLE_BUNDLE_ID || "com.beyondrep.app",
  } = {}
) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, statusCode: 400, error: "Invalid Apple notification payload." };
  }
  if (typeof body.signedPayload !== "string" || !body.signedPayload.trim()) {
    return { ok: false, statusCode: 403, error: "Apple-signed signedPayload JWS is required." };
  }
  const outer = verifyAppleJws(body.signedPayload, { trustedPublicKeyPem, trustedRootCaPem });
  if (!outer.ok) return { ok: false, statusCode: 403, error: outer.error };

  const note = outer.payload || {};
  const notificationType = String(note.notificationType || "").trim();
  const subtype = String(note.subtype || "").trim();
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
    return { ok: false, statusCode: 400, error: "Unsupported Apple notificationType." };
  }

  const signedTx = note.data?.signedTransactionInfo;
  const txResult = verifyTransactionPayload(
    { signedTransactionInfo: signedTx },
    { nowMs, trustedPublicKeyPem, trustedRootCaPem, expectedBundleId }
  );
  if (!txResult.ok) return txResult;

  const isRevoked = notificationType === "REVOKE" || notificationType === "REFUND" || txResult.status === "revoked";
  const inGrace = notificationType === "DID_FAIL_TO_RENEW" && subtype === "GRACE_PERIOD";
  const active = !isRevoked && (txResult.active || inGrace);

  return {
    ...txResult,
    notificationType,
    subtype,
    status: isRevoked ? "revoked" : inGrace ? "grace_period" : txResult.status,
    tier: active ? PRODUCT_CATALOG[txResult.productId].tier : "free",
    active,
  };
}

module.exports = {
  PRODUCT_CATALOG,
  verifyAppleJws,
  verifyTransactionPayload,
  parseAppleServerNotification,
};
