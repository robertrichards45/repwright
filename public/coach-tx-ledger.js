// BeyondRep Durable Transactional Operation Ledger (UMD: browser + Node).
// Replaces ephemeral in-memory caches with account-scoped IndexedDB (RWDB) + sessionStorage
// durable operation records that survive reloads, WebView restarts, and network drops.
// Supports explicit operationId permanent deduplication, bounded fingerprint deduplication
// for accidental replays, pre-operation snapshots, compensating rollback, and honest
// partial-execution tracking.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWCoachTxLedger = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MAX_RECORDS = 100;
  const RETENTION_MS = 7 * 86400000;
  const IMPLICIT_REPLAY_WINDOW_MS = 10 * 60 * 1000; // 10 min across restarts for identical unconfirmed replays

  function storageKey(scope) {
    const s = String(scope || "local").replace(/[^a-zA-Z0-9_:-]/g, "").slice(0, 64) || "local";
    return `coachTxLedger:${s}`;
  }

  function canonicalFingerprint(calls) {
    try {
      return JSON.stringify(Array.isArray(calls) ? calls : []);
    } catch {
      return "";
    }
  }

  function pruneRecords(records, now = Date.now()) {
    const cutoff = now - RETENTION_MS;
    return (Array.isArray(records) ? records : [])
      .filter(r => r && typeof r === "object" && Number.isFinite(r.at) && r.at >= cutoff)
      .slice(-MAX_RECORDS);
  }

  function createLedger({ scope = "local", storage = null } = {}) {
    let currentScope = scope || "local";
    let records = [];
    let loaded = false;

    async function load(nextScope) {
      if (nextScope && nextScope !== currentScope) {
        currentScope = nextScope;
        records = [];
        loaded = false;
      }
      if (loaded) return records;
      const key = storageKey(currentScope);
      let raw = null;
      if (storage?.get) {
        try { raw = await storage.get(key); } catch {}
      } else if (typeof globalThis !== "undefined" && globalThis.RWDB?.get) {
        try { raw = await globalThis.RWDB.get("kv", key); } catch {}
      }
      if (!raw && typeof sessionStorage !== "undefined") {
        try { raw = JSON.parse(sessionStorage.getItem(key) || "null"); } catch {}
      }
      records = pruneRecords(raw?.records || raw);
      loaded = true;
      return records;
    }

    async function persist() {
      const key = storageKey(currentScope);
      records = pruneRecords(records);
      const payload = { version: 1, scope: currentScope, updatedAt: Date.now(), records };
      if (typeof sessionStorage !== "undefined") {
        try { sessionStorage.setItem(key, JSON.stringify(payload)); } catch {}
      }
      if (storage?.put) {
        await storage.put(key, payload);
      } else if (typeof globalThis !== "undefined" && globalThis.RWDB?.put) {
        await globalThis.RWDB.put("kv", key, payload);
      }
      return payload;
    }

    async function switchScope(nextScope) {
      currentScope = nextScope || "local";
      records = [];
      loaded = false;
      return load(currentScope);
    }

    // Check if an operation is a duplicate replay (survives restarts & network drops).
    // Explicit operationId deduplicates permanently within retention; implicit fingerprint
    // deduplicates within IMPLICIT_REPLAY_WINDOW_MS unless allowRepeat:true.
    async function checkDuplicate({ operationId = "", calls = [], allowRepeat = false, now = Date.now() } = {}) {
      await load();
      const opId = String(operationId || "").trim();
      const fp = canonicalFingerprint(calls);
      if (opId) {
        const hit = records.find(r => r.operationId && r.operationId === opId && r.status !== "rolled_back");
        if (hit) return { duplicate: true, reason: "operation_id_replay", prior: hit };
      }
      if (!allowRepeat && fp) {
        const hit = [...records].reverse().find(r =>
          r.fingerprint === fp &&
          (r.status === "committed" || r.status === "in_progress") &&
          (now - r.at) <= IMPLICIT_REPLAY_WINDOW_MS
        );
        if (hit) return { duplicate: true, reason: "fingerprint_replay", prior: hit };
      }
      return { duplicate: false, fingerprint: fp };
    }

    async function beginOperation({ operationId = "", calls = [], snapshot = null, now = Date.now() } = {}) {
      await load();
      const id = String(operationId || "").trim() || `tx_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const entry = {
        operationId: id,
        fingerprint: canonicalFingerprint(calls),
        scope: currentScope,
        status: "in_progress",
        at: now,
        stepCount: Array.isArray(calls) ? calls.length : 0,
        snapshot: snapshot ? JSON.parse(JSON.stringify(snapshot)) : null,
        results: [],
      };
      records.push(entry);
      await persist();
      return entry;
    }

    async function completeOperation(operationId, { status = "committed", results = [], now = Date.now() } = {}) {
      await load();
      const entry = records.find(r => r.operationId === operationId);
      if (!entry) return null;
      entry.status = status;
      entry.completedAt = now;
      entry.results = Array.isArray(results) ? results.map(r => ({
        tool: r.tool || "",
        ok: !!r.ok,
        saved: !!r.saved,
        pending: !!r.pending,
        skipped: !!r.skipped,
      })) : [];
      await persist();
      return entry;
    }

    // Compensating rollback: invokes caller's restoreFn(snapshot) and marks ledger entry rolled_back.
    async function rollbackOperation(operationId, restoreFn) {
      await load();
      const entry = records.find(r => r.operationId === operationId);
      if (!entry) return { ok: false, reason: "operation_not_found" };
      if (!entry.snapshot) return { ok: false, reason: "no_snapshot_available" };
      if (typeof restoreFn !== "function") return { ok: false, reason: "missing_restore_handler" };
      await restoreFn(JSON.parse(JSON.stringify(entry.snapshot)));
      entry.status = "rolled_back";
      entry.rolledBackAt = Date.now();
      await persist();
      return { ok: true, operationId: entry.operationId, status: "rolled_back" };
    }

    async function listRecent(limit = 20) {
      await load();
      return records.slice(-Math.max(1, Math.min(MAX_RECORDS, Number(limit) || 20)));
    }

    return {
      load,
      switchScope,
      checkDuplicate,
      beginOperation,
      completeOperation,
      rollbackOperation,
      listRecent,
      getScope: () => currentScope,
    };
  }

  return {
    createLedger,
    storageKey,
    canonicalFingerprint,
    IMPLICIT_REPLAY_WINDOW_MS,
    MAX_RECORDS,
  };
});
