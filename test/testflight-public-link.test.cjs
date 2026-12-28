"use strict";
// TestFlight public link upkeep: the owner's existing external group gets a capped public link (never created or renamed), newest build added and sent to beta
// review, beta info filled in; safe to re-run; never prints the link (public repo logs).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { token, ensure } = require("../scripts/testflight-public-link.cjs");

function fakeAsc({ groups = [{ id: "g1", attributes: { name: "Friends", isInternalGroup: false } }], submitted = false, publicLink = "https://testflight.apple.com/join/SECRET1" } = {}) {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path: path.split("?")[0], body });
    if (method === "GET" && path.startsWith("/v1/apps?")) return { data: [{ id: "app1", attributes: { name: "BeyondRep" } }] };
    if (path === "/v1/apps/app1/betaAppLocalizations") return { data: [] };
    if (path === "/v1/apps/app1/betaAppReviewDetail") return { data: { id: "rd1" } };
    if (method === "GET" && path.startsWith("/v1/betaGroups?")) return { data: groups };
    if (path.startsWith("/v1/betaGroups") && (method === "POST" || method === "PATCH") && !path.includes("relationships"))
      return { data: { id: path.split("/")[3] || "g1", attributes: { name: (groups.find(g => g.id === path.split("/")[3]) || {}).attributes?.name, publicLink } } };
    if (method === "GET" && path.startsWith("/v1/builds?")) return { data: [{ id: "b1", attributes: { version: "42" } }], included: submitted ? [{ type: "betaAppReviewSubmissions", id: "s1" }] : [] };
    if (path === "/v1/builds/b1/betaBuildLocalizations") return { data: [] };
    return { data: {} };
  };
  return { call, calls };
}

test("uses the existing external group: turns on a capped public link, never creates or renames a group", async () => {
  const { call, calls } = fakeAsc({ groups: [{ id: "i1", attributes: { name: "Team", isInternalGroup: true } }, { id: "g1", attributes: { name: "Friends", isInternalGroup: false } }] });
  const lines = [];
  await ensure({ call, log: l => lines.push(l) });
  assert.ok(!calls.some(c => c.method === "POST" && c.path === "/v1/betaGroups"), "no group created");
  const patch = calls.find(c => c.method === "PATCH" && c.path === "/v1/betaGroups/g1");
  assert.ok(patch, "existing external group updated");
  assert.equal(patch.body.data.attributes.name, undefined, "name never sent");
  assert.equal(patch.body.data.attributes.publicLinkEnabled, true);
  assert.equal(patch.body.data.attributes.publicLinkLimit, 100);
  assert.ok(!calls.some(c => c.path === "/v1/betaGroups/i1"), "internal group untouched");
  assert.ok(calls.some(c => c.path === "/v1/betaGroups/g1/relationships/builds"));
  assert.ok(calls.some(c => c.method === "POST" && c.path === "/v1/betaAppReviewSubmissions"));
  assert.ok(calls.some(c => c.method === "POST" && c.path === "/v1/betaAppLocalizations" && c.body.data.attributes.feedbackEmail === "beyondrep.support@gmail.com"));
  assert.ok(calls.some(c => c.method === "PATCH" && c.path === "/v1/betaAppReviewDetails/rd1" && c.body.data.attributes.demoAccountRequired === false));
  assert.ok(lines.some(l => l.includes('"Friends" (name unchanged)')));
  assert.ok(!lines.join("\n").includes("SECRET1"), "the public link is never printed");
});

test("keeps an existing public-link limit and doesn't resubmit a build already in review", async () => {
  const { call, calls } = fakeAsc({ groups: [{ id: "g1", attributes: { name: "Friends", isInternalGroup: false, publicLinkLimitEnabled: true, publicLinkLimit: 25 } }], submitted: true });
  await ensure({ call, log: () => {} });
  const patch = calls.find(c => c.method === "PATCH" && c.path === "/v1/betaGroups/g1");
  assert.equal(patch.body.data.attributes.publicLinkLimit, undefined, "owner's limit kept");
  assert.ok(!calls.some(c => c.path === "/v1/betaAppReviewSubmissions"));
});

test("with no external group, or several and none chosen, it stops without creating or changing anything", async () => {
  for (const groups of [[], [{ id: "a", attributes: { name: "A" } }, { id: "b", attributes: { name: "B" } }]]) {
    const { call, calls } = fakeAsc({ groups });
    await assert.rejects(ensure({ call, log: () => {} }), /Nothing was|never creates/);
    assert.ok(!calls.some(c => c.path.startsWith("/v1/betaGroups") && c.method !== "GET"), "no group writes");
  }
});

test("a build already in the group is fine (409)", async () => {
  const base = fakeAsc();
  const call = async (m, p, b) => { if (p.includes("/relationships/builds")) { const e = new Error("409"); e.status = 409; throw e; } return base.call(m, p, b); };
  await ensure({ call, log: () => {} });
});

test("App Store Connect token is a valid ES256 JWT for the API", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const jwt = token({ keyId: "KEY123", issuerId: "iss-1", privateKeyPem: pem, now: 1000 });
  const [h, b, s] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "ES256", kid: "KEY123", typ: "JWT" });
  const body = JSON.parse(Buffer.from(b, "base64url"));
  assert.equal(body.aud, "appstoreconnect-v1"); assert.equal(body.exp - body.iat, 900);
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${b}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
});
