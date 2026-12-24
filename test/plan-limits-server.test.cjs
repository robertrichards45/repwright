"use strict";
// Once paid plans open (RW_PURCHASES_OPEN=1), the server refuses before any AI spend: live voice for non-Elite plans,
// and a free user's sixth Coach message in a week. (No provider call is made, so no mock is needed.)
const test = require("node:test"), assert = require("node:assert/strict"), http = require("node:http");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { createHash } = require("node:crypto");
const { weekKey } = require("../plan-limits");

test("plan allowances are enforced by the server when purchases are open", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-plan-srv-")); fs.chmodSync(dir, 0o700);
  const usage = path.join(dir, "plan-usage.json");
  const subject = createHash("sha256").update("pw").digest("hex").slice(0, 32);
  fs.writeFileSync(usage, JSON.stringify({ coach: { [`${subject}|${weekKey(new Date())}`]: 5 }, live: {} }));
  const saved = { ...process.env };
  Object.assign(process.env, { PORT: "0", OPENAI_API_KEY: "fixture", APP_PASSCODE: "pw", RW_PURCHASES_OPEN: "1",
    RW_PLAN_USAGE_FILE: usage, RW_ENTITLEMENTS_FILE: path.join(dir, "entitlements.json") });
  const realFetch = global.fetch, providerCalls = [];
  global.fetch = async (url, init) => { if (String(url).includes("api.openai.com")) { providerCalls.push(String(url)); throw new Error("no provider calls expected"); } return realFetch(url, init); };
  const origListen = http.Server.prototype.listen; let server;
  http.Server.prototype.listen = function (...args) { server = this; return origListen.call(this, 0, "127.0.0.1", ...args.filter(a => typeof a === "function")); };
  t.after(() => { global.fetch = realFetch; http.Server.prototype.listen = origListen; server?.close(); process.env = saved; fs.rmSync(dir, { recursive: true, force: true }); });
  delete require.cache[require.resolve("../server.js")];
  require("../server.js");
  await new Promise(r => setTimeout(r, 200));
  const port = server.address().port;
  const post = (p, body) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port, path: p, method: "POST", headers: { "content-type": "application/json",
      "x-rw-provider": "openai", "x-rw-pass": "pw", "content-length": Buffer.byteLength(data) } }, res => {
      let out = ""; res.on("data", c => out += c); res.on("end", () => resolve({ status: res.statusCode, body: (() => { try { return JSON.parse(out); } catch { return out; } })() }));
    });
    req.on("error", reject); req.end(data);
  });
  const live = await post("/api/live-coach", { sdp: "v=0" });
  assert.equal(live.status, 402, JSON.stringify(live.body));
  assert.equal(live.body.reason, "plan_live_voice");
  assert.match(live.body.error, /part of Elite/);
  const coach = await post("/api/ai", { task: "coach", question: "What should I do today?" });
  assert.equal(coach.status, 402, JSON.stringify(coach.body));
  assert.equal(coach.body.reason, "plan_coach_messages");
  assert.match(coach.body.error, /5 free Coach messages/);
  assert.deepEqual(providerCalls, [], "refused before any AI spend");
});
