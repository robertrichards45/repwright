"use strict";
// Per-tester access for external TestFlight (owner decision: Option A, invite codes).
//
// Before this, every installed app sent the same built-in key, so anyone who pulled it out of the app could use the
// owner's AI allowance, nobody could be cut off alone, and one tester deleting their account blocked everyone.
// Now the owner makes a one-time invite code for each tester in the Owner Center. The tester types it in the app
// once; the server swaps it for a private token that only that phone holds. AI requests then carry that token, each
// tester gets their own allowance, and the owner can revoke one tester without touching anyone else. When the owner
// retires the shared key, the server stops accepting it and stops handing it to new builds.
//
// Only SHA-256 hashes of codes and tokens are stored, in a private file beside the other owner data (never under
// public/). Codes are single use and expire; redeeming is rate limited per network address.

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, createHash, randomInt } = require("node:crypto");

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I, L, O, 0, 1: easy to read out and type
const CODE_LENGTH = 12;                               // 31^12 ≈ 7.9e17 codes
const INVITE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_INVITES = 200, MAX_TESTERS = 200, LABEL_MAX = 60;
const ACCOUNT_DEVICES = 5, MAX_ACCOUNT_ROWS = 20000;   // accounts: phones per account, and a ceiling on all of them
const TOKEN_PREFIX = "rwt_";
const TOKEN_RE = /^rwt_[A-Za-z0-9_-]{43}$/;
const SEEN_EVERY_MS = 10 * 60 * 1000;
const digest = value => createHash("sha256").update(value).digest("hex");
const identifier = () => randomBytes(9).toString("hex");
const cleanLabel = value => String(value ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);

function normalizeCode(value) {
  const code = String(value ?? "").toUpperCase().replace(/[\s-]/g, "");
  return code.length === CODE_LENGTH && [...code].every(ch => ALPHABET.includes(ch)) ? code : "";
}
function newCode() {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}
const formatCode = code => code.match(/.{4}/g).join("-");
const isTesterToken = value => typeof value === "string" && TOKEN_RE.test(value);

