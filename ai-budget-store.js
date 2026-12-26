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
    let g = null, accountCount = 0;
    if (filePath && path.isAbsolute(filePath)) {
      try {
        const rawText = fs.readFileSync(filePath, "utf8");
        const raw = JSON.parse(rawText);
        if (!raw || typeof raw !== "object" || !raw.periods || typeof raw.periods !== "object") {
          return { period, heldMicros: 0, settledMicros: 0, totalMicros: 0, totalUsd: 0, paused: true, unreadable: true, accountCount: 0 };
        }
        const diskP = raw.periods[period];
        g = diskP?.global || { held: 0, settled: 0, paused: false };
        accountCount = diskP?.accounts ? Object.keys(diskP.accounts).length : 0;
      } catch (err) {
        if (!err || err.code !== "ENOENT") {
          return { period, heldMicros: 0, settledMicros: 0, totalMicros: 0, totalUsd: 0, paused: true, unreadable: true, accountCount: 0 };
        }
      }
    }
    if (!g) {
      const p = periods.get(period);
      g = p?.global || { held: 0, settled: 0, paused: false };
      accountCount = p ? p.accounts.size : 0;
    }
    return {
      period,
      heldMicros: g.held,
      settledMicros: g.settled,
      totalMicros: g.held + g.settled,
      totalUsd: Number(((g.held + g.settled) / MICROS_PER_USD).toFixed(4)),
      paused: !!g.paused,
      accountCount,
    };
  }

  return { transact, snapshot };
}

const SQLITE_PATH_QUEUES = new Map();

