"use strict";

// Private, account-isolated copies of the same backup the app saves to Files.
// - The owner always comes from the verified server session, never from the request.
// - A copy never overwrites another: each upload is a new version, so a nearly empty phone can't replace a full history.
// - Kept per account: the newest KEEP copies, plus the one with the most workouts.
// Platform-neutral: any client that can produce the backup JSON (iPhone, web, later Android) can use it.
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { promisify } = require("node:util");
const zlib = require("node:zlib");
const Integrity = require("./public/backup-integrity");

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);
let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); }
catch (err) { if (err.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw err; }

const KEEP = 5;
const MAX_JSON = 12e6;
const MIN_FREE_BYTES = 200 * 1024 * 1024;
const validOwner = v => typeof v === "string" && /^acct:[A-Za-z0-9_-]{2,120}$/.test(v);
const validId = v => typeof v === "string" && /^cb_[a-f0-9]{24}$/.test(v);

function freeBytes(dir) {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return Infinity; }
}

function createCloudBackupStore(dbFile, { publicDir, now = Date.now, warn = () => {}, free = freeBytes, keep = KEEP } = {}) {
  if (!DatabaseSync || !dbFile || typeof dbFile !== "string" || !path.isAbsolute(dbFile)) return { enabled: false };
  const dir = path.dirname(dbFile);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const d = fs.lstatSync(dir);
    if (!d.isDirectory() || d.isSymbolicLink() || (process.platform !== "win32" && (d.mode & 0o077)))
      throw new Error("Cloud backup requires a private dedicated directory");
    if (publicDir && fs.existsSync(publicDir)) {
      const real = fs.realpathSync(dir), pub = fs.realpathSync(publicDir);
      if (real === pub || real.startsWith(pub + path.sep)) throw new Error("Cloud backups must live outside public/");
    }
    try { fs.closeSync(fs.openSync(dbFile, "wx", 0o600)); } catch (err) { if (err.code !== "EEXIST") throw err; }
    const f = fs.lstatSync(dbFile);
    if (!f.isFile() || f.isSymbolicLink() || f.nlink !== 1 || (process.platform !== "win32" && (f.mode & 0o077)))
      throw new Error("Cloud backup database must be a private regular file");
  } catch (err) {
    warn("Cloud backup disabled:", err.message);
    return { enabled: false };
  }
  const db = new DatabaseSync(dbFile);
  // Deleted health and training data is overwritten and its space returned, not left in free pages.
  db.exec("PRAGMA auto_vacuum = FULL; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 5000;");
  db.exec(`CREATE TABLE IF NOT EXISTS backups (
    owner TEXT NOT NULL, id TEXT NOT NULL, created_at INTEGER NOT NULL, device TEXT NOT NULL,
    sessions INTEGER NOT NULL, programs INTEGER NOT NULL, bytes INTEGER NOT NULL, checksum TEXT NOT NULL,
    data BLOB NOT NULL, PRIMARY KEY (owner, id)) STRICT;
    CREATE INDEX IF NOT EXISTS idx_backups_owner ON backups(owner, created_at);`);

  const need = owner => { if (!validOwner(owner)) throw new TypeError("Invalid authenticated owner."); };
  const row = r => ({ id: r.id, at: r.created_at, device: r.device, sessions: r.sessions, programs: r.programs, bytes: r.bytes });
  const list = owner => {
    need(owner);
    return db.prepare("SELECT id, created_at, device, sessions, programs, bytes FROM backups WHERE owner = ? ORDER BY created_at DESC, rowid DESC").all(owner).map(row);
  };

  // stillAllowed is checked after the slow work, so a sign-out or account deletion during an upload saves nothing.
  async function save(owner, backup, { device = "", stillAllowed = () => true } = {}) {
    need(owner);
    if (backup?.app !== "Repwright" || backup.version !== 1 || !Array.isArray(backup.programs) || !Array.isArray(backup.sessions) || !backup.integrity)
      return { ok: false, status: 400, error: "This isn’t a supported BeyondRep backup." };
    // Same checks the app runs before a restore: a copy that couldn't be restored is refused now, not discovered later.
    try { await Integrity.verify(backup); }
    catch { return { ok: false, status: 400, error: "The backup didn’t pass its safety check. Nothing was saved." }; }
    const text = JSON.stringify(backup);
    if (Buffer.byteLength(text) > MAX_JSON) return { ok: false, status: 413, error: "This backup is too large for cloud backup. Save it to Files instead." };
    const data = await gzip(text);
    if (free(dir) - data.length < MIN_FREE_BYTES) {
      warn("Cloud backup refused: storage is nearly full");
      return { ok: false, status: 507, error: "Cloud backup is full right now. Save a backup to Files instead." };
    }
    if (!stillAllowed()) return { ok: false, status: 401, error: "Sign in again to back up." };
    const id = "cb_" + randomBytes(12).toString("hex");
    db.exec("BEGIN IMMEDIATE");
    try {
      const last = db.prepare("SELECT MAX(created_at) AS at FROM backups WHERE owner = ?").get(owner).at || 0;
      db.prepare("INSERT INTO backups (owner, id, created_at, device, sessions, programs, bytes, checksum, data) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(owner, id, Math.max(now(), last + 1), String(device).replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0, 40) || "Device",
          backup.sessions.length, backup.programs.length, data.length, backup.integrity.value, data);
      const rows = list(owner);
      const fullest = rows.reduce((best, r) => r.sessions > best.sessions ? r : best);
      for (const r of rows.slice(keep)) if (r.id !== fullest.id) db.prepare("DELETE FROM backups WHERE owner = ? AND id = ?").run(owner, r.id);
      db.exec("COMMIT");
    } catch (err) { try { db.exec("ROLLBACK"); } catch {} throw err; }
    return { ok: true, saved: list(owner).find(r => r.id === id) };
  }

  async function read(owner, id) {
    need(owner);
    if (!validId(id)) return null;
    const r = db.prepare("SELECT data FROM backups WHERE owner = ? AND id = ?").get(owner, id);
    return r ? await gunzip(r.data, { maxOutputLength: MAX_JSON + 1024 }) : null;
  }

  function purgeOwner(owner) {
    need(owner);
    db.prepare("DELETE FROM backups WHERE owner = ?").run(owner);
    return db.prepare("SELECT COUNT(*) AS n FROM backups WHERE owner = ?").get(owner).n === 0;
  }

  return { enabled: true, list, save, read, purgeOwner, close: () => db.close() };
}

