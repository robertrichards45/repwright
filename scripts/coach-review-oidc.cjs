"use strict";
// Repeatable multi-turn Coach judgment runner using GitHub Actions OIDC (no stored secrets).
// Runs strictly against production from refs/heads/main inside .github/workflows/real-ai-coach.yml.
const fs = require("node:fs");
const path = require("node:path");
const { groups, cases, instructions, replay } = require("./coach-review.cjs");

const DEFAULT_URL = "https://repwright-production.up.railway.app";
const PROD_HOSTNAME = "repwright-production.up.railway.app";
const HARD_MAX_CALLS = 45;
const HARD_BUDGET_USD = 3.5;
const MIN_PACE_MS = 3400; // <= 17.6 req/min, safely under server PER_MINUTE = 20

function parseGroups(spec, totalGroups = groups.length) {
  const raw = String(spec == null ? "" : spec).trim();
  if (!raw) throw new Error("Provide at least one group index.");
  const seen = new Set();
  const out = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!/^\d+$/.test(trimmed)) throw new Error(`Invalid group index: "${trimmed}"`);
    const idx = Number(trimmed);
    if (!Number.isInteger(idx) || idx < 0 || idx >= totalGroups) {
      throw new Error(`Group index out of range: ${idx} (0..${totalGroups - 1})`);
    }
    if (!seen.has(idx)) {
      seen.add(idx);
      out.push(idx);
    }
  }
  return out;
}

function estimateUsd(bytesIn, bytesOut, multiplier = 5) {
  const mult = Number(multiplier) || 1;
  // Matches test/real_ai_coach_conversation.py conservative formula (2x margin, ~4 chars/token).
  const inCost = (Math.max(0, bytesIn) / 4000) * 0.0004;
  const outCost = (Math.max(0, bytesOut) / 4000) * 0.0016;
  return Number(((inCost + outCost) * 2 * mult).toFixed(6));
}

