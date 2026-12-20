// Central live-sandbox diagnostics (TestFlight QA directive). Testers' apps send sanitized technical events in
// batches; this appends them to a private file next to the problem-report file and aggregates them for the Owner
// Center. Disabled (503) unless a private directory is available. Reading requires the owner key.
const fs = require("node:fs");
const path = require("node:path");
const { timingSafeEqual } = require("node:crypto");
const { createSecureAppend } = require("./ai-usage");
const D = require("./public/diagnostics");
const { planRepairs } = require("./repair-manager");

const MAX_FILE = 24 * 1024 * 1024, MAX_EVENTS = 200000;

function createDiagnosticsStore(dir, {publicDir, ownerKey = "", warn = () => {}, now = () => Date.now()} = {}) {
  if (!dir || !path.isAbsolute(dir)) return {enabled:false, ownerReady:false};
  const file = path.join(dir, "diagnostics.jsonl"), statusFile = path.join(dir, "diagnostics-status.json");
  let append;
  try { append = createSecureAppend(file, {publicDir, name:"diagnostics file"}); }
  catch (error) { warn("Diagnostics disabled:", error.message); return {enabled:false, ownerReady:false}; }
  let events = null, seen = new Set(), bytes = 0, queue = Promise.resolve();
  function load() {
    if (events) return events;
    events = [];
    try {
      const text = fs.readFileSync(file, "utf8"); bytes = Buffer.byteLength(text);
      const cutoff = now() - D.RETENTION_DAYS * 864e5;
      for (const line of text.split("\n")) {
        if (!line) continue;
        try {
          const ev = JSON.parse(line);
          if (ev && ev.id && ev.at >= cutoff && !seen.has(ev.id)) {
            seen.add(ev.id);
            events.push(D.scrubStoredError(ev));
          }
        } catch {}
      }
    } catch {}
    if (events.length > MAX_EVENTS) events = events.slice(-MAX_EVENTS);
    return events;
  }
  function statuses() { try { return JSON.parse(fs.readFileSync(statusFile, "utf8")) || {}; } catch { return {}; } }
  // Accepts a batch; returns the ids stored or already stored, so the app can drop exactly those from its queue.
  async function submit(body) {
    const list = Array.isArray(body?.events) ? body.events.slice(0, D.MAX_BATCH) : null;
    if (!list || !list.length) return {ok:false, status:400};
    const write = queue.then(async () => {
      load();
      const acked = [], fresh = [];
      for (const raw of list) {
        const ev = D.sanitize(raw, now());
        if (!ev || !raw?.id || ev.id !== String(raw.id)) continue;     // ids are required so retries can't duplicate
        acked.push(ev.id);
        if (seen.has(ev.id)) continue;
        seen.add(ev.id); fresh.push(ev);
      }
      if (fresh.length) {
        const lines = fresh.map(ev => JSON.stringify({...ev, received:now()}));
        const size = lines.reduce((n, l) => n + l.length + 1, 0);
        if (bytes + size > MAX_FILE) return {ok:false, status:507};
        for (const l of lines) await append(JSON.parse(l));
        bytes += size; events.push(...fresh.map((ev, i) => JSON.parse(lines[i])));
      }
      return {ok:true, acked};
    });
    queue = write.catch(() => {});
    try { return await write; } catch { warn("Diagnostics batch could not be written."); return {ok:false, status:500}; }
  }
  function ownerOk(key) {
    if (!ownerKey || typeof key !== "string" || !key) return false;
    const a = Buffer.from(key), b = Buffer.from(ownerKey);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  function report(query = {}) {
    const all = load().filter(e => e.at >= now() - D.RETENTION_DAYS * 864e5), st = statuses();
    const env = query.env === "all" ? "all" : D.ENVIRONMENTS.includes(query.env) ? query.env : "non_automated";
    // Client-reported environments are QA context, never proof of a real person or store install.
    const real = all.filter(e => env === "all" || (env === "non_automated" ? e.env !== "automated" : e.env === env));
    const environmentOverview = Object.fromEntries(D.ENVIRONMENTS.map(name => {
      const events = all.filter(e => e.env === name);
      return [name, {...D.overview(events, {now:now()}), events:events.length}];
    }));
    const filters = {statuses:st, build:query.build || "", feature:query.feature || "", severity:query.severity || "", platform:query.platform || "", now:now()};
    const issues = D.aggregate(real, filters).map(({samples, ...i}) => ({...i, samples:samples.slice(-3)}));
    const firstSeen = new Map();
    for (const e of real) if (e.build) firstSeen.set(e.build, Math.min(firstSeen.get(e.build) ?? Infinity, e.at));
    const builds = [...firstSeen.keys()].sort((a,b) => firstSeen.get(a) - firstSeen.get(b));
    const comparison = builds.length >= 2 ? D.compareBuilds(real, builds[builds.length - 2], builds[builds.length - 1], {statuses:st}) : null;
    const features = {};
    for (const f of D.FEATURES) {
      const evs = real.filter(e => e.feature === f);
      const failures = evs.filter(D.isFailure);
      features[f] = evs.length ? {events:evs.length, failures:failures.length, environmental:evs.filter(e => e.class === "environment").length, recovered:evs.filter(e => e.class === "recovered" || e.recovered === true).length} : null;
    }
    return {generated:now(), totalEvents:real.length, automatedEvents:all.filter(e => e.env === "automated").length,
      environment:env, environmentOverview, overview:D.overview(real, {now:now()}), features, issues, builds, comparison,
      platforms:[...new Set(real.map(e => e.platform).filter(Boolean))].sort()};
  }
  async function setStatus(id, status, note = "") {
    if (!/^[a-z._]+#[a-z0-9]+$/.test(String(id)) || !["new", "investigating", "assigned", "fix-in-progress", "resolved", "wont-fix"].includes(status)) return {ok:false, status:400};
    const st = statuses();
    st[id] = {status, note:D.redact(note, 300), at:now()};
    try { fs.writeFileSync(statusFile + ".tmp", JSON.stringify(st), {mode:0o600}); fs.renameSync(statusFile + ".tmp", statusFile); }
    catch { return {ok:false, status:500}; }
    return {ok:true};
  }
  function directive(id) {
    const issue = D.aggregate(load(), {statuses:statuses(), now:now()}).find(i => i.id === id);
    return issue ? D.repairDirective(issue) : null;
  }
  function repairQueue({ regressionRegistry = {}, dispatchConfigured = false } = {}) {
    return planRepairs(load(), { statuses: statuses(), now: now(), regressionRegistry, dispatchConfigured });
  }
  return {enabled:true, ownerReady:!!ownerKey, submit, ownerOk, report, setStatus, directive, repairQueue, rawEvents:() => load().slice(), rawStatuses:() => statuses()};
}

module.exports = {createDiagnosticsStore};
