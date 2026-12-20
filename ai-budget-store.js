"use strict";

const { createHash } = require("node:crypto");
const { reserve, settle } = require("./ai-budget-reservations");

const MICROS_PER_USD = 1_000_000;

function parseUsdMicros(raw, fallbackMicros) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallbackMicros;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallbackMicros;
  return Math.round(n * MICROS_PER_USD);
}

function createMemoryBudgetStore() {
  const periods = new Map();
  let queue = Promise.resolve();

  function getPeriod(period) {
    if (!periods.has(period)) {
      periods.set(period, { global: null, accounts: new Map(), reservations: new Map() });
    }
    return periods.get(period);
  }

  async function transact(period, fn) {
    const run = queue.then(async () => {
      const p = getPeriod(period);
      // Snapshot/rollback-safe copy inside the serialized transaction
      const tx = {
        getGlobal: async () => (p.global ? { ...p.global } : null),
        putGlobal: async val => { p.global = { ...val }; },
        getAccount: async actor => (p.accounts.has(actor) ? { ...p.accounts.get(actor) } : null),
        putAccount: async (actor, val) => { p.accounts.set(actor, { ...val }); },
        getReservation: async (actor, op) => (p.reservations.get(`${actor}:${op}`) ? { ...p.reservations.get(`${actor}:${op}`) } : null),
        putReservation: async (actor, op, val) => { p.reservations.set(`${actor}:${op}`, { ...val }); },
      };
      return fn(tx);
    });
    queue = run.catch(() => {});
    return run;
  }

  function snapshot(period) {
    const p = periods.get(period);
    const g = p?.global || { held: 0, settled: 0, paused: false };
    return {
      period,
      heldMicros: g.held,
      settledMicros: g.settled,
      totalMicros: g.held + g.settled,
      totalUsd: Number(((g.held + g.settled) / MICROS_PER_USD).toFixed(4)),
      paused: !!g.paused,
      accountCount: p ? p.accounts.size : 0,
    };
  }

  return { transact, snapshot };
}

function currentUtcPeriod(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

function deriveActorId(passHeader, ip) {
  const basis = passHeader ? `pass:${passHeader}` : `ip:${ip || "unknown"}`;
  return createHash("sha256").update(basis).digest("hex").slice(0, 32);
}

function createLiveBudgetGuard(env = process.env) {
  const store = createMemoryBudgetStore();
  // Default caps are high ($10,000 global / $500 per actor monthly) unless explicitly configured in Railway/test env.
  const globalCap = parseUsdMicros(env.RW_AI_GLOBAL_BUDGET_USD, 10_000 * MICROS_PER_USD);
  const accountCap = parseUsdMicros(env.RW_AI_ACCOUNT_BUDGET_USD, 500 * MICROS_PER_USD);
  const defaultEstimate = Math.max(1, parseUsdMicros(env.RW_AI_ESTIMATE_USD, 25_000)); // $0.025 default hold if unset

  async function begin({ actor, operation, estimate = defaultEstimate, now = new Date() }) {
    const period = currentUtcPeriod(now);
    const res = await reserve(store, {
      period,
      actor,
      operation,
      estimate,
      accountCap,
      globalCap,
    });
    return { ...res, period, estimate };
  }

  async function finish({ period, actor, operation, outcome, charge }) {
    return settle(store, { period, actor, operation, outcome, charge });
  }

  function status(now = new Date()) {
    const snap = store.snapshot(currentUtcPeriod(now));
    return {
      ...snap,
      globalCapUsd: Number((globalCap / MICROS_PER_USD).toFixed(2)),
      accountCapUsd: Number((accountCap / MICROS_PER_USD).toFixed(2)),
    };
  }

  return { begin, finish, status, deriveActorId, defaultEstimate };
}

module.exports = {
  createMemoryBudgetStore,
  createLiveBudgetGuard,
  parseUsdMicros,
  MICROS_PER_USD,
};
