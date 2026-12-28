"use strict";

// Server-side durable, account-isolated persistent AI Coach memory store.
// Uses built-in Node 24 SQLite (DatabaseSync) — zero extra dependencies.
// Follows the repository's account-sync-contract rules:
//   - Owner ID is ALWAYS supplied by authenticated server identity, never by request JSON.
//   - Every SQL query scopes by `owner = ?`.
//   - Deletes use tombstones so offline devices cannot resurrect deleted memories.
//   - Idempotent operation receipts prevent duplicate writes on retries.
//   - Passwords use scrypt + random salt; session tokens are stored only as SHA-256 hashes.

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, createHash, scryptSync, timingSafeEqual } = require("node:crypto");
const Engine = require("./public/coach-memory-engine");

let DatabaseSync;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch (err) {
  if (err.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw err;
}

const SESSION_COOKIE = "__Host-rw-acct";
const SESSION_COOKIE_LOCAL = "rw-acct";
const SESSION_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_MESSAGES_PER_CONV = 400;
const MAX_CONVS_PER_OWNER = 150;
const MAX_MEMORIES_PER_OWNER = Engine.MAX_MEMORIES || 200;

const validOwner = v => typeof v === "string" && /^[A-Za-z0-9:_-]{2,128}$/.test(v);
const validId = v => typeof v === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(v);
const validEmail = v => typeof v === "string" && v.length >= 5 && v.length <= 160 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());
const validToken = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
const sha256 = v => createHash("sha256").update(String(v)).digest("hex");
const randomToken = () => randomBytes(32).toString("base64url");
const randomId = (prefix = "id") => `${prefix}_${randomBytes(12).toString("hex")}`;

