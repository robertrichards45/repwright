"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { resolveEntitlements } = require("./account-entitlements");

const VALID_TIERS = new Set(["free", "pro", "elite"]);

function normalizeEnvironment(env) {
  return String(env || "").trim().toLowerCase() === "sandbox" ? "Sandbox" : "Production";
}

function isSandboxGrant(grant) {
  return Boolean(grant && grant.kind === "store" && grant.environment === "Sandbox");
}

function createEntitlementStore(filePath = "", { now = () => new Date() } = {}) {
  const state = {
    accounts: {},
    grants: [],
    audit: [],
    transactions: {},
    transactionChains: {},
    revokedTransactions: {},
    processedNotifications: {},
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
        if (raw.transactionChains && typeof raw.transactionChains === "object") state.transactionChains = raw.transactionChains;
        if (raw.revokedTransactions && typeof raw.revokedTransactions === "object") state.revokedTransactions = raw.revokedTransactions;
        if (raw.processedNotifications && typeof raw.processedNotifications === "object") state.processedNotifications = raw.processedNotifications;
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

  const lockedSave = () => withDiskLock(() => saveToDisk());
  void lockedSave;

  function auditEntry(action, subject, detail) {
    state.audit.push({
      id: randomUUID(),
      at: now().toISOString(),
      action,
      subject,
      detail: String(detail || "").slice(0, 140),
    });
    if (state.audit.length > 500) state.audit = state.audit.slice(-500);
  }

  function recordNotificationId(notificationUUID) {
    if (!notificationUUID || typeof notificationUUID !== "string") return;
    state.processedNotifications[notificationUUID] = now().toISOString();
    const keys = Object.keys(state.processedNotifications);
    if (keys.length > 500) {
      for (const k of keys.slice(0, keys.length - 500)) delete state.processedNotifications[k];
    }
  }

  function ensureAccount(subject) {
    if (!state.accounts[subject]) {
      state.accounts[subject] = { subject, status: "active" };
    }
    return state.accounts[subject];
  }

  function snapshotState() {
    return {
      accounts: JSON.parse(JSON.stringify(state.accounts)),
      grants: JSON.parse(JSON.stringify(state.grants)),
      audit: state.audit.slice(),
      transactions: { ...state.transactions },
      transactionChains: JSON.parse(JSON.stringify(state.transactionChains)),
      revokedTransactions: JSON.parse(JSON.stringify(state.revokedTransactions)),
      processedNotifications: { ...state.processedNotifications },
    };
  }

  function restoreSnapshot(snap) {
    state.accounts = snap.accounts;
    state.grants = snap.grants;
    state.audit = snap.audit;
    state.transactions = snap.transactions;
    state.transactionChains = snap.transactionChains;
    state.revokedTransactions = snap.revokedTransactions;
    state.processedNotifications = snap.processedNotifications;
  }

  function chainKey(originalTransactionId, environment) {
    const env = normalizeEnvironment(environment);
    return `${env}:${originalTransactionId}`;
  }

  function findChainOwner(originalTransactionId, environment) {
    const env = normalizeEnvironment(environment);
    const key = chainKey(originalTransactionId, env);
    if (state.transactionChains[key]?.subject) return state.transactionChains[key].subject;
    const grant = state.grants.find(
      g => g.kind === "store" &&
        normalizeEnvironment(g.environment) === env &&
        (g.originalTransactionId === originalTransactionId || g.transactionId === originalTransactionId)
    );
    if (grant?.subject) return grant.subject;
    return state.transactions[originalTransactionId] || null;
  }

  function grantLifetimeElite({ subject, actor = "owner", reason = "Founding tester" } = {}) {
    return runLockedMutation(() => {
      const id = String(subject || "").trim();
      if (!/^[A-Za-z0-9_-]{1,96}$/.test(id)) return { ok: false, error: "Valid subject is required." };
      const existing = state.grants.find(
        g => g.subject === id && g.kind === "complimentary" && g.lifetime === true && g.tier === "elite" && g.status === "active"
      );
      if (existing) return { ok: true, grant: existing, duplicate: true };
      const snap = snapshotState();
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
      if (!saveToDisk()) {
        restoreSnapshot(snap);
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
      const snap = snapshotState();
      g.status = "revoked";
      g.revokedBy = actor;
      g.revokedAt = now().toISOString();
      auditEntry("revoke_grant", g.subject, reason);
      if (!saveToDisk()) {
        restoreSnapshot(snap);
        return { ok: false, error: "Durable entitlement revocation write failed." };
      }
      return { ok: true, grant: g };
    });
  }

  function recordPurchase({
    subject,
    tier,
    transactionId,
    originalTransactionId,
    productId = null,
    environment = "Production",
    expiresAtMs,
    purchaseDateMs = null,
    familyShared = false,
    isTrial = false,
    autoRenewStatus = null,
    appAccountToken = null,
  } = {}) {
    return runLockedMutation(() => {
      const id = String(subject || "").trim();
      const tx = String(transactionId || "").trim();
      const orig = String(originalTransactionId || tx).trim();
      const env = normalizeEnvironment(environment);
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
      const existingChainOwner = findChainOwner(orig, env);
      if (existingChainOwner && existingChainOwner !== id) {
        return { ok: false, conflict: true, error: "Subscription chain already bound to another account." };
      }
      // Prevent cross-environment collision on same transaction ID.
      const oppositeGrant = state.grants.find(
        g => g.kind === "store" && g.transactionId === tx && normalizeEnvironment(g.environment) !== env
      );
      if (oppositeGrant) {
        return { ok: false, conflict: true, error: "Transaction environment mismatch." };
      }

      const ts = now().getTime();
      const exp = Number.isSafeInteger(expiresAtMs) && expiresAtMs > ts ? expiresAtMs : ts + 30 * 86400_000;
      const pDate = Number.isFinite(purchaseDateMs) ? Number(purchaseDateMs) : null;

      const existing = state.grants.find(
        g => g.kind === "store" &&
          g.subject === id &&
          normalizeEnvironment(g.environment) === env &&
          (g.transactionId === tx || (orig && (g.originalTransactionId === orig || g.transactionId === orig)))
      );

      if (existing && existing.status === "active") {
        // Guard against out-of-order replay of an older transaction in the same renewal chain.
        if (existing.transactionId !== tx && pDate !== null && Number.isFinite(existing.purchaseDateMs) && pDate < existing.purchaseDateMs) {
          return { ok: true, superseded: true, entitlements: resolveForAccount(id) };
        }
        if (
          existing.transactionId === tx &&
          existing.tier === tier &&
          existing.expiresAt === exp &&
          existing.familyShared === (familyShared === true) &&
          (productId === null || existing.productId === productId)
        ) {
          return { ok: true, duplicate: true, entitlements: resolveForAccount(id) };
        }
      }

      const snap = snapshotState();
      ensureAccount(id);
      state.transactions[tx] = id;
      state.transactions[orig] = id;
      state.transactionChains[chainKey(orig, env)] = { subject: id, environment: env, lastTransactionId: tx };

      if (existing) {
        existing.tier = tier;
        existing.transactionId = tx;
        existing.originalTransactionId = orig;
        existing.environment = env;
        existing.sandbox = env === "Sandbox";
        if (productId) existing.productId = productId;
        existing.familyShared = familyShared === true;
        existing.isTrial = isTrial === true;
        if (autoRenewStatus !== null) existing.autoRenewStatus = autoRenewStatus;
        if (appAccountToken) existing.appAccountToken = appAccountToken;
        if (pDate !== null) existing.purchaseDateMs = pDate;
        existing.status = "active";
        existing.expiresAt = exp;
        delete existing.revokedBy;
        delete existing.revokedAt;
        delete existing.expiredAt;
      } else {
        state.grants.push({
          id: randomUUID(),
          subject: id,
          kind: "store",
          tier,
          verifiedTransaction: true,
          transactionId: tx,
          originalTransactionId: orig,
          productId: productId || null,
          environment: env,
          sandbox: env === "Sandbox",
          familyShared: familyShared === true,
          isTrial: isTrial === true,
          ...(autoRenewStatus !== null ? { autoRenewStatus } : {}),
          ...(appAccountToken ? { appAccountToken } : {}),
          ...(pDate !== null ? { purchaseDateMs: pDate } : {}),
          status: "active",
          startsAt: ts,
          expiresAt: exp,
        });
      }
      auditEntry("record_purchase", id, `${env}:${tier}:${tx}`);
      if (!saveToDisk()) {
        restoreSnapshot(snap);
        return { ok: false, error: "Durable purchase write failed." };
      }
      return { ok: true, entitlements: resolveForAccount(id) };
    });
  }

  function resolveForAccount(subject, { includeSandbox = true } = {}) {
    loadFromDisk();
    const id = String(subject || "").trim();
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(id)) {
      return resolveEntitlements({ identity: null, account: null, grants: [], now: now().getTime() });
    }
    const account = state.accounts[id] || { subject: id, status: "active" };
    const ts = now().getTime();
    const grants = state.grants.filter(g => g.subject === id && (includeSandbox || !isSandboxGrant(g)));
    const resolved = resolveEntitlements({
      identity: { verified: true, subject: id },
      account,
      grants,
      now: ts,
    });
    const activeLifetime = grants.find(
      g => g.kind === "complimentary" && g.lifetime === true && g.approved === true && g.status === "active" && g.startsAt <= ts
    );
    const activeStore = grants
      .filter(g => g.kind === "store" && g.verifiedTransaction === true && g.status === "active" && g.startsAt <= ts && g.expiresAt > ts)
      .sort((a, b) => (b.expiresAt || 0) - (a.expiresAt || 0))[0] || null;
    if (resolved.source === "complimentary" && activeLifetime) {
      return {
        ...resolved,
        lifetime: true,
        expiresAt: null,
        familyShared: false,
        environment: null,
        sandbox: false,
      };
    }
    if (resolved.source === "store" && activeStore) {
      return {
        ...resolved,
        lifetime: false,
        expiresAt: activeStore.expiresAt || null,
        familyShared: activeStore.familyShared === true,
        productId: activeStore.productId || null,
        environment: normalizeEnvironment(activeStore.environment),
        sandbox: isSandboxGrant(activeStore),
        autoRenewStatus: activeStore.autoRenewStatus ?? null,
        autoRenewProductId: activeStore.autoRenewProductId || null,
        isTrial: activeStore.isTrial === true,
      };
    }
    return {
      ...resolved,
      lifetime: false,
      expiresAt: null,
      familyShared: false,
      environment: null,
      sandbox: false,
    };
  }

  function hasCurrentTransaction(subject, transactionId) {
    loadFromDisk();
    const id = String(subject || "").trim();
    const tx = String(transactionId || "").trim();
    if (!id || !tx) return false;
    if (state.grants.some(g => g.kind === "store" && g.subject === id && g.transactionId === tx)) return true;
    return state.transactions[tx] === id && Boolean(state.revokedTransactions[tx]);
  }

  function claimTransaction(transactionId, subject, { originalTransactionId, environment = "Production" } = {}) {
    return runLockedMutation(() => {
      const tx = String(transactionId || "").trim();
      const id = String(subject || "").trim();
      const orig = String(originalTransactionId || tx).trim();
      const env = normalizeEnvironment(environment);
      if (!tx || !id) return { ok: false, error: "Invalid transaction claim." };
      if (state.revokedTransactions[tx]) {
        return { ok: false, revoked: true, error: "Transaction was revoked or refunded and cannot be reactivated." };
      }
      const existingOwner = state.transactions[tx];
      if (existingOwner && existingOwner !== id) {
        return { ok: false, conflict: true, error: "Transaction already bound to another account." };
      }
      const chainOwner = findChainOwner(orig, env);
      if (chainOwner && chainOwner !== id) {
        return { ok: false, conflict: true, error: "Subscription chain already bound to another account." };
      }
      if (existingOwner === id) return { ok: true, duplicate: true };
      const snap = snapshotState();
      state.transactions[tx] = id;
      if (orig && !state.transactions[orig]) state.transactions[orig] = id;
      if (orig && !state.transactionChains[chainKey(orig, env)]) {
        state.transactionChains[chainKey(orig, env)] = { subject: id, environment: env, lastTransactionId: tx };
      }
      if (!saveToDisk()) {
        restoreSnapshot(snap);
        return { ok: false, error: "Durable transaction claim write failed." };
      }
      return { ok: true };
    });
  }

  function revokeByTransaction(transactionId, reason = "Apple REVOKE/REFUND", { environment = null, notificationUUID = null } = {}) {
    return runLockedMutation(() => {
      const tx = String(transactionId || "").trim();
      if (!tx) return { ok: false, changed: false, error: "Transaction ID is required." };
      const envFilter = environment ? normalizeEnvironment(environment) : null;
      const snap = snapshotState();
      const alreadyRevoked = Boolean(state.revokedTransactions[tx]);
      state.revokedTransactions[tx] = {
        revokedAt: now().toISOString(),
        reason: String(reason || "revoked").slice(0, 80),
        ...(envFilter ? { environment: envFilter } : {}),
      };
      let changed = false;
      for (const g of state.grants) {
        if (
          g.kind === "store" &&
          (!envFilter || normalizeEnvironment(g.environment) === envFilter) &&
          (g.transactionId === tx || g.originalTransactionId === tx) &&
          g.status === "active"
        ) {
          g.status = "revoked";
          g.revokedBy = "apple_webhook";
          g.revokedAt = now().toISOString();
          changed = true;
        }
      }
      recordNotificationId(notificationUUID);
      auditEntry("apple_revoke", state.transactions[tx] || "unknown", `${envFilter || "all"}:${tx}:${reason}`);
      if (!saveToDisk()) {
        restoreSnapshot(snap);
        return { ok: false, changed: false, error: "Durable transaction revocation write failed." };
      }
      return { ok: true, changed, duplicate: alreadyRevoked && !changed };
    });
  }

  function expireByTransaction(transactionId, { originalTransactionId = null, reason = "EXPIRED", environment = null, notificationUUID = null } = {}) {
    return runLockedMutation(() => {
      const tx = String(transactionId || "").trim();
      const orig = String(originalTransactionId || tx).trim();
      if (!tx) return { ok: false, changed: false, error: "Transaction ID is required." };
      const envFilter = environment ? normalizeEnvironment(environment) : null;
      const snap = snapshotState();
      let changed = false;
      for (const g of state.grants) {
        if (
          g.kind === "store" &&
          (!envFilter || normalizeEnvironment(g.environment) === envFilter) &&
          (g.transactionId === tx || (orig && (g.originalTransactionId === orig || g.transactionId === orig))) &&
          g.status === "active"
        ) {
          // Only expire if this notification matches the grant's current transaction or the grant has actually elapsed.
          if (g.transactionId === tx || !Number.isFinite(g.expiresAt) || g.expiresAt <= now().getTime()) {
            g.status = "expired";
            g.expiredAt = now().toISOString();
            g.lastNotification = String(reason || "EXPIRED").slice(0, 80);
            changed = true;
          }
        }
      }
      recordNotificationId(notificationUUID);
      auditEntry("apple_expire", state.transactions[tx] || state.transactions[orig] || "unknown", `${envFilter || "all"}:${tx}:${reason}`);
      if (!saveToDisk()) {
        restoreSnapshot(snap);
        return { ok: false, changed: false, error: "Durable expiration write failed." };
      }
      return { ok: true, changed };
    });
  }

  function reverseRefundByTransaction({
    transactionId,
    originalTransactionId = null,
    subject: explicitSubject = null,
    tier = null,
    productId = null,
    expiresAtMs = null,
    environment = "Production",
    purchaseDateMs = null,
    notificationUUID = null,
  } = {}) {
    return runLockedMutation(() => {
      const tx = String(transactionId || "").trim();
      const orig = String(originalTransactionId || tx).trim();
      const env = normalizeEnvironment(environment);
      if (!tx) return { ok: false, error: "Transaction ID is required." };
      const snap = snapshotState();
      const wasRevoked = Boolean(state.revokedTransactions[tx]);
      delete state.revokedTransactions[tx];

      const existing = state.grants.find(
        g => g.kind === "store" &&
          normalizeEnvironment(g.environment) === env &&
          (g.transactionId === tx || g.originalTransactionId === orig || g.transactionId === orig)
      );
      const subject = explicitSubject || existing?.subject || findChainOwner(orig, env) || state.transactions[tx];
      const ts = now().getTime();
      const exp = Number.isSafeInteger(expiresAtMs) ? expiresAtMs : existing?.expiresAt || 0;
      const shouldActivate = Boolean(subject && tier && VALID_TIERS.has(tier) && exp > ts);
      if (shouldActivate) {
        ensureAccount(subject);
        state.transactions[tx] = subject;
        state.transactions[orig] = subject;
        state.transactionChains[chainKey(orig, env)] = { subject, environment: env, lastTransactionId: tx };
        if (existing) {
          existing.tier = tier;
          existing.transactionId = tx;
          existing.originalTransactionId = orig;
          if (productId) existing.productId = productId;
          if (Number.isFinite(purchaseDateMs)) existing.purchaseDateMs = Number(purchaseDateMs);
          existing.expiresAt = exp;
          existing.status = "active";
          existing.lastNotification = "REFUND_REVERSED";
          delete existing.revokedBy;
          delete existing.revokedAt;
        } else {
          state.grants.push({
            id: randomUUID(),
            subject,
            kind: "store",
            tier,
            verifiedTransaction: true,
            transactionId: tx,
            originalTransactionId: orig,
            productId: productId || null,
            environment: env,
            sandbox: env === "Sandbox",
            status: "active",
            startsAt: ts,
            expiresAt: exp,
            lastNotification: "REFUND_REVERSED",
          });
        }
      }
      recordNotificationId(notificationUUID);
      auditEntry("apple_refund_reversed", subject || "unknown", `${env}:${tx}`);
      if (!saveToDisk()) {
        restoreSnapshot(snap);
        return { ok: false, error: "Durable refund reversal write failed." };
      }
      return {
        ok: true,
        changed: wasRevoked || shouldActivate,
        subject: subject || null,
        ...(subject ? { entitlements: resolveForAccount(subject) } : {}),
      };
    });
  }

  function updateRenewalStatus({
    transactionId,
    originalTransactionId = null,
    subject: explicitSubject = null,
    autoRenewStatus = null,
    autoRenewProductId = null,
    notificationType = "DID_CHANGE_RENEWAL_STATUS",
    environment = "Production",
    notificationUUID = null,
  } = {}) {
    return runLockedMutation(() => {
      const tx = String(transactionId || "").trim();
      const orig = String(originalTransactionId || tx).trim();
      const env = normalizeEnvironment(environment);
      if (!tx) return { ok: false, error: "Transaction ID is required." };
      const existing = state.grants.find(
        g => g.kind === "store" &&
          normalizeEnvironment(g.environment) === env &&
          (g.transactionId === tx || g.originalTransactionId === orig || g.transactionId === orig)
      );
      const subject = explicitSubject || existing?.subject || findChainOwner(orig, env) || state.transactions[tx] || null;
      const snap = snapshotState();
      let changed = false;
      if (existing) {
        if (autoRenewStatus !== null) {
          existing.autoRenewStatus = autoRenewStatus === true;
          changed = true;
        }
        if (autoRenewProductId !== null) {
          existing.autoRenewProductId = autoRenewProductId;
          changed = true;
        }
        existing.lastNotification = String(notificationType || "DID_CHANGE_RENEWAL_STATUS").slice(0, 80);
      }
      recordNotificationId(notificationUUID);
      auditEntry("apple_renewal_status", subject || "unknown", `${env}:${notificationType}:${autoRenewStatus}`);
      if (!saveToDisk()) {
        restoreSnapshot(snap);
        return { ok: false, error: "Durable renewal status write failed." };
      }
      return {
        ok: true,
        changed,
        subject,
        ...(subject ? { entitlements: resolveForAccount(subject) } : {}),
      };
    });
  }

  function applyRenewal({
    transactionId,
    originalTransactionId,
    subject: explicitSubject = null,
    tier,
    productId = null,
    environment = "Production",
    expiresAtMs,
    purchaseDateMs = null,
    familyShared = false,
    isTrial = false,
    autoRenewStatus = null,
    autoRenewProductId = null,
    appAccountToken = null,
    notificationType = "DID_RENEW",
    notificationUUID = null,
  } = {}) {
    return runLockedMutation(() => {
      const tx = String(transactionId || "").trim();
      const orig = String(originalTransactionId || tx).trim();
      const env = normalizeEnvironment(environment);
      if (!tx || !VALID_TIERS.has(tier) || !Number.isSafeInteger(expiresAtMs)) {
        return { ok: false, error: "Valid renewal payload required." };
      }
      if (state.revokedTransactions[tx] || state.revokedTransactions[orig]) {
        return { ok: false, revoked: true, error: "Revoked transaction cannot be renewed." };
      }
      const existing = state.grants.find(
        g => g.kind === "store" &&
          normalizeEnvironment(g.environment) === env &&
          (g.transactionId === tx || g.transactionId === orig || g.originalTransactionId === orig)
      );
      const boundOwner = existing?.subject || findChainOwner(orig, env) || state.transactions[tx];
      if (explicitSubject && boundOwner && boundOwner !== explicitSubject) {
        return { ok: false, conflict: true, error: "Renewal chain belongs to a different account." };
      }
      const subject = boundOwner || explicitSubject;
      if (!subject) {
        return { ok: false, error: "No account bound to originalTransactionId." };
      }
      const pDate = Number.isFinite(purchaseDateMs) ? Number(purchaseDateMs) : null;
      if (existing && existing.status === "active" && existing.transactionId !== tx &&
          pDate !== null && Number.isFinite(existing.purchaseDateMs) && pDate < existing.purchaseDateMs) {
        return { ok: true, superseded: true, subject, entitlements: resolveForAccount(subject) };
      }

      const snap = snapshotState();
      ensureAccount(subject);
      state.transactions[tx] = subject;
      state.transactions[orig] = subject;
      state.transactionChains[chainKey(orig, env)] = { subject, environment: env, lastTransactionId: tx };
      if (existing) {
        existing.tier = tier;
        existing.transactionId = tx;
        existing.originalTransactionId = orig;
        existing.environment = env;
        existing.sandbox = env === "Sandbox";
        if (productId) existing.productId = productId;
        existing.familyShared = familyShared === true;
        existing.isTrial = isTrial === true;
        if (autoRenewStatus !== null) existing.autoRenewStatus = autoRenewStatus;
        if (autoRenewProductId !== null) existing.autoRenewProductId = autoRenewProductId;
        if (appAccountToken) existing.appAccountToken = appAccountToken;
        if (pDate !== null) existing.purchaseDateMs = pDate;
        existing.expiresAt = expiresAtMs;
        existing.status = "active";
        existing.lastNotification = notificationType;
        delete existing.revokedBy;
        delete existing.revokedAt;
        delete existing.expiredAt;
      } else {
        state.grants.push({
          id: randomUUID(),
          subject,
          kind: "store",
          tier,
          verifiedTransaction: true,
          transactionId: tx,
          originalTransactionId: orig,
          productId: productId || null,
          environment: env,
          sandbox: env === "Sandbox",
          familyShared: familyShared === true,
          isTrial: isTrial === true,
          ...(autoRenewStatus !== null ? { autoRenewStatus } : {}),
          ...(autoRenewProductId !== null ? { autoRenewProductId } : {}),
          ...(appAccountToken ? { appAccountToken } : {}),
          ...(pDate !== null ? { purchaseDateMs: pDate } : {}),
          status: "active",
          startsAt: now().getTime(),
          expiresAt: expiresAtMs,
          lastNotification: notificationType,
        });
      }
      recordNotificationId(notificationUUID);
      auditEntry("apple_renewal", subject, `${env}:${notificationType}:${tier}:${tx}`);
      if (!saveToDisk()) {
        restoreSnapshot(snap);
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
        const snap = snapshotState();
        delete state.accounts[id];
        state.grants = state.grants.filter(g => g.subject !== id);
        for (const [tx, owner] of Object.entries(state.transactions)) {
          if (owner === id) delete state.transactions[tx];
        }
        for (const [key, chain] of Object.entries(state.transactionChains)) {
          if (chain?.subject === id) delete state.transactionChains[key];
        }
        auditEntry("purge_subject", "redacted", "Account deleted");
        if (!saveToDisk()) {
          restoreSnapshot(snap);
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
    const productionStore = state.grants.filter(g => g.kind === "store" && !isSandboxGrant(g));
    const sandboxStore = state.grants.filter(g => isSandboxGrant(g));
    const activeProductionStore = productionStore.filter(g => g.status === "active");
    const activeSandboxStore = sandboxStore.filter(g => g.status === "active");
    const productionGrants = state.grants.filter(g => !isSandboxGrant(g));
    return {
      activeLifetimeCount: activeLifetime.length,
      // Production paid subscriptions ONLY — Sandbox transactions are strictly excluded from
      // production subscriber counts, revenue metrics, and production entitlement records.
      activeSubscriptionCount: activeProductionStore.length,
      activeSandboxSubscriptionCount: activeSandboxStore.length,
      grants: productionGrants.slice(-50).reverse(),
      subscriptions: productionStore.slice(-50).reverse(),
      sandboxSubscriptions: sandboxStore.slice(-50).reverse(),
      audit: state.audit.slice(-50).reverse(),
    };
  }

  return {
    grantLifetimeElite,
    revokeGrant,
    recordPurchase,
    claimTransaction,
    revokeByTransaction,
    expireByTransaction,
    reverseRefundByTransaction,
    updateRenewalStatus,
    applyRenewal,
    hasCurrentTransaction,
    purgeSubject,
    resolveForAccount,
    listSummary,
  };
}

module.exports = { createEntitlementStore, normalizeEnvironment, isSandboxGrant };
