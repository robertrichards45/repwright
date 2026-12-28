"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { resolveEntitlements } = require("./account-entitlements");

const VALID_TIERS = new Set(["free", "pro", "elite"]);

function createEntitlementStore(filePath = "", { now = () => new Date() } = {}) {
  const state = {
    accounts: {},
    grants: [],
    audit: [],
    transactions: {},
    revokedTransactions: {},
  };

  function loadFromDisk() {
    if (!filePath || !path.isAbsolute(filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (raw && typeof raw === "object") {
        if (raw.accounts && typeof raw.accounts === "object") state.accounts = raw.accounts;
        if (Array.isArray(raw.grants)) state.grants = raw.grants;
        if (Array.isArray(raw.audit)) state.audit = raw.audit;
        if (raw.transactions && typeof raw.transactions === "object") state.transactions = raw.transactions;
        if (raw.revokedTransactions && typeof raw.revokedTransactions === "object") state.revokedTransactions = raw.revokedTransactions;
      }
    } catch {}
  }

  function withDiskLock(fn) {
    if (!filePath || !path.isAbsolute(filePath)) return fn();
    const lockPath = `${filePath}.lock`;
    let acquired = false;
    for (let i = 0; i < 60; i++) {
      try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
        const fd = fs.openSync(lockPath, "wx", 0o600);
        fs.writeFileSync(fd, String(process.pid));
        fs.closeSync(fd);
        acquired = true;
        break;
      } catch (e) {
        if (e.code === "EEXIST") {
          try {
            const st = fs.statSync(lockPath);
            if (Date.now() - st.mtimeMs > 5000) fs.unlinkSync(lockPath);
          } catch {}
          const until = Date.now() + 10 + Math.floor(Math.random() * 15);
          while (Date.now() < until) {}
          continue;
        }
        break;
      }
    }
    if (!acquired) {
      const err = new Error("Entitlement store lock acquisition failed.");
      err.code = "ELOCK";
      throw err;
    }
    try {
      loadFromDisk();
      return fn();
    } finally {
      if (acquired) {
        try { fs.unlinkSync(lockPath); } catch {}
      }
    }
  }

  function runLockedMutation(fn) {
    try {
      return withDiskLock(fn);
    } catch (err) {
      if (err && err.code === "ELOCK") return { ok: false, error: err.message };
      throw err;
    }
  }

  function saveToDisk() {
    if (!filePath || !path.isAbsolute(filePath)) return true;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, filePath);
      return true;
    } catch {
      return false;
    }
  }

  loadFromDisk();

  // Wrap disk-backed saves so multi-worker/replica mutations reload latest disk state under advisory lock.
  const lockedSave = () => withDiskLock(() => saveToDisk());
  void lockedSave;

  function auditEntry(action, subject, detail) {
    state.audit.push({
      id: randomUUID(),
      at: now().toISOString(),
      action,
      subject,
      detail: String(detail || "").slice(0, 120),
    });
    if (state.audit.length > 500) state.audit = state.audit.slice(-500);
  }

  function ensureAccount(subject) {
    if (!state.accounts[subject]) {
      state.accounts[subject] = { subject, status: "active" };
    }
    return state.accounts[subject];
  }

  function grantLifetimeElite({ subject, actor = "owner", reason = "Founding tester" } = {}) {
    return runLockedMutation(() => {
    const id = String(subject || "").trim();
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(id)) return { ok: false, error: "Valid subject is required." };
    const existing = state.grants.find(
      g => g.subject === id && g.kind === "complimentary" && g.lifetime === true && g.tier === "elite" && g.status === "active"
    );
    if (existing) return { ok: true, grant: existing, duplicate: true };
    const hadAccount = Boolean(state.accounts[id]);
    const prevGrantsLen = state.grants.length;
    const prevAuditLen = state.audit.length;
    ensureAccount(id);
    const ts = now().getTime();
    const grant = {
      id: randomUUID(),
      subject: id,
      kind: "complimentary",
      tier: "elite",
      lifetime: true,
      approved: true,
      status: "active",
      startsAt: ts,
      expiresAt: null,
      grantedBy: actor,
      reason: String(reason || "Founding tester").slice(0, 120),
      createdAt: new Date(ts).toISOString(),
    };
    state.grants.push(grant);
    auditEntry("grant_lifetime_elite", id, grant.reason);
    const persisted = saveToDisk();
    if (!persisted) {
      state.grants.length = prevGrantsLen;
      state.audit.length = prevAuditLen;
      if (!hadAccount) delete state.accounts[id];
      return { ok: false, error: "Durable entitlement write failed." };
    }
    return { ok: true, grant };
    });
  }

  function revokeGrant({ subject, grantId, actor = "owner", reason = "Owner revoked" } = {}) {
    return runLockedMutation(() => {
    const id = String(subject || "").trim();
    const g = state.grants.find(x => (grantId ? x.id === grantId : x.subject === id && x.status === "active"));
    if (!g) return { ok: false, error: "Active grant not found." };
    const prevStatus = g.status;
    const prevRevokedBy = g.revokedBy;
    const prevRevokedAt = g.revokedAt;
    const prevAuditLen = state.audit.length;
    g.status = "revoked";
    g.revokedBy = actor;
    g.revokedAt = now().toISOString();
    auditEntry("revoke_grant", g.subject, reason);
    const persisted = saveToDisk();
    if (!persisted) {
      g.status = prevStatus;
      if (prevRevokedBy === undefined) delete g.revokedBy; else g.revokedBy = prevRevokedBy;
      if (prevRevokedAt === undefined) delete g.revokedAt; else g.revokedAt = prevRevokedAt;
      state.audit.length = prevAuditLen;
      return { ok: false, error: "Durable entitlement revocation write failed." };
    }
    return { ok: true, grant: g };
    });
  }

  function recordPurchase({ subject, tier, transactionId, originalTransactionId, purchaseDateMs = null, environment = "Production", expiresAtMs, familyShared = false } = {}) {
    return runLockedMutation(() => {
    const id = String(subject || "").trim();
    const tx = String(transactionId || "").trim();
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(id) || !VALID_TIERS.has(tier) || !tx) {
      return { ok: false, error: "Valid subject, tier (free|pro|elite), and transactionId are required." };
    }
    if (state.revokedTransactions[tx]) {
      return { ok: false, revoked: true, error: "Transaction was previously revoked or refunded and cannot be reactivated." };
    }
    const txOwner = state.transactions[tx];
    if (txOwner && txOwner !== id) {
      return { ok: false, conflict: true, error: "Transaction already bound to another account." };
    }
    // Every period of one subscription shares its original transaction, which is how Apple's renewals find the account.
    const orig = String(originalTransactionId || tx).trim();
    const origOwner = state.transactions[orig];
    if (origOwner && origOwner !== id) {
      return { ok: false, conflict: true, error: "Transaction already bound to another account." };
    }
    const chain = state.grants.find(g => g.kind === "store" && g.subject === id && g.status === "active" &&
      (g.originalTransactionId || g.transactionId) === orig);
    if (chain && chain.transactionId !== tx && Number.isSafeInteger(purchaseDateMs) && chain.purchaseDateMs > purchaseDateMs) {
      return { ok: true, superseded: true, entitlements: resolveForAccount(id) };
    }
    const ts = now().getTime();
    const exp = Number.isSafeInteger(expiresAtMs) && expiresAtMs > ts ? expiresAtMs : ts + 30 * 86400_000;
    const existing = chain || state.grants.find(
      g => g.kind === "store" && g.subject === id && g.transactionId === tx && g.status === "active"
    );
    if (existing && existing.transactionId === tx && existing.tier === tier && existing.expiresAt === exp && existing.familyShared === (familyShared === true)) {
      return { ok: true, duplicate: true, entitlements: resolveForAccount(id) };
    }
    const hadAccount = Boolean(state.accounts[id]);
    const hadTx = Object.prototype.hasOwnProperty.call(state.transactions, tx);
    const prevTxOwner = state.transactions[tx];
    const prevGrantsLen = state.grants.length;
    const prevAuditLen = state.audit.length;
    const prevExisting = existing ? { ...existing } : null;
    const chainFields = { originalTransactionId: orig, environment, ...(Number.isSafeInteger(purchaseDateMs) ? { purchaseDateMs } : {}) };
    ensureAccount(id);
    state.transactions[orig] = id;
    state.transactions[tx] = id;
    if (existing) {
      Object.assign(existing, chainFields, { transactionId: tx });
      existing.tier = tier;
      existing.familyShared = familyShared === true;
      existing.expiresAt = exp;
    } else {
      state.grants.push({
        id: randomUUID(),
        subject: id,
        kind: "store",
        tier,
        verifiedTransaction: true,
        transactionId: tx,
        ...chainFields,
        familyShared: familyShared === true,
        status: "active",
        startsAt: ts,
        expiresAt: exp,
      });
    }
    auditEntry("record_purchase", id, `${tier}:${transactionId}`);
    const persisted = saveToDisk();
    if (!persisted) {
      if (existing && prevExisting) Object.assign(existing, prevExisting);
      state.grants.length = prevGrantsLen;
      state.audit.length = prevAuditLen;
      if (!origOwner) delete state.transactions[orig];
      if (hadTx) state.transactions[tx] = prevTxOwner; else delete state.transactions[tx];
      if (!hadAccount) delete state.accounts[id];
      return { ok: false, error: "Durable purchase write failed." };
    }
    return { ok: true, entitlements: resolveForAccount(id) };
    });
  }

  function resolveForAccount(subject) {
    loadFromDisk();
    const id = String(subject || "").trim();
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(id)) {
      return resolveEntitlements({ identity: null, account: null, grants: [], now: now().getTime() });
    }
    const account = state.accounts[id] || { subject: id, status: "active" };
    const grants = state.grants.filter(g => g.subject === id);
    return resolveEntitlements({
      identity: { verified: true, subject: id },
      account,
      grants,
      now: now().getTime(),
    });
  }

  function claimTransaction(transactionId, subject) {
    return runLockedMutation(() => {
    const tx = String(transactionId || "").trim();
    const id = String(subject || "").trim();
    if (!tx || !id) return { ok: false, error: "Invalid transaction claim." };
    if (state.revokedTransactions[tx]) {
      return { ok: false, revoked: true, error: "Transaction was revoked or refunded and cannot be reactivated." };
    }
    const existingOwner = state.transactions[tx];
    if (existingOwner && existingOwner !== id) {
      return { ok: false, conflict: true, error: "Transaction already bound to another account." };
    }
    if (existingOwner === id) return { ok: true, duplicate: true };
    const hadTx = Object.prototype.hasOwnProperty.call(state.transactions, tx);
    state.transactions[tx] = id;
    const persisted = saveToDisk();
    if (!persisted) {
      if (hadTx) state.transactions[tx] = existingOwner;
      else delete state.transactions[tx];
      return { ok: false, error: "Durable transaction claim write failed." };
    }
    return { ok: true };
    });
  }

  function revokeByTransaction(transactionId, reason = "Apple REVOKE/REFUND") {
    return runLockedMutation(() => {
    const tx = String(transactionId || "").trim();
    if (!tx) return { ok: false, changed: false, error: "Transaction ID is required." };
    const hadRevokedTx = Object.prototype.hasOwnProperty.call(state.revokedTransactions, tx);
    const prevRevokedTx = state.revokedTransactions[tx];
    const prevAuditLen = state.audit.length;
    const modified = [];
    state.revokedTransactions[tx] = { revokedAt: now().toISOString(), reason: String(reason || "revoked").slice(0, 80) };
    let changed = false;
    for (const g of state.grants) {
      if (g.kind === "store" && (g.transactionId === tx || g.originalTransactionId === tx) && g.status === "active") {
        modified.push({ grant: g, status: g.status, revokedBy: g.revokedBy, revokedAt: g.revokedAt });
        g.status = "revoked";
        g.revokedBy = "apple_webhook";
        g.revokedAt = now().toISOString();
        changed = true;
      }
    }
    auditEntry("apple_revoke", state.transactions[tx] || "unknown", `${tx}:${reason}`);
    const persisted = saveToDisk();
    if (!persisted) {
      if (hadRevokedTx) state.revokedTransactions[tx] = prevRevokedTx;
      else delete state.revokedTransactions[tx];
      for (const m of modified) {
        m.grant.status = m.status;
        if (m.revokedBy === undefined) delete m.grant.revokedBy; else m.grant.revokedBy = m.revokedBy;
        if (m.revokedAt === undefined) delete m.grant.revokedAt; else m.grant.revokedAt = m.revokedAt;
      }
      state.audit.length = prevAuditLen;
      return { ok: false, changed: false, error: "Durable transaction revocation write failed." };
    }
    return { ok: true, changed };
    });
  }

  // A paid period ended without a refund. Access stops, but nothing is blocked: the person can renew or resubscribe.
  function expireByTransaction(transactionId, expiresAtMs, reason = "EXPIRED") {
    return runLockedMutation(() => {
      const tx = String(transactionId || "").trim();
      if (!tx) return { ok: false, changed: false, error: "Transaction ID is required." };
      const end = Math.min(now().getTime(), Number.isSafeInteger(expiresAtMs) ? expiresAtMs : Infinity);
      const g = state.grants.find(x => x.kind === "store" && x.transactionId === tx && x.status === "active" && x.expiresAt > end);
      if (!g) return { ok: true, changed: false };
      const prevExpiry = g.expiresAt, prevAuditLen = state.audit.length;
      g.expiresAt = end;
      auditEntry("apple_expired", g.subject, `${reason}:${tx}`);
      if (!saveToDisk()) {
        g.expiresAt = prevExpiry;
        state.audit.length = prevAuditLen;
        return { ok: false, changed: false, error: "Durable expiration write failed." };
      }
      return { ok: true, changed: true };
    });
  }

  // Apple reversed a refund, so the same transaction is valid again.
  function reinstateTransaction(transactionId) {
    return runLockedMutation(() => {
      const tx = String(transactionId || "").trim();
      const prior = state.revokedTransactions[tx];
      if (!prior) return { ok: true, changed: false };
      const prevAuditLen = state.audit.length;
      delete state.revokedTransactions[tx];
      auditEntry("apple_refund_reversed", state.transactions[tx] || "unknown", tx);
      if (!saveToDisk()) {
        state.revokedTransactions[tx] = prior;
        state.audit.length = prevAuditLen;
        return { ok: false, changed: false, error: "Durable refund reversal write failed." };
      }
      return { ok: true, changed: true };
    });
  }

  function applyRenewal({ transactionId, originalTransactionId, tier, expiresAtMs, purchaseDateMs = null, environment = "Production", notificationType = "DID_RENEW" } = {}) {
    return runLockedMutation(() => {
    const tx = String(transactionId || "").trim();
    const orig = String(originalTransactionId || tx).trim();
    if (!tx || !VALID_TIERS.has(tier) || !Number.isSafeInteger(expiresAtMs)) {
      return { ok: false, error: "Valid renewal payload required." };
    }
    // Someone refunded once may subscribe again later. Apple keeps the original transaction, so only a purchase made
    // after the refund gets past it.
    const origRevoked = state.revokedTransactions[orig];
    const boughtAfterRefund = tx !== orig && Number.isSafeInteger(purchaseDateMs) && purchaseDateMs > Date.parse(origRevoked?.revokedAt);
    if (state.revokedTransactions[tx] || (origRevoked && !boughtAfterRefund)) {
      return { ok: false, revoked: true, error: "Revoked transaction cannot be renewed." };
    }
    const existing = state.grants.find(
      g => g.kind === "store" && (g.transactionId === tx || g.transactionId === orig || g.originalTransactionId === orig)
    );
    const subject = existing?.subject || state.transactions[orig] || state.transactions[tx];
    if (!subject) {
      return { ok: false, error: "No account bound to originalTransactionId." };
    }
    // Notices can arrive late or out of order; an older period never replaces a newer one.
    if (existing && existing.transactionId !== tx && Number.isSafeInteger(purchaseDateMs) && existing.purchaseDateMs > purchaseDateMs) {
      return { ok: true, superseded: true, subject, entitlements: resolveForAccount(subject) };
    }
    const hadAccount = Boolean(state.accounts[subject]);
    const hadTx = Object.prototype.hasOwnProperty.call(state.transactions, tx);
    const prevTxOwner = state.transactions[tx];
    const prevGrantsLen = state.grants.length;
    const prevAuditLen = state.audit.length;
    const prevExisting = existing ? { ...existing } : null;
    ensureAccount(subject);
    state.transactions[tx] = subject;
    if (existing) {
      existing.tier = tier;
      existing.transactionId = tx;
      existing.originalTransactionId = orig;
      existing.expiresAt = expiresAtMs;
      existing.environment = environment;
      if (Number.isSafeInteger(purchaseDateMs)) existing.purchaseDateMs = purchaseDateMs;
      existing.status = "active";
      existing.lastNotification = notificationType;
    } else {
      state.grants.push({
        id: randomUUID(),
        subject,
        kind: "store",
        tier,
        verifiedTransaction: true,
        transactionId: tx,
        originalTransactionId: orig,
        environment,
        ...(Number.isSafeInteger(purchaseDateMs) ? { purchaseDateMs } : {}),
        status: "active",
        startsAt: now().getTime(),
        expiresAt: expiresAtMs,
        lastNotification: notificationType,
      });
    }
    auditEntry("apple_renewal", subject, `${notificationType}:${tier}:${tx}`);
    const persisted = saveToDisk();
    if (!persisted) {
      if (existing && prevExisting) Object.assign(existing, prevExisting);
      state.grants.length = prevGrantsLen;
      state.audit.length = prevAuditLen;
      if (hadTx) state.transactions[tx] = prevTxOwner; else delete state.transactions[tx];
      if (!hadAccount) delete state.accounts[subject];
      return { ok: false, error: "Durable renewal write failed." };
    }
    return { ok: true, subject, entitlements: resolveForAccount(subject) };
    });
  }

  function purgeSubject(subject) {
    const id = String(subject || "").trim();
    if (!id) return false;
    try {
      return withDiskLock(() => {
        const hadAccount = Object.prototype.hasOwnProperty.call(state.accounts, id);
        const prevAccount = state.accounts[id];
        const prevGrants = state.grants.slice();
        const prevTransactions = { ...state.transactions };
        const prevAuditLen = state.audit.length;
        delete state.accounts[id];
        state.grants = state.grants.filter(g => g.subject !== id);
        for (const [tx, owner] of Object.entries(state.transactions)) {
          if (owner === id) delete state.transactions[tx];
        }
        auditEntry("purge_subject", "redacted", "Account deleted");
        const persisted = saveToDisk();
        if (!persisted) {
          if (hadAccount) state.accounts[id] = prevAccount;
          state.grants = prevGrants;
          state.transactions = prevTransactions;
          state.audit.length = prevAuditLen;
          return false;
        }
        const remaining = state.grants.filter(g => g.subject === id).length + (state.accounts[id] ? 1 : 0);
        return remaining === 0;
      });
    } catch (err) {
      if (err && err.code === "ELOCK") return false;
      throw err;
    }
  }

  function listSummary() {
    loadFromDisk();
    const activeLifetime = state.grants.filter(g => g.kind === "complimentary" && g.lifetime === true && g.status === "active");
    const current = now().getTime();
    const activeStore = state.grants.filter(g => g.kind === "store" && g.status === "active" && g.expiresAt > current && g.environment !== "Sandbox");
    return {
      activeLifetimeCount: activeLifetime.length,
      activeSubscriptionCount: activeStore.length,
      grants: state.grants.slice(-50).reverse(),
      audit: state.audit.slice(-50).reverse(),
    };
  }

  return {
    grantLifetimeElite,
    revokeGrant,
    recordPurchase,
    claimTransaction,
    transactionOwner: tx => { loadFromDisk(); return state.transactions[String(tx || "")] || null; },
    revokeByTransaction,
    expireByTransaction,
    reinstateTransaction,
    applyRenewal,
    purgeSubject,
    resolveForAccount,
    listSummary,
  };
}

module.exports = { createEntitlementStore };
