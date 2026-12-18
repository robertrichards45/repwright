"use strict";
// Owner-approved (2026-12-17) login for the real-AI test workflow, with no stored secret: GitHub Actions gives that
// workflow a short-lived OpenID Connect token signed by GitHub. The server accepts it on the AI routes only when the
// signature checks out against GitHub's published keys and the token says it came from this repository's real-AI
// workflow, for the BeyondRep audience, and has not expired. Any other token is refused.
const { createPublicKey, verify } = require("node:crypto");

const ISSUER = "https://token.actions.githubusercontent.com";
const JWKS_URL = ISSUER + "/.well-known/jwks";
const AUDIENCE = "beyondrep-real-ai";

const b64 = s => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");

function createGithubOidcVerifier({repository, workflowPath, fetchJwks, now = () => Date.now(), audience = AUDIENCE, refPattern = /^refs\/(?:tags\/real-ai-[\w.-]+|heads\/main)$/} = {}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository || "") || !/^\.github\/workflows\/[\w.-]+\.ya?ml$/.test(workflowPath || "")) return null;
  let keys = null, fetchedAt = 0;
  const load = async (force = false) => {
    if (!force && keys && now() - fetchedAt < 3600e3) return keys;
    const jwks = await (fetchJwks ? fetchJwks() : fetch(JWKS_URL, {signal:AbortSignal.timeout(5000)}).then(r => r.ok ? r.json() : null));
    if (!jwks || !Array.isArray(jwks.keys)) throw new Error("jwks");
    keys = new Map(jwks.keys.filter(k => k && k.kty === "RSA" && typeof k.kid === "string").map(k => [k.kid, k]));
    fetchedAt = now();
    return keys;
  };
  return async function verifyToken(token) {
    if (typeof token !== "string" || token.length > 8000) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    let header, claims;
    try { header = JSON.parse(b64(parts[0]).toString("utf8")); claims = JSON.parse(b64(parts[1]).toString("utf8")); } catch { return null; }
    if (header?.alg !== "RS256" || typeof header.kid !== "string" || !claims || typeof claims !== "object") return null;
    let jwk;
    try { jwk = (await load()).get(header.kid) || (await load(true)).get(header.kid); } catch { return null; }
    if (!jwk) return null;
    let ok = false;
    try { ok = verify("RSA-SHA256", Buffer.from(parts[0] + "." + parts[1]), createPublicKey({key:jwk, format:"jwk"}), b64(parts[2])); } catch { return null; }
    if (!ok) return null;
    const t = Math.floor(now() / 1000);
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== ISSUER || !aud.includes(audience)) return null;
    if (!Number.isFinite(claims.exp) || claims.exp <= t || (Number.isFinite(claims.nbf) && claims.nbf > t + 60) || (Number.isFinite(claims.iat) && claims.iat > t + 60)) return null;
    if (claims.exp - (claims.iat || claims.nbf || t) > 3600) return null;
    if (claims.repository !== repository) return null;
    const ref = String(claims.workflow_ref || claims.job_workflow_ref || "");
    if (!ref.startsWith(`${repository}/${workflowPath}@`)) return null;
    if (!refPattern.test(String(claims.ref || ""))) return null;
    return {repository, ref:claims.ref, runId:String(claims.run_id || "")};
  };
}

module.exports = {createGithubOidcVerifier, AUDIENCE, ISSUER};
