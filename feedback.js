// Private problem-report collection (RW-P53). Disabled unless RW_FEEDBACK_FILE names an
// absolute private path. No endpoint reads reports back; the owner reviews the file directly.
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createSecureAppend } = require("./ai-usage");
const { validate } = require("./public/problem-report");

const VALID_STATUSES = new Set(["open", "triaged", "resolved", "wontfix"]);

function createFeedbackStore(file, {publicDir, warn = () => {}, now = () => new Date()} = {}) {
  if (!file) return {enabled:false, submit:async () => ({ok:false, status:503}), list:() => [], setStatus:async () => ({ok:false, status:503})};
  const append = createSecureAppend(file, {publicDir, name:"RW_FEEDBACK_FILE"});
  const statusFile = `${file}.status.json`;
  const seen = new Set();
  let queue = Promise.resolve();

  function readStatusMap() {
    try {
      const raw = JSON.parse(fs.readFileSync(statusFile, "utf8"));
      return raw && typeof raw === "object" ? raw : {};
    } catch { return {}; }
  }

  function list({ status = "", limit = 100 } = {}) {
    let lines = [];
    try { lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean); } catch { return []; }
    const statusMap = readStatusMap();
    const out = [];
    for (const line of lines) {
      let item; try { item = JSON.parse(line); } catch { continue; }
      const st = statusMap[item.id] || { status: "open", note: "", updatedAt: item.received };
      const merged = { ...item, status: st.status, ownerNote: st.note || "", updatedAt: st.updatedAt };
      if (status && merged.status !== status) continue;
      out.push(merged);
    }
    return out.slice(-Math.max(1, Math.min(500, Number(limit) || 100))).reverse();
  }

  async function setStatus(id, status, note = "") {
    const cleanId = String(id || "").trim();
    if (!cleanId || !VALID_STATUSES.has(status)) return { ok: false, status: 400 };
    const map = readStatusMap();
    map[cleanId] = { status, note: String(note || "").slice(0, 300), updatedAt: now().toISOString() };
    try {
      fs.mkdirSync(path.dirname(statusFile), { recursive: true, mode: 0o700 });
      const tmp = `${statusFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(map, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, statusFile);
      return { ok: true, status: 200 };
    } catch { return { ok: false, status: 500 }; }
  }
  async function submit(body) {
    const report = validate(body);
    if (!report) return {ok:false, status:400};
    // Serialize the duplicate check with the append and receipt; simultaneous retries
    // must not both pass the check before either write has completed.
    const write = queue.then(async () => {
      if (seen.has(report.id)) return {ok:true, duplicate:true};
      const entry = {version:1, receivedId:randomUUID(), received:now().toISOString(), ...report};
      await append(entry);
      seen.add(report.id);
      if (seen.size > 5000) seen.delete(seen.values().next().value);
      return {ok:true, duplicate:false};
    });
    queue = write.catch(() => {});
    try { return await write; }
    catch { warn("Problem report could not be written."); return {ok:false, status:500}; }
  }
  return {enabled:true, submit, list, setStatus};
}

module.exports = {createFeedbackStore};
