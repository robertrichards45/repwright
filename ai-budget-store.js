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
  let periods = new Map();
  let queue = Promise.resolve();
  let seenLedger = false, readFailed = false, writeFailed = false;

  const record = v => !!v && typeof v === "object" && !Array.isArray(v);
  const micros = v => Number.isSafeInteger(v) && v >= 0;
  const id = v => typeof v === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(v);
  const totals = v => record(v) && micros(v.held) && micros(v.settled) && typeof v.paused === "boolean";
  const add = (a,b) => { const n = a+b; if (!micros(n)) throw new Error("Invalid budget totals."); return n; };
  const unavailable = () => new Error("AI budget ledger unavailable.");
  function decode(raw) {
    if (!record(raw) || raw.version !== 1 || !record(raw.periods)) throw unavailable();
    const next = new Map();
    for (const [period, v] of Object.entries(raw.periods)) {
      if (!/^(?:20|21)\d\d-(?:0[1-9]|1[012])$/.test(period) || !record(v) ||
          !record(v.accounts) || !record(v.reservations) || (v.global !== null && !totals(v.global))) throw unavailable();
      const accounts = new Map(Object.entries(v.accounts)), reservations = new Map(Object.entries(v.reservations));
      if (v.global === null && (accounts.size || reservations.size)) throw unavailable();
      let held = 0, settled = 0;
      const observed = new Map();
      for (const [actor, account] of accounts) {
        if (!id(actor) || !totals(account)) throw unavailable();
        held = add(held,account.held); settled = add(settled,account.settled);
        observed.set(actor,{held:0,settled:0});
      }
      add(held,settled);
      if (held !== (v.global?.held ?? 0) || settled !== (v.global?.settled ?? 0)) throw unavailable();
      for (const [key, r] of reservations) {
        const [actor, operation, extra] = key.split(":");
        if (extra !== undefined || !id(actor) || !operation || !id(operation) || !observed.has(actor) ||
            !record(r) || !micros(r.estimate) || r.estimate === 0) throw unavailable();
        const observedAccount = observed.get(actor);
        if (r.state === "reserved") observedAccount.held = add(observedAccount.held,r.estimate);
        else if (r.state === "settled" && micros(r.charge) &&
                 (r.outcome === "billed" || (r.outcome === "confirmed_no_charge" && r.charge === 0))) {
          observedAccount.settled = add(observedAccount.settled,r.charge);
        } else throw unavailable();
      }
      for (const [actor, account] of accounts) {
        const r = observed.get(actor);
        if (r.held !== account.held || r.settled !== account.settled) throw unavailable();
      }
      next.set(period,{global:v.global,accounts,reservations});
    }
    return next;
  }

  function loadDisk() {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      seenLedger = true;
      periods = decode(JSON.parse(raw));
      readFailed = false;
      return true;
    } catch (error) {
      // A new installation may have no ledger yet. Once one has been observed,
      // missing, unreadable, malformed or inconsistent data is not a fresh budget.
      if (error?.code === "ENOENT" && !seenLedger) { readFailed = false; return true; }
      seenLedger = true;
      readFailed = true;
      return false;
    }
  }

  function saveDisk(next) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const serialized = { version: 1, periods: {} };
      for (const [k, p] of next.entries()) {
        serialized.periods[k] = {
          global: p.global,
          accounts: Object.fromEntries(p.accounts.entries()),
          reservations: Object.fromEntries(p.reservations.entries()),
        };
      }
      const tmp = `${filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(serialized), { mode: 0o600 });
      fs.renameSync(tmp, filePath);
      seenLedger = true;
      writeFailed = false;
    } catch {
      writeFailed = true;
      throw unavailable();
    }
  }

  loadDisk();

  async function transact(period, fn) {
    const run = queue.then(async () => {
      if (!loadDisk()) throw unavailable();
      const next = new Map(periods), prior = next.get(period);
      // Keep the transaction private until the ledger replacement succeeds.
      // A rejected write cannot leave an in-memory hold or erase the old ledger.
      const p = { global: prior?.global ?? null, accounts: new Map(prior?.accounts), reservations: new Map(prior?.reservations) };
      next.set(period,p);
      const tx = {
        getGlobal: async () => (p.global ? { ...p.global } : null),
        putGlobal: async val => { p.global = { ...val }; },
        getAccount: async actor => (p.accounts.has(actor) ? { ...p.accounts.get(actor) } : null),
        putAccount: async (actor, val) => { p.accounts.set(actor, { ...val }); },
        getReservation: async (actor, op) => (p.reservations.get(`${actor}:${op}`) ? { ...p.reservations.get(`${actor}:${op}`) } : null),
        putReservation: async (actor, op, val) => { p.reservations.set(`${actor}:${op}`, { ...val }); },
      };
      const result = await fn(tx);
      saveDisk(next);
      periods = next;
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  function snapshot(period) {
    loadDisk();
    const p = periods.get(period);
    const g = p?.global || { held: 0, settled: 0, paused: false };
    const storageAvailable = !readFailed && !writeFailed;
    return {
      period,
      heldMicros: g.held,
      settledMicros: g.settled,
      totalMicros: g.held + g.settled,
      totalUsd: Number(((g.held + g.settled) / MICROS_PER_USD).toFixed(4)),
      paused: !storageAvailable || !!g.paused,
      storageAvailable,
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
  const globalCap = parseUsdMicros(env.RW_AI_GLOBAL_BUDGET_USD, (isProd ? 100 : 10_000) * MICROS_PER_USD);
  const accountCap = parseUsdMicros(env.RW_AI_ACCOUNT_BUDGET_USD, (isProd ? 15 : 500) * MICROS_PER_USD);
  const defaultEstimate = Math.max(1, parseUsdMicros(env.RW_AI_ESTIMATE_USD, 25_000)); // $0.025 default hold if unset

  // minAccountCap: a paid plan's allowance must fit under the cap, or people would hit it before what they paid for.
  async function begin({ actor, operation, estimate = defaultEstimate, minAccountCap = 0, now = new Date() }) {
    const period = currentUtcPeriod(now);
    const res = await reserve(store, {
      period,
      actor,
      operation,
      estimate,
      accountCap: Math.max(accountCap, minAccountCap),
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
