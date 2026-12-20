"use strict";

const fs = require("node:fs");
const path = require("node:path");

function createAccountPurgeService({
  tombstoneFile = "",
  onPurgeEntitlements = null,
  onPurgeSync = null,
  onPurgeCoachMemory = null,
  now = () => new Date(),
} = {}) {
  const tombstones = new Map();

  function load() {
    if (!tombstoneFile || !path.isAbsolute(tombstoneFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(tombstoneFile, "utf8"));
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw)) tombstones.set(k, v);
      }
    } catch {}
  }

  function save() {
    if (!tombstoneFile || !path.isAbsolute(tombstoneFile)) return;
    fs.mkdirSync(path.dirname(tombstoneFile), { recursive: true, mode: 0o700 });
    const obj = Object.fromEntries(tombstones);
    const tmp = `${tombstoneFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, tombstoneFile);
  }

  load();

  async function purgeAccount({ subject, coachOwner = null } = {}) {
    const id = typeof arguments[0] === "string" ? arguments[0].trim() : String(subject || "").trim();
    const owner = typeof arguments[0] === "string" ? null : coachOwner;
    if (!id) return { ok: false, status: "failed", error: "Authenticated subject required." };

    const deletedAt = now().toISOString();
    const failedStores = [];
    const results = {
      entitlementsPurged: false,
      syncPurged: false,
      coachMemoryPurged: false,
      tombstoneRecorded: false,
    };

    if (typeof onPurgeEntitlements === "function") {
      try {
        results.entitlementsPurged = (await onPurgeEntitlements(id)) === true;
      } catch {
        results.entitlementsPurged = false;
      }
      if (!results.entitlementsPurged) failedStores.push("entitlements");
    }

    if (typeof onPurgeSync === "function") {
      try {
        results.syncPurged = (await onPurgeSync(id)) === true;
      } catch {
        results.syncPurged = false;
      }
      if (!results.syncPurged) failedStores.push("sync");
    }

    if (typeof onPurgeCoachMemory === "function") {
      try {
        results.coachMemoryPurged = (await onPurgeCoachMemory(owner || `device:${id}`)) === true;
      } catch {
        results.coachMemoryPurged = false;
      }
      if (!results.coachMemoryPurged) failedStores.push("coachMemory");
    }

    if (failedStores.length > 0) {
      return {
        ok: false,
        status: "incomplete",
        subject: id,
        failedStores,
        ...results,
      };
    }

    try {
      tombstones.set(id, { deletedAt, reason: "user_requested_deletion" });
      if (owner) tombstones.set(owner, { deletedAt, reason: "user_requested_deletion" });
      save();
      results.tombstoneRecorded = true;
    } catch {
      return {
        ok: false,
        status: "incomplete",
        subject: id,
        failedStores: ["tombstone"],
        ...results,
      };
    }

    return { ok: true, status: "deleted", subject: id, deletedAt, ...results };
  }

  function isDeleted(subject) {
    return tombstones.has(String(subject || "").trim());
  }

  return { purgeAccount, isDeleted };
}

module.exports = { createAccountPurgeService };