function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(String(password), salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHex) {
  if (typeof password !== "string" || typeof salt !== "string" || typeof expectedHex !== "string") return false;
  const actual = Buffer.from(scryptSync(password, salt, 64).toString("hex"), "hex");
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Recovery codes: 80 random bits, no look-alike characters (0/O, 1/I/L, U). Stored only as a hash.
const RECOVERY_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
function newRecoveryCode() {
  let out = "";
  while (out.length < 17) for (const byte of randomBytes(32)) if (byte < 240 && out.length < 17) out += RECOVERY_ALPHABET[byte % 30];
  return `${out.slice(0, 5)}-${out.slice(5, 9)}-${out.slice(9, 13)}-${out.slice(13)}`;
}
const recoveryHash = (accountId, code) => sha256(`recovery:${accountId}:${String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "")}`);

function readCookie(headers, name) {
  const cookies = String(headers?.cookie || "").split(";").map(p => p.trim());
  const hits = cookies.filter(p => p.startsWith(name + "="));
  return hits.length === 1 ? hits[0].slice(name.length + 1) : "";
}

function formatSessionCookie(name, value, ms, { secure = true } = {}) {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${Math.floor(ms / 1000)}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function createCoachMemoryStore(dbFile, { publicDir, now = Date.now, warn = () => {} } = {}) {
  if (!DatabaseSync) {
    warn("Coach memory store disabled: node:sqlite unavailable");
    return { enabled: false };
  }
  if (!dbFile || typeof dbFile !== "string" || !path.isAbsolute(dbFile)) {
    return { enabled: false };
  }
  try {
    const dir = path.dirname(dbFile);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const directory = fs.lstatSync(dir);
    if (!directory.isDirectory() || directory.isSymbolicLink() ||
        (process.platform !== "win32" && (directory.mode & 0o077))) {
      throw new Error("Coach memory requires a private dedicated directory");
    }
    if (publicDir && fs.existsSync(publicDir)) {
      const realDir = fs.realpathSync(dir);
      const realPub = fs.realpathSync(publicDir);
      if (realDir === realPub || realDir.startsWith(realPub + path.sep)) {
        throw new Error("Coach memory database must live outside public/");
      }
    }
    // Make the SQLite file private before it is opened. The private parent also
    // protects WAL and SHM sidecars; never follow database file aliases.
    try { fs.closeSync(fs.openSync(dbFile, "wx", 0o600)); }
    catch (err) { if (err.code !== "EEXIST") throw err; }
    const file = fs.lstatSync(dbFile);
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 ||
        (process.platform !== "win32" && (file.mode & 0o077))) {
      throw new Error("Coach memory database must be a private regular file");
    }
  } catch (err) {
    warn("Coach memory store disabled:", err.message);
    return { enabled: false };
  }

  const db = new DatabaseSync(dbFile);
  db.exec("PRAGMA busy_timeout = 5000;");
  try { db.exec("PRAGMA journal_mode = WAL;"); } catch {}
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      email_norm TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS apple_accounts (
      apple_sub TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS recovery_codes (
      account_id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      device_label TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS memories (
      owner TEXT NOT NULL,
      id TEXT NOT NULL,
      category TEXT NOT NULL,
      kind TEXT NOT NULL,
      scope TEXT NOT NULL,
      text TEXT NOT NULL,
      entity_key TEXT,
      priority INTEGER NOT NULL,
      status TEXT NOT NULL,
      source TEXT NOT NULL,
      channel TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      supersedes TEXT,
      superseded_by TEXT,
      until_day TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      revision INTEGER NOT NULL CHECK(revision > 0),
      deleted INTEGER NOT NULL CHECK(deleted IN (0, 1)),
      PRIMARY KEY (owner, id)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_memories_owner_status ON memories(owner, deleted, status, updated_at);

    CREATE TABLE IF NOT EXISTS conversations (
      owner TEXT NOT NULL,
      id TEXT NOT NULL,
      day TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      decisions_json TEXT NOT NULL,
      pending_json TEXT NOT NULL,
      weight_decisions_json TEXT NOT NULL,
      workout_changes_json TEXT NOT NULL,
      mentioned_exercises_json TEXT NOT NULL,
      topics_json TEXT NOT NULL,
      channels_json TEXT NOT NULL,
      turn_count INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      revision INTEGER NOT NULL CHECK(revision > 0),
      deleted INTEGER NOT NULL CHECK(deleted IN (0, 1)),
      PRIMARY KEY (owner, id)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_conversations_owner_updated ON conversations(owner, deleted, updated_at);

    CREATE TABLE IF NOT EXISTS messages (
      owner TEXT NOT NULL,
      id TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      channel TEXT NOT NULL CHECK(channel IN ('text', 'voice')),
      local_only INTEGER NOT NULL CHECK(local_only IN (0, 1)),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (owner, id)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_messages_owner_conv ON messages(owner, conversation_id, created_at);

    CREATE TABLE IF NOT EXISTS active_chat (
      owner TEXT PRIMARY KEY,
      conversation_id TEXT,
      updated_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS receipts (
      owner TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (owner, operation_id)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS sync_meta (
      owner TEXT PRIMARY KEY,
      memory_revision INTEGER NOT NULL DEFAULT 0,
      conversation_revision INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    ) STRICT;
  `);

  let txDepth = 0;

  // Ensure sync_meta context row exists immediately for every new owner
  function ensureContextMeta(owner) {
    if (!owner) return;
    // Use an UPSERT so it's safe to call often
    db.prepare(`
      INSERT INTO sync_meta (owner, memory_revision, conversation_revision, updated_at)
      VALUES (?, 0, 0, ?)
      ON CONFLICT(owner) DO NOTHING
    `).run(owner, now());
  }

  function withTx(fn) {
    if (txDepth > 0) {
      const sp = `sp_${txDepth}`;
      txDepth++;
      db.exec(`SAVEPOINT ${sp}`);
      try {
        const out = fn();
        db.exec(`RELEASE SAVEPOINT ${sp}`);
        return out;
      } catch (err) {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
        throw err;
      } finally {
        txDepth--;
      }
    }
    txDepth++;
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    } finally {
      txDepth--;
    }
  }

  function bumpMeta(owner, field) {
    ensureContextMeta(owner);
    const ts = now();
    const row = db.prepare("SELECT memory_revision, conversation_revision FROM sync_meta WHERE owner = ?").get(owner);
    const memRev = (row?.memory_revision || 0) + (field === "memory" ? 1 : 0);
    const convRev = (row?.conversation_revision || 0) + (field === "conversation" ? 1 : 0);
    db.prepare(`
      INSERT INTO sync_meta (owner, memory_revision, conversation_revision, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(owner) DO UPDATE SET
        memory_revision = excluded.memory_revision,
        conversation_revision = excluded.conversation_revision,
        updated_at = excluded.updated_at
    `).run(owner, memRev, convRev, ts);
    return field === "memory" ? memRev : convRev;
  }

  function getMeta(owner) {
    ensureContextMeta(owner);
    const row = db.prepare("SELECT memory_revision, conversation_revision, updated_at FROM sync_meta WHERE owner = ?").get(owner);
    return row
      ? { memoryRevision: row.memory_revision, conversationRevision: row.conversation_revision, updatedAt: row.updated_at }
      : { memoryRevision: 0, conversationRevision: 0, updatedAt: 0 };
  }

  function parseJsonArray(raw) {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  function rowToMemory(r) {
    if (!r) return null;
    if (r.deleted) {
      return { id: r.id, deleted: true, revision: r.revision, updated: r.updated_at };
    }
    return {
      id: r.id,
      category: r.category,
      kind: r.kind,
      scope: r.scope,
      text: r.text,
      entityKey: r.entity_key || null,
      priority: r.priority,
      status: r.status,
      source: r.source,
      channel: r.channel,
      tags: parseJsonArray(r.tags_json),
      ...(r.supersedes ? { supersedes: r.supersedes } : {}),
      ...(r.superseded_by ? { supersededBy: r.superseded_by } : {}),
      ...(r.until_day ? { until: r.until_day } : {}),
      created: r.created_at,
      updated: r.updated_at,
      revision: r.revision,
    };
  }

  function rowToConversation(r) {
    if (!r) return null;
    if (r.deleted) {
      return { id: r.id, deleted: true, revision: r.revision, updatedAt: r.updated_at };
    }
    return {
      id: r.id,
      day: r.day,
      title: r.title,
      summary: r.summary,
      decisions: parseJsonArray(r.decisions_json),
      pending: parseJsonArray(r.pending_json),
      weightDecisions: parseJsonArray(r.weight_decisions_json),
      workoutChanges: parseJsonArray(r.workout_changes_json),
      mentionedExercises: parseJsonArray(r.mentioned_exercises_json),
      topics: parseJsonArray(r.topics_json),
      channels: parseJsonArray(r.channels_json),
      turnCount: r.turn_count,
      startedAt: r.started_at,
      updatedAt: r.updated_at,
      revision: r.revision,
    };
  }

  function writeMemoryRow(owner, m, revision, deleted = 0) {
    db.prepare(`
      INSERT INTO memories (
        owner, id, category, kind, scope, text, entity_key, priority, status, source, channel,
        tags_json, supersedes, superseded_by, until_day, created_at, updated_at, revision, deleted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner, id) DO UPDATE SET
        category = excluded.category,
        kind = excluded.kind,
        scope = excluded.scope,
        text = excluded.text,
        entity_key = excluded.entity_key,
        priority = excluded.priority,
        status = excluded.status,
        source = excluded.source,
        channel = excluded.channel,
        tags_json = excluded.tags_json,
        supersedes = excluded.supersedes,
        superseded_by = excluded.superseded_by,
        until_day = excluded.until_day,
        updated_at = excluded.updated_at,
        revision = excluded.revision,
        deleted = excluded.deleted
    `).run(
      owner,
      m.id,
      m.category || "note",
      m.kind || "note",
      m.scope || "permanent",
      deleted ? "" : Engine.clean(m.text),
      deleted ? null : m.entityKey || null,
      m.priority || 1,
      deleted ? "deleted" : m.status || "active",
      m.source || "you",
      m.channel || "ui",
      deleted ? "[]" : JSON.stringify(Array.isArray(m.tags) ? m.tags.slice(0, 12) : []),
      m.supersedes || null,
      m.supersededBy || null,
      deleted ? null : m.until || null,
      m.created || now(),
      m.updated || now(),
      revision,
      deleted
    );
  }

  function checkReceipt(owner, operationId, fingerprint) {
    if (!operationId || !validId(operationId)) return null;
    const row = db.prepare("SELECT fingerprint, result_json FROM receipts WHERE owner = ? AND operation_id = ?").get(owner, operationId);
    if (!row) return null;
    if (row.fingerprint !== fingerprint) return { status: "operation_mismatch" };
    return JSON.parse(row.result_json);
  }

  function saveReceipt(owner, operationId, fingerprint, result) {
    if (!operationId || !validId(operationId)) return;
    db.prepare("INSERT OR REPLACE INTO receipts (owner, operation_id, fingerprint, result_json, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(owner, operationId, fingerprint, JSON.stringify(result), now());
  }

  // --- Accounts & Sessions ---

  function registerAccount({ email, password, displayName = "" }) {
    if (!validEmail(email)) return { ok: false, error: "Enter a valid email address." };
    if (typeof password !== "string" || password.length < 8 || password.length > 200) {
      return { ok: false, error: "Password must be at least 8 characters." };
    }
    const emailNorm = email.trim().toLowerCase();
    const existing = db.prepare("SELECT id FROM accounts WHERE email_norm = ?").get(emailNorm);
    if (existing) return { ok: false, error: "An account with this email already exists." };
    const id = randomId("acct");
    const ts = now();
    const { salt, hash } = hashPassword(password);
    const name = Engine.clean(displayName || emailNorm.split("@")[0], 60);
    db.prepare("INSERT INTO accounts (id, email_norm, display_name, password_hash, password_salt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, emailNorm, name, hash, salt, ts, ts);
    return { ok: true, account: { id, email: emailNorm, displayName: name, createdAt: ts } };
  }

  function authenticateAccount({ email, password }) {
    if (!validEmail(email) || typeof password !== "string") return { ok: false, error: "Invalid email or password." };
    const emailNorm = email.trim().toLowerCase();
    const row = db.prepare("SELECT id, email_norm, display_name, password_hash, password_salt, created_at FROM accounts WHERE email_norm = ?").get(emailNorm);
    if (!row || !verifyPassword(password, row.password_salt, row.password_hash)) {
      return { ok: false, error: "Invalid email or password." };
    }
    return { ok: true, account: { id: row.id, email: row.email_norm, displayName: row.display_name, createdAt: row.created_at } };
  }

  // One working recovery code per account; making a new one ends the old one. The plain code is returned once.
  function issueRecoveryCode(accountId) {
    const code = newRecoveryCode();
    db.prepare("INSERT OR REPLACE INTO recovery_codes (account_id, code_hash, created_at) VALUES (?, ?, ?)").run(accountId, recoveryHash(accountId, code), now());
    return code;
  }

  // Forgotten password: email + recovery code. Signs out every device, and the used code stops working.
  function resetPasswordWithCode({ email, code, password }) {
    const wrong = { ok: false, error: "That email and recovery code don't match." };
    if (typeof password !== "string" || password.length < 8 || password.length > 200) return { ok: false, invalid: true, error: "Password must be at least 8 characters." };
    if (!validEmail(email) || typeof code !== "string" || code.length > 60) return wrong;
    const row = db.prepare("SELECT a.id, a.email_norm, a.display_name, a.created_at, r.code_hash FROM accounts a LEFT JOIN recovery_codes r ON r.account_id = a.id WHERE a.email_norm = ?").get(email.trim().toLowerCase());
    const expected = Buffer.from(row?.code_hash || sha256(randomToken()), "hex"), actual = Buffer.from(recoveryHash(row?.id || "none", code), "hex");
    if (!timingSafeEqual(actual, expected) || !row) return wrong;
    const { salt, hash } = hashPassword(password);
    return withTx(() => {
      db.prepare("UPDATE accounts SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?").run(hash, salt, now(), row.id);
      db.prepare("DELETE FROM sessions WHERE account_id = ?").run(row.id);
      return { ok: true, account: { id: row.id, email: row.email_norm, displayName: row.display_name, createdAt: row.created_at }, recoveryCode: issueRecoveryCode(row.id) };
    });
  }

  // Sign in with Apple (already verified by apple-identity.js): the account linked to this Apple ID, else the account
  // with the same Apple-verified email, else a new account. Apple accounts have no password; a random one is stored
  // so the email/password sign-in can't open them.
  function accountForApple({ sub, email = "", emailVerified = false, displayName = "" }) {
    if (typeof sub !== "string" || !/^[A-Za-z0-9._-]{6,120}$/.test(sub)) return { ok: false, error: "Sign in with Apple didn't work." };
    const pick = id => db.prepare("SELECT id, email_norm, display_name, created_at FROM accounts WHERE id = ?").get(id);
    const shape = row => ({ id: row.id, email: row.email_norm, displayName: row.display_name, createdAt: row.created_at });
    const linked = db.prepare("SELECT account_id FROM apple_accounts WHERE apple_sub = ?").get(sub);
    if (linked) { const row = pick(linked.account_id); if (row) return { ok: true, account: shape(row), created: false }; }
    const ts = now();
    const emailNorm = emailVerified && validEmail(email) ? email.trim().toLowerCase() : "";
    let row = emailNorm ? db.prepare("SELECT id, email_norm, display_name, created_at FROM accounts WHERE email_norm = ?").get(emailNorm) : null;
    let created = false;
    if (!row) {
      const id = randomId("acct");
      const placeholder = emailNorm || `apple-${createHash("sha256").update(sub).digest("hex").slice(0, 24)}@users.beyondrep`;
      const { salt, hash } = hashPassword(randomToken());
      const name = Engine.clean(displayName || (emailNorm ? emailNorm.split("@")[0] : "BeyondRep athlete"), 60);
      db.prepare("INSERT INTO accounts (id, email_norm, display_name, password_hash, password_salt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, placeholder, name, hash, salt, ts, ts);
      row = pick(id); created = true;
    }
    db.prepare("INSERT OR REPLACE INTO apple_accounts (apple_sub, account_id, created_at) VALUES (?, ?, ?)").run(sub, row.id, ts);
    return { ok: true, account: shape(row), created };
  }

  function createSession(accountId, deviceLabel = "Browser") {
    const token = randomToken();
    const ts = now();
    const expiresAt = ts + SESSION_MS;
    const label = Engine.clean(deviceLabel, 40) || "Browser";
    db.prepare("INSERT INTO sessions (token_hash, account_id, device_label, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(sha256(token), accountId, label, ts, expiresAt);
    return { token, expiresAt };
  }

  function getSessionAccount(headers) {
    const raw = readCookie(headers, SESSION_COOKIE) || readCookie(headers, SESSION_COOKIE_LOCAL);
    if (!validToken(raw)) return null;
    const ts = now();
    const row = db.prepare(`
      SELECT a.id, a.email_norm, a.display_name, s.expires_at, s.token_hash
      FROM sessions s
      JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = ?
    `).get(sha256(raw));
    if (!row || row.expires_at <= ts) {
      if (row) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(row.token_hash);
      return null;
    }
    return { id: row.id, owner: `acct:${row.id}`, email: row.email_norm, displayName: row.display_name };
  }

  function destroySession(headers) {
    const raw = readCookie(headers, SESSION_COOKIE) || readCookie(headers, SESSION_COOKIE_LOCAL);
    if (validToken(raw)) {
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(raw));
    }
  }

  function sessionCookieHeader(token, { secure = true } = {}) {
    return formatSessionCookie(secure ? SESSION_COOKIE : SESSION_COOKIE_LOCAL, token, SESSION_MS, { secure });
  }

  function clearSessionCookieHeader({ secure = true } = {}) {
    return formatSessionCookie(secure ? SESSION_COOKIE : SESSION_COOKIE_LOCAL, "", 0, { secure });
  }

  // --- Memories ---

  function listMemories(owner, { includeSuperseded = false, includeDeleted = false, sinceRevision = 0 } = {}) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    const clauses = ["owner = ?"];
    const params = [owner];
    if (!includeDeleted) clauses.push("deleted = 0");
    if (!includeSuperseded && !includeDeleted) clauses.push("status = 'active'");
    if (Number.isSafeInteger(sinceRevision) && sinceRevision > 0) {
      clauses.push("revision > ?");
      params.push(sinceRevision);
    }
    const rows = db.prepare(`SELECT * FROM memories WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC, id ASC`).all(...params);
    return rows.map(rowToMemory);
  }

  function upsertMemory(owner, input, { operationId } = {}) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    const ts = now();
    const fingerprint = sha256(JSON.stringify(["upsert_mem", input]));
    return withTx(() => {
      const replayed = checkReceipt(owner, operationId, fingerprint);
      if (replayed) return { ...replayed, replayed: true };

      const existingRows = db.prepare("SELECT * FROM memories WHERE owner = ? AND deleted = 0").all(owner).map(rowToMemory);
      if (existingRows.filter(e => e.status === "active").length >= MAX_MEMORIES_PER_OWNER && !input.id) {
        return { ok: false, status: "full", error: "Coach memory is full. Delete an older note first." };
      }
      const res = Engine.upsertMemory(existingRows, input, ts);
      if (!res.ok) {
        const out = { ok: false, status: res.reason, entry: res.entry || null };
        saveReceipt(owner, operationId, fingerprint, out);
        return out;
      }

      const rev = bumpMeta(owner, "memory");
      writeMemoryRow(owner, res.entry, rev, 0);
      if (res.action === "superseded" && Array.isArray(res.supersededIds)) {
        for (const sid of res.supersededIds) {
          const old = res.list.find(e => e.id === sid);
          if (old) writeMemoryRow(owner, old, rev, 0);
        }
      }
      const out = {
        ok: true,
        status: res.action,
        entry: { ...res.entry, revision: rev },
        supersededIds: res.supersededIds || [],
        revision: rev,
      };
      saveReceipt(owner, operationId, fingerprint, out);
      return out;
    });
  }

  function updateMemory(owner, id, changes = {}, { operationId } = {}) {
    if (!validOwner(owner) || !validId(id)) throw new TypeError("Invalid owner or memory ID.");
    const ts = now();
    const fingerprint = sha256(JSON.stringify(["update_mem", id, changes]));
    return withTx(() => {
      const replayed = checkReceipt(owner, operationId, fingerprint);
      if (replayed) return { ...replayed, replayed: true };

      const row = db.prepare("SELECT * FROM memories WHERE owner = ? AND id = ? AND deleted = 0").get(owner, id);
      if (!row) return { ok: false, status: "not_found" };
      const current = rowToMemory(row);
      const next = Engine.normalizeMemory({
        ...current,
        ...(changes.text != null ? { text: changes.text } : {}),
        ...(changes.kind != null ? { kind: changes.kind } : {}),
        ...(changes.category != null ? { category: changes.category } : {}),
        ...(changes.scope != null ? { scope: changes.scope } : {}),
        ...(changes.until === null ? { until: undefined, scope: "permanent" } : changes.until != null ? { until: changes.until, scope: "temporary" } : {}),
        ...(changes.priority != null ? { priority: changes.priority } : {}),
        ...(changes.status != null && ["active", "superseded"].includes(changes.status) ? { status: changes.status } : {}),
        updated: ts,
      }, ts);
      if (!next) return { ok: false, status: "invalid" };
      if (next.scope === "permanent") delete next.until;
      const rev = bumpMeta(owner, "memory");
      writeMemoryRow(owner, next, rev, 0);
      const out = { ok: true, status: "updated", entry: { ...next, revision: rev }, revision: rev };
      saveReceipt(owner, operationId, fingerprint, out);
      return out;
    });
  }

  function deleteMemory(owner, id, { operationId } = {}) {
    if (!validOwner(owner) || !validId(id)) throw new TypeError("Invalid owner or memory ID.");
    const ts = now();
    const fingerprint = sha256(JSON.stringify(["delete_mem", id]));
    return withTx(() => {
      const replayed = checkReceipt(owner, operationId, fingerprint);
      if (replayed) return { ...replayed, replayed: true };

      const row = db.prepare("SELECT * FROM memories WHERE owner = ? AND id = ?").get(owner, id);
      if (!row || row.deleted) return { ok: false, status: "not_found" };
      const rev = bumpMeta(owner, "memory");
      writeMemoryRow(owner, { id, created: row.created_at, updated: ts }, rev, 1);
      const out = { ok: true, status: "deleted", id, revision: rev };
      saveReceipt(owner, operationId, fingerprint, out);
      return out;
    });
  }

  // --- Conversations & Unified Voice/Text Transcripts ---

  function appendMessages(owner, conversationId, messages, { channel = "text" } = {}) {
    if (!validOwner(owner) || !validId(conversationId)) throw new TypeError("Invalid owner or conversation ID.");
    const list = Array.isArray(messages) ? messages : [messages];
    const ts = now();
    return withTx(() => {
      let inserted = 0;
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO messages (owner, id, conversation_id, role, content, channel, local_only, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of list.slice(0, 100)) {
        if (!m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string") continue;
        const text = m.content.trim().slice(0, 4000);
        if (!text) continue;
        const msgId = validId(m.id || m.mid) ? (m.id || m.mid) : randomId("msg");
        const ch = m.channel === "voice" || channel === "voice" ? "voice" : "text";
        const localOnly = m.local === true ? 1 : 0;
        const res = stmt.run(owner, msgId, conversationId, m.role, text, ch, localOnly, Number(m.at || m.createdAt) || ts);
        inserted += Number(res.changes || 0);
      }

      // Enforce per-conversation retention cap (delete oldest beyond limit)
      const countRow = db.prepare("SELECT COUNT(*) as c FROM messages WHERE owner = ? AND conversation_id = ?").get(owner, conversationId);
      if (countRow && countRow.c > MAX_MESSAGES_PER_CONV) {
        const drop = countRow.c - MAX_MESSAGES_PER_CONV;
        db.prepare(`
          DELETE FROM messages WHERE owner = ? AND conversation_id = ? AND id IN (
            SELECT id FROM messages WHERE owner = ? AND conversation_id = ? ORDER BY created_at ASC, id ASC LIMIT ?
          )
        `).run(owner, conversationId, owner, conversationId, drop);
      }

      db.prepare(`
        INSERT INTO active_chat (owner, conversation_id, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(owner) DO UPDATE SET conversation_id = excluded.conversation_id, updated_at = excluded.updated_at
      `).run(owner, conversationId, ts);

      return { ok: true, inserted, conversationId };
    });
  }

  function getConversationMessages(owner, conversationId, { limit = 50, includeLocal = false } = {}) {
    if (!validOwner(owner) || !validId(conversationId)) throw new TypeError("Invalid owner or conversation ID.");
    const cap = Math.max(1, Math.min(200, Number(limit) || 50));
    const rows = db.prepare(`
      SELECT id, role, content, channel, local_only, created_at
      FROM messages
      WHERE owner = ? AND conversation_id = ? ${includeLocal ? "" : "AND local_only = 0"}
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(owner, conversationId, cap);
    return rows.reverse().map(r => ({
      id: r.id,
      role: r.role,
      content: r.content,
      channel: r.channel,
      ...(r.local_only ? { local: true } : {}),
      at: r.created_at,
    }));
  }

  function saveConversationSummary(owner, input = {}, { operationId } = {}) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    const ts = now();
    const convId = validId(input.id) ? input.id : randomId("conv");
    const fingerprint = sha256(JSON.stringify(["save_conv", convId, input]));
    return withTx(() => {
      const replayed = checkReceipt(owner, operationId, fingerprint);
      if (replayed) return { ...replayed, replayed: true };

      const existing = db.prepare("SELECT * FROM conversations WHERE owner = ? AND id = ?").get(owner, convId);
      const msgs = Array.isArray(input.messages) && input.messages.length
        ? input.messages
        : getConversationMessages(owner, convId, { limit: 120, includeLocal: false });

      const summaryObj = input.summary && typeof input.summary === "string" && !msgs.length
        ? {
            id: convId,
            day: input.day && /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? input.day : new Date(ts).toISOString().slice(0, 10),
            title: Engine.clean(input.title || "Coach conversation", 72),
            summary: Engine.clean(input.summary, Engine.MAX_SUMMARY),
            decisions: Array.isArray(input.decisions) ? input.decisions.map(x => Engine.clean(x, 120)).filter(Boolean).slice(0, 8) : [],
            pending: Array.isArray(input.pending) ? input.pending.map(x => Engine.clean(x, 120)).filter(Boolean).slice(0, 5) : [],
            weightDecisions: Array.isArray(input.weightDecisions) ? input.weightDecisions.map(x => Engine.clean(x, 120)).filter(Boolean).slice(0, 6) : [],
            workoutChanges: Array.isArray(input.workoutChanges) ? input.workoutChanges.map(x => Engine.clean(x, 120)).filter(Boolean).slice(0, 6) : [],
            mentionedExercises: Array.isArray(input.mentionedExercises) ? input.mentionedExercises.map(x => Engine.clean(x, 40)).filter(Boolean).slice(0, 8) : [],
            topics: Array.isArray(input.topics) ? input.topics.map(x => Engine.clean(x, 32)).filter(Boolean).slice(0, 10) : [],
            channels: Array.isArray(input.channels) ? [...new Set(input.channels.filter(c => c === "text" || c === "voice"))] : ["text"],
            turnCount: Math.max(0, Number(input.turnCount) || 0),
            startedAt: Number(input.startedAt || existing?.started_at) || ts,
            updatedAt: ts,
          }
        : Engine.summarizeConversation(msgs, {
            id: convId,
            startedAt: input.startedAt || existing?.started_at || ts,
            updatedAt: ts,
            channels: [...(existing ? parseJsonArray(existing.channels_json) : []), ...(input.channels || [])],
            existingSummary: existing ? rowToConversation(existing) : null,
            changes: input.changes || [],
          });

      if (!summaryObj) return { ok: false, status: "empty" };
      const rev = bumpMeta(owner, "conversation");
      db.prepare(`
        INSERT INTO conversations (
          owner, id, day, title, summary, decisions_json, pending_json, weight_decisions_json,
          workout_changes_json, mentioned_exercises_json, topics_json, channels_json,
          turn_count, started_at, updated_at, revision, deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        ON CONFLICT(owner, id) DO UPDATE SET
          day = excluded.day,
          title = excluded.title,
          summary = excluded.summary,
          decisions_json = excluded.decisions_json,
          pending_json = excluded.pending_json,
          weight_decisions_json = excluded.weight_decisions_json,
          workout_changes_json = excluded.workout_changes_json,
          mentioned_exercises_json = excluded.mentioned_exercises_json,
          topics_json = excluded.topics_json,
          channels_json = excluded.channels_json,
          turn_count = excluded.turn_count,
          updated_at = excluded.updated_at,
          revision = excluded.revision,
          deleted = 0
      `).run(
        owner,
        summaryObj.id,
        summaryObj.day,
        summaryObj.title,
        summaryObj.summary,
        JSON.stringify(summaryObj.decisions),
        JSON.stringify(summaryObj.pending),
        JSON.stringify(summaryObj.weightDecisions),
        JSON.stringify(summaryObj.workoutChanges),
        JSON.stringify(summaryObj.mentionedExercises),
        JSON.stringify(summaryObj.topics),
        JSON.stringify(summaryObj.channels),
        summaryObj.turnCount,
        summaryObj.startedAt,
        summaryObj.updatedAt,
        rev
      );

      // Enforce per-owner conversation cap
      const countRow = db.prepare("SELECT COUNT(*) as c FROM conversations WHERE owner = ? AND deleted = 0").get(owner);
      if (countRow && countRow.c > MAX_CONVS_PER_OWNER) {
        const drop = countRow.c - MAX_CONVS_PER_OWNER;
        const stale = db.prepare("SELECT id FROM conversations WHERE owner = ? AND deleted = 0 ORDER BY updated_at ASC LIMIT ?").all(owner, drop);
        for (const s of stale) {
          db.prepare("UPDATE conversations SET deleted = 1, summary = '', revision = ? WHERE owner = ? AND id = ?").run(rev, owner, s.id);
          db.prepare("DELETE FROM messages WHERE owner = ? AND conversation_id = ?").run(owner, s.id);
        }
      }

      const out = { ok: true, status: existing ? "updated" : "created", conversation: { ...summaryObj, revision: rev }, revision: rev };
      saveReceipt(owner, operationId, fingerprint, out);
      return out;
    });
  }

  function listConversations(owner, { limit = 30, includeDeleted = false, sinceRevision = 0 } = {}) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    const clauses = ["owner = ?"];
    const params = [owner];
    if (!includeDeleted) clauses.push("deleted = 0");
    if (Number.isSafeInteger(sinceRevision) && sinceRevision > 0) {
      clauses.push("revision > ?");
      params.push(sinceRevision);
    }
    const cap = Math.max(1, Math.min(100, Number(limit) || 30));
    params.push(cap);
    const rows = db.prepare(`SELECT * FROM conversations WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT ?`).all(...params);
    return rows.map(rowToConversation);
  }

  function deleteConversation(owner, conversationId) {
    if (!validOwner(owner) || !validId(conversationId)) throw new TypeError("Invalid owner or conversation ID.");
    return withTx(() => {
      const row = db.prepare("SELECT id FROM conversations WHERE owner = ? AND id = ? AND deleted = 0").get(owner, conversationId);
      if (!row) return { ok: false, status: "not_found" };
      const rev = bumpMeta(owner, "conversation");
      db.prepare("UPDATE conversations SET deleted = 1, title = '', summary = '', decisions_json = '[]', pending_json = '[]', weight_decisions_json = '[]', workout_changes_json = '[]', updated_at = ?, revision = ? WHERE owner = ? AND id = ?")
        .run(now(), rev, owner, conversationId);
      db.prepare("DELETE FROM messages WHERE owner = ? AND conversation_id = ?").run(owner, conversationId);
      return { ok: true, status: "deleted", id: conversationId, revision: rev };
    });
  }

  function getActiveChat(owner) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    const row = db.prepare("SELECT conversation_id, updated_at FROM active_chat WHERE owner = ?").get(owner);
    if (!row?.conversation_id) return { conversationId: null, messages: [] };
    const messages = getConversationMessages(owner, row.conversation_id, { limit: 60, includeLocal: false });
    return { conversationId: row.conversation_id, updatedAt: row.updated_at, messages };
  }

  function startNewChat(owner, { previousConversationId, messages, changes, channels } = {}) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    const ts = now();
    const newConvId = randomId("conv");
    return withTx(() => {
      let archived = null;
      if (previousConversationId && validId(previousConversationId)) {
        const res = saveConversationSummary(owner, {
          id: previousConversationId,
          messages,
          changes,
          channels,
        });
        if (res.ok) archived = res.conversation;
      } else if (Array.isArray(messages) && messages.length) {
        const res = saveConversationSummary(owner, { messages, changes, channels });
        if (res.ok) archived = res.conversation;
      }
      db.prepare(`
        INSERT INTO active_chat (owner, conversation_id, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(owner) DO UPDATE SET conversation_id = excluded.conversation_id, updated_at = excluded.updated_at
      `).run(owner, newConvId, ts);
      return { ok: true, conversationId: newConvId, archived };
    });
  }

  // Retrieve relevant memories + summarized conversations for a prompt without dumping full history.
  function retrieveForPrompt(owner, { query = "", activeWorkoutText = "", maxChars = Engine.MAX_PROMPT_CHARS } = {}) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    const memories = listMemories(owner, { includeSuperseded: false, includeDeleted: false });
    const conversations = listConversations(owner, { limit: 40 });
    const retrieved = Engine.retrieveContext({ memories, conversations, query, activeWorkoutText, today: new Date(now()), maxChars });
    const promptBlock = Engine.buildPromptBlock({ memories, conversations, query, activeWorkoutText, today: new Date(now()), maxChars });
    return { ...retrieved, promptBlock, meta: getMeta(owner) };
  }

  function getSnapshot(owner, { includeSuperseded = true, includeDeleted = false } = {}) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    return {
      meta: getMeta(owner),
      memories: listMemories(owner, { includeSuperseded, includeDeleted }),
      conversations: listConversations(owner, { limit: 50, includeDeleted }),
      activeChat: getActiveChat(owner),
    };
  }

  // Clear ALL memories & conversations for this owner ONLY (never affects any other account!).
  function wipeOwnerData(owner) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    return withTx(() => {
      db.prepare("DELETE FROM memories WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM conversations WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM messages WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM active_chat WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM receipts WHERE owner = ?").run(owner);
      bumpMeta(owner, "memory");
      bumpMeta(owner, "conversation");
      return { ok: true, status: "wiped" };
    });
  }

  function deleteAccountCompletely(owner) {
    if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner.");
    return withTx(() => {
      db.prepare("DELETE FROM memories WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM conversations WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM messages WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM active_chat WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM receipts WHERE owner = ?").run(owner);
      db.prepare("DELETE FROM sync_meta WHERE owner = ?").run(owner);
      let acctRem = 0;
      if (owner.startsWith("acct:")) {
        const acctId = owner.slice("acct:".length);
        db.prepare("DELETE FROM sessions WHERE account_id = ?").run(acctId);
        db.prepare("DELETE FROM accounts WHERE id = ?").run(acctId);
        acctRem =
          db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?").get(acctId).n +
          db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE id = ?").get(acctId).n;
      }
      const rem =
        acctRem +
        db.prepare("SELECT COUNT(*) AS n FROM memories WHERE owner = ?").get(owner).n +
        db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE owner = ?").get(owner).n +
        db.prepare("SELECT COUNT(*) AS n FROM messages WHERE owner = ?").get(owner).n +
        db.prepare("SELECT COUNT(*) AS n FROM active_chat WHERE owner = ?").get(owner).n +
        db.prepare("SELECT COUNT(*) AS n FROM receipts WHERE owner = ?").get(owner).n +
        db.prepare("SELECT COUNT(*) AS n FROM sync_meta WHERE owner = ?").get(owner).n;
      return { ok: rem === 0, status: rem === 0 ? "deleted" : "incomplete", verifiedZeroRemaining: rem === 0 };
    });
  }

  return {
    enabled: true,
    ensureContextMeta,
    close: () => db.close(),
    registerAccount,
    accountForApple,
    authenticateAccount,
    issueRecoveryCode,
    resetPasswordWithCode,
    createSession,
    getSessionAccount,
    destroySession,
    sessionCookieHeader,
    clearSessionCookieHeader,
    getMeta,
    getSnapshot,
    listMemories,
    upsertMemory,
    updateMemory,
    deleteMemory,
    appendMessages,
    getConversationMessages,
    saveConversationSummary,
    listConversations,
    deleteConversation,
    getActiveChat,
    startNewChat,
    retrieveForPrompt,
    wipeOwnerData,
    deleteAccountCompletely,
    SESSION_COOKIE,
    SESSION_COOKIE_LOCAL,
  };
}

module.exports = { createCoachMemoryStore, SESSION_COOKIE, SESSION_COOKIE_LOCAL };
