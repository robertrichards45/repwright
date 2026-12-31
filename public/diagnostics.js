// BeyondRep live sandbox diagnostics (TestFlight QA directive). Pure functions shared by the app, the server and
// tests: one event schema, redaction, deterministic fingerprints, a bounded offline queue, issue aggregation across
// testers, build comparison, and the recovery-strategy registry. Technical facts only: never workout, meal, health,
// transcript, audio, photo, location or credential content. A tester is a random per-install id, never an account.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWDiagnostics = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";
  const VERSION = 1, MAX_QUEUE = 300, MAX_BATCH = 50, RETENTION_DAYS = 90;
  const SEVERITIES = ["info", "warn", "error", "critical"];
  const ENVIRONMENTS = ["testflight", "web", "development", "automated"];
  const FEATURES = ["coach", "voice", "wake", "ai", "workout", "timers", "builder", "nutrition", "music", "health",
    "watch", "auth", "subscription", "notifications", "sync", "data", "app", "diagnostics",
    "progression", "exercise_art", "security", "backup", "deploy", "performance", "ci", "ui_sync"];
  // Coach interaction stages (directive §4). A stall is reported at the last stage that was reached.
  const STAGES = ["requested", "mic-ready", "speech", "transcribing", "transcribed", "interpreted", "ai-sent",
    "ai-received", "action-identified", "action-started", "action-done", "persisted", "speaking", "spoken", "idle"];
  // Outcome classes (directive §3): only "confirmed" is a proven defect.
  const CLASSES = ["confirmed", "suspected", "cancelled", "environment", "recovered"];
  // Known codes -> feature, default severity, plain label. Unknown codes are kept as app.unknown.
  const CODES = {
    "app.error":["app", "error", "Unexpected app error"],
    "app.rejection":["app", "error", "Unhandled background failure"],
    "app.unknown":["app", "warn", "Unclassified event"],
    "app.freeze":["app", "error", "The app stopped responding"],
    "native.crash":["app", "critical", "The app closed unexpectedly"],
    "startup.failed":["app", "error", "BeyondRep didn't finish starting"],
    "startup.recovered":["app", "warn", "Start-up needed an automatic retry"],
    "startup.slow":["app", "warn", "Start-up was slow"],
    "startup.crash_loop":["app", "critical", "BeyondRep closed during start-up more than once"],
    "save.failed":["data", "critical", "A save to this device failed"],
    "save.unverified":["data", "critical", "A save couldn't be confirmed"],
    "data.invariant":["data", "critical", "Stored totals don't match the logged sets"],
    "journal.reset":["diagnostics", "warn", "The incident journal was unreadable and was reset"],
    "coach.no_response":["coach", "error", "Coach didn't answer a request"],
    "coach.unprocessed":["coach", "error", "A request reached Coach but was never handled"],
    "coach.change_failed":["coach", "critical", "A confirmed Coach change wasn't saved"],
    "coach.action_unverified":["coach", "critical", "Coach said a change was saved but it isn't there"],
    "coach.false_refusal":["coach", "error", "Coach refused a supported action"],
    "coach.quality_low":["coach", "warn", "A consented Coach quality report found an unhelpful response"],
    "coach.capability_gap":["coach", "error", "A consented Coach quality report found a missing or inadequate capability"],
    "command.duplicate":["coach", "warn", "A command arrived twice and was ignored"],
    "voice.cutoff":["voice", "error", "Coach stopped mid-conversation"],
    "voice.playback":["voice", "warn", "Spoken reply stopped early"],
    "voice.response_failed":["voice", "error", "Coach response terminated before finishing"],
    "voice.no_response":["voice", "error", "Coach did not answer after speech ended"],
    "voice.delivery":["voice", "info", "Coach voice delivery completed"],
    "voice.fallback":["voice", "warn", "Voice unexpectedly fell back to default or text"],
    "voice.no_transcript":["voice", "error", "Speech was heard but not transcribed"],
    "wake.failed":["wake", "error", "The wake phrase didn't open Coach"],
    "voice.rest":["voice", "info", "Foreground rest announcement"],
    "audio.route_changed":["voice", "info", "Audio output route changed"],
    "audio.interrupted":["voice", "info", "System audio interruption occurred"],
    "audio.conflict":["voice", "warn", "Audio session lease conflict prevented"],
    "music.paused_by_mic":["music", "warn", "Apple Music paused near microphone startup"],
    "mic.failed":["voice", "error", "The microphone didn't start"],
    "ai.stalled":["ai", "warn", "An AI request took too long"],
    "ai.provider":["ai", "warn", "The AI provider refused or failed"],
    "ai.no_reply":["ai", "error", "An AI request got no reply"],
    "ai.budget_exceeded":["ai", "critical", "AI spending limit was reached"],
    "progression.failed":["progression", "error", "Progressive overload calculation failed"],
    "exercise_art.mismatch":["exercise_art", "warn", "Exercise demonstration mapping failed or mismatched"],
    "subscription.verify_failed":["subscription", "critical", "Subscription verification failed"],
    "server.unavailable":["deploy", "critical", "Server availability or health check failed"],
    "backup.failed":["backup", "critical", "Database backup failed or is missing"],
    "deploy.failed":["deploy", "critical", "Deployment or build failed"],
    "perf.slow":["performance", "warn", "Application performance degraded"],
    "security.violation":["security", "critical", "Security or authorization check triggered"],
    "ci.test_failed":["ci", "error", "Automated test suite failed"],
    "ui.sync_failed":["ui_sync", "error", "Interface state fell out of sync with stored data"],
    "workout.save_failed":["workout", "critical", "A finished workout wasn't saved"],
    "workout.restored":["workout", "warn", "An interrupted workout was restored"],
    "workout.warmup_skipped":["workout", "info", "A planned warm-up was skipped"],
    "timer.silent":["timers", "error", "A timer ended without its sound"],
    "timer.stalled":["timers", "error", "A timer stopped counting"],
    "music.interrupted":["music", "warn", "Music stopped without being asked to"],
    "builder.invalid":["builder", "error", "A generated plan failed its safety and fit checks"],
    "builder.intent_violation":["builder", "critical", "A generated workout didn't match what was asked for"],
    "builder.programming_note":["builder", "info", "A Coach change created a programming note (shown to the person before saving)"],
    "builder.timeout":["builder", "error", "Plan generation took too long"],
    "builder.ai_failed":["builder", "error", "A Coach plan design failed; the person was offered a retry and an on-device build"],
    "builder.save_failed":["builder", "critical", "A plan couldn't be saved"],
    "nutrition.failed":["nutrition", "error", "A food couldn't be logged"],
    "sync.failed":["sync", "error", "Syncing didn't finish"],
    "health.import_failed":["health", "warn", "Apple Health data couldn't be read"],
    "health.save_failed":["health", "error", "A workout couldn't be saved to Apple Health"],
    "health.save_denied":["health", "warn", "Apple Health permission for workouts is off"],
    "watch.update_failed":["watch", "warn", "The Apple Watch couldn't be updated"],
    "watch.command_rejected":["watch", "info", "A watch command was ignored because the workout had changed"],
    "watch.command_duplicate":["watch", "info", "A repeated watch command was ignored"],
    "notifications.denied":["notifications", "warn", "Notifications are turned off for BeyondRep"],
    "notifications.schedule_failed":["notifications", "error", "Workout reminders couldn't be scheduled"],
    "widget.update_failed":["app", "warn", "The Home Screen widget couldn't be updated"],
    "feedback.tester":["app", "warn", "A tester reported a problem"],
    "recovery.succeeded":["diagnostics", "info", "An automatic recovery worked"],
    "recovery.failed":["diagnostics", "error", "An automatic recovery didn't work"],
  };
  const FEEDBACK_KINDS = {
    "not-heard":"Coach didn't hear me", "no-response":"Coach didn't respond", "misunderstood":"Coach misunderstood me",
    "wrong-info":"Coach gave incorrect information", "no-action":"Coach didn't do what I asked", "other":"Something else went wrong"};

  // Technical detail only: quoted text, emails, keys, credentials, long numbers and URL queries are removed.
  function redact(text, max = 200) {
    return String(text ?? "").replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/https?:\/\/[^\s?#]+[?#]\S*/g, m => m.replace(/[?#].*$/, "?…"))
      .replace(/(["“‘'`])(?:(?!\1).){2,}\1/g, "[text removed]")
      .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{10,}\b/g, "[key removed]")
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[token removed]")
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[email removed]")
      .replace(/\b(?:passcode|password|pass|token|bearer|authorization)\s*[:=]?\s*\S+/gi, "[credential removed]")
      .replace(/\b\d{6,}\b/g, "[number removed]")
      .replace(/\s+/g, " ").trim().slice(0, max);
  }
  const token = (v, max = 40) => String(v ?? "").replace(/[^A-Za-z0-9._:+-]/g, "").slice(0, max);
  const pick = (v, list, fallback) => list.includes(v) ? v : fallback;
  // Runtime/storage errors can embed plain private values. Reuse the
  // device journal's strict exception-class allowlist, not text redaction.
  const incidentDetails = typeof module === "object" && module.exports ? require("./incidents.js") : root.RWIncidents;
  const safeErrorDetails = new Set(["app.error", "app.rejection", "save.failed"]);
  const automaticErrorDetail = (code, raw) => incidentDetails?.automaticDetail?.(code, raw) || null;
  function scrubStoredError(ev) {
    if (!safeErrorDetails.has(ev.code) || !Object.hasOwn(ev, "detail")) return ev;
    const {detail, ...safe} = ev;
    const classification = automaticErrorDetail(ev.code, detail);
    return classification ? {...safe, detail:classification} : safe;
  }
  const num = (v, lo, hi) => Number.isFinite(+v) && +v >= lo && +v <= hi ? Math.round(+v) : null;
  function randomId(n = 16) {
    const c = root.crypto;
    if (c?.getRandomValues) return Array.from(c.getRandomValues(new Uint8Array(n)), b => (b % 36).toString(36)).join("");
    return Array.from({length:n}, () => Math.floor(Math.random() * 36).toString(36)).join("");
  }

  // The single event schema. Anything not listed here is dropped, so no free-form user content can travel.
  function sanitize(raw = {}, now = Date.now()) {
    if (!raw || typeof raw !== "object") return null;
    const known = CODES[raw.code];
    const code = known ? raw.code : "app.unknown";
    const at = num(raw.at, 1.6e12, now + 6e5) ?? now;
    const ev = {
      v:VERSION, id:token(raw.id, 32) || randomId(), at, code,
      feature:pick(raw.feature, FEATURES, known ? known[0] : "app"),
      severity:pick(raw.severity, SEVERITIES, known ? known[1] : "warn"),
      class:pick(raw.class, CLASSES, "suspected"),
      stage:pick(raw.stage, STAGES, null), lastStage:pick(raw.lastStage, STAGES, null),
      op:token(raw.op, 48) || null, outcome:token(raw.outcome, 48) || null, cause:token(raw.cause, 32) || null,
      corr:token(raw.corr, 32) || null, session:token(raw.session, 32) || null, tester:token(raw.tester, 32) || null,
      build:token(raw.build, 48) || null, platform:token(raw.platform, 24) || null, os:token(raw.os, 24) || null,
      device:token(raw.device, 24) || null, env:pick(raw.env, ENVIRONMENTS, "web"), screen:token(raw.screen, 24) || null,
      personality:token(raw.personality, 32) || null, provider:pick(raw.provider, ["openai", "anthropic", "elevenlabs", "device"], null),
      voiceId:token(raw.voiceId, 80) || null, intensity:pick(raw.intensity, ["low", "normal", "high"], null),
      emotion:token(raw.emotion, 32) || null, creditCharacters:num(raw.creditCharacters, 0, 1e6),
      creditTokens:num(raw.creditTokens, 0, 1e8), costUsd:Number.isFinite(+raw.costUsd) && +raw.costUsd >= 0 && +raw.costUsd < 1e4 ? Math.round(+raw.costUsd * 1e6) / 1e6 : null,
      cacheStatus:pick(raw.cacheStatus, ["disabled", "hit", "miss", "coalesced"], null),
      rootCause:pick(raw.rootCause, ["natural_language", "reasoning", "missing_capability", "tooling", "tool_execution", "context", "memory", "coaching_intelligence", "personality", "unknown"], null),
      qualityScores:raw.qualityScores && typeof raw.qualityScores === "object" ? Object.fromEntries(["understanding", "execution", "complexity", "context", "memory", "coaching", "nutrition", "personality", "proactive", "customerExperience"].map(k => [k, Number.isFinite(+raw.qualityScores[k]) && +raw.qualityScores[k] >= 0 && +raw.qualityScores[k] <= 1 ? Math.round(+raw.qualityScores[k] * 1000) / 1000 : null]).filter(([,v]) => v !== null)) : null,
      frustration:typeof raw.frustration === "boolean" ? raw.frustration : null,
      correctionCount:num(raw.correctionCount, 0, 20),
      ms:num(raw.ms, 0, 864e5), online:typeof raw.online === "boolean" ? raw.online : null,
      kind:FEEDBACK_KINDS[raw.kind] ? raw.kind : null, strategy:token(raw.strategy, 40) || null,
      recoveryCodes:Array.isArray(raw.recoveryCodes)
        ? [...new Set(raw.recoveryCodes.filter(code => typeof code === "string" && CODES[code]).map(code => token(code, 48)))].slice(0, 8)
        : (typeof raw.recoveryCode === "string" && CODES[raw.recoveryCode] ? [token(raw.recoveryCode, 48)] : null),
      attempt:num(raw.attempt, 0, 20), recovered:typeof raw.recovered === "boolean" ? raw.recovered : null,
      detail:safeErrorDetails.has(code) ? automaticErrorDetail(code, raw.detail) : raw.detail ? redact(raw.detail) : null,
    };
    if (!known && raw.code) ev.detail = redact(`unknown code ${token(raw.code, 40)}${ev.detail ? ": " + ev.detail : ""}`);
    for (const k of Object.keys(ev)) if (ev[k] === null) delete ev[k];
    return ev;
  }

  // Same underlying problem -> same fingerprint: code, feature, failed stage, operation and outcome. Numbers and
  // quoted text are stripped from the detail so ten testers with different values still group together, while
  // different codes, stages or operations never merge.
  function fingerprint(ev) {
    const detail = String(ev.detail || "").toLowerCase().replace(/\[[a-z ]+removed\]/g, "").replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, " ").trim().slice(0, 80);
    const basis = [ev.code, ev.feature, ev.stage || ev.lastStage || "", ev.op || "", ev.outcome || "", ev.kind || "", ev.code === "app.error" || ev.code === "app.unknown" ? detail : ""].join("|");
    let h = 2166136261;
    for (let i = 0; i < basis.length; i++) { h ^= basis.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return `${ev.code}#${h.toString(36)}`;
  }

  // Offline queue: newest kept, duplicates (same id) ignored, bounded.
  function enqueue(queue, raw, now = Date.now()) {
    const ev = sanitize(raw, now); if (!ev) return Array.isArray(queue) ? queue : [];
    const list = (Array.isArray(queue) ? queue : []).filter(e => e && e.id !== ev.id);
    list.push(ev);
    return list.slice(-MAX_QUEUE);
  }
  const takeBatch = (queue, n = MAX_BATCH) => (Array.isArray(queue) ? queue : []).slice(0, Math.min(n, MAX_BATCH));
  function acknowledge(queue, ids) { const done = new Set(ids); return (Array.isArray(queue) ? queue : []).filter(e => !done.has(e.id)); }
  // Retry delay after n consecutive failures: 30 s doubling to 30 min, never a tight loop.
  const backoffMs = failures => Math.min(30 * 60e3, 30e3 * 2 ** Math.max(0, Math.min(10, failures | 0)));

  const SEV_RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
  // Routine telemetry and environmental limitations are not actionable software defects.
  // Keep genuine info-level incidents (e.g. skipped warm-up) available to the owner.
  const isIssue = e => !["session.start", "coach.done", "recovery.succeeded"].includes(e.code) &&
    e.class !== "cancelled" && e.class !== "environment";
  const isFailure = e => isIssue(e) && e.severity !== "info" && e.class !== "recovered" && e.recovered !== true;
  // Issues across testers. statuses: {fingerprint: {status, note, at}} kept by the owner.
  function aggregate(events, {statuses = {}, env = "", build = "", feature = "", severity = "", platform = "", now = Date.now()} = {}) {
    const cutoff = now - RETENTION_DAYS * 864e5, issues = new Map();
    const recoveryEvents = events.filter(e => e && e.at >= cutoff && (e.code === "recovery.succeeded" || e.class === "recovered") && e.recovered === true);
    for (const ev of events) {
      if (!ev || ev.at < cutoff || !isIssue(ev)) continue;
      if (env && ev.env !== env) continue;
      if (build && ev.build !== build) continue;
      if (feature && ev.feature !== feature) continue;
      if (platform && ev.platform !== platform) continue;
      const fp = fingerprint(ev);
      let it = issues.get(fp);
      if (!it) issues.set(fp, it = {id:fp, code:ev.code, label:(CODES[ev.code] || CODES["app.unknown"])[2], feature:ev.feature, severity:ev.severity,
        stage:ev.stage || ev.lastStage || null, op:ev.op || null, first:ev.at, last:ev.at, count:0, recovered:0,
        testers:new Set(), builds:new Set(), devices:new Set(), envs:new Set(), samples:[], _scopes:new Map()});
      it.count++;
      if (ev.class === "recovered" || ev.recovered === true) it.recovered++;
      else {
        const scopeKey = [ev.tester || "", ev.session || "", ev.build || ""].join("|");
        it._scopes.set(scopeKey, Math.max(it._scopes.get(scopeKey) || 0, ev.at));
      }
      it.first = Math.min(it.first, ev.at); it.last = Math.max(it.last, ev.at);
      if (SEV_RANK[ev.severity] > SEV_RANK[it.severity]) it.severity = ev.severity;
      if (ev.tester) it.testers.add(ev.tester); if (ev.build) it.builds.add(ev.build);
      it.devices.add([ev.platform, ev.os].filter(Boolean).join(" ") || "unknown"); it.envs.add(ev.env);
      it.samples.push(ev); if (it.samples.length > 5) it.samples.shift();
    }
    const out = [...issues.values()].map(it => {
      const st = statuses[it.id] || {};
      // A resolved issue that happens again after it was resolved is reopened (a returning failure).
      const returned = st.status === "resolved" && st.at && it.last > st.at;
      // Only auto-resolve transient single/matched-scope issues when every affected (tester, session, build)
      // has a verified recovery.succeeded event at or after its last failure; never auto-resolve voice.cutoff.
      let automaticRecovery = null;
      if (it.code !== "voice.cutoff" && it._scopes.size > 0) {
        let latestMatch = null, allScopesRecovered = true;
        for (const [scopeKey, scopeLastAt] of it._scopes.entries()) {
          const match = recoveryEvents
            .filter(ev => ev.at >= scopeLastAt &&
              [ev.tester || "", ev.session || "", ev.build || ""].join("|") === scopeKey &&
              Array.isArray(ev.recoveryCodes) && ev.recoveryCodes.includes(it.code))
            .sort((a, b) => b.at - a.at)[0] || null;
          if (!match) { allScopesRecovered = false; break; }
          if (!latestMatch || match.at > latestMatch.at) latestMatch = match;
        }
        if (allScopesRecovered) automaticRecovery = latestMatch;
      }
      const autoResolved = !returned && !st.status && !!automaticRecovery;
      const status = returned ? "reopened" : st.status || (autoResolved ? "resolved" : "new");
      const {_scopes, ...cleanIssue} = it;
      return {...cleanIssue, testers:it.testers.size, builds:[...it.builds].sort(), devices:[...it.devices].sort(), envs:[...it.envs].sort(),
        status, note:st.note || "", returned, autoResolved, resolvedAt:automaticRecovery?.at || (st.status === "resolved" ? st.at : null), unresolved:!["resolved"].includes(status),
        stillFailing:status !== "resolved" && it.count > it.recovered};
    }).filter(it => !severity || SEV_RANK[it.severity] >= SEV_RANK[severity]);
    return out.sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity] || b.testers - a.testers || b.count - a.count || b.last - a.last);
  }

  // Build comparison: failure counts per build, which issues are new in the later build, and which came back.
  function compareBuilds(events, older, newer, {statuses = {}} = {}) {
    const by = b => aggregate(events.filter(e => e.build === b), {statuses});
    const a = by(older), b = by(newer), aIds = new Set(a.map(i => i.id));
    const sessions = b2 => new Set(events.filter(e => e.build === b2 && e.session).map(e => e.session)).size;
    return {older:{build:older, issues:a.length, events:events.filter(e => e.build === older).length, sessions:sessions(older)},
      newer:{build:newer, issues:b.length, events:events.filter(e => e.build === newer).length, sessions:sessions(newer)},
      introduced:b.filter(i => !aIds.has(i.id)).map(i => ({id:i.id, label:i.label, severity:i.severity, count:i.count})),
      returned:b.filter(i => i.returned).map(i => ({id:i.id, label:i.label}))};
  }

  // Overview numbers come only from recorded events. A metric with no data is null ("not measured"), never 0.
  function overview(events, {now = Date.now(), env = ""} = {}) {
    const ev = events.filter(e => !env || e.env === env);
    const day = now - 864e5, testers = new Set(ev.map(e => e.tester).filter(Boolean)); // Installation IDs, not account or Apple tester identities.
    const active = new Set(ev.filter(e => e.at >= day).map(e => e.tester).filter(Boolean));
    const sessions = new Set(ev.map(e => e.session).filter(Boolean));
    const starts = new Set(ev.filter(e => e.code === "session.start" && e.session).map(e => e.session)), crashed = new Set(ev.filter(e => (e.code === "native.crash" || e.code === "startup.crash_loop") && starts.has(e.session)).map(e => e.session));
    const turns = new Map();
    const failureCodes = ["coach.no_response", "coach.unprocessed", "coach.action_unverified", "coach.change_failed"];
    for (const [index, e] of ev.entries()) {
      if (e.class === "cancelled" || e.class === "environment" || (e.op && e.op !== "text")) continue;
      if (e.code !== "coach.done" && !failureCodes.includes(e.code)) continue;
      const key = e.corr ? [e.tester, e.session, e.corr].join("|") : e.id || index;
      const previous = turns.get(key);
      const failed = failureCodes.includes(e.code);
      // A response does not erase a recorded failed action in the same turn.
      if (!previous || failed && (!previous.failed || e.code === "coach.no_response" || e.code === "coach.unprocessed"))
        turns.set(key, {failed, silent:["coach.no_response", "coach.unprocessed"].includes(e.code)});
    }
    const results = [...turns.values()], coachTotal = results.length;
    const ai = ev.filter(e => e.code === "coach.done" && e.stage === "ai-received" && Number.isFinite(e.ms));
    const aiTimes = ai.map(e => e.ms).sort((a, b) => a - b);
    const aiMedian = aiTimes.length ? aiTimes[Math.floor(aiTimes.length / 2)] : null;
    const aiP95 = aiTimes.length ? aiTimes[Math.min(aiTimes.length - 1, Math.floor(aiTimes.length * 0.95))] : null;
    const voice = ev.filter(e => e.feature === "voice");
    const voiceInterruptions = voice.length ? voice.filter(e => e.code === "voice.cutoff" && isFailure(e)).length : null;
    return {
      // Retain old field names for older clients; the explicit names describe the actual units.
      reportingInstallations:testers.size || null, activeInstallations24h:active.size || null,
      testers:testers.size || null, activeTesters:active.size || null, sessions:sessions.size || null,
      sessionsLast24h:new Set(ev.filter(e => e.at >= day).map(e => e.session).filter(Boolean)).size || null,
      sessionsToday:new Set(ev.filter(e => e.at >= day).map(e => e.session).filter(Boolean)).size || null,
      crashFree:starts.size ? Math.round(100 * (1 - crashed.size / starts.size)) : null,
      coachSuccess:coachTotal ? Math.round(100 * results.filter(t => !t.failed).length / coachTotal) : null,
      voiceInterruptions, textCoachTurns:coachTotal,
      silentFailure:coachTotal ? Math.round(100 * results.filter(t => t.silent).length / coachTotal) : null,
      aiResponseMs:ai.length ? Math.round(ai.reduce((n, e) => n + e.ms, 0) / ai.length) : null,
      aiResponseMedianMs:aiMedian,
      aiResponseP95Ms:aiP95,
      recovered:ev.filter(e => e.class === "recovered" || e.code === "recovery.succeeded").length,
      recoveryFailed:ev.filter(e => e.code === "recovery.failed").length,
    };
  }
  // Session start and successful Coach turns are recorded too, so rates have a denominator.
  CODES["session.start"] = ["app", "info", "A testing session started"];
  CODES["coach.done"] = ["coach", "info", "A Coach request was answered"];

  // Approved recovery strategies (self-repair directive §6). Each is bounded and deterministic; the app executes them
  // through its own code. None deletes data, bypasses auth, raises spending or runs fetched code.
  const STRATEGIES = {
    "diagnostics.retry-upload":{for:["diagnostics"], maxAttempts:10, cooldownMs:30e3, timeoutMs:15e3, verify:"server acknowledged the batch ids", sideEffects:"none; events are deduplicated by id"},
    "workout.restore-checkpoint":{for:["workout"], maxAttempts:1, cooldownMs:0, timeoutMs:5e3, verify:"the restored workout has every set the checkpoint had", sideEffects:"none; never overwrites a newer workout"},
    "coach.offer-retry":{for:["coach"], maxAttempts:1, cooldownMs:60e3, timeoutMs:0, verify:"the person chooses to resend; nothing is resent automatically", sideEffects:"none; no AI request without the person"},
    "save.retry-once":{for:["data", "workout", "builder"], maxAttempts:1, cooldownMs:2e3, timeoutMs:5e3, verify:"the stored record reads back equal", sideEffects:"none; same record id, so no duplicate"},
    "startup.safe-mode":{for:["app"], maxAttempts:1, cooldownMs:0, timeoutMs:0, verify:"the app reached its first screen", sideEffects:"optional features (voice auto-start, wake phrase) stay off for that launch"},
    "ai.reconnect-session":{for:["ai", "coach", "voice"], maxAttempts:3, cooldownMs:5e3, timeoutMs:10e3, verify:"the AI or Realtime session reconnected cleanly", sideEffects:"none; preserves conversation context"},
    "audio.restore-session":{for:["music", "voice"], maxAttempts:3, cooldownMs:3e3, timeoutMs:5e3, verify:"audio playback or voice ducking resumed cleanly", sideEffects:"none; never alters external playlists"},
    "timer.recover-stalled":{for:["timers"], maxAttempts:2, cooldownMs:2e3, timeoutMs:3e3, verify:"active timer resumed from persisted deadline", sideEffects:"none; preserves original end timestamp"},
    "sync.retry-state":{for:["sync", "ui_sync", "watch"], maxAttempts:3, cooldownMs:5e3, timeoutMs:8e3, verify:"stored state and interface or Watch payload match", sideEffects:"none; idempotent state refresh"},
  };
  // Whether a strategy may run now: enabled, under its attempt limit, past its cooldown. history: [{at, ok}].
  function mayRecover(name, history = [], {disabled = [], now = Date.now()} = {}) {
    const s = STRATEGIES[name];
    if (!s || disabled.includes(name)) return {ok:false, why:"disabled"};
    const recent = history.filter(h => now - h.at < 864e5);
    // Count only failed attempts since the most recent successful recovery so normal
    // successful recoveries across a multi-set workout do not exhaust the 24h failure cap.
    let consecutiveFailures = 0;
    for (let i = recent.length - 1; i >= 0; i--) {
      if (recent[i]?.ok === true) break;
      consecutiveFailures++;
    }
    if (consecutiveFailures >= s.maxAttempts) return {ok:false, why:"limit"};
    const last = recent[recent.length - 1];
    if (last && now - last.at < s.cooldownMs) return {ok:false, why:"cooldown"};
    return {ok:true};
  }

  const RECOVERY_STRATEGIES = {
    rearm_wake: "ai.reconnect-session",
    recover_audio_session: "audio.restore-session",
    rearm_rest_timer: "timer.recover-stalled",
    reconcile_program_state: "sync.retry-state",
    resync_watch: "sync.retry-state",
  };
  const RECOVERY_CODES = {
    rearm_wake: ["wake.failed"],
    recover_audio_session: ["music.interrupted"],
    rearm_rest_timer: ["timer.stalled", "timer.silent"],
    reconcile_program_state: ["ui.sync_failed", "sync.failed", "save.failed", "save.unverified", "workout.save_failed"],
    resync_watch: ["watch.update_failed"],
  };

  async function runRecoveryPlan(report, handlers = {}, {history = {}, disabled = [], now = Date.now(), record = null} = {}) {
    const actions = Array.isArray(report?.recommendedRecovery) ? report.recommendedRecovery : [];
    const seen = new Set(), results = [];
    let attempted = 0, recovered = 0, failed = 0, escalated = 0, skipped = 0;
    for (const action of actions) {
      if (!action || seen.has(action)) continue;
      seen.add(action);
      const strategy = RECOVERY_STRATEGIES[action];
      if (!strategy) { skipped++; results.push({action, status:"skipped", reason:"unknown_action"}); continue; }
      const actionHistory = Array.isArray(history[action]) ? history[action] : (history[action] = []);
      const gate = mayRecover(strategy, actionHistory, {disabled, now});
      if (!gate.ok) {
        if (gate.why === "limit") {
          escalated++;
          const lastFailureAt = actionHistory.length ? actionHistory[actionHistory.length - 1]?.at : null;
          if (actionHistory._escalatedForAt !== lastFailureAt) {
            actionHistory._escalatedForAt = lastFailureAt;
            try { record?.("recovery.failed", {op:action, outcome:"escalated", reason:"attempt_limit", strategy, class:"confirmed"}); } catch {}
          }
          results.push({action, status:"escalated", strategy, reason:gate.why});
        } else {
          skipped++;
          results.push({action, status:"skipped", strategy, reason:gate.why});
        }
        continue;
      }
      const handler = handlers?.[action];
      if (typeof handler !== "function") { skipped++; results.push({action, status:"skipped", strategy, reason:"no_handler"}); continue; }
      attempted++;
      let ok = false, detail = "";
      try {
        const res = await handler(report);
        ok = Boolean(res === true || res?.ok === true);
        detail = typeof res?.detail === "string" ? res.detail : "";
      } catch (err) {
        ok = false;
        detail = String(err?.message || "handler_error").slice(0, 120);
      }
      actionHistory.push({at:now, ok});
      if (actionHistory.length > 20) actionHistory.splice(0, actionHistory.length - 20);
      if (ok) {
        recovered++;
        try { record?.("recovery.succeeded", {op:action, outcome:"recovered", strategy, recoveryCodes:RECOVERY_CODES[action] || [], recovered:true, class:"recovered", detail}); } catch {}
        results.push({action, status:"recovered", strategy, detail});
      } else {
        failed++;
        try { record?.("recovery.failed", {op:action, outcome:"failed", strategy, class:"confirmed", detail:detail || "verification_failed"}); } catch {}
        results.push({action, status:"failed", strategy, detail:detail || "verification_failed"});
      }
    }
    return {attempted, recovered, failed, escalated, skipped, results, history};
  }

  // A development repair directive for one issue: sanitized, ready to paste into an agent or a GitHub issue.
  const OWNERS = {coach:"Dot", voice:"Dot", wake:"Dot", music:"Dot", timers:"Dot", workout:"Dot", builder:"Claude", app:"Claude",
    diagnostics:"Claude", nutrition:"Codex", sync:"Codex", data:"Codex", ai:"Codex", auth:"Codex", subscription:"Codex", health:"Codex", watch:"Codex", notifications:"Codex"};
  function repairDirective(issue) {
    const s = issue.samples?.[issue.samples.length - 1] || {};
    return [`# Repair: ${issue.label}`, "",
      `- Issue: \`${issue.id}\` (${issue.severity}, ${issue.status})`,
      `- Feature: ${issue.feature}${issue.stage ? ` · failed at stage \`${issue.stage}\`` : ""}${issue.op ? ` · operation \`${issue.op}\`` : ""}`,
      `- Seen ${issue.count} time${issue.count === 1 ? "" : "s"} by ${issue.testers || "an unknown number of"} reporting installation${issue.testers === 1 ? "" : "s"}, ${new Date(issue.first).toISOString().slice(0, 10)} to ${new Date(issue.last).toISOString().slice(0, 10)}`,
      `- Builds: ${issue.builds.join(", ") || "unknown"} · Devices: ${issue.devices.join(", ")}`,
      `- Automatic recoveries: ${issue.recovered} of ${issue.count}${issue.stillFailing ? " (the underlying defect is still there)" : ""}`,
      `- Suggested owner: ${OWNERS[issue.feature] || "Codex"}`, "",
      "## Expected", "The operation completes and the app reaches its next state.", "",
      "## Actual", `${issue.label}.${s.detail ? ` Last detail: ${s.detail}` : ""}${s.outcome ? ` Outcome: ${s.outcome}.` : ""}`, "",
      "## To do", "1. Reproduce with the stage and operation above (use the fault-injection tests where possible).",
      "2. Fix in a branch; add a regression test that fails before the fix.", "3. Mark the issue resolved in the Owner Center after the fix ships; it reopens automatically if it happens again.",
      "", "_Sanitized: no workout, meal, health, conversation, audio or account data._"].join("\n");
  }

  const BLACKBOX_WINDOW_MS = 5 * 60 * 1000, BLACKBOX_MAX_EVENTS = 150;
  function recordBlackBoxEvent(buffer, raw, now = Date.now()) {
    const ev = sanitize(raw, now);
    if (!ev) return Array.isArray(buffer) ? buffer : [];
    const cutoff = now - BLACKBOX_WINDOW_MS;
    const list = (Array.isArray(buffer) ? buffer : []).filter(e => e && e.at >= cutoff && e.id !== ev.id);
    list.push(ev);
    return list.slice(-BLACKBOX_MAX_EVENTS);
  }
  function snapshotBlackBox(buffer, now = Date.now()) {
    const cutoff = now - BLACKBOX_WINDOW_MS;
    const events = (Array.isArray(buffer) ? buffer : []).filter(e => e && e.at >= cutoff && e.at <= now + 60e3);
    const recoveries = events.filter(e => e.class === "recovered" || e.code === "recovery.succeeded");
    const recoveryClears = (failure, recovery) => recovery.at >= failure.at &&
      (Array.isArray(recovery.recoveryCodes) && recovery.recoveryCodes.includes(failure.code) ||
        (!Array.isArray(recovery.recoveryCodes) && failure.op && recovery.op === failure.op));
    const failures = events.filter(e => ["error", "critical"].includes(e.severity) && e.class !== "cancelled" && e.class !== "environment" &&
      !recoveries.some(recovery => recoveryClears(e, recovery)));
    return {
      windowMs: BLACKBOX_WINDOW_MS,
      generatedAt: now,
      count: events.length,
      failureCount: failures.length,
      recoveryCount: recoveries.length,
      lastFailure: failures.length ? failures[failures.length - 1] : null,
      events,
    };
  }

  function buildDeviceReport(input = {}, now = Date.now()) {
    const clean = (v, max = 80) => v == null ? null : redact(String(v), max);
    const bb = snapshotBlackBox(input.blackBoxEvents || [], now);
    const anomalies = [];
    const recommendedRecovery = [];
    const wakeShouldBeArmed = input.wakeEnabled && input.wakeExpected !== false && !input.micBusy && input.visibilityState !== "hidden";
    if (wakeShouldBeArmed && !input.wakeArmed) {
      anomalies.push({ code: "wake.failed", feature: "wake", severity: "error", summary: "Wake phrase enabled but not armed.", recoverable: true });
      recommendedRecovery.push("rearm_wake");
    }
    if (input.lastWakeError) {
      anomalies.push({ code: "wake.failed", feature: "wake", severity: "error", summary: clean(input.lastWakeError, 80), recoverable: true });
      recommendedRecovery.push("rearm_wake");
    }
    if (input.audioState === "interrupted" || input.listeningState === "interrupted") {
      anomalies.push({ code: "voice.cutoff", feature: "voice", severity: "error", summary: "Audio or listening session interrupted.", recoverable: true });
      recommendedRecovery.push("recover_audio_session");
    }
    if (input.micUnavailable) {
      anomalies.push({ code: "mic.failed", feature: "voice", severity: "error", summary: "Microphone unavailable or permission denied.", recoverable: false });
    }
    const musicInt = Number.isFinite(Number(input.musicInterruptions)) ? Number(input.musicInterruptions) : 0;
    const musicRes = Number.isFinite(Number(input.musicRestored)) ? Number(input.musicRestored) : 0;
    const audioNeedsRecovery = input.audioState == null || input.audioState === "interrupted" || input.audioState === "suspended" || input.audioState === "failed" || Boolean(input.duckingActive);
    if (musicInt > musicRes && audioNeedsRecovery) {
      anomalies.push({ code: "music.interrupted", feature: "music", severity: "warn", summary: "External music ducked/interrupted without resume.", recoverable: true });
      recommendedRecovery.push("recover_audio_session");
    }
    const restEndMs = input.restEnd == null ? null : Number(input.restEnd);
    const validRestEnd = restEndMs !== null && Number.isFinite(restEndMs) && restEndMs > 0 ? restEndMs : null;
    if (validRestEnd !== null && validRestEnd < now - 5000 && !input.nativeNotificationArmed) {
      anomalies.push({ code: "timer.stalled", feature: "timers", severity: "error", summary: "Rest timer expired without active notification.", recoverable: true });
      recommendedRecovery.push("rearm_rest_timer");
    }
    if (input.lastSaveVerified === false || input.nativeWebMismatch) {
      anomalies.push({ code: "ui_sync.failed", feature: "ui_sync", severity: "critical", summary: input.nativeWebMismatch ? "Native/web build mismatch detected." : "Program/workout save readback verification failed.", recoverable: true });
      recommendedRecovery.push("reconcile_program_state");
    }
    if (input.watch?.paired && input.watch?.installed && input.watchSyncFailed) {
      anomalies.push({ code: "watch.update_failed", feature: "watch", severity: "warn", summary: "Apple Watch paired/installed but sync failed.", recoverable: true });
      recommendedRecovery.push("resync_watch");
    }
    if (input.memoryLoadFailed) {
      anomalies.push({ code: "coach.no_response", feature: "coach", severity: "error", summary: "Conversation context or persistent memory failed to load.", recoverable: true });
    }
    return {
      schemaVersion: 1,
      generatedAt: now,
      builds: {
        appVersion: clean(input.appVersion || "1.5.1", 24),
        nativeBuild: clean(input.nativeBuild || "", 24),
        webBuild: clean(input.webBuild || "", 40),
        platform: clean(input.platform || "web", 24),
      },
      audioSession: {
        state: clean(input.audioState || "idle", 32),
        routeKind: clean(input.routeKind || "default", 32),
        bluetooth: Boolean(input.bluetooth),
        duckingActive: Boolean(input.duckingActive),
      },
      microphoneAndWake: {
        listeningState: clean(input.listeningState || "idle", 32),
        wakeArmed: Boolean(input.wakeArmed),
        lastWakeError: clean(input.lastWakeError, 80),
      },
      lifecycle: {
        visibilityState: clean(input.visibilityState || "visible", 24),
        backgroundTransitions: Number.isFinite(Number(input.backgroundTransitions)) ? Number(input.backgroundTransitions) : 0,
      },
      timers: {
        restEnd: validRestEnd,
        nativeNotificationArmed: Boolean(input.nativeNotificationArmed),
      },
      music: {
        externalPlaying: Boolean(input.externalPlaying),
        interruptionCount: musicInt,
        restoredCount: musicRes,
      },
      watch: {
        supported: Boolean(input.watch?.supported),
        paired: Boolean(input.watch?.paired),
        installed: Boolean(input.watch?.installed),
        reachable: Boolean(input.watch?.reachable),
      },
      coachAndPersistence: {
        lastSaveVerified: input.lastSaveVerified !== false,
        blackBoxCount: bb.count,
        blackBoxFailures: bb.failureCount,
        blackBoxRecoveries: bb.recoveryCount,
        lastFailureCode: bb.lastFailure?.code || null,
      },
      anomalies,
      recommendedRecovery: [...new Set(recommendedRecovery)],
    };
  }

  return {VERSION, MAX_QUEUE, MAX_BATCH, RETENTION_DAYS, BLACKBOX_WINDOW_MS, BLACKBOX_MAX_EVENTS, SEVERITIES, ENVIRONMENTS, FEATURES, STAGES, CLASSES, CODES, FEEDBACK_KINDS,
    STRATEGIES, OWNERS, redact, sanitize, scrubStoredError, fingerprint, enqueue, takeBatch, acknowledge, backoffMs, isIssue, isFailure, aggregate, compareBuilds, overview,
    mayRecover, RECOVERY_STRATEGIES, runRecoveryPlan, repairDirective, recordBlackBoxEvent, snapshotBlackBox, buildDeviceReport, randomId};
});
