// GitHub OIDC login for the real-AI test workflow: only a GitHub-signed token from this repository's real-AI workflow,
// for the BeyondRep audience, on main or a real-ai-* tag, and not expired, is accepted.
const test = require("node:test");
const assert = require("node:assert/strict");
const {generateKeyPairSync, sign} = require("node:crypto");
const {createGithubOidcVerifier, AUDIENCE, ISSUER} = require("../test-oidc.js");

const {privateKey, publicKey} = generateKeyPairSync("rsa", {modulusLength:2048});
const other = generateKeyPairSync("rsa", {modulusLength:2048});
const jwk = {...publicKey.export({format:"jwk"}), kid:"k1", alg:"RS256", use:"sig"};
const enc = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const NOW = 1_800_000_000_000, t = Math.floor(NOW / 1000);
const good = {iss:ISSUER, aud:AUDIENCE, repository:"robertrichards45/repwright", ref:"refs/tags/real-ai-1",
  workflow_ref:"robertrichards45/repwright/.github/workflows/real-ai-coach.yml@refs/tags/real-ai-1", iat:t - 10, nbf:t - 10, exp:t + 300, run_id:"42"};
function token(claims = good, {key = privateKey, kid = "k1", alg = "RS256"} = {}) {
  const head = enc({alg, kid, typ:"JWT"}), body = enc(claims);
  return `${head}.${body}.${sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key).toString("base64url")}`;
}
const verifier = () => createGithubOidcVerifier({repository:"robertrichards45/repwright", workflowPath:".github/workflows/real-ai-coach.yml",
  fetchJwks:async () => ({keys:[jwk]}), now:() => NOW});

test("accepts the repository's real-AI workflow token", async () => {
  const v = verifier();
  assert.deepEqual(await v(token()), {repository:"robertrichards45/repwright", ref:"refs/tags/real-ai-1", runId:"42"});
  assert.ok(await v(token({...good, ref:"refs/heads/main", workflow_ref:"robertrichards45/repwright/.github/workflows/real-ai-coach.yml@refs/heads/main"})));
});

test("refuses everything else", async () => {
  const v = verifier();
  for (const [label, tok] of [
    ["another repository", token({...good, repository:"someone/fork"})],
    ["another workflow", token({...good, workflow_ref:"robertrichards45/repwright/.github/workflows/full-browser.yml@refs/heads/main"})],
    ["a pull-request ref", token({...good, ref:"refs/pull/1/merge"})],
    ["another branch", token({...good, ref:"refs/heads/feature"})],
    ["another audience", token({...good, aud:"sts.amazonaws.com"})],
    ["another issuer", token({...good, iss:"https://example.com"})],
    ["expired", token({...good, exp:t - 1})],
    ["not yet valid", token({...good, nbf:t + 600})],
    ["too long-lived", token({...good, exp:t + 7200})],
    ["wrong key", token(good, {key:other.privateKey})],
    ["unknown key id", token(good, {kid:"k9"})],
    ["unsigned", token(good).replace(/\.[^.]+$/, ".")],
    ["alg none", `${enc({alg:"none", kid:"k1"})}.${enc(good)}.`],
    ["garbage", "not-a-token"],
    ["the app passcode shape", "pw"],
  ]) assert.equal(await v(tok), null, label);
  assert.equal(createGithubOidcVerifier({repository:"bad repo", workflowPath:"x"}), null);
});

test("the TestFlight build-key verifier takes only its own workflow, audience and main", async () => {
  const v = createGithubOidcVerifier({repository:"robertrichards45/repwright", workflowPath:".github/workflows/ios-testflight.yml",
    audience:"beyondrep-app-build-key", refPattern:/^refs\/heads\/main$/, fetchJwks:async () => ({keys:[jwk]}), now:() => NOW});
  const build = {...good, aud:"beyondrep-app-build-key", ref:"refs/heads/main",
    workflow_ref:"robertrichards45/repwright/.github/workflows/ios-testflight.yml@refs/heads/main"};
  assert.ok(await v(token(build)));
  assert.equal(await v(token({...build, aud:AUDIENCE})), null, "the real-AI audience");
  assert.equal(await v(token({...build, ref:"refs/tags/real-ai-1"})), null, "a real-ai tag");
  assert.equal(await v(token(good)), null, "the real-AI workflow");
});
