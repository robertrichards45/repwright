"use strict";
// Plan allowances: Essential gets a taste of the Coach (5 messages a week), Pro 400 a month and photos, live voice is
// Elite and counted in minutes. Nothing is limited while the beta is free (not enforced).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPlanLimits, kindForRequest, weekKey, POLICY } = require("../plan-limits");
const S = require("../public/subscriptions.js");

const at = iso => () => new Date(iso);

test("nothing is limited during the free beta", () => {
  const limits = createPlanLimits({ enforced: false, now: at("2026-12-23T12:00:00Z") });
  for (let i = 0; i < 50; i++) { assert.equal(limits.check({ subject: "a", tier: "free", kind: "coach" }).ok, true); limits.record({ subject: "a", kind: "coach" }); }
  assert.equal(limits.check({ subject: "a", tier: "free", kind: "live" }).ok, true);
});

test("Essential: 5 Coach messages a week, reset on Monday, failed requests don't count", () => {
  let now = new Date("2026-12-23T12:00:00Z"); // a Wednesday
  const limits = createPlanLimits({ enforced: true, now: () => now });
  for (let i = 0; i < 5; i++) {
    const c = limits.check({ subject: "a", tier: "free", kind: "coach" });
    assert.equal(c.ok, true); assert.equal(c.remaining, 5 - i);
    limits.record({ subject: "a", kind: "coach" });
  }
  const blocked = limits.check({ subject: "a", tier: "free", kind: "coach" });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "plan_coach_messages");
  assert.match(blocked.error, /this week's 5 free Coach messages/);
  assert.match(blocked.error, /reset Monday \(2026-12-28\)/);
  assert.match(blocked.error, /Logging and your plan keep working/);
  assert.equal(limits.check({ subject: "b", tier: "free", kind: "coach" }).ok, true, "each person has their own allowance");
  now = new Date("2026-12-28T00:30:00Z"); // next Monday
  assert.notEqual(weekKey(now), weekKey(new Date("2026-12-23T12:00:00Z")));
  assert.equal(limits.check({ subject: "a", tier: "free", kind: "coach" }).ok, true);
});

test("Pro: 400 Coach messages a month and photos, but no live voice", () => {
  let now = new Date("2026-12-23T12:00:00Z");
  const limits = createPlanLimits({ enforced: true, now: () => now });
  const ask = () => limits.check({ subject: "p", tier: "pro", kind: "coach" });
  for (let i = 0; i < 400; i++) { assert.equal(ask().ok, true); limits.record({ subject: "p", kind: "coach" }); }
  assert.match(ask().error, /this month's 400 Coach messages. They reset on the 1st/);
  assert.equal(limits.check({ subject: "p", tier: "pro", kind: "photo" }).ok, true);
  assert.equal(limits.check({ subject: "p", tier: "free", kind: "photo" }).code, "plan_photos");
  const live = limits.check({ subject: "p", tier: "pro", kind: "live" });
  assert.equal(live.code, "plan_live_voice");
  assert.match(live.error, /part of Elite/);
  now = new Date("2027-01-01T00:10:00Z");
  assert.equal(ask().ok, true);
});

test("one question that takes several AI requests counts once, but a turn ID can't be reused forever", () => {
  let now = new Date("2026-12-23T12:00:00Z");
  const limits = createPlanLimits({ enforced: true, now: () => now });
  const send = turn => { const c = limits.check({ subject: "a", tier: "free", kind: "coach", turn }); if (c.ok) limits.record({ subject: "a", kind: "coach", turn }); return c.ok; };
  const used = () => limits.usage({ subject: "a", tier: "free" }).coachMessages.used;
  for (let i = 0; i < 4; i++) assert.equal(send("t1"), true);
  assert.equal(used(), 1);
  let sent = 4; while (send("t1") && sent < 200) sent++;
  assert.equal(used(), 5);
  assert.ok(sent <= 30, String(sent));
  now = new Date("2026-12-28T00:30:00Z");
  send("t2"); now = new Date("2026-12-28T00:40:00Z"); send("t2");
  assert.equal(used(), 2);
});

const { createVoiceMeter, voiceCost, voiceMicrosPerMinute, MAX_CALL_SECONDS } = require("../live-voice-meter");
function voice({ hang = async () => true, filePath = "", at: start = Date.parse("2026-12-23T12:00:00Z") } = {}) {
  const h = { t: start, timers: [], hung: [], billed: [] };
  h.limits = createPlanLimits({ enforced: true, filePath, now: () => new Date(h.t) });
  h.meter = createVoiceMeter({ limits: h.limits, now: () => h.t, setTimer: (fn, ms) => { h.timers.push({ fn, ms }); return {}; },
    hangUp: async id => { h.hung.push(id); return hang(id); }, onSettled: async (call, s) => { h.billed.push(s); } });
  h.open = async (callId = "rtc_1") => { const c = await h.meter.open({ subject: "e", tier: "elite", enforced: true }); if (c.ok) h.meter.connected(c.id, callId, { estimate: 1 }); return c; };
  h.used = () => h.limits.usage({ subject: "e", tier: "elite" }).liveVoiceMinutes.used;
  return h;
}
test("Elite live voice: counted in minutes by the server's clock, unused time given back", async () => {
  const h = voice();
  const c = await h.open();
  assert.equal(c.seconds, MAX_CALL_SECONDS);
  assert.equal(h.used(), 12, "the whole call is set aside while it runs");
  h.t += 90_000;
  assert.equal(await h.meter.end(c.id, "someone-else"), false);
  assert.equal(await h.meter.end(c.id, "e"), true);
  assert.deepEqual([h.hung, h.billed, h.used()], [["rtc_1"], [90], 2]);
  assert.equal(await h.meter.end(c.id, "e"), false, "ending twice changes nothing");
});
test("a client can't say it hung up and keep talking, and an unreported call ends on time", async () => {
  const h = voice({ hang: async () => false });
  const c = await h.open();
  h.t += 1000;
  assert.equal(await h.meter.end(c.id, "e"), false);
  assert.equal(h.used(), 12);
  assert.ok(h.timers[0].ms >= MAX_CALL_SECONDS * 1000);
  h.timers[0].fn(); await new Promise(r => setImmediate(r));
  assert.equal(h.hung.length, 2);
  assert.deepEqual([h.billed, h.used()], [[720], 12]);
});
test("the last call is cut to the minutes left, then live voice stops until the 1st", async () => {
  const h = voice();
  for (let i = 0; i < 12; i++) { const c = await h.open(); h.t += 720_000; await h.meter.end(c.id, "e"); }
  const last = await h.open();
  assert.equal(last.seconds, 6 * 60);
  h.t += 360_000; await h.meter.end(last.id, "e");
  const none = await h.open();
  assert.equal(none.code, "plan_live_voice_used");
  assert.match(none.error, /this month's 150 minutes of live voice/);
  assert.equal(h.limits.check({ subject: "e", tier: "elite", kind: "coach" }).ok, true, "Coach chat still works");
  h.t = Date.parse("2027-01-01T00:10:00Z");
  assert.equal((await h.open()).ok, true);
});
test("starting again ends a call that was never closed, and a restart still ends running calls", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-voice-")), filePath = path.join(dir, "u.json");
  const h = voice({ filePath });
  await h.open("rtc_lost"); h.t += 60_000;
  await h.open("rtc_new");
  assert.deepEqual([h.hung, h.used()], [["rtc_lost"], 13]);
  const after = voice({ filePath, at: h.t + 3600_000 });
  after.meter.resume();
  assert.equal(after.timers[0].ms, 0);
  after.timers[0].fn(); await new Promise(r => setImmediate(r));
  assert.deepEqual(after.hung, ["rtc_new"]);
  assert.deepEqual(after.limits.openVoiceCalls(), []);
});
test("a voice minute costs what it's said to against the spending cap", () => {
  assert.equal(voiceMicrosPerMinute({}, "gpt-realtime-1.5"), 70000);
  assert.equal(voiceMicrosPerMinute({}, "gpt-realtime-2.1-mini"), 30000);
  assert.equal(voiceMicrosPerMinute({ RW_LIVE_VOICE_USD_PER_MINUTE: "0.05" }), 50000);
  assert.equal(voiceCost(90, 70000), 105000);
});

test("usage survives a restart and old periods are dropped from the file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-plan-"));
  const file = path.join(dir, "plan-usage.json");
  let now = new Date("2026-12-23T12:00:00Z");
  const a = createPlanLimits({ filePath: file, enforced: true, now: () => now });
  a.record({ subject: "a", kind: "coach" }); a.record({ subject: "a", kind: "coach" });
  const b = createPlanLimits({ filePath: file, enforced: true, now: () => now });
  assert.equal(b.usage({ subject: "a", tier: "free" }).coachMessages.used, 2);
  assert.equal(b.usage({ subject: "a", tier: "free" }).coachMessages.cap, 5);
  now = new Date("2027-01-05T12:00:00Z");
  b.record({ subject: "a", kind: "coach" });
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(saved.coach), [`a|${weekKey(now)}`]);
});

