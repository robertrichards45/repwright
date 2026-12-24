// BeyondRep problem reports (RW-P53.01/02). Shared by the app (building and previewing a
// report) and the server (validating one). Diagnostics are opt-in, allowlisted and contain
// no credentials, audio, photos, health values, notes, workout contents or location.
(function (root) {
  "use strict";
  const CATEGORIES = {
    guidance:"Inaccurate guidance", wake:"Missed or false “Hey Coach”", command:"Wrong command", import:"Wrong import",
    audio:"Voice or audio", data:"Workout data", subscription:"Subscription or billing", other:"Something else",
    // Testers' main job is ideas, not only problems (owner, 2026-12-22).
    idea:"Suggestion or idea",
  };
  const MAX_DESCRIPTION = 2000;
  // Preserve a genuine transcript as written, or omit credential-like
  // material entirely. This is a storage/privacy filter, not language routing.
  const hasCredentialLikeText = text => typeof text !== "string" ||
    /(?:api[ -]?key|bearer|pass(?:word|code)|access[ -]?token|secret|system prompt|sk-[a-z0-9_-]{8,})/i.test(text);
  const PLATFORMS = ["ios", "android", "desktop", "other"];

  const cleanText = (t, max) => String(t ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max);
  // Remove things that look like secrets, emails or long numbers from free text before it leaves the device.
  const redact = t => {
    const sanitized = cleanText(t, MAX_DESCRIPTION)
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{10,}\b/g, "[key removed]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[email removed]")
    .replace(/\[passcode removed\]|\b(?:passcode|password|pass)\b\s*[:=]?\s*\S+/gi, "[passcode removed]")
    .replace(/\b\d{7,}\b/g, "[number removed]");
    // Replacement markers may expand the description. Keep the preview within the server limit,
    // without cutting a redaction marker in half or altering it during server validation.
    let end = MAX_DESCRIPTION;
    for (const match of sanitized.matchAll(/\[(?:key|email|passcode|number) removed\]/g)) {
      if (match.index < end && match.index + match[0].length > end) { end = match.index; break; }
    }
    return sanitized.slice(0, end).trimEnd();
  };
  const token = (v, re, max = 60) => typeof v === "string" && re.test(v) && v.length <= max ? v : null;
  const bool = v => v === true;
  const small = v => Number.isInteger(v) && v >= 0 && v <= 500 ? v : null;

  function sanitizeDiagnostics(d) {
    if (!d || typeof d !== "object") return null;
    return {
      build:token(d.build, /^[\w.+-]+$/, 40), nativeVersion:token(d.nativeVersion, /^[\w.+ ()-]+$/, 40),
      platform:PLATFORMS.includes(d.platform) ? d.platform : "other", screen:token(d.screen, /^[a-z0-9-]+$/, 40),
      errorCode:token(d.errorCode, /^[\w.: -]+$/, 80), online:bool(d.online), aiEnabled:bool(d.aiEnabled),
      activeWorkout:bool(d.activeWorkout), exerciseCount:small(d.exerciseCount), coachStyle:token(d.coachStyle, /^[a-zA-Z]+$/, 20),
    };
  }

  const newId = () => "r-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);

  // Builds exactly what will be sent; the app shows this object as the preview.
  function build({id, category, description, includeDiagnostics, diagnostics}) {
    return {
      id:token(id, /^r-[a-z0-9-]{6,60}$/, 64) || newId(),
      category:Object.prototype.hasOwnProperty.call(CATEGORIES, category) ? category : "other",
      description:redact(description),
      diagnostics:includeDiagnostics === true ? sanitizeDiagnostics(diagnostics) : null,
    };
  }

  // Server-side validation: returns a clean report or null.
  function validate(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    if (!token(body.id, /^r-[a-z0-9-]{6,60}$/, 64) || !Object.prototype.hasOwnProperty.call(CATEGORIES, body.category)) return null;
    if (typeof body.description !== "string" || body.description.length > MAX_DESCRIPTION) return null;
    const report = build({...body, includeDiagnostics:!!body.diagnostics});
    if (!report.description && report.category === "other") return null;
    return report;
  }

  // Coarse platform class only, never the full user agent.
  function platformOf(ua = "", native) {
    if (native?.platform === "ios" || /iPhone|iPad|iPod/.test(ua)) return "ios";
    if (/Android/.test(ua)) return "android";
    return /Windows|Macintosh|Linux|CrOS/.test(ua) ? "desktop" : "other";
  }

  const api = Object.freeze({CATEGORIES, MAX_DESCRIPTION, build, validate, redact, platformOf, hasCredentialLikeText});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWReport = api;
})(typeof window !== "undefined" ? window : globalThis);
