"use strict";
// Verifies a Sign in with Apple identity token (a JWT signed by Apple) on the server, so an account can be created or
// opened from one tap in the iPhone app (owner, 2026-12-23: Coach's AI access should be automatic, no invite codes).
//
// Checks: RS256 signature against Apple's published keys, issuer, audience (this app's bundle ID), expiry, and that the
// token is fresh (issued within the last 10 minutes), so an old token can't be replayed.

const { createPublicKey, verify } = require("node:crypto");

const ISSUER = "https://appleid.apple.com";
const KEYS_URL = "https://appleid.apple.com/auth/keys";
const KEYS_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_AGE_S = 10 * 60;

const b64json = part => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

function createAppleIdentity({ audiences, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const allowed = new Set((audiences || []).map(String).filter(Boolean));
  let cache = { at: 0, keys: [] };

  async function keys(force = false) {
    if (!force && cache.keys.length && now() - cache.at < KEYS_TTL_MS) return cache.keys;
    const res = await fetchImpl(KEYS_URL, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error("apple keys unavailable");
    const body = await res.json();
    if (!Array.isArray(body?.keys)) throw new Error("apple keys invalid");
    cache = { at: now(), keys: body.keys };
    return cache.keys;
  }

  // Returns {ok:true, sub, email, emailVerified} or {ok:false, error}.
  async function verifyToken(token) {
    if (typeof token !== "string" || token.length > 4096) return { ok: false, error: "invalid" };
    const parts = token.split(".");
    if (parts.length !== 3) return { ok: false, error: "invalid" };
    let header, claims;
    try { header = b64json(parts[0]); claims = b64json(parts[1]); } catch { return { ok: false, error: "invalid" }; }
    if (header?.alg !== "RS256" || typeof header.kid !== "string") return { ok: false, error: "invalid" };
    let list;
    try { list = await keys(); } catch { return { ok: false, error: "unavailable" }; }
    let jwk = list.find(k => k.kid === header.kid);
    if (!jwk) { try { list = await keys(true); jwk = list.find(k => k.kid === header.kid); } catch { /* fall through */ } }
    if (!jwk) return { ok: false, error: "invalid" };
    let good = false;
    try {
      const key = createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: "jwk" });
      good = verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
    } catch { good = false; }
    if (!good) return { ok: false, error: "invalid" };
    const t = Math.floor(now() / 1000);
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== ISSUER || !aud.some(a => allowed.has(a))) return { ok: false, error: "invalid" };
    if (!Number.isFinite(claims.exp) || claims.exp <= t) return { ok: false, error: "expired" };
    if (!Number.isFinite(claims.iat) || claims.iat > t + 60 || t - claims.iat > MAX_AGE_S) return { ok: false, error: "expired" };
    if (typeof claims.sub !== "string" || !/^[A-Za-z0-9._-]{6,120}$/.test(claims.sub)) return { ok: false, error: "invalid" };
    const email = typeof claims.email === "string" && claims.email.length <= 200 ? claims.email.trim().toLowerCase() : "";
    const emailVerified = claims.email_verified === true || claims.email_verified === "true";
    return { ok: true, sub: claims.sub, email, emailVerified };
  }

  return { verifyToken };
}

module.exports = { createAppleIdentity, ISSUER, KEYS_URL };
