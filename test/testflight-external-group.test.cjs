"use strict";
// Founding testers get the newest processed build automatically; the owner's group settings and TestFlight text are kept.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { token, client, ensure } = require("../scripts/testflight-external-group.cjs");

const GROUPS = [{ id: "i1", attributes: { name: "Team", isInternalGroup: true } }, { id: "g1", attributes: { name: "Friends", isInternalGroup: false } }];
function fakeAsc({ groups = GROUPS, builds = [{ id: "b1", attributes: { version: "42" } }], state = "READY_FOR_BETA_SUBMISSION",
  autoNotify = false, appText = [], buildText = [], fail = {} } = {}) {
  const calls = [];
  const call = async (method, path, body) => {
    const p = path.split("?")[0];
    calls.push({ method, path: p, query: path.split("?")[1] || "", body });
    if (fail[`${method} ${p}`]) throw fail[`${method} ${p}`];
    if (method !== "GET") return {};
    if (p === "/v1/apps") return { data: [{ id: "app1" }] };
    if (p === "/v1/betaGroups") return { data: groups };
    if (p === "/v1/builds") return { data: builds };
    if (p === "/v1/apps/app1/betaAppLocalizations") return { data: appText };
    if (p === "/v1/builds/b1/betaBuildLocalizations") return { data: buildText };
    if (p === "/v1/builds/b1/buildBetaDetail") return { data: { id: "d1", attributes: { externalBuildState: state, autoNotifyEnabled: autoNotify } } };
    throw new Error("unexpected " + path);
  };
  return { call, writes: () => calls.filter(c => c.method !== "GET"), calls };
}
const run = (asc, extra) => ensure({ call: asc.call, log: () => {}, groupName: "Friends", ...extra });
const apiError = (status, code) => Object.assign(new Error(String(status)), { status, body: { errors: [{ code }] } });

test("the newest processed build joins the external group and goes to beta review", async () => {
  const asc = fakeAsc();
  await run(asc);
  const q = asc.calls.find(c => c.path === "/v1/builds").query;
  assert.match(q, /processingState\]=VALID/); assert.match(q, /sort=-uploadedDate/);
  const w = asc.writes();
  assert.deepEqual(w.find(c => c.path === "/v1/betaGroups/g1/relationships/builds").body.data, [{ type: "builds", id: "b1" }]);
  assert.equal(w.find(c => c.path === "/v1/buildBetaDetails/d1").body.data.attributes.autoNotifyEnabled, true);
  assert.ok(w.some(c => c.path === "/v1/betaAppReviewSubmissions"));
  assert.ok(!w.some(c => /^\/v1\/betaGroups(\/[^/]+)?$/.test(c.path)), "group never created, renamed or reconfigured");
  assert.ok(!w.some(c => c.path.includes("i1") || c.path.includes("betaAppReviewDetails")), "internal group and review contact untouched");
});

test("the owner's own TestFlight text is never overwritten; only blanks are filled", async () => {
  const appText = [{ id: "l1", attributes: { locale: "en-US", feedbackEmail: "me@example.com", description: "" } }];
  let asc = fakeAsc({ appText, buildText: [{ id: "n1", attributes: { locale: "en-US", whatsNew: "My notes" } }] });
  await run(asc);
  assert.deepEqual(Object.keys(asc.writes().find(c => c.path === "/v1/betaAppLocalizations/l1").body.data.attributes), ["description"]);
  assert.ok(!asc.writes().some(c => c.path.includes("betaBuildLocalizations")));
  asc = fakeAsc({ appText, buildText: [{ id: "n1", attributes: { locale: "en-US", whatsNew: null } }] });
  await run(asc);
  assert.ok(asc.writes().find(c => c.path === "/v1/betaBuildLocalizations/n1").body.data.attributes.whatsNew);
});

test("a repeat run on a build testers already have submits nothing", async () => {
  for (const state of ["WAITING_FOR_BETA_REVIEW", "IN_BETA_TESTING"]) {
    const asc = fakeAsc({ state, autoNotify: true, fail: { "POST /v1/betaGroups/g1/relationships/builds": apiError(409, "X") } });
    assert.equal((await run(asc)).state, state);
    assert.ok(!asc.writes().some(c => c.path === "/v1/betaAppReviewSubmissions"));
  }
});

test("another build in review waits for the next run; other failures are reported", async () => {
  const key = "POST /v1/betaAppReviewSubmissions";
  await run(fakeAsc({ fail: { [key]: apiError(422, "ENTITY_UNPROCESSABLE.ANOTHER_BUILD_IN_REVIEW") } }));
  await assert.rejects(run(fakeAsc({ fail: { [key]: apiError(422, "ENTITY_UNPROCESSABLE.BETA_CONTRACT_MISSING") } })));
  await assert.rejects(run(fakeAsc({ state: "MISSING_EXPORT_COMPLIANCE" })), /MISSING_EXPORT_COMPLIANCE/);
});

test("a missing or ambiguous group, or no processed build, changes nothing", async () => {
  const two = [{ id: "a", attributes: { name: "A" } }, { id: "b", attributes: { name: "B" } }];
  for (const [groups, groupName] of [[[], "Friends"], [two, "Friends"], [two, ""], [[GROUPS[0]], "Team"]]) {
    const asc = fakeAsc({ groups });
    await assert.rejects(run(asc, { groupName }), /Nothing was changed/);
    assert.equal(asc.writes().length, 0);
  }
  const asc = fakeAsc({ builds: [] });
  assert.equal((await run(asc)).build, null);
  assert.equal(asc.writes().length, 0);
});

test("a key without enough access says which role it needs", async () => {
  const call = client({ jwt: "t", fetchImpl: async () => ({ ok: false, status: 403, text: async () => '{"errors":[{"code":"FORBIDDEN_ERROR"}]}' }) });
  await assert.rejects(call("GET", "/v1/apps"), /App Manager/);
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
