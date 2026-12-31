"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  HARD_MAX_CALLS,
  HARD_BUDGET_USD,
  parseGroups,
  estimateUsd,
  runCoachReview,
} = require("../scripts/coach-review-oidc.cjs");

function mockHealth(extra = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ ok: true, ai: true, model: "gpt-6-luna", commit: "abc1234", ...extra }),
    text: async () => JSON.stringify({ ok: true, ai: true, model: "gpt-6-luna", commit: "abc1234", ...extra }),
  };
}

test("parseGroups parses, deduplicates, and rejects invalid indices", () => {
  assert.deepEqual(parseGroups("0, 2, 0, 7", 8), [0, 2, 7]);
  assert.throws(() => parseGroups("", 8), /at least one/i);
  assert.throws(() => parseGroups("0,8", 8), /out of range/i);
  assert.throws(() => parseGroups("0,abc", 8), /Invalid group index/i);
});

test("runCoachReview refuses non-production origins by default", async () => {
  await assert.rejects(
    () =>
      runCoachReview({
        baseUrl: "https://example.com",
        groupIndices: [4],
        getToken: async () => "eyJfake",
        fetchImpl: async () => mockHealth(),
      }),
    /non-production origin/i,
  );
});

test("runCoachReview paces calls, sends OIDC token without leaking it, and records multi-turn replies", async () => {
  const token = "eyJ.secret.oidc-token-value";
  const sleeps = [];
  const seenHeaders = [];
  let clock = 1000;
  let aiCall = 0;

  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith("/api/health")) return mockHealth();
    aiCall++;
    seenHeaders.push(init.headers);
    const body = JSON.parse(init.body);
    const userLast = body.messages[body.messages.length - 1].content;
    const text = JSON.stringify({ text: `Reply ${aiCall} to: ${userLast.slice(0, 24)}` });
    clock += 200;
    return {
      ok: true,
      status: 200,
      text: async () => text,
      json: async () => JSON.parse(text),
    };
  };

  const report = await runCoachReview({
    groupIndices: [4], // help (2 turns) + checkin (2 turns) = 4 calls
    minPaceMs: 3400,
    priceMultiplier: 5,
    getToken: async () => token,
    fetchImpl,
    now: () => clock,
    sleep: async ms => {
      sleeps.push(ms);
      clock += ms;
    },
  });

  assert.equal(report.commit, "abc1234");
  assert.equal(report.model, "gpt-6-luna");
  assert.equal(report.totalCalls, 4);
  assert.equal(report.errors.length, 0);
  assert.equal(report.conversations.length, 2);
  assert.equal(report.conversations[0].replies.length, 2);
  assert.equal(report.conversations[1].replies.length, 2);
  assert.equal(sleeps.length, 3);
  assert.ok(sleeps.every(ms => ms === 3200), `expected pacing wait 3200ms, got ${JSON.stringify(sleeps)}`);
  assert.ok(seenHeaders.every(h => h["x-rw-pass"] === token && h["x-rw-provider"] === "openai"));
  assert.ok(report.bytesIn > 0 && report.bytesOut > 0);
  assert.equal(report.estimatedUsd, estimateUsd(report.bytesIn, report.bytesOut, 5));
  assert.equal(JSON.stringify(report).includes(token), false, "OIDC token must never appear in report");
});

test("runCoachReview enforces hard call cap and hard budget cap", async () => {
  let calls = 0;
  const fetchImpl = async url => {
    if (url.endsWith("/api/health")) return mockHealth();
    calls++;
    const payload = JSON.stringify({ text: "x".repeat(120) });
    return { ok: true, status: 200, text: async () => payload, json: async () => JSON.parse(payload) };
  };

  const capped = await runCoachReview({
    groupIndices: [0, 1, 2, 3, 4, 5, 6, 7],
    maxCalls: 999,
    minPaceMs: 0,
    getToken: async () => "eyJtok",
    fetchImpl,
  });
  assert.ok(capped.totalCalls <= HARD_MAX_CALLS);
  assert.equal(calls, capped.totalCalls);

  const budgetReport = await runCoachReview({
    groupIndices: [0, 1],
    maxCalls: 45,
    budgetUsd: 0.0001,
    priceMultiplier: 5,
    minPaceMs: 0,
    getToken: async () => "eyJtok",
    fetchImpl,
  });
  assert.equal(budgetReport.totalCalls, 1, "should stop immediately once estimated spend hits budget cap");
  assert.match(String(budgetReport.stopReason), /^budget_cap_/);
  assert.ok(HARD_BUDGET_USD <= 3.5);
});

test("real-ai-coach.yml gates coach-review behind workflow_dispatch and runs coach-review-oidc.cjs", () => {
  const wf = fs.readFileSync(path.join(__dirname, "../.github/workflows/real-ai-coach.yml"), "utf8");
  assert.match(wf, /\breview_groups:/);
  assert.match(wf, /inputs\.suite == 'coach-review'/);
  assert.match(wf, /node scripts\/coach-review-oidc\.cjs/);
  assert.match(wf, /REVIEW_GROUPS:\s*\$\{\{\s*inputs\.review_groups\s*\}\}/);
});
