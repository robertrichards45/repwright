"use strict";
// Elite perks (only once paid plans are on, RW_PURCHASES_OPEN=1): the Coach's stronger model on every Coach turn, and
// priority for AI requests when the server is busy. Pro and Essential keep exactly what they had.
const test = require("node:test"), assert = require("node:assert/strict"), http = require("node:http");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { createHash } = require("node:crypto");
const { createRequestGate } = require("../ai-request-limits");
const { createEntitlementStore } = require("../entitlement-store");

test("busy server: the reserved slot is only for priority (Elite) requests", () => {
  const gate = createRequestGate({ RW_AI_MAX_CONCURRENT: "4" });
  assert.equal(gate.priorityReserved, 1);
  const held = [gate.acquire(), gate.acquire(), gate.acquire()];
  assert.ok(held.every(l => l.ok));
  assert.equal(gate.acquire().code, "busy", "an ordinary request can't take the last slot");
  const elite = gate.acquire({ priority: true });
  assert.ok(elite.ok, "an Elite request can");
  assert.equal(gate.acquire({ priority: true }).code, "busy", "and nobody goes past the limit");
  held[0].release();
  assert.equal(gate.acquire().code, "busy", "with 3 running, the reserved slot still waits for Elite");
  elite.release();
  assert.ok(gate.acquire().ok, "once fewer are running, ordinary requests get in again");
});

test("priority reservation never takes the whole server and can be set or turned off", () => {
  assert.equal(createRequestGate({ RW_AI_MAX_CONCURRENT: "2" }).priorityReserved, 0, "small servers reserve nothing by default");
  assert.equal(createRequestGate({}).priorityReserved, 0, "no concurrency limit: nothing to reserve");
  assert.equal(createRequestGate({ RW_AI_MAX_CONCURRENT: "10", RW_AI_PRIORITY_RESERVED: "3" }).priorityReserved, 3);
  assert.equal(createRequestGate({ RW_AI_MAX_CONCURRENT: "10", RW_AI_PRIORITY_RESERVED: "0" }).priorityReserved, 0);
  const capped = createRequestGate({ RW_AI_MAX_CONCURRENT: "2", RW_AI_PRIORITY_RESERVED: "5" });
  assert.equal(capped.priorityReserved, 1, "always leaves at least one slot for everyone else");
  assert.ok(capped.acquire().ok);
  assert.equal(capped.acquire().code, "busy");
  assert.ok(capped.acquire({ priority: true }).ok);
});

async function coachModelFor(t, { elite, purchasesOpen = true }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-elite-perks-")); fs.chmodSync(dir, 0o700);
  const entFile = path.join(dir, "entitlements.json");
  const subject = createHash("sha256").update("pw").digest("hex").slice(0, 32);
  if (elite) assert.ok(createEntitlementStore(entFile).grantLifetimeElite({ subject }).ok);
  const saved = { ...process.env };
  Object.assign(process.env, { PORT: "0", OPENAI_API_KEY: "fixture", APP_PASSCODE: "pw",
    OPENAI_MODEL_DIALOGUE: "fixture-standard", OPENAI_MODEL_DIALOGUE_STRONG: "fixture-strong",
    RW_PLAN_USAGE_FILE: path.join(dir, "plan-usage.json"), RW_ENTITLEMENTS_FILE: entFile, RW_DIAGNOSTICS_DIR: dir });
  if (purchasesOpen) process.env.RW_PURCHASES_OPEN = "1"; else delete process.env.RW_PURCHASES_OPEN;
  const realFetch = global.fetch, models = [];
  global.fetch = async (url, init) => {
    if (!String(url).includes("api.openai.com")) return realFetch(url, init);
    models.push(JSON.parse(init.body).model);
    return new Response(JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Squat today." }] }],
      usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const origListen = http.Server.prototype.listen; let server;
  http.Server.prototype.listen = function (...args) { server = this; return origListen.call(this, 0, "127.0.0.1", ...args.filter(a => typeof a === "function")); };
  t.after(() => { global.fetch = realFetch; http.Server.prototype.listen = origListen; server?.close(); process.env = saved; fs.rmSync(dir, { recursive: true, force: true }); });
  delete require.cache[require.resolve("../server.js")];
  require("../server.js");
  await new Promise(r => setTimeout(r, 200));
  const data = JSON.stringify({ task: "coach", messages: [{ role: "user", content: "What should I do today?" }] });
  const res = await new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: server.address().port, path: "/api/ai", method: "POST", headers: {
      "content-type": "application/json", "x-rw-provider": "openai", "x-rw-pass": "pw", "content-length": Buffer.byteLength(data) } }, r => {
      let out = ""; r.on("data", c => out += c); r.on("end", () => resolve({ status: r.statusCode, body: out }));
    });
    req.on("error", reject); req.end(data);
  });
  assert.equal(res.status, 200, res.body);
  return { models, body: JSON.parse(res.body) };
}

test("Elite: every Coach turn uses the stronger model", async t => {
  const { models, body } = await coachModelFor(t, { elite: true });
  assert.deepEqual(models, ["fixture-strong"]);
  assert.equal(body.tier, "strong");
});

test("Essential/Pro: an ordinary Coach turn keeps the standard model", async t => {
  const { models, body } = await coachModelFor(t, { elite: false });
  assert.deepEqual(models, ["fixture-standard"]);
  assert.equal(body.tier, "standard");
});

test("Beta (paid plans off): nothing changes, even for Lifetime Elite", async t => {
  const { models } = await coachModelFor(t, { elite: true, purchasesOpen: false });
  assert.deepEqual(models, ["fixture-standard"]);
});
