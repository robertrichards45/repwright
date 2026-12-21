/* BeyondRep automatic app updates.
   The deployed web app is fingerprinted by the server (/api/health "web"). An open copy notices a different
   fingerprint, or a new service worker taking control, then waits for a safe moment and reloads itself, so nobody
   has to press Reload app update. It never reloads during a workout, a Coach conversation, an open sheet, unsaved
   typing, a food estimate, speech or media playback; it never loops; and it never claims an iPhone app update when
   only web content changed. Data lives in IndexedDB and local storage, which a reload keeps.

   Pure policy functions are exported for tests; the controller is created by app.js with the app's own probes. */
(function (root) {
  "use strict";
  const RECORD = "br-auto-update-v1";          // localStorage: the last automatic attempt (target, attempts, time)
  const RELOADED = "br-update-reload-v1";      // sessionStorage: an automatic reload just happened (intro skipped)
  const SCROLL = "br-update-scroll-v1";        // sessionStorage: where the person was, restored after the reload
  const FOREGROUND_GAP_MS = 60e3, PERIODIC_MS = 30 * 60e3, IDLE_MS = 45e3, BOOT_GRACE_MS = 8e3;
  const MAX_ATTEMPTS = 2, GIVE_UP_MS = 6 * 3600e3, RETRY_GAP_MS = 2 * 60e3;

  const validBuild = v => typeof v === "string" && /^[0-9a-f]{8,64}$/i.test(v);

  // When to ask the server. Opening always checks; returning to the foreground checks at most once a minute;
  // a long-open app checks every 30 minutes.
  function shouldCheck(reason, lastAt, now) {
    if (reason === "open" || reason === "manual") return true;
    if (!Number.isFinite(lastAt) || lastAt <= 0) return true;
    if (reason === "foreground") return now - lastAt >= FOREGROUND_GAP_MS;
    if (reason === "periodic") return now - lastAt >= PERIODIC_MS;
    return now - lastAt >= FOREGROUND_GAP_MS;
  }

  // Never loop: two automatic attempts per target build, at least two minutes apart; after that, automatic
  // updates to that build stop for six hours (the manual Reload app update in Settings still works).
  function attemptAllowed(record, target, now) {
    if (!record || typeof record !== "object" || record.target !== target) return {ok:true};
    const attempts = Number.isFinite(record.attempts) ? record.attempts : 0, at = Number.isFinite(record.at) ? record.at : 0;
    if (attempts >= MAX_ATTEMPTS) return now - at >= GIVE_UP_MS ? {ok:true, reset:true} : {ok:false, reason:"gave-up"};
    if (now - at < RETRY_GAP_MS) return {ok:false, reason:"too-soon"};
    return {ok:true};
  }
  function nextRecord(record, target, now, reset) {
    const same = record && record.target === target && !reset;
    return {target, attempts:(same && Number.isFinite(record.attempts) ? record.attempts : 0) + 1, at:now};
  }

  // The first probe that says "not now" wins, so the reason can be recorded for diagnostics.
  const BLOCKERS = [
    ["workout", p => p.activeWorkout],
    ["sheet", p => p.sheetOpen],
    ["coach", p => p.coachBusy],
    ["voice", p => p.voiceCapture],
    ["speech", p => p.speaking],
    ["media", p => p.mediaPlaying],
    ["food", p => p.foodDraft],
    ["typing", p => p.unsavedInput],
    ["camera", p => p.cameraOpen],
  ];
  function blockedBy(probes) {
    if (!probes || typeof probes !== "object") return "unknown";
    for (const [name, test] of BLOCKERS) { try { if (test(probes)) return name; } catch { return name; } }
    return null;
  }
  // When the reload may happen, given nothing blocks it: right as the app comes back to the screen (before the person
  // has done anything), while it is hidden, or after a quiet stretch on screen. Never in the first seconds after launch.
  function moment({visible, justForegrounded, idleMs, sinceBootMs}) {
    if (sinceBootMs < BOOT_GRACE_MS) return false;
    if (!visible) return true;
    if (justForegrounded) return true;
    return idleMs >= IDLE_MS;
  }

  // An iPhone app (native shell) older than the web app needs is reported once, as a TestFlight/App Store update.
  function nativeBehind(current, minimum) {
    const parse = v => String(v || "").split(".").map(n => parseInt(n, 10));
    if (!minimum || !current) return false;
    const a = parse(current), b = parse(minimum);
    if (a.some(n => !Number.isFinite(n)) || b.some(n => !Number.isFinite(n))) return false;
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i] || 0, y = b[i] || 0;
      if (x !== y) return x < y;
    }
    return false;
  }

  function create(opts) {
    const now = opts.now || (() => Date.now());
    const local = opts.localStorage, session = opts.sessionStorage;
    const log = opts.log || (() => {});
    const bootAt = now();
    let baseline = validBuild(opts.currentBuild?.()) ? opts.currentBuild().toLowerCase() : null, target = null, swReady = false, lastCheck = 0, lastInput = bootAt, foregroundAt = 0;
    let checking = null, applying = false, nativeNoticed = false, timer = 0;

    const read = (store, key) => { try { return JSON.parse(store.getItem(key) || "null"); } catch { return null; } };
    const write = (store, key, value) => { try { store.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

    // After an automatic reload, confirm it reached the build it went for. If it didn't, the record stays and
    // counts as a failed attempt; if it did, the record is cleared.
    function settle(build) {
      const record = read(local, RECORD);
      if (record && record.target === build) { try { local.removeItem(RECORD); } catch {} log("update.applied", {build}); }
      else if (record && record.target) log("update.not-applied", {target:record.target, build, attempts:record.attempts});
    }

    function noteHealth(health) {
      if (!health || typeof health !== "object") return;
      const build = validBuild(health.web) ? health.web.toLowerCase() : null;
      if (build) {
        if (!baseline) { baseline = build; settle(build); }
        else if (build !== baseline && build !== target) { target = build; log("update.available", {from:baseline, to:build}); }
      }
      if (!nativeNoticed && nativeBehind(opts.nativeVersion?.(), health.minNative)) {
        nativeNoticed = true; opts.onNativeUpdate?.(health.minNative);
      }
      schedule();
    }
    // A new service worker took control: its install already fetched and cached every app file in one atomic step.
    function noteWorkerUpdate() { swReady = true; if (!target) target = "sw"; log("update.worker-ready", {}); schedule(); }

    async function check(reason) {
      if (checking) return checking;
      const t = now();
      if (!shouldCheck(reason, lastCheck, t)) return null;
      lastCheck = t;
      checking = (async () => {
        try {
          if (opts.online && !opts.online()) return null;
          const reg = await opts.registration?.().catch(() => null);
          if (reg && typeof reg.update === "function") await reg.update().catch(() => {});
          const health = await opts.fetchHealth();
          noteHealth(health);
          return health;
        } catch { return null; } finally { checking = null; }
      })();
      return checking;
    }

    // Integrity before activating, for copies without a service worker (such as the iPhone app's web view):
    // the server must still report the target build and serve the app page and main script successfully.
    async function validate() {
      if (swReady && target === "sw") return true;
      try {
        const health = await opts.fetchHealth();
        if (!health || (target !== "sw" && health.web !== target)) { if (validBuild(health?.web)) target = health.web; return false; }
        for (const file of ["./", "app.js"]) {
          const r = await opts.fetch(file, {cache:"reload", credentials:"same-origin"});
          if (!r || !r.ok) return false;
        }
        return true;
      } catch { return false; }
    }

    async function apply(trigger) {
      if (applying || !target || target === baseline) return false;
      if (opts.online && !opts.online()) return false;
      const t = now();
      const probes = opts.probes();
      const blocker = blockedBy(probes);
      if (blocker) { log("update.waiting", {blocker}); return false; }
      if (!moment({visible:opts.visible(), justForegrounded:trigger === "foreground" && t - foregroundAt < 1500,
        idleMs:t - lastInput, sinceBootMs:t - bootAt})) return false;
      const key = target === "sw" ? "sw:" + (baseline || "") : target;
      const record = read(local, RECORD), allowed = attemptAllowed(record, key, t);
      if (!allowed.ok) { log("update.held", {reason:allowed.reason}); return false; }
      applying = true;
      try {
        if (!(await validate())) { log("update.invalid", {}); return false; }
        // Look again: validation took time, and the person may have started something.
        if (blockedBy(opts.probes()) || (opts.visible() && now() - lastInput < 1500 && trigger !== "foreground")) return false;
        if (!write(local, RECORD, nextRecord(record, key, t, allowed.reset))) return false;   // no record, no reload
        write(session, RELOADED, now());
        write(session, SCROLL, {hash:opts.hash?.() || "", y:opts.scrollY?.() || 0});
        log("update.reloading", {trigger});
        opts.reload();
        return true;
      } finally { applying = false; }
    }

    function schedule() {
      clearTimeout(timer);
      if (!target || target === baseline) return;
      timer = setTimeout(() => { void apply("idle").then(done => { if (!done) schedule(); }); }, opts.visible() ? IDLE_MS : 1000);
      timer?.unref?.();
    }

    if (baseline) settle(baseline);
    return {
      check, noteHealth, noteWorkerUpdate, apply, schedule,
      noteInput() { lastInput = now(); },
      stop() { clearTimeout(timer); timer = 0; },
      foreground() { foregroundAt = now(); void check("foreground").then(() => apply("foreground")); },
      hidden() { void apply("hidden"); },
      state: () => ({baseline, target, swReady, lastCheck}),
    };
  }

  // Read once at start-up: whether this launch was an automatic update reload, and where to put the person back.
  function consumeReload(session, now = Date.now()) {
    let at = 0, scroll = null;
    try { at = +JSON.parse(session.getItem(RELOADED) || "0") || 0; scroll = JSON.parse(session.getItem(SCROLL) || "null"); } catch {}
    try { session.removeItem(SCROLL); } catch {}
    return {recent:now - at < 60e3, scroll};
  }

  const api = {shouldCheck, attemptAllowed, nextRecord, blockedBy, moment, nativeBehind, create, consumeReload, validBuild,
    keys:{RECORD, RELOADED, SCROLL}, timing:{FOREGROUND_GAP_MS, PERIODIC_MS, IDLE_MS, BOOT_GRACE_MS, MAX_ATTEMPTS, GIVE_UP_MS, RETRY_GAP_MS}};
  if (typeof module === "object" && module.exports) module.exports = api; else root.RWAppUpdate = api;
})(typeof window === "undefined" ? globalThis : window);
