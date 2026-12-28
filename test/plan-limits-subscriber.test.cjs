"use strict";
// A signed-in subscriber gets what they paid for through the real server, and a live voice call is metered and ended.
const test = require("node:test"), assert = require("node:assert/strict"), http = require("node:http");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

test("a signed-in Elite member is recognised, metered, and separate from others using the same app key", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-elite-")); fs.chmodSync(dir, 0o700);
  const saved = { ...process.env }, realFetch = global.fetch, calls = [];
  Object.assign(process.env, { PORT: "0", OPENAI_API_KEY: "fixture", APP_PASSCODE: "pw", RW_DIAGNOSTICS_DIR: dir, RW_PURCHASES_PREVIEW_EMAILS: "Review@example.com",
    RW_ENTITLEMENTS_FILE: path.join(dir, "e.json"), RW_COACH_MEMORY_FILE: path.join(dir, "c.sqlite") });
  delete process.env.RW_PURCHASES_OPEN;
  global.fetch = async (url, init) => {
    if (!String(url).includes("api.openai.com")) return realFetch(url, init);
    calls.push(String(url).replace("https://api.openai.com/v1", ""));
    if (String(url).endsWith("/hangup")) return new Response(null, { status: 200 });
    return new Response("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", { status: 201, headers: { location: "/v1/realtime/calls/rtc_abc123" } });
  };
  const listen = http.Server.prototype.listen; let server;
  http.Server.prototype.listen = function (...args) { server = this; return listen.call(this, 0, "127.0.0.1", ...args.filter(a => typeof a === "function")); };
  t.after(() => { global.fetch = realFetch; http.Server.prototype.listen = listen; server?.close(); process.env = saved; fs.rmSync(dir, { recursive: true, force: true }); });
  delete require.cache[require.resolve("../server.js")];
  require("../server.js");
  await new Promise(r => setTimeout(r, 300));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, cookie) => realFetch(base + p, { method: "POST", headers: { "content-type": "application/json", "x-rw-provider": "openai", "x-rw-pass": "pw", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const join = async email => {
    const r = await post("/api/coach-memory/auth/register", { email, password: "longpassword1" });
    return { cookie: r.headers.getSetCookie()[0].split(";")[0], scope: `account:${(await r.json()).account.id}` };
  };
  const member = await join("review@example.com");
  const id = member.scope.split(":")[1];
  const live = who => realFetch(base + "/api/live-coach", { method: "POST", body: JSON.stringify({ sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", context: "" }),
    headers: { "content-type": "application/json", "x-rw-provider": "openai", "x-rw-pass": "pw", cookie: who.cookie, ...(who.header ? { "x-rw-memory-scope": who.header } : {}) } });

  assert.equal((await (await realFetch(base + "/api/health", { headers: { cookie: member.cookie } })).json()).purchasesOpen, true, "review account sees plans");
  assert.equal((await (await realFetch(base + "/api/health")).json()).purchasesOpen, false, "nobody else does");
  assert.equal((await live(member)).status, 402, "not subscribed yet");
  const photo = await post("/api/ai", { task: "json", prompt: "x", images: ["AAAA"] }, member.cookie);
  assert.equal((await photo.json()).reason, "plan_photos");
  assert.deepEqual(calls, []);

  const file = path.join(dir, "e.json");
  const store = require("../entitlement-store").createEntitlementStore(file);
  assert.equal(store.recordPurchase({ subject: `acct_${id}`, tier: "elite", transactionId: "tx_elite_1", expiresAtMs: Date.now() + 86400_000 }).ok, true);
  const me = await (await realFetch(base + "/api/coach-memory/auth/me", { headers: { cookie: member.cookie } })).json().catch(() => ({}));
  member.header = me.ownerScope || me.scope;
  let r = await live(member);
  if (r.status === 409) { member.header = member.scope; r = await live(member); }
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(r.headers.get("x-rw-voice-seconds"), "720");
  const call = r.headers.get("x-rw-voice-call");
  const usage = async () => (await (await realFetch(base + "/api/entitlements", { headers: { cookie: member.cookie } })).json()).planUsage;
  assert.deepEqual((await usage()).liveVoiceMinutes, { used: 12, cap: 150, per: "month" });
  assert.equal((await (await post("/api/live-coach/end", { call })).json()).ended, false, "someone else can't end it");
  assert.equal((await (await post("/api/live-coach/end", { call }, member.cookie)).json()).ended, true);
  assert.deepEqual(calls, ["/realtime/calls", "/realtime/calls/rtc_abc123/hangup"]);
  assert.equal((await usage()).liveVoiceMinutes.used, 1);
  const ledger = JSON.parse(fs.readFileSync(path.join(dir, "ai-budget-ledger.json"), "utf8"));
  const [period] = Object.values(ledger.periods);
  assert.equal(period.global.held, 0);
  assert.ok(period.global.settled > 0 && period.global.settled < 10_000, "charged for seconds, not for the whole call");
});