const NO_STORE = { "Cache-Control": "no-store" };

// resolveOwner(req) returns {owner} from the verified session. Swapping the account system only changes that function.
function createCloudBackupRoutes(store, { send, readBody, sameOrigin, allowRate, resolveOwner, isDeleted = () => false } = {}) {
  const json = (res, code, body) => { send(res, code, body, "application/json", NO_STORE); return true; };
  return async function handle(req, res, p) {
    if (p !== "/api/cloud-backup" && !p.startsWith("/api/cloud-backup/")) return false;
    if (!store.enabled) return req.method === "GET" && p === "/api/cloud-backup" ? json(res, 200, { enabled: false, signedIn: false })
      : json(res, 503, { error: "Cloud backup isn’t available on this server." });
    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0];
    if (allowRate && !allowRate(ip)) return json(res, 429, { error: "Too many backup requests. Try again in a minute." });
    if (req.method !== "GET" && !sameOrigin(req)) return json(res, 403, { error: "Cross-site requests are not allowed." });
    const owner = () => { const o = resolveOwner(req)?.owner; return o && !isDeleted(o) ? o : null; };
    const me = owner();
    if (!me) return p === "/api/cloud-backup" && req.method === "GET" ? json(res, 200, { enabled: true, signedIn: false })
      : json(res, 401, { error: "Sign in to use cloud backup." });
    // The app names the account it believes it is using, so switching accounts in another tab can't mix histories.
    const claimed = req.headers["x-rw-memory-scope"];
    if ((claimed || p !== "/api/cloud-backup" || req.method !== "GET") && claimed !== me)
      return json(res, 409, { error: "Your account changed. Refresh before continuing." });
    if (p === "/api/cloud-backup") {
      if (req.method === "GET") return json(res, 200, { enabled: true, signedIn: true, scope: me, backups: store.list(me) });
      if (req.method === "POST") {
        let body;
        try { body = await readBody(req, MAX_JSON + 4096); }
        catch (err) { return json(res, err?.message === "too large" ? 413 : 400, { error: "The backup couldn’t be read. Nothing was saved." }); }
        const out = await store.save(me, body?.backup, { device: body?.device, stillAllowed: () => owner() === me });
        return json(res, out.ok ? 201 : out.status, out.ok ? { ok: true, saved: out.saved, backups: store.list(me) } : { error: out.error });
      }
      if (req.method === "DELETE") return store.purgeOwner(me) ? json(res, 200, { ok: true, backups: [] }) : json(res, 500, { error: "Some copies couldn’t be deleted. Try again." });
      return json(res, 405, { error: "Not allowed." });
    }
    const id = p.slice("/api/cloud-backup/".length);
    if (req.method !== "GET") return json(res, 405, { error: "Not allowed." });
    const data = await store.read(me, id);
    if (!data) return json(res, 404, { error: "That backup is no longer available." });
    return json(res, 200, data);
  };
}

module.exports = { createCloudBackupStore, createCloudBackupRoutes, KEEP };
