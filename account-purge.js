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
    try {
      fs.mkdirSync(path.dirname(tombstoneFile), { recursive: true, mode: 0o700 });
      const obj = Object.fromEntries(tombstones);
      const tmp = `${tombstoneFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, tombstoneFile);
    } catch {}
  }

  load();

  async function purgeAccount(subject) {
    const id = String(subject || "").trim();
    if (!id) return { ok: false, error: "Authenticated subject required." };
    const deletedAt = now().toISOString();
    const results = {
      entitlementsPurged: false,
      syncPurged: false,
      coachMemoryPurged: false,
      tombstoneRecorded: false,
    };

    if (typeof onPurgeEntitlements === "function") {
      try {
        results.entitlementsPurged = Boolean(await onPurgeEntitlements(id));
      } catch {}
    }
    if (typeof onPurgeSync === "function") {
      try {
        results.syncPurged = Boolean(await onPurgeSync(id));
      } catch {}
    }
    if (typeof onPurgeCoachMemory === "function") {
      try {
        results.coachMemoryPurged = Boolean(await onPurgeCoachMemory(id));
      } catch {}
    }

    tombstones.set(id, { deletedAt, reason: "user_requested_deletion" });
    save();
    results.tombstoneRecorded = true;
    return { ok: true, subject: id, deletedAt, ...results };
  }

  function isDeleted(subject) {
    return tombstones.has(String(subject || "").trim());
  }

  return { purgeAccount, isDeleted };
}

module.exports = { createAccountPurgeService };