test("which requests count: Coach chat and watch Coach are messages, live coach is a voice session", () => {
  assert.equal(kindForRequest("/api/ai", { task: "coach" }), "coach");
  assert.equal(kindForRequest("/api/watch-coach", {}), "coach");
  assert.equal(kindForRequest("/api/live-coach", {}), "live");
  assert.equal(kindForRequest("/api/ai", { task: "json", images: ["x"] }), "photo");
  assert.equal(kindForRequest("/api/ai", { task: "json", images: [] }), null);
  assert.equal(kindForRequest("/api/guided-voice", {}), null);
});

test("server checks the plan before any AI spend and counts only answered requests", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const check = src.indexOf("PLAN_LIMITS.check(");
  assert.ok(check > 0 && check < src.indexOf("requestGate.acquire()", check), "plan check happens before the AI request is admitted");
  assert.match(src, /enforced: process\.env\.RW_PURCHASES_OPEN === "1"/);
  assert.match(src, /if \(planKind && budgetOutcome === "billed"\) PLAN_LIMITS\.record/);
});

test("plan copy matches the allowances: yearly prices, free Coach taste, Elite leads with live voice", () => {
  const [ess, pro, elite] = S.TIERS;
  assert.ok(ess.features.some(f => /5 messages a week/.test(f)));
  assert.equal(pro.annualPriceLabel, "$59.99/year");
  assert.equal(pro.annualProductId, "com.beyondrep.pro.annual");
  assert.equal(elite.annualPriceLabel, "$149.99/year");
  assert.equal(elite.annualProductId, "com.beyondrep.elite.annual");
  assert.match(elite.features[0], /live voice/i);
  assert.ok(elite.features.some(f => f.includes(`${POLICY.elite.liveVoiceMinutesPerMonth} minutes`)));
  assert.ok(pro.features.some(f => f.includes(`${POLICY.pro.coachMessagesPerMonth} AI Coach messages`)));
  assert.ok(!/unlimited AI|unlimited Coach/i.test(JSON.stringify(S.TIERS)), "nothing limited is called unlimited");
  assert.ok(!JSON.stringify(S.TIERS).match(/Priority AI capacity|cross-device Coach memory/), "no vague or duplicated Elite promises");
});