function createSqliteBudgetStore(dbPath) {
  const { DatabaseSync } = require("node:sqlite");
  const canonPath = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(canonPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(canonPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 100;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS budget_global (
      period TEXT PRIMARY KEY,
      held INTEGER NOT NULL DEFAULT 0,
      settled INTEGER NOT NULL DEFAULT 0,
      paused INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS budget_accounts (
      period TEXT NOT NULL,
      actor TEXT NOT NULL,
      held INTEGER NOT NULL DEFAULT 0,
      settled INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (period, actor)
    );
    CREATE TABLE IF NOT EXISTS budget_reservations (
      period TEXT NOT NULL,
      actor TEXT NOT NULL,
      op TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (period, actor, op)
    );
  `);

  const stmtGetGlobal = db.prepare("SELECT held, settled, paused FROM budget_global WHERE period = ?");
  const stmtPutGlobal = db.prepare("INSERT INTO budget_global (period, held, settled, paused) VALUES (?, ?, ?, ?) ON CONFLICT(period) DO UPDATE SET held=excluded.held, settled=excluded.settled, paused=excluded.paused");
  const stmtGetAcct = db.prepare("SELECT held, settled FROM budget_accounts WHERE period = ? AND actor = ?");
  const stmtPutAcct = db.prepare("INSERT INTO budget_accounts (period, actor, held, settled) VALUES (?, ?, ?, ?) ON CONFLICT(period, actor) DO UPDATE SET held=excluded.held, settled=excluded.settled");
  const stmtGetRes = db.prepare("SELECT payload FROM budget_reservations WHERE period = ? AND actor = ? AND op = ?");
  const stmtPutRes = db.prepare("INSERT INTO budget_reservations (period, actor, op, payload) VALUES (?, ?, ?, ?) ON CONFLICT(period, actor, op) DO UPDATE SET payload=excluded.payload");
  const stmtAcctCount = db.prepare("SELECT COUNT(*) AS n FROM budget_accounts WHERE period = ?");

  async function beginImmediateAsync() {
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        db.exec("BEGIN IMMEDIATE");
        return;
      } catch (err) {
        if (err && err.errcode === 5 && attempt < 39) {
          await new Promise(r => setTimeout(r, 15 + Math.floor(Math.random() * 20)));
          continue;
        }
        throw err;
      }
    }
  }

  async function transact(period, fn) {
    const prev = SQLITE_PATH_QUEUES.get(canonPath) || Promise.resolve();
    const run = prev.then(async () => {
      await beginImmediateAsync();
      try {
        const tx = {
          getGlobal: async () => {
            const row = stmtGetGlobal.get(period);
            return row ? { held: Number(row.held) || 0, settled: Number(row.settled) || 0, paused: Boolean(row.paused) } : null;
          },
          putGlobal: async val => {
            stmtPutGlobal.run(period, Number(val?.held) || 0, Number(val?.settled) || 0, val?.paused ? 1 : 0);
          },
          getAccount: async actor => {
            const row = stmtGetAcct.get(period, String(actor));
            return row ? { held: Number(row.held) || 0, settled: Number(row.settled) || 0 } : null;
          },
          putAccount: async (actor, val) => {
            stmtPutAcct.run(period, String(actor), Number(val?.held) || 0, Number(val?.settled) || 0);
          },
          getReservation: async (actor, op) => {
            const row = stmtGetRes.get(period, String(actor), String(op));
            return row ? JSON.parse(row.payload) : null;
          },
          putReservation: async (actor, op, val) => {
            stmtPutRes.run(period, String(actor), String(op), JSON.stringify(val));
          },
        };
        const result = await fn(tx);
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try { db.exec("ROLLBACK"); } catch {}
        throw err;
      }
    });
    SQLITE_PATH_QUEUES.set(canonPath, run.catch(() => {}));
    return run;
  }

  function snapshot(period) {
    const row = stmtGetGlobal.get(period);
    const held = row ? Number(row.held) || 0 : 0;
    const settled = row ? Number(row.settled) || 0 : 0;
    const paused = row ? Boolean(row.paused) : false;
    const cnt = stmtAcctCount.get(period);
    return {
      period,
      backend: "sqlite",
      heldMicros: held,
      settledMicros: settled,
      totalMicros: held + settled,
      totalUsd: Number(((held + settled) / MICROS_PER_USD).toFixed(4)),
      paused,
      accountCount: cnt ? Number(cnt.n) || 0 : 0,
    };
  }

  function close() { try { db.close(); } catch {} }
  return { transact, snapshot, close };
}

function currentUtcPeriod(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

function currentUtcDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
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

function createLiveBudgetGuard(env = process.env, { filePath = "", dbPath = "" } = {}) {
  const effectiveDb = dbPath || env.RW_AI_BUDGET_DB?.trim() || (filePath && /\.(?:sqlite|db)$/i.test(filePath) ? filePath : "");
  const store = effectiveDb && path.isAbsolute(effectiveDb)
    ? createSqliteBudgetStore(effectiveDb)
    : filePath && path.isAbsolute(filePath)
      ? createFileBudgetStore(filePath)
      : createMemoryBudgetStore();
  const isProd = env.NODE_ENV === "production" || !!env.RAILWAY_ENVIRONMENT;
  // Tighter fail-closed production defaults ($100 global / $15 per actor monthly) unless explicitly configured.
  const globalCap = parseUsdMicros(env.RW_AI_GLOBAL_BUDGET_USD, (isProd ? 100 : 10_000) * MICROS_PER_USD);
  const dailyGlobalCap = parseUsdMicros(env.RW_AI_GLOBAL_DAILY_BUDGET_USD, 0);
  const accountCap = parseUsdMicros(env.RW_AI_ACCOUNT_BUDGET_USD, (isProd ? 15 : 500) * MICROS_PER_USD);
  const defaultEstimate = Math.max(1, parseUsdMicros(env.RW_AI_ESTIMATE_USD, 25_000)); // $0.025 default hold if unset
  const alertPct = Math.max(50, Math.min(99, Number(env.RW_AI_BUDGET_ALERT_PCT) || 80));

  async function reserveDaily(dayPeriod, actor, operation, estimate) {
    return store.transact(dayPeriod, async tx => {
      const existing = await tx.getReservation(actor, operation);
      if (existing) return { status: "duplicate" };
      const g = (await tx.getGlobal()) || { held: 0, settled: 0, paused: false };
      if (g.paused || g.held + g.settled + estimate > dailyGlobalCap) {
        return { status: "daily_global_limit" };
      }
      await tx.putGlobal({ held: g.held + estimate, settled: g.settled, paused: g.paused });
      await tx.putReservation(actor, operation, { held: estimate, settled: 0, status: "held" });
      return { status: "admitted" };
    });
  }

  async function settleDaily(dayPeriod, actor, operation, charge) {
    return store.transact(dayPeriod, async tx => {
      const existing = await tx.getReservation(actor, operation);
      if (!existing || existing.status !== "held") return;
      const g = (await tx.getGlobal()) || { held: 0, settled: 0, paused: false };
      const actual = Math.max(0, Math.min(existing.held, Number(charge) || 0));
      await tx.putGlobal({ held: Math.max(0, g.held - existing.held), settled: g.settled + actual, paused: g.paused });
      await tx.putReservation(actor, operation, { held: 0, settled: actual, status: "settled" });
    });
  }

  async function begin({ actor, operation, estimate = defaultEstimate, now = new Date() }) {
    const period = currentUtcPeriod(now);
    const dayPeriod = currentUtcDay(now);
    const dayOp = `${operation}_day`;
    if (dailyGlobalCap > 0) {
      const dayRes = await reserveDaily(dayPeriod, actor, dayOp, estimate);
      if (dayRes.status !== "admitted") {
        return { ...dayRes, period, dayPeriod, estimate };
      }
    }
    const res = await reserve(store, {
      period,
      actor,
      operation,
      estimate,
      accountCap,
      globalCap,
    });
    if (res.status !== "admitted" && dailyGlobalCap > 0) {
      await settleDaily(dayPeriod, actor, dayOp, 0).catch(() => {});
    }
    const snap = store.snapshot(period);
    const usedPct = globalCap > 0 ? Math.round((snap.totalMicros / globalCap) * 100) : 0;
    const alert = usedPct >= 100
      ? { level: "exceeded", pct: usedPct, scope: "global" }
      : usedPct >= alertPct
        ? { level: "warning", pct: usedPct, scope: "global" }
        : null;
    return { ...res, period, ...(dailyGlobalCap > 0 ? { dayPeriod } : {}), estimate, ...(alert ? { alert } : {}) };
  }

  async function finish({ period, dayPeriod, actor, operation, outcome, charge }) {
    if (dailyGlobalCap > 0 && dayPeriod) {
      await settleDaily(dayPeriod, actor, `${operation}_day`, outcome === "failed" ? 0 : charge).catch(() => {});
    }
    return settle(store, { period, actor, operation, outcome, charge });
  }

  function status(now = new Date()) {
    const snap = store.snapshot(currentUtcPeriod(now));
    const dailySnap = dailyGlobalCap > 0 ? store.snapshot(currentUtcDay(now)) : null;
    const usedPct = globalCap > 0 ? Math.round((snap.totalMicros / globalCap) * 100) : 0;
    return {
      ...snap,
      globalCapUsd: Number((globalCap / MICROS_PER_USD).toFixed(2)),
      accountCapUsd: Number((accountCap / MICROS_PER_USD).toFixed(2)),
      ...(dailyGlobalCap > 0 ? {
        dailyGlobalCapUsd: Number((dailyGlobalCap / MICROS_PER_USD).toFixed(2)),
        dailyUsedUsd: dailySnap?.totalUsd ?? 0,
      } : {}),
      usedPct,
      alert: usedPct >= 100 ? "exceeded" : usedPct >= alertPct ? "warning" : "ok",
    };
  }

  function close() { if (typeof store.close === "function") store.close(); }

  return { begin, finish, status, close, deriveActorId, budgetActorId, defaultEstimate };
}

module.exports = {
  createMemoryBudgetStore,
  createFileBudgetStore,
  createSqliteBudgetStore,
  createLiveBudgetGuard,
  parseUsdMicros,
  MICROS_PER_USD,
  budgetActorId,
  deriveActorId,
};
