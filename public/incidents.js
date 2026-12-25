// BeyondRep incident journal (BR3-20). Pure functions shared by the app and tests: record what went wrong without
// the owner having to remember it, group repeats, track repair status, and export a redacted report.
// Device-local and bounded. No workout, meal, health, transcript, audio, photo, location or credential content.
(function (root) {
  "use strict";
  const VERSION = 1, MAX_GROUPS = 80, MAX_SAMPLES = 10, RETENTION_DAYS = 90;
  const STATUSES = ["new", "investigating", "confirmed", "fix-in-progress", "awaiting-regression", "resolved", "reopened"];
  const SEVERITY = {info:0, warn:1, error:2, critical:3};
  // Known event codes. Anything else is recorded as "app.unknown" so a typo can't hide an incident.
  const CODES = {
    "app.error":{area:"app", severity:"error", label:"Unexpected app error"},
    "app.rejection":{area:"app", severity:"error", label:"Unhandled background failure"},
    "app.unknown":{area:"app", severity:"warn", label:"Unclassified event"},
    "native.crash":{area:"app", severity:"critical", label:"The app closed unexpectedly"},
    "save.failed":{area:"data", severity:"critical", label:"A save to this device failed"},
    "save.unverified":{area:"data", severity:"critical", label:"A save couldn’t be confirmed"},
    "data.invariant":{area:"data", severity:"critical", label:"Stored totals don’t match the logged sets"},
    "coach.change_failed":{area:"coach", severity:"error", label:"A confirmed Coach change wasn’t saved"},
    "coach.action_queue_full":{area:"coach", severity:"error", label:"Coach could not queue another change"},
    "command.duplicate":{area:"coach", severity:"warn", label:"A command arrived twice and was ignored"},
    "voice.cutoff":{area:"voice", severity:"error", label:"Coach stopped mid-conversation"},
    "voice.playback":{area:"voice", severity:"warn", label:"Spoken reply stopped early"},
    "ai.stalled":{area:"ai", severity:"warn", label:"An AI request took too long"},
    "ai.provider":{area:"ai", severity:"warn", label:"The AI provider refused or failed"},
    "journal.reset":{area:"app", severity:"warn", label:"The incident journal was unreadable and was reset"},
    "startup.failed":{area:"app", severity:"error", label:"BeyondRep didn’t finish starting"},
    "startup.recovered":{area:"app", severity:"warn", label:"Start-up needed an automatic retry"},
    "startup.slow":{area:"app", severity:"warn", label:"Start-up was slow"},
  };
  const CAUSES = ["code", "connectivity", "audio-route", "os-interruption", "permissions", "provider", "storage", "unknown"];

  // Technical detail only. Quoted text, emails, keys, passcodes, long numbers and URL queries are removed.
  function redact(text, max = 240) {
    return String(text ?? "").replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/https?:\/\/[^\s?#]+[?#]\S*/g, m => m.replace(/[?#].*$/, "?…"))
      .replace(/(["“‘'`])(?:(?!\1).){2,}\1/g, "[text removed]")
      .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{10,}\b/g, "[key removed]")
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[email removed]")
      .replace(/\b(?:passcode|password|pass|token|bearer)\s*[:=]?\s*\S+/gi, "[credential removed]")
      .replace(/\b\d{6,}\b/g, "[number removed]")
      .replace(/\s+/g, " ").trim().slice(0, max);
  }
  const token = (v, re, max = 60) => typeof v === "string" && re.test(v) && v.length <= max ? v : "";

  // Error messages can contain private records without quotation marks. Keep
  // known technical labels only; the cause, outcome and duration are structured.
  function automaticDetail(code, raw) {
    if (typeof raw !== "string") return "";
    if (["app.error","app.rejection","save.failed"].includes(code)) {
      const name = raw.split(":",1)[0];
      return /^(?:Error|DOMException|EvalError|RangeError|ReferenceError|SyntaxError|TypeError|URIError|AggregateError|AbortError|ConstraintError|DataCloneError|DataError|InvalidStateError|NetworkError|NotAllowedError|NotFoundError|QuotaExceededError|ReadOnlyError|SecurityError|TimeoutError|TransactionInactiveError|UnknownError|VersionError)$/.test(name) ? name : "";
    }
    if (code === "voice.cutoff") {
      const status = /^provider-error ([45]\d{2})(?:\s|$)/.exec(raw)?.[1];
      return status ? "Voice provider HTTP " + status : /^Voice provider HTTP [45]\d{2}$/.test(raw) ? raw : "";
    }
    if (code === "data.invariant" && /^\d{1,2} of \d{1,2} recent workouts have a stored volume that doesn't match their sets$/.test(raw)) return raw;
    if (code === "journal.reset" && raw === "stored journal unreadable") return raw;
    if (code.startsWith("startup.") && /^(?:script:[\w.-]{1,40}|slow|storage|\d{1,3}(?:\.\d)? s (?:cold|warm))$/.test(raw)) return raw;
    return "";
  }

  // Why a Coach conversation ended. Deliberate endings are not incidents (returns null). Otherwise a likely cause,
  // a confidence and the alternatives that the evidence doesn't rule out; never "confirmed".
  function classifyCutoff(e = {}) {
    if (["user-end", "idle", "limit", "muted", "paused", "sheet-closed", "navigated"].includes(e.reason)) return null;
    const alt = new Set(CAUSES.filter(c => c !== "unknown"));
    const pick = (cause, confidence, why, rule = []) => ({cause, confidence, why, alternatives:[...alt].filter(c => c !== cause && !rule.includes(c)).slice(0, 3)});
    if (e.storageError) return pick("storage", "high", "A storage write failed at the same moment.");
    if (e.jsError) return pick("code", "medium", "An app error was recorded just before the voice ended.", ["permissions"]);
    if (e.reason === "background" || e.hidden) return pick("os-interruption", e.callInterrupted ? "high" : "medium", "BeyondRep left the foreground (call, lock or app switch).", ["code"]);
    if (e.audioRouteChanged) return pick("audio-route", e.online === false ? "low" : "medium", "The audio device changed (for example Bluetooth headphones connected or disconnected).");
    if (e.reason === "microphone-ended") return {cause:"unknown",confidence:"low",why:"The microphone stream stopped. The browser did not report why.",alternatives:["audio-route","permissions","os-interruption"]};
    if (e.online === false || e.wentOffline) return pick("connectivity", "high", "The device reported it was offline.", ["provider"]);
    if (e.reason === "provider-error" || e.providerStatus >= 400) {
      const quota = e.providerStatus === 429;
      return pick("provider", quota ? "high" : "medium", quota ? "The provider reported a rate or quota limit." : "The voice service ended the conversation with an error.");
    }
    if (["pause", "stalled", "waiting", "error"].includes(e.audioEvent))
      return pick("audio-route", "medium", "The playback element reported an audio interruption before the voice session ended.");
    if (e.reason === "permission") return pick("permissions", "high", "Microphone permission was denied or revoked.", ["connectivity"]);
    if (e.reason === "peer-failed" || e.reason === "channel-closed" || e.reason === "network") return pick("connectivity", "low", "The connection dropped without an offline signal; Wi-Fi/cellular handoff is most likely.");
    if (e.reason === "connect-timeout") return pick("connectivity", "low", "The voice connection didn’t finish within 30 seconds.");
    return {cause:"unknown", confidence:"low", why:"No evidence points to one cause.", alternatives:["connectivity", "provider", "code"]};
  }

  function fingerprintOf(event) {
    const def = CODES[event.code] ? event.code : "app.unknown";
    const where = token(event.where, /^[\w.:/-]+$/, 80).replace(/:\d+$/, "");   // file:line → file (line changes every build)
    return [def, token(event.screen, /^[a-z0-9-]+$/, 40) || "-", where || token(event.cause, /^[a-z-]+$/, 20) || "-"].join("|");
  }
  const empty = () => ({version:VERSION, groups:{}});
  // Throws on anything that isn't a readable journal; the app then resets it and records journal.reset.
  function normalize(raw) {
    if (raw == null) return empty();
    if (typeof raw !== "object" || raw.version !== VERSION || !raw.groups || typeof raw.groups !== "object" || Array.isArray(raw.groups)) throw Error("unreadable journal");
    const groups = {};
    for (const [fp, g] of Object.entries(raw.groups).slice(0, MAX_GROUPS * 2)) {
      if (!g || typeof g !== "object" || !CODES[g.code] || !STATUSES.includes(g.status) || !Number.isFinite(g.firstSeen) || !Number.isFinite(g.lastSeen) || !Number.isInteger(g.count)) throw Error("unreadable incident");
      groups[fp] = {...g, samples:Array.isArray(g.samples) ? g.samples.slice(-MAX_SAMPLES).map(s => ({...s, detail:automaticDetail(g.code,s?.detail)})) : [], history:Array.isArray(g.history) ? g.history.slice(-30) : [], versions:Array.isArray(g.versions) ? g.versions.slice(-10) : []};
    }
    return {version:VERSION, groups};
  }
  function prune(journal, now) {
    const cutoff = now - RETENTION_DAYS * 864e5, out = {...journal.groups};
    for (const [fp, g] of Object.entries(out)) if (g.lastSeen < cutoff) delete out[fp];
    const list = Object.values(out);
    if (list.length > MAX_GROUPS) {
      // Drop resolved first, then the least severe and oldest.
      list.sort((a, b) => Number(b.status === "resolved") - Number(a.status === "resolved") || SEVERITY[a.severity] - SEVERITY[b.severity] || a.lastSeen - b.lastSeen);
      for (const g of list.slice(0, list.length - MAX_GROUPS)) delete out[g.fp];
    }
    return {version:VERSION, groups:out};
  }
  // Record one event. Returns {journal, group, isNew, reopened} without mutating the input.
  function add(journal, event, now = Date.now()) {
    const code = CODES[event?.code] ? event.code : "app.unknown", def = CODES[code];
    const fp = fingerprintOf({...event, code});
    const groups = {...journal.groups}, old = groups[fp];
    const build = token(event.build, /^[\w.+-]+$/, 40) || "unknown";
    const sample = {at:now, build, session:token(event.session, /^[a-z0-9]+$/, 24), op:token(event.op, /^[\w.-]+$/, 40),
      platform:token(event.platform, /^[a-z]+$/, 12), os:token(event.os, /^[\w. ]+$/, 30), screen:token(event.screen, /^[a-z0-9-]+$/, 40),
      online:event.online === true ? true : event.online === false ? false : null, network:token(event.network, /^[\w-]+$/, 16),
      route:token(event.route, /^[a-z-]+$/, 20), duration:Number.isFinite(event.duration) ? Math.round(event.duration) : null,
      reason:token(event.terminationReason || event.reason, /^[a-z0-9_.-]+$/, 40), stage:token(event.stage, /^[a-z-]+$/, 32), providerEvent:token(event.providerEvent, /^[a-z0-9_.-]+$/, 80),
      providerCode:token(event.providerCode, /^[a-z0-9_.-]+$/, 40), providerStatus:Number.isInteger(event.providerStatus) ? event.providerStatus : null,
      connectionState:token(event.connectionState, /^[a-z-]+$/, 24), audioEvent:token(event.audioEvent, /^[a-z-]+$/, 24),
      bargeIn:event.bargeIn === true, bargeReason:token(event.bargeReason, /^[a-z-]+$/, 32),
      outputMs:Number.isFinite(event.outputMs) ? Math.max(0, Math.min(3600000, Math.round(event.outputMs))) : null,
      audioRecoveryCount:Number.isInteger(event.audioRecoveryCount) ? Math.max(0, Math.min(20, event.audioRecoveryCount)) : 0,
      actionQueue:Number.isInteger(event.actionQueue) ? Math.max(0, Math.min(512, event.actionQueue)) : null,
      actionQueueRejected:Number.isInteger(event.actionQueueRejected) ? Math.max(0, Math.min(512, event.actionQueueRejected)) : 0,
      actionQueueMax:Number.isInteger(event.actionQueueMax) ? Math.max(0, Math.min(512, event.actionQueueMax)) : 0,
      actionQueueCompleted:Number.isInteger(event.actionQueueCompleted) ? Math.max(0, Math.min(512, event.actionQueueCompleted)) : 0,
      actionQueueInvalidated:Number.isInteger(event.actionQueueInvalidated) ? Math.max(0, Math.min(512, event.actionQueueInvalidated)) : 0,
      outcome:token(event.outcome, /^[\w.-]+$/, 30), retry:Number.isInteger(event.retry) ? event.retry : null,
      cause:CAUSES.includes(event.cause) ? event.cause : null, confidence:["high", "medium", "low"].includes(event.confidence) ? event.confidence : null,
      alternatives:Array.isArray(event.alternatives) ? event.alternatives.filter(c => CAUSES.includes(c)).slice(0, 3) : [],
      why:redact(event.why, 160), detail:automaticDetail(code,event.detail)};
    let g, reopened = false;
    if (old) {
      reopened = old.status === "resolved";
      g = {...old, lastSeen:now, count:old.count + 1, samples:[...old.samples, sample].slice(-MAX_SAMPLES),
        versions:old.versions.includes(build) ? old.versions : [...old.versions, build].slice(-10),
        status:reopened ? "reopened" : old.status, history:reopened ? [...old.history, {at:now, status:"reopened", note:`Happened again on ${build}`}].slice(-30) : old.history};
    } else {
      g = {fp, code, area:def.area, severity:def.severity, label:def.label, screen:sample.screen, firstSeen:now, lastSeen:now, count:1,
        versions:[build], status:"new", history:[{at:now, status:"new"}], samples:[sample], note:""};
    }
    groups[fp] = g;
    return {journal:prune({version:VERSION, groups}, now), group:g, isNew:!old, reopened};
  }
  // Owner/developer status changes. A fix needs the commit or version; resolving needs regression evidence.
  function setStatus(journal, fp, status, {note = "", fix = "", regression = ""} = {}, now = Date.now()) {
    const g = journal.groups[fp];
    if (!g) throw Error("That incident no longer exists.");
    if (!STATUSES.includes(status) || status === "reopened") throw Error("Choose a valid status.");
    if (status === "fix-in-progress" && !/^[\w.+-]{4,40}$/.test(fix || g.fix || "")) throw Error("Add the fix commit or version.");
    if (status === "resolved" && !(regression || g.regression)) throw Error("Add the regression evidence (test or check) before resolving.");
    const next = {...g, status, note:redact(note || g.note, 400), fix:redact(fix || g.fix || "", 40), regression:redact(regression || g.regression || "", 200),
      history:[...g.history, {at:now, status, note:redact(note, 160), fix:redact(fix, 40)}].slice(-30)};
    return {version:VERSION, groups:{...journal.groups, [fp]:next}};
  }
  function list(journal, {area = "", status = "", q = "", minSeverity = "info"} = {}) {
    const query = String(q).toLowerCase();
    return Object.values(journal.groups).filter(g => (!area || g.area === area) && (!status || g.status === status) &&
      SEVERITY[g.severity] >= SEVERITY[minSeverity] && (!query || `${g.label} ${g.code} ${g.fp} ${g.note || ""}`.toLowerCase().includes(query)))
      .sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity] || b.lastSeen - a.lastSeen);
  }
  const iso = t => new Date(t).toISOString().replace(/\.\d+Z$/, "Z");
  function exportJSON(journal, meta = {}) {
    return JSON.stringify({kind:"beyondrep-incidents", version:VERSION, exportedAt:iso(meta.now || Date.now()), build:token(meta.build, /^[\w.+-]+$/, 40),
      groups:list(normalize(journal))}, null, 2);
  }
  function exportMarkdown(journal, meta = {}) {
    const rows = list(normalize(journal));
    const out = [`# BeyondRep incident report`, ``, `Exported ${iso(meta.now || Date.now())} · build ${token(meta.build, /^[\w.+-]+$/, 40) || "unknown"} · ${rows.length} incident ${rows.length === 1 ? "group" : "groups"}`,
      ``, `Device-local, redacted: no workout, meal, health, transcript, audio, photo, location or credential content.`, ``];
    for (const g of rows) {
      const last = g.samples.at(-1) || {};
      out.push(`## ${g.label} (${g.severity})`, ``,
        `- Code: \`${g.code}\` · fingerprint \`${g.fp}\``,
        `- Status: ${g.status}${g.fix ? ` · fix ${g.fix}` : ""}${g.regression ? ` · regression: ${g.regression}` : ""}`,
        `- Seen ${g.count}× · first ${iso(g.firstSeen)} · last ${iso(g.lastSeen)} · builds ${g.versions.join(", ")}`,
        last.cause ? `- Likely cause: ${last.cause} (${last.confidence} confidence${last.alternatives?.length ? `; also possible: ${last.alternatives.join(", ")}` : ""}). ${last.why || ""}` : `- Likely cause: not classified`,
        `- Last occurrence: screen ${last.screen || "-"}, ${last.platform || "-"} ${last.os || ""}, ${last.online === false ? "offline" : last.online ? "online" : "network unknown"}${last.route ? `, audio ${last.route}` : ""}${last.duration != null ? `, after ${last.duration} ms` : ""}${last.outcome ? `, outcome ${last.outcome}` : ""}`,
        last.detail ? `- Technical detail: ${last.detail}` : "", g.note ? `- Owner note: ${g.note}` : "", ``);
    }
    return out.filter((line, i, all) => line !== "" || all[i - 1] !== "").join("\n").trim() + "\n";
  }
  const api = Object.freeze({VERSION, CODES, CAUSES, STATUSES, MAX_GROUPS, MAX_SAMPLES, RETENTION_DAYS, redact, automaticDetail, classifyCutoff, fingerprintOf, normalize, add, setStatus, list, exportJSON, exportMarkdown, empty});
  if (typeof module === "object" && module.exports) module.exports = api; else root.RWIncidents = api;
})(typeof window === "undefined" ? globalThis : window);
