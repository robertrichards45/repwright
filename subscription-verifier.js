"use strict";

const { createVerify, X509Certificate } = require("node:crypto");

const SHIPPED_BUNDLE_ID = "com.robert.repwright";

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
  if (!trustedRootCaPem) {
    return { ok: false, error: "Apple Root CA trust anchor (RW_APPLE_ROOT_CA_PEM) is required." };
  }
  try {
    const rootCert = new X509Certificate(trustedRootCaPem);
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
    const anchored = top.fingerprint256 === rootCert.fingerprint256 || top.verify(rootCert.publicKey);
    if (!anchored) {
      return { ok: false, error: "Apple x5c chain is not anchored to trusted Apple Root CA." };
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
    return { ok: false, error: "Apple x5c certificate chain anchored to RW_APPLE_ROOT_CA_PEM is required." };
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
    expectedBundleId = process.env.RW_APPLE_BUNDLE_ID || "com.beyondrep.app",
    allowedEnvironments = new Set(
      (process.env.RW_APPLE_ALLOWED_ENVS || (isProductionRuntime() ? "Production" : "Production,Sandbox"))
        .split(",").map(s => s.trim()).filter(Boolean)
    ),
    allowPublicKeyOverride = !isProductionRuntime(),
    expectedAppAccountToken,
    resolveVerifiedAccountToken,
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
  const accountScoped = expectedAppAccountToken !== undefined || typeof resolveVerifiedAccountToken === "function";
  if (accountScoped) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const signedToken = payload.appAccountToken;
    if (typeof signedToken !== "string" || !uuid.test(signedToken) ||
        payload.inAppOwnershipType !== "PURCHASED" ||
        (expectedAppAccountToken !== undefined && (typeof expectedAppAccountToken !== "string" ||
          !uuid.test(expectedAppAccountToken) || signedToken.toLowerCase() !== expectedAppAccountToken.toLowerCase()))) {
      return { ok:false, statusCode:403, error:"This purchase could not be verified for the signed-in account." };
    }
  }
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

  const original = payload.originalTransactionId ? String(payload.originalTransactionId) : transactionId;
  if (accountScoped &&
      ((typeof resolveVerifiedAccountToken === "function" && typeof payload.originalTransactionId !== "string") ||
        !/^[A-Za-z0-9_-]{4,128}$/.test(original) || !Number.isSafeInteger(payload.purchaseDate) ||
        payload.purchaseDate <= 0 || payload.purchaseDate > nowMs)) {
    return { ok:false, statusCode:400, error:"Signed purchase date and transaction chain are required." };
  }
  const revoked = payload.revocationDate != null;
  if (accountScoped && revoked && (!Number.isSafeInteger(payload.revocationDate) ||
      payload.revocationDate < payload.purchaseDate || payload.revocationDate > nowMs)) {
    return {ok:false,statusCode:400,error:"Invalid signed revocation date."};
  }
  const expiresAtMs = Number.isFinite(payload.expiresDate)
    ? Number(payload.expiresDate)
    : Number.isFinite(payload.expiresDateMs)
      ? Number(payload.expiresDateMs)
      : null;
  if (expiresAtMs === null) {
    return { ok: false, statusCode: 400, error: "Signed expiration date is required." };
  }
  const account = typeof resolveVerifiedAccountToken === "function"
    ? resolveVerifiedAccountToken(payload.appAccountToken.toLowerCase()) : null;
  if (typeof resolveVerifiedAccountToken === "function" && !account) {
    return {ok:false,statusCode:403,error:"No matching account purchase."};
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
    originalTransactionId: original,
    ...(accountScoped ? {purchaseDateMs:payload.purchaseDate} : {}),
    ...(account ? {account} : {}),
    expiresAtMs,
    familyShared: payload.inAppOwnershipType === "FAMILY_SHARED",
    active,
  };
}

function parseAppleServerNotification(
  body,
  {
    nowMs = Date.now(),
    trustedPublicKeyPem = isProductionRuntime() ? null : (process.env.RW_APPLE_JWS_PUBLIC_KEY || null),
    trustedRootCaPem = process.env.RW_APPLE_ROOT_CA_PEM || null,
    expectedBundleId = process.env.RW_APPLE_BUNDLE_ID || "com.beyondrep.app",
    allowPublicKeyOverride = !isProductionRuntime(),
    resolveSandboxRefundAccount,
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

  const rehearsal = typeof resolveSandboxRefundAccount === "function";
  if (rehearsal && (notificationType !== "REFUND" || note.data?.environment !== "Sandbox" ||
      note.data?.bundleId !== expectedBundleId)) {
    return {ok:false,statusCode:422,error:"Only purchaser refunds for this app in Sandbox are supported here."};
  }
  const signedTx = note.data?.signedTransactionInfo;
  const txResult = verifyTransactionPayload(
    { signedTransactionInfo: signedTx },
    { nowMs, trustedPublicKeyPem, trustedRootCaPem, expectedBundleId, allowPublicKeyOverride,
      ...(rehearsal ? {allowedEnvironments:new Set(["Sandbox"]), resolveVerifiedAccountToken:resolveSandboxRefundAccount} : {}) }
  );
  if (!txResult.ok) return txResult;
  if (rehearsal && txResult.status !== "revoked") {
    return {ok:false,statusCode:422,error:"A signed revocation date is required for a refund."};
  }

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
  SHIPPED_BUNDLE_ID,
  PRODUCT_CATALOG,
  isProductionRuntime,
  verifyAppleJws,
  verifyTransactionPayload,
  parseAppleServerNotification,
};
