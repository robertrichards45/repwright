"use strict";

const fs = require("node:fs");
const path = require("node:path");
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

function createFileBudgetStore(filePath) {
  const periods = new Map();
  let queue = Promise.resolve();

  function loadDisk() {
    if (!filePath || !path.isAbsolute(filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (raw && typeof raw === "object" && raw.periods && typeof raw.periods === "object") {
        periods.clear();
        for (const [k, v] of Object.entries(raw.periods)) {
          periods.set(k, {
            global: v.global || null,
            accounts: new Map(Object.entries(v.accounts || {})),
            reservations: new Map(Object.entries(v.reservations || {})),
          });
        }
      }
    } catch {}
  }

  function saveDisk() {
    if (!filePath || !path.isAbsolute(filePath)) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const serialized = { version: 1, periods: {} };
    for (const [k, p] of periods.entries()) {
      serialized.periods[k] = {
        global: p.global,
        accounts: Object.fromEntries(p.accounts.entries()),
        reservations: Object.fromEntries(p.reservations.entries()),
      };
    }
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(serialized), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  }

  loadDisk();

  function getPeriod(period) {
    if (!periods.has(period)) {
      periods.set(period, { global: null, accounts: new Map(), reservations: new Map() });
    }
    return periods.get(period);
  }

  async function transact(period, fn) {
    const run = queue.then(async () => {
      loadDisk();
      const p = getPeriod(period);
      const tx = {
        getGlobal: async () => (p.global ? { ...p.global } : null),
        putGlobal: async val => { p.global = { ...val }; },
        getAccount: async actor => (p.accounts.has(actor) ? { ...p.accounts.get(actor) } : null),
        putAccount: async (actor, val) => { p.accounts.set(actor, { ...val }); },
        getReservation: async (actor, op) => (p.reservations.get(`${actor}:${op}`) ? { ...p.reservations.get(`${actor}:${op}`) } : null),
        putReservation: async (actor, op, val) => { p.reservations.set(`${actor}:${op}`, { ...val }); },
      };
      const result = await fn(tx);
      saveDisk();
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  function snapshot(period) {
    loadDisk();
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

// Whose monthly AI allowance a request spends. Every installed iPhone app sends the same build key, so keying on the
// credential alone made all TestFlight testers share one per-actor cap. Most specific identity first: a signed-in
// Coach account, then a trusted-device session, then the owner passcode or a personal test credential, and only for the
// shared build key, the network address. The global cap still bounds total spend whatever the actor.
function budgetActorId({ accountId = "", testerId = "", deviceSession = "", passHeader = "", sharedKey = false, ip = "" } = {}) {
  const basis = accountId ? `acct:${accountId}`
    : testerId ? `tester:${testerId}`
    : deviceSession ? `device:${deviceSession}`
    : passHeader && !sharedKey ? `pass:${passHeader}`
    : `ip:${ip || "unknown"}${sharedKey ? ":app" : ""}`;
  return createHash("sha256").update(basis).digest("hex").slice(0, 32);
}

function createLiveBudgetGuard(env = process.env, { filePath = "" } = {}) {
  const store = filePath && path.isAbsolute(filePath) ? createFileBudgetStore(filePath) : createMemoryBudgetStore();
  const isProd = env.NODE_ENV === "production" || !!env.RAILWAY_ENVIRONMENT;
  // Tighter fail-closed production defaults ($100 global / $15 per actor monthly) unless explicitly configured.
  // Optional owner-approved per-tier overrides (remain at accountCap until configured by owner).
  const globalCap = parseUsdMicros(env.RW_AI_GLOBAL_BUDGET_USD, (isProd ? 100 : 10_000) * MICROS_PER_USD);
  const accountCap = parseUsdMicros(env.RW_AI_ACCOUNT_BUDGET_USD, (isProd ? 15 : 500) * MICROS_PER_USD);
  const tierCaps = {
    free: parseUsdMicros(env.RW_AI_CAP_FREE_USD, accountCap),
    pro_monthly: parseUsdMicros(env.RW_AI_CAP_PRO_MONTHLY_USD, accountCap),
    pro_annual: parseUsdMicros(env.RW_AI_CAP_PRO_ANNUAL_USD, accountCap),
    pro: parseUsdMicros(env.RW_AI_CAP_PRO_MONTHLY_USD, accountCap),
    elite_monthly: parseUsdMicros(env.RW_AI_CAP_ELITE_MONTHLY_USD, accountCap),
    elite_annual: parseUsdMicros(env.RW_AI_CAP_ELITE_ANNUAL_USD, accountCap),
    elite: parseUsdMicros(env.RW_AI_CAP_ELITE_MONTHLY_USD, accountCap),
  };
  const defaultEstimate = Math.max(1, parseUsdMicros(env.RW_AI_ESTIMATE_USD, 25_000)); // $0.025 default hold if unset

  function capForTier(tierKey) {
    return Object.prototype.hasOwnProperty.call(tierCaps, tierKey) ? tierCaps[tierKey] : accountCap;
  }

  async function begin({ actor, operation, estimate = defaultEstimate, tierKey = null, now = new Date() }) {
    const period = currentUtcPeriod(now);
    const effectiveAccountCap = tierKey ? capForTier(tierKey) : accountCap;
    const res = await reserve(store, {
      period,
      actor,
      operation,
      estimate,
      accountCap: effectiveAccountCap,
      globalCap,
    });
    return { ...res, period, estimate, accountCapMicros: effectiveAccountCap };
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

  return { begin, finish, status, deriveActorId, budgetActorId, defaultEstimate };
}

module.exports = {
  createMemoryBudgetStore,
  createFileBudgetStore,
  createLiveBudgetGuard,
  parseUsdMicros,
  MICROS_PER_USD,
  budgetActorId,
  deriveActorId,
};