function createTesterAccess(dir, { publicDir, now = Date.now, warn = () => {} } = {}) {
  let file = "", enabled = false;
  let state = { version: 1, sharedKeyRetired: false, invites: [], testers: [] };
  try {
    if (!dir || !path.isAbsolute(dir)) throw Object.assign(new Error("no directory"), { code: "NO_DIR" });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const real = fs.realpathSync(dir);
    if (publicDir) {
      const pub = fs.realpathSync(publicDir);
      if (real === pub || real.startsWith(pub + path.sep)) throw Object.assign(new Error("public directory"), { code: "PUBLIC_DIR" });
    }
    file = path.join(real, "tester-access.json");
    if (fs.existsSync(file)) {
      const info = fs.lstatSync(file);
      if (!info.isFile() || info.nlink !== 1 || info.size > 16000000) throw Object.assign(new Error("invalid file"), { code: "INVALID_FILE" });
      const loaded = JSON.parse(fs.readFileSync(file, "utf8"));
      if (loaded?.version !== 1 || !Array.isArray(loaded.invites) || !Array.isArray(loaded.testers)) throw Object.assign(new Error("invalid state"), { code: "INVALID_STATE" });
      state = { version: 1, sharedKeyRetired: loaded.sharedKeyRetired === true,
        invites: loaded.invites.filter(row => row && /^[a-f0-9]{64}$/.test(row.hash) && /^[a-f0-9]{18}$/.test(row.id)),
        testers: loaded.testers.filter(row => row && /^[a-f0-9]{64}$/.test(row.hash) && /^[a-f0-9]{18}$/.test(row.id)) };
    }
    enabled = true;
  } catch (error) { warn("Tester invites unavailable:", error.code || "invalid configuration"); }
  if (!enabled) return { enabled: false, sharedKeyRetired: false, testerFor: () => null };

  function save(next) {
    const temp = `${file}.${identifier()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
      state = next;
    } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  const copy = () => ({ ...state, invites: [...state.invites], testers: [...state.testers] });
  const inviteStatus = row => row.redeemedAt ? "used" : row.revokedAt ? "cancelled" : row.expiresAt <= now() ? "expired" : "open";
  const testerById = id => state.testers.find(row => row.id === id) || null;

  return {
    enabled: true,
    get sharedKeyRetired() { return state.sharedKeyRetired; },

    // Owner: make a one-time code for one tester. The code is returned once and never stored in readable form.
    createInvite(label) {
      const name = cleanLabel(label);
      if (!name) return { ok: false, error: "Add the tester's name so you know whose code it is." };
      const next = copy();
      // Drop finished invites older than 30 days so the list stays short.
      next.invites = next.invites.filter(row => inviteStatus(row) === "open" || (row.redeemedAt || row.revokedAt || row.expiresAt) > now() - 30 * 864e5);
      if (next.invites.filter(row => inviteStatus(row) === "open").length >= MAX_INVITES) return { ok: false, error: "Too many open invites. Cancel some first." };
      const code = newCode(), createdAt = now();
      const row = { id: identifier(), hash: digest(code), label: name, createdAt, expiresAt: createdAt + INVITE_MS };
      next.invites.push(row);
      save(next);
      return { ok: true, code: formatCode(code), invite: { id: row.id, label: name, createdAt, expiresAt: row.expiresAt, status: "open" } };
    },
    cancelInvite(id) {
      const row = state.invites.find(item => item.id === id);
      if (!row || inviteStatus(row) !== "open") return false;
      const next = copy();
      next.invites = next.invites.map(item => item.id === id ? { ...item, revokedAt: now() } : item);
      save(next);
      return true;
    },

    // Tester: swap a code for a private token. Wrong, used, cancelled and expired codes all get the same answer.
    redeem(code, label = "") {
      const normal = normalizeCode(code);
      if (!normal) return { ok: false };
      const hash = digest(normal);
      const invite = state.invites.find(row => row.hash === hash);
      if (!invite || inviteStatus(invite) !== "open") return { ok: false };
      const next = copy();
      next.testers = next.testers.filter(row => !row.revokedAt || row.revokedAt > now() - 30 * 864e5);
      if (next.testers.filter(row => !row.revokedAt && !row.accountId).length >= MAX_TESTERS) return { ok: false, full: true };
      const token = TOKEN_PREFIX + randomBytes(32).toString("base64url"), at = now();
      const tester = { id: identifier(), hash: digest(token), label: invite.label, device: cleanLabel(label).slice(0, 30), createdAt: at, lastSeenAt: at, inviteId: invite.id };
      next.testers.push(tester);
      next.invites = next.invites.map(row => row.id === invite.id ? { ...row, redeemedAt: at, testerId: tester.id } : row);
      save(next);
      return { ok: true, token, tester: { id: tester.id, label: tester.label } };
    },

    // Every AI request: which tester (if any) this token belongs to. Revoked testers get nothing.
    testerFor(token) {
      if (!isTesterToken(token)) return null;
      const hash = digest(token);
      const row = state.testers.find(item => item.hash === hash && !item.revokedAt);
      if (!row) return null;
      if (now() - (row.lastSeenAt || 0) > SEEN_EVERY_MS) {
        try {
          const next = copy();
          next.testers = next.testers.map(item => item.id === row.id ? { ...item, lastSeenAt: now() } : item);
          save(next);
        } catch { /* last-seen is a convenience; access still works */ }
      }
      return { id: row.id, label: row.label, ...(row.accountId ? { accountId: row.accountId } : {}) };
    },
    // Signed-in accounts get AI access automatically (owner, 2026-12-23): no invite code. Each phone signed in to
    // the account gets its own token; they share the account's AI allowance, and an account keeps at most
    // ACCOUNT_DEVICES active phones (the oldest is turned off when another signs in).
    issueForAccount(accountId, label = "", device = "") {
      const account = String(accountId || "");
      if (!/^[A-Za-z0-9_:-]{4,80}$/.test(account)) return { ok: false };
      const next = copy();
      next.testers = next.testers.filter(row => !row.revokedAt || row.revokedAt > now() - 30 * 864e5);
      const mine = next.testers.filter(row => row.accountId === account && !row.revokedAt).sort((a, b) => a.createdAt - b.createdAt);
      const drop = new Set(mine.slice(0, Math.max(0, mine.length - (ACCOUNT_DEVICES - 1))).map(row => row.id));
      if (drop.size) next.testers = next.testers.map(row => drop.has(row.id) ? { ...row, revokedAt: now() } : row);
      if (next.testers.filter(row => !row.revokedAt && row.accountId).length >= MAX_ACCOUNT_ROWS) return { ok: false, full: true };
      const token = TOKEN_PREFIX + randomBytes(32).toString("base64url"), at = now();
      const tester = { id: identifier(), hash: digest(token), label: cleanLabel(label) || "Account", device: cleanLabel(device).slice(0, 30),
        createdAt: at, lastSeenAt: at, accountId: account };
      next.testers.push(tester);
      save(next);
      return { ok: true, token, tester: { id: tester.id, label: tester.label, accountId: account } };
    },
    // An account was deleted or signed out everywhere: its phones lose AI access at once.
    revokeAccount(accountId) {
      const account = String(accountId || "");
      if (!state.testers.some(row => row.accountId === account && !row.revokedAt)) return 0;
      const next = copy();
      let count = 0;
      next.testers = next.testers.map(row => row.accountId === account && !row.revokedAt ? (count++, { ...row, revokedAt: now() }) : row);
      save(next);
      return count;
    },
    revokeTester(id) {
      const row = testerById(id);
      if (!row || row.revokedAt) return false;
      const next = copy();
      next.testers = next.testers.map(item => item.id === id ? { ...item, revokedAt: now() } : item);
      save(next);
      return true;
    },
    setSharedKeyRetired(retired) {
      save({ ...copy(), sharedKeyRetired: retired === true });
      return state.sharedKeyRetired;
    },

    // Owner Center view: names, dates and status only. No codes, tokens or hashes.
    list() {
      return {
        sharedKeyRetired: state.sharedKeyRetired,
        invites: state.invites.map(row => ({ id: row.id, label: row.label, createdAt: row.createdAt, expiresAt: row.expiresAt, status: inviteStatus(row), redeemedAt: row.redeemedAt || null }))
          .sort((a, b) => b.createdAt - a.createdAt),
        testers: state.testers.map(row => ({ id: row.id, label: row.label, device: row.device || "", account: !!row.accountId, createdAt: row.createdAt, lastSeenAt: row.lastSeenAt || row.createdAt, revoked: !!row.revokedAt, revokedAt: row.revokedAt || null }))
          .sort((a, b) => (a.revoked - b.revoked) || b.lastSeenAt - a.lastSeenAt),
      };
    },
  };
}

module.exports = { createTesterAccess, normalizeCode, isTesterToken, formatCode, ALPHABET, CODE_LENGTH };
