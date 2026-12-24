"use strict";
// Plan allowances: Essential gets a taste of the Coach (5 messages a week), Pro is unlimited, live voice is Elite with a
// monthly fair-use number. Nothing is limited while the beta is free (not enforced).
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

test("Pro is unlimited for Coach messages but has no live voice", () => {
  const limits = createPlanLimits({ enforced: true, now: at("2026-12-23T12:00:00Z") });
  for (let i = 0; i < 40; i++) limits.record({ subject: "p", kind: "coach" });
  assert.equal(limits.check({ subject: "p", tier: "pro", kind: "coach" }).ok, true);
  const live = limits.check({ subject: "p", tier: "pro", kind: "live" });
  assert.equal(live.ok, false);
  assert.equal(live.code, "plan_live_voice");
  assert.match(live.error, /part of Elite/);
  assert.equal(limits.check({ subject: "f", tier: "free", kind: "live" }).ok, false);
});

test("Elite: live voice sessions up to the monthly number, reset on the 1st", () => {
  let now = new Date("2026-12-23T12:00:00Z");
  const limits = createPlanLimits({ enforced: true, now: () => now });
  const cap = POLICY.elite.liveVoiceSessionsPerMonth;
  for (let i = 0; i < cap; i++) { assert.equal(limits.check({ subject: "e", tier: "elite", kind: "live" }).ok, true); limits.record({ subject: "e", kind: "live" }); }
  const used = limits.check({ subject: "e", tier: "elite", kind: "live" });
  assert.equal(used.ok, false);
  assert.equal(used.code, "plan_live_voice_used");
  assert.match(used.error, new RegExp(`this month's ${cap} live voice sessions`));
  assert.equal(limits.check({ subject: "e", tier: "elite", kind: "coach" }).ok, true, "Coach chat still works");
  now = new Date("2027-01-01T00:10:00Z");
  assert.equal(limits.check({ subject: "e", tier: "elite", kind: "live" }).ok, true);
});

test("usage survives a restart and old periods are dropped from the file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-plan-"));
  const file = path.join(dir, "plan-usage.json");
  let now = new Date("2026-12-23T12:00:00Z");
  const a = createPlanLimits({ filePath: file, enforced: true, now: () => now });
  a.record({ subject: "a", kind: "coach" }); a.record({ subject: "a", kind: "coach" });
  const b = createPlanLimits({ filePath: file, enforced: true, now: () => now });
  assert.equal(b.usage({ subject: "a", tier: "free" }).coachMessages.used, 2);
  assert.equal(b.usage({ subject: "a", tier: "free" }).coachMessages.perWeek, 5);
  now = new Date("2027-01-05T12:00:00Z");
  b.record({ subject: "a", kind: "coach" });
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(saved.coach), [`a|${weekKey(now)}`]);
});

test("which requests count: Coach chat and watch Coach are messages, live coach is a voice session", () => {
  assert.equal(kindForRequest("/api/ai", { task: "coach" }), "coach");
  assert.equal(kindForRequest("/api/watch-coach", {}), "coach");
  assert.equal(kindForRequest("/api/live-coach", {}), "live");
  assert.equal(kindForRequest("/api/ai", { task: "mealPhoto" }), null);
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
  assert.equal(elite.annualPriceLabel, "$119.99/year");
  assert.equal(elite.annualProductId, "com.beyondrep.elite.annual");
  assert.match(elite.features[0], /live voice/i);
  assert.ok(elite.features.some(f => f.includes(String(POLICY.elite.liveVoiceSessionsPerMonth))));
  assert.ok(!JSON.stringify(S.TIERS).match(/Priority AI capacity|cross-device Coach memory/), "no vague or duplicated Elite promises");
});