function createOidcTokenGetter({ url, reqToken, fetchImpl = fetch, now = () => Date.now() }) {
  let cached = "";
  let cachedAt = 0;
  return async function getToken() {
    if (!url || !reqToken) throw new Error("GitHub OIDC environment is unavailable.");
    if (cached && now() - cachedAt < 180000) return cached;
    const sep = url.includes("?") ? "&" : "?";
    const res = await fetchImpl(`${url}${sep}audience=beyondrep-real-ai`, {
      headers: { Authorization: `Bearer ${reqToken}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`OIDC token request failed (HTTP ${res.status}).`);
    const data = await res.json();
    if (typeof data?.value !== "string" || !data.value.startsWith("eyJ")) {
      throw new Error("Invalid OIDC token returned.");
    }
    cached = data.value;
    cachedAt = now();
    return cached;
  };
}

async function runCoachReview({
  baseUrl = DEFAULT_URL,
  groupIndices,
  maxCalls = HARD_MAX_CALLS,
  budgetUsd = HARD_BUDGET_USD,
  priceMultiplier = 5,
  minPaceMs = MIN_PACE_MS,
  getToken,
  fetchImpl = fetch,
  now = () => Date.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  baseline = false,
  allowCustomOrigin = false,
  retry429Ms = 65000,
} = {}) {
  const parsed = new URL(baseUrl);
  if (!allowCustomOrigin && (parsed.protocol !== "https:" || parsed.hostname !== PROD_HOSTNAME)) {
    throw new Error(`Refusing non-production origin: ${parsed.origin}`);
  }
  const indices = Array.isArray(groupIndices) ? groupIndices : parseGroups(groupIndices);
  if (!indices.length) throw new Error("No review groups selected.");
  if (typeof getToken !== "function") throw new Error("Missing OIDC token getter.");

  const healthRes = await fetchImpl(`${parsed.origin}/api/health`, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!healthRes.ok) throw new Error(`Health check failed (HTTP ${healthRes.status}).`);
  const health = await healthRes.json();
  if (health?.ok !== true || health?.ai !== true || health?.model !== "gpt-6-luna") {
    throw new Error("Approved live AI route is unavailable or model changed.");
  }

  const cap = Math.max(1, Math.min(HARD_MAX_CALLS, Number(maxCalls) || HARD_MAX_CALLS));
  const budget = Math.min(HARD_BUDGET_USD, Number(budgetUsd) || HARD_BUDGET_USD);
  const pace = Math.max(0, Number(minPaceMs));
  const system = instructions(baseline);

  let totalCalls = 0;
  let bytesIn = 0;
  let bytesOut = 0;
  let lastSendAt = 0;
  let stopReason = null;
  const errors = [];
  const conversations = [];

  for (const groupIndex of indices) {
    if (stopReason) break;
    const batch = groups[groupIndex].map(id => cases.find(c => c.id === id));
    const convById = new Map();
    for (const c of batch) {
      const entry = { group: groupIndex, id: c.id, rows: c.rows, profile: c.profile, turns: c.turns, replies: [] };
      convById.set(c.id, entry);
      conversations.push(entry);
    }

    let pendingTurn = null;
    const pacedSend = async body => {
      const spent = estimateUsd(bytesIn, bytesOut, priceMultiplier);
      if (totalCalls >= cap) {
        stopReason = `call_cap_${cap}`;
        throw new Error(`Stopped at call cap (${cap}).`);
      }
      if (spent >= budget) {
        stopReason = `budget_cap_${budget}`;
        throw new Error(`Stopped at budget cap ($${budget.toFixed(2)}).`);
      }
      if (lastSendAt > 0 && pace > 0) {
        const wait = pace - (now() - lastSendAt);
        if (wait > 0) await sleep(wait);
      }
      const inBytes = Buffer.byteLength(body, "utf8");
      const attempt = async () => {
        lastSendAt = now();
        const started = now();
        const token = await getToken();
        const res = await fetchImpl(`${parsed.origin}/api/ai`, {
          method: "POST",
          body,
          redirect: "error",
          headers: {
            "Content-Type": "application/json",
            "x-rw-provider": "openai",
            "x-rw-pass": token,
          },
          signal: AbortSignal.timeout(35000),
        });
        return { res, ms: Math.max(0, now() - started) };
      };

      totalCalls++;
      bytesIn += inBytes;
      let { res, ms } = await attempt();
      if (res.status === 429 && retry429Ms >= 0 && totalCalls < cap) {
        if (retry429Ms > 0) await sleep(retry429Ms);
        totalCalls++;
        bytesIn += inBytes;
        ({ res, ms } = await attempt());
      }
      const rawText = await res.text();
      bytesOut += Buffer.byteLength(rawText, "utf8");
      pendingTurn = { ms, status: res.status, rawText };
      return {
        ok: res.ok,
        status: res.status,
        json: async () => JSON.parse(rawText || "{}"),
        text: async () => rawText,
      };
    };

    const log = entry => {
      const [id, callNum, assistant] = entry;
      const conv = convById.get(id);
      if (!conv) return;
      const turnIdx = conv.replies.length;
      conv.replies.push({
        turn: turnIdx + 1,
        call: callNum,
        user: conv.turns[turnIdx] || "",
        assistant: String(assistant || ""),
        ms: pendingTurn ? pendingTurn.ms : 0,
        status: pendingTurn ? pendingTurn.status : 0,
      });
      if (pendingTurn && pendingTurn.status >= 400) {
        errors.push({ group: groupIndex, id, turn: turnIdx + 1, status: pendingTurn.status, message: String(assistant || "") });
      }
      pendingTurn = null;
    };

    try {
      await replay(batch, system, pacedSend, log);
    } catch (err) {
      const msg = String(err?.message || err);
      if (!stopReason && !errors.length) {
        errors.push({ group: groupIndex, id: null, turn: null, status: 0, message: msg });
      }
      if (stopReason || msg === "stop") break;
    }
  }

  return {
    commit: health.commit || null,
    model: health.model,
    ranAt: new Date(now()).toISOString(),
    groups: indices,
    maxCalls: cap,
    budgetUsd: budget,
    priceMultiplier: Number(priceMultiplier) || 1,
    totalCalls,
    bytesIn,
    bytesOut,
    estimatedUsd: estimateUsd(bytesIn, bytesOut, priceMultiplier),
    stopReason,
    conversations,
    errors,
  };
}

async function main() {
  if (process.env.GITHUB_REF !== "refs/heads/main") {
    throw new Error("coach-review-oidc.cjs runs only from refs/heads/main.");
  }
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL || "";
  const reqToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN || "";
  if (!url || !reqToken) throw new Error("GitHub OIDC credentials are unavailable.");

  const groupIndices = parseGroups(process.env.REVIEW_GROUPS || "0,1,2,3,4,6");
  const maxCalls = Number(process.env.REVIEW_MAX_CALLS || HARD_MAX_CALLS);
  const priceMultiplier = Number(process.env.REVIEW_PRICE_MULTIPLIER || 5);
  const reportPath = process.env.REVIEW_REPORT || "report/coach-review-report.json";
  const baseUrl = process.env.REPWRIGHT_LIVE_URL || DEFAULT_URL;

  const getToken = createOidcTokenGetter({ url, reqToken });
  const report = await runCoachReview({
    baseUrl,
    groupIndices,
    maxCalls,
    budgetUsd: HARD_BUDGET_USD,
    priceMultiplier,
    minPaceMs: MIN_PACE_MS,
    getToken,
  });

  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      commit: report.commit,
      model: report.model,
      groups: report.groups,
      conversations: report.conversations.length,
      totalCalls: report.totalCalls,
      bytesIn: report.bytesIn,
      bytesOut: report.bytesOut,
      estimatedUsd: report.estimatedUsd,
      stopReason: report.stopReason,
      errorCount: report.errors.length,
      reportPath,
    }),
  );
  if (report.errors.length > 0 || report.totalCalls === 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(err => {
    console.error(String(err?.message || err));
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_URL,
  HARD_MAX_CALLS,
  HARD_BUDGET_USD,
  MIN_PACE_MS,
  parseGroups,
  estimateUsd,
  createOidcTokenGetter,
  runCoachReview,
};
