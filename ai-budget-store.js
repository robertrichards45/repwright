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
  const lockPath = filePath && path.isAbsolute(filePath) ? `${filePath}.lock` : "";

  function acquireDiskLock() {
    if (!lockPath) return null;
    fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + 600;
    while (true) {
      try {
        const fd = fs.openSync(lockPath, "wx", 0o600);
        fs.writeFileSync(fd, `${process.pid}:${Date.now()}`);
        return fd;
      } catch (err) {
        if (err && err.code !== "EEXIST") throw Object.assign(new Error("budget_lock_unavailable"), { code: "BUDGET_LOCK_UNAVAILABLE" });
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > 15000) fs.unlinkSync(lockPath);
        } catch {}
        if (Date.now() >= deadline) throw Object.assign(new Error("budget_lock_unavailable"), { code: "BUDGET_LOCK_UNAVAILABLE" });
        const pauseUntil = Date.now() + 15;
        while (Date.now() < pauseUntil) {}
      }
    }
  }

  function releaseDiskLock(fd) {
    if (fd == null) return;
    try { fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(lockPath); } catch {}
  }

  function loadDisk({ failClosed = true } = {}) {
    if (!filePath || !path.isAbsolute(filePath)) return;
    let rawText;
    try {
      rawText = fs.readFileSync(filePath, "utf8");
    } catch (err) {
      if (err && err.code === "ENOENT") return;
      if (failClosed) throw Object.assign(new Error("budget_ledger_unreadable"), { code: "BUDGET_LEDGER_UNREADABLE" });
      return;
    }
    let raw;
    try {
      raw = JSON.parse(rawText);
    } catch {
      if (failClosed) throw Object.assign(new Error("budget_ledger_corrupt"), { code: "BUDGET_LEDGER_CORRUPT" });
      return;
    }
    if (raw && typeof raw === "object" && raw.periods && typeof raw.periods === "object") {
      periods.clear();
      for (const [k, v] of Object.entries(raw.periods)) {
        periods.set(k, {
          global: v.global || null,
          accounts: new Map(Object.entries(v.accounts || {})),
          reservations: new Map(Object.entries(v.reservations || {})),
        });
      }
    } else if (failClosed) {
      throw Object.assign(new Error("budget_ledger_invalid"), { code: "BUDGET_LEDGER_INVALID" });
    }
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
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(serialized), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  }

  loadDisk({ failClosed: false });

  function getPeriod(period) {
    if (!periods.has(period)) {
      periods.set(period, { global: null, accounts: new Map(), reservations: new Map() });
    }
    return periods.get(period);
  }

  async function transact(period, fn) {
    const run = queue.then(async () => {
      const fd = acquireDiskLock();
      try {
        loadDisk({ failClosed: true });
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
      } finally {
        releaseDiskLock(fd);
      }
    });
    queue = run.catch(() => {});
    return run;
  }

  function snapshot(period) {
    try { loadDisk({ failClosed: true }); } catch {
      return { period, heldMicros: 0, settledMicros: 0, totalMicros: 0, totalUsd: 0, paused: true, unreadable: true, accountCount: 0 };
    }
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
  const globalCap = parseUsdMicros(env.RW_AI_GLOBAL_BUDGET_USD, (isProd ? 100 : 10_000) * MICROS_PER_USD);
  const accountCap = parseUsdMicros(env.RW_AI_ACCOUNT_BUDGET_USD, (isProd ? 15 : 500) * MICROS_PER_USD);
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
