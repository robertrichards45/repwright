"use strict";

// Read-only Apple tester roster. Anonymous diagnostic installation IDs are never joined
// to these records. No names, emails, Apple IDs, tokens or private keys are returned.
const { createPrivateKey, sign } = require("node:crypto");
const ORIGIN = "https://api.appstoreconnect.apple.com";
const STATES = new Set(["NOT_INVITED","INVITED","ACCEPTED","INSTALLED","REVOKED"]);
const FRESH_MS = 5 * 60e3, RETRY_MS = 60e3;

function createTestFlightReporting(env = process.env, {fetchImpl = globalThis.fetch, now = Date.now} = {}) {
  const appId = String(env.RW_ASC_REPORTING_APP_ID || "").trim();
  const issuer = String(env.RW_ASC_REPORTING_ISSUER_ID || "").trim();
  const keyId = String(env.RW_ASC_REPORTING_KEY_ID || "").trim();
  const pem = String(env.RW_ASC_REPORTING_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  const configured = !!(appId && issuer && keyId && pem);
  const base = status => ({source:"App Store Connect", status, observedAt:null, rosterRecords:null,
    notInvited:null, invited:null, accepted:null, installed:null, revoked:null, unknownState:null, active24h:null});
  let cache = null, nextRead = 0, pending = null;
  function getToken() {
    const privateKey = createPrivateKey(pem);
    if (privateKey.asymmetricKeyType !== "ec" || privateKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("Invalid reporting key");
    const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
    const iat = Math.floor(now() / 1000);
    const header = b64({alg:"ES256", kid:keyId, typ:"JWT"});
    const payload = b64({iss:issuer, iat, exp:iat + 300, aud:"appstoreconnect-v1", scope:["GET /v1/betaTesters"]});
    const body = header + "." + payload;
    const signature = sign("sha256", Buffer.from(body), {key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
    return body + "." + signature;
  }
  async function readRoster() {
    const token = getToken();
    const roster = new Map(), seenPages = new Set();
    const signal = AbortSignal.timeout(12000);
    let url = new URL("/v1/betaTesters", ORIGIN);
    url.searchParams.set("limit", "200");
    url.searchParams.set("filter[apps]", appId);
    url.searchParams.set("fields[betaTesters]", "state");
    for (let page = 0; url && page < 100; page++) {
      if (url.origin !== ORIGIN || url.pathname !== "/v1/betaTesters" || url.username || url.password ||
          url.searchParams.get("filter[apps]") !== appId || url.searchParams.get("fields[betaTesters]") !== "state" ||
          seenPages.has(url.href)) throw new Error("Unexpected pagination");
      seenPages.add(url.href);
      const res = await fetchImpl(url.href, {method:"GET", headers:{Authorization:"Bearer "+token, Accept:"application/json"}, redirect:"error", signal});
      if (!res.ok) throw new Error("Roster unavailable");
      const json = await res.json();
      if (!Array.isArray(json.data) || json.data.length > 200) throw new Error("Invalid roster");
      for (const item of json.data) {
        if (!item || item.type !== "betaTesters" || typeof item.id !== "string" || !item.id) throw new Error("Invalid tester");
        const state = STATES.has(item.attributes?.state) ? item.attributes.state : "UNKNOWN";
        roster.set(item.id, roster.has(item.id) && roster.get(item.id) !== state ? "UNKNOWN" : state);
      }
      if (!json.links?.next) { url = null; break; }
      if (typeof json.links.next !== "string") throw new Error("Invalid pagination");
      url = new URL(json.links.next, ORIGIN);
    }
    if (url) throw new Error("Incomplete roster");
    const counts = {NOT_INVITED:0,INVITED:0,ACCEPTED:0,INSTALLED:0,REVOKED:0,UNKNOWN:0};
    for (const state of roster.values()) counts[state]++;
    return {...base("connected"), observedAt:now(), rosterRecords:roster.size,
      notInvited:counts.NOT_INVITED, invited:counts.INVITED, accepted:counts.ACCEPTED,
      installed:counts.INSTALLED, revoked:counts.REVOKED, unknownState:counts.UNKNOWN};
  }
  async function getRoster() {
    if (!configured) return base("not_connected");
    if (cache && now() < nextRead) return cache;
    if (!pending) pending = readRoster().then(result => {
      cache = result; nextRead = now() + FRESH_MS; return result;
    }).catch(() => {
      // An error or partial page is not zero testers, and stale results are not live evidence.
      cache = base("unavailable"); nextRead = now() + RETRY_MS; return cache;
    }).finally(() => { pending = null; });
    return pending;
  }
  return {getRoster};
}
module.exports = {createTestFlightReporting};
