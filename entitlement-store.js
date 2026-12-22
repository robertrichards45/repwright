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
    ownedStoreKitRevocations: {},
    ownedStoreKitChains: {},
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
        if (raw.ownedStoreKitRevocations && typeof raw.ownedStoreKitRevocations === "object") state.ownedStoreKitRevocations = raw.ownedStoreKitRevocations;
        if (raw.ownedStoreKitChains && typeof raw.ownedStoreKitChains === "object") state.ownedStoreKitChains = raw.ownedStoreKitChains;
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

  function recordPurchase({ subject, tier, transactionId, expiresAtMs, familyShared = false } = {}) {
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
    const ts = now().getTime();
    const exp = Number.isSafeInteger(expiresAtMs) && expiresAtMs > ts ? expiresAtMs : ts + 30 * 86400_000;
    const existing = state.grants.find(
      g => g.kind === "store" && g.subject === id && g.transactionId === tx && g.status === "active"
    );
    if (existing && existing.tier === tier && existing.expiresAt === exp && existing.familyShared === (familyShared === true)) {
      return { ok: true, duplicate: true, entitlements: resolveForAccount(id) };
    }
    const hadAccount = Boolean(state.accounts[id]);
    const hadTx = Object.prototype.hasOwnProperty.call(state.transactions, tx);
    const prevTxOwner = state.transactions[tx];
    const prevGrantsLen = state.grants.length;
    const prevAuditLen = state.audit.length;
    const prevExisting = existing ? { ...existing } : null;
    ensureAccount(id);
    state.transactions[tx] = id;
    if (existing) {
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
        transactionId: String(transactionId),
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
      if (hadTx) state.transactions[tx] = prevTxOwner; else delete state.transactions[tx];
      if (!hadAccount) delete state.accounts[id];
      return { ok: false, error: "Durable purchase write failed." };
    }
    return { ok: true, entitlements: resolveForAccount(id) };
    });
  }

  // Only call after matching an independently verified StoreKit receipt to
  // this app account. Keep one grant per chain; never replay an older grant
  // over a newer transaction or report success on memory-only storage.
  function recordOwnedStoreKitPurchase({subject, tier, transactionId:tx, originalTransactionId:original, purchaseDateMs, expiresAtMs} = {}) {
    const ts = now().getTime();
    const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{3,127}$/;
    if (!/^acct_[A-Za-z0-9_-]{1,90}$/.test(subject || "") || !["pro","elite"].includes(tier) ||
        typeof tx !== "string" || typeof original !== "string" || !idPattern.test(tx) || !idPattern.test(original) ||
        !Number.isSafeInteger(purchaseDateMs) || purchaseDateMs <= 0 || purchaseDateMs > ts ||
        !Number.isSafeInteger(expiresAtMs) || expiresAtMs <= ts) {
      return {ok:false, error:"A current signed subscription is required."};
    }
    if (!filePath || !path.isAbsolute(filePath)) return {ok:false, error:"Durable purchase storage is unavailable."};
    if (Object.hasOwn(state.ownedStoreKitRevocations,tx)) return {ok:false,revoked:true,error:"Purchase was revoked."};
    const keys=[...new Set([tx,original])];
    for (const key of keys) {
      if (Object.hasOwn(state.revokedTransactions,key)) return {ok:false, revoked:true, error:"Purchase was revoked."};
      if (Object.hasOwn(state.ownedStoreKitChains,key) && state.ownedStoreKitChains[key] !== original) {
        return {ok:false, conflict:true, error:"Purchase belongs to a different transaction chain."};
      }
      if (Object.hasOwn(state.transactions,key) && state.transactions[key] !== subject) {
        return {ok:false, conflict:true, error:"Purchase belongs to a different account."};
      }
    }
    const index=state.grants.findIndex(g=>g.kind==="store" && g.subject===subject &&
      (g.originalTransactionId===original || g.transactionId===original || g.transactionId===tx));
    const prior=index<0 ? null : state.grants[index];
    if (prior && (prior.originalTransactionId!==original || !Number.isSafeInteger(prior.purchaseDateMs))) {
      return {ok:false, conflict:true, error:"Existing purchase requires account migration."};
    }
    if (prior && prior.status!=="active" &&
        (prior.status!=="revoked" || !Object.hasOwn(state.ownedStoreKitRevocations,prior.transactionId) ||
          purchaseDateMs<=prior.purchaseDateMs)) return {ok:false, revoked:true, error:"Purchase was revoked."};
    if (prior && (prior.purchaseDateMs > purchaseDateMs ||
        (prior.purchaseDateMs === purchaseDateMs && prior.transactionId!==tx))) {
      return {ok:true, superseded:true, entitlements:resolveForAccount(subject)};
    }
    if (prior?.transactionId===tx) {
      if (prior.tier!==tier || prior.purchaseDateMs!==purchaseDateMs || prior.expiresAt!==expiresAtMs) {
        return {ok:false, conflict:true, error:"Purchase data changed unexpectedly."};
      }
      return {ok:true, duplicate:true, entitlements:resolveForAccount(subject)};
    }
    const priorAccounts = Object.hasOwn(state.accounts,subject);
    const priorAudit = state.audit.slice();
    const priorKeys = keys.map(key=>[key,Object.hasOwn(state.transactions,key),state.transactions[key],
      Object.hasOwn(state.ownedStoreKitChains,key),state.ownedStoreKitChains[key]]);
    ensureAccount(subject);
    for (const key of keys) {
      state.transactions[key]=subject;
      state.ownedStoreKitChains[key]=original;
    }
    const grant = {id:prior?.id || randomUUID(),subject,kind:"store",tier,verifiedTransaction:true,
      transactionId:tx,originalTransactionId:original,purchaseDateMs,familyShared:false,status:"active",
      startsAt:purchaseDateMs,expiresAt:expiresAtMs};
    if (prior) state.grants[index]=grant; else state.grants.push(grant);
    auditEntry("record_owned_storekit_purchase",subject,`${tier}:${tx}`);
    if (!saveToDisk()) {
      if (prior) state.grants[index]=prior; else state.grants.pop();
      if (!priorAccounts) delete state.accounts[subject];
      for (const [key,had,value,hadChain,chain] of priorKeys) {
        if(had) state.transactions[key]=value; else delete state.transactions[key];
        if(hadChain) state.ownedStoreKitChains[key]=chain; else delete state.ownedStoreKitChains[key];
      }
      state.audit=priorAudit;
      return {ok:false,error:"Durable purchase write failed."};
    }
    return {ok:true,entitlements:resolveForAccount(subject)};
  }

  // Scope a verified refund/revocation to one already bound transaction.
  // Old refund events must not touch newer grants or complimentary access.
  // Callers must derive the subject from the verified original account.
  function revokeOwnedStoreKitPurchase({subject,transactionId:tx,originalTransactionId:original,reason} = {}) {
    const idPattern=/^[A-Za-z0-9][A-Za-z0-9_-]{3,127}$/;
    if (!/^acct_[A-Za-z0-9_-]{1,90}$/.test(subject || "") ||
        typeof tx!=="string" || typeof original!=="string" || !idPattern.test(tx) || !idPattern.test(original) ||
        !["REFUND","REVOKE"].includes(reason)) return {ok:false,error:"Invalid refund event."};
    if (!filePath || !path.isAbsolute(filePath)) return {ok:false,error:"Durable purchase storage is unavailable."};
    const index=state.grants.findIndex(g=>g.kind==="store" && g.subject===subject &&
      g.originalTransactionId===original && Number.isSafeInteger(g.purchaseDateMs));
    if (index<0 || state.transactions[tx]!==subject || state.transactions[original]!==subject ||
        state.ownedStoreKitChains[tx]!==original) {
      return {ok:false,error:"No matching account purchase."};
    }
    if (Object.hasOwn(state.ownedStoreKitRevocations,tx)) return {ok:true,duplicate:true,changed:false};
    const prior=state.grants[index], previousAudit=state.audit.slice();
    const matches=prior.transactionId===tx;
    // Retain only the transaction-keyed block; no private account data here.
    state.ownedStoreKitRevocations[tx]=true;
    if (matches) state.grants[index]={...prior,status:"revoked",revokedAt:now().getTime()};
    auditEntry("owned_storekit_refund",subject,`${reason}:${tx}`);
    if (!saveToDisk()) {
      delete state.ownedStoreKitRevocations[tx];
      if (matches) state.grants[index]=prior;
      state.audit=previousAudit;
      return {ok:false,error:"Durable purchase revocation write failed."};
    }
    return {ok:true,changed:matches};
  }

  function hasCurrentOwnedStoreKitTransaction(subject,transactionId) {
    return state.grants.some(g=>g.kind==="store" && g.subject===subject && g.transactionId===transactionId &&
      g.status==="active" && g.expiresAt>now().getTime() && Number.isSafeInteger(g.purchaseDateMs) &&
      !Object.hasOwn(state.revokedTransactions,transactionId) &&
      !Object.hasOwn(state.ownedStoreKitRevocations,transactionId));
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
      if (g.kind === "store" && g.transactionId === tx && g.status === "active") {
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

  function applyRenewal({ transactionId, originalTransactionId, tier, expiresAtMs, notificationType = "DID_RENEW" } = {}) {
    return runLockedMutation(() => {
    const tx = String(transactionId || "").trim();
    const orig = String(originalTransactionId || tx).trim();
    if (!tx || !VALID_TIERS.has(tier) || !Number.isSafeInteger(expiresAtMs)) {
      return { ok: false, error: "Valid renewal payload required." };
    }
    if (state.revokedTransactions[tx] || state.revokedTransactions[orig]) {
      return { ok: false, revoked: true, error: "Revoked transaction cannot be renewed." };
    }
    const existing = state.grants.find(
      g => g.kind === "store" && (g.transactionId === tx || g.transactionId === orig || g.originalTransactionId === orig)
    );
    const subject = existing?.subject || state.transactions[orig] || state.transactions[tx];
    if (!subject) {
      return { ok: false, error: "No account bound to originalTransactionId." };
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
    const activeStore = state.grants.filter(g => g.kind === "store" && g.status === "active");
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
    recordOwnedStoreKitPurchase,
    hasCurrentOwnedStoreKitTransaction,
    revokeOwnedStoreKitPurchase,
    claimTransaction,
    revokeByTransaction,
    applyRenewal,
    purgeSubject,
    resolveForAccount,
    listSummary,
  };
}

module.exports = { createEntitlementStore };
