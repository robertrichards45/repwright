// Owner Device Testing Center: turns what the iPhone app reports into plain pass / fail / not checked rows.
// Pure functions only, so the same rules run in the app and in Node tests. Nothing here reads health values,
// workouts or credentials: only permission states, counts, versions and the integration log.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RWDeviceChecks = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const DAY = 864e5;
  const CAUSE_TEXT = {
    "not-paired": "No Apple Watch is paired with this iPhone",
    "watch-app-not-installed": "The BeyondRep watch app isn't installed on the watch",
    "session-inactive": "The watch link hasn't started yet; open the watch app once",
    "unsupported": "This device can't talk to an Apple Watch",
    "module-missing": "This iPhone build doesn't include the watch link",
    "send-failed": "The watch didn't accept the update",
    "notifications-denied": "Notifications are turned off for BeyondRep in iPhone Settings",
    "some-not-scheduled": "Some reminders couldn't be scheduled",
    "schedule-failed": "iOS refused to schedule the notification",
    "denied": "Apple Health permission for workouts is off",
    "unavailable": "Apple Health isn't available on this device",
    "failed": "Apple Health refused the save",
    "no-reply": "The iPhone app didn't answer in time",
    "app-group-write-failed": "The widget's shared storage couldn't be written",
    "workout-changed": "The workout changed before the watch tap arrived",
    "workout-ended": "A watch tap arrived after the workout ended",
    "live-disabled": "Live Activities are turned off for BeyondRep",
    "live-unsupported": "This iPhone can't show Live Activities (iOS 16.2 or later is needed)",
    "live-failed": "iOS refused to show the workout on the Lock Screen",
    "live-invalid": "The Lock Screen card got a workout it couldn't read",
    "set-not-saved": "The set from the watch couldn't be saved",
  };
  // What the owner can do about it, in the iPhone's own words. Causes with no owner action are left out.
  const FIX_TEXT = {
    "not-paired": "Pair the watch in the iPhone's Watch app.",
    "watch-app-not-installed": "In the iPhone's Watch app, scroll to BeyondRep and tap Install.",
    "session-inactive": "Open BeyondRep on the watch once.",
    "module-missing": "Install the latest TestFlight build.",
    "notifications-denied": "iPhone Settings → BeyondRep → Notifications → Allow Notifications.",
    "denied": "Health app → your picture → Apps → BeyondRep → turn on Workouts.",
    "app-group-write-failed": "Install the latest TestFlight build; if it persists, remove and re-add the widget.",
    "no-reply": "Close and reopen BeyondRep, then run the checks again.",
    "some-not-scheduled": "Turn workout reminders off and on again in Settings.",
    "live-disabled": "iPhone Settings → BeyondRep → turn on Live Activities.",
  };
  const fixText = cause => FIX_TEXT[cause] || "";
  const causeText = cause => CAUSE_TEXT[cause] || (cause ? "Other integration failure" : "Failed");
  const row = (id, label, state, detail, how, cause) => ({id, label, state, detail, how, ...(state === "fail" && fixText(cause) ? {fix:fixText(cause)} : {})});
  const validTime = (e, now) => e && Number.isFinite(e.at) && e.at > 0 && e.at <= now;
  const lastFor = (log, op, now) => log.reduce((last, e) => e?.op === op && validTime(e, now) && (!last || e.at >= last.at) ? e : last, null);
  const OPERATIONS = {"watch.update":"Watch update", "watch.command":"Watch set logging", "health.save":"Apple Health save", "widget.update":"Widget update", "liveActivity":"Lock Screen card", "reminders.schedule":"Reminders", "notification.test":"Test notification"};
  function history(log) {
    return log.filter(e => e && Number.isFinite(e.at) && e.at > 0).slice(-40).map(e => ({
      at:e.at, op:OPERATIONS[e.op] || "Other integration", ok:e.ok === true, recovered:e.recovered === true,
      cause:e.ok === true ? "" : (CAUSE_TEXT[e.cause] || "Other integration failure")
    }));
  }
  const ago = (at, now) => {
    const m = Math.round((now - at) / 6e4);
    return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago";
  };

  // input: {native: RW_NATIVE flags or null, status: nativeStatus reply or null, statusError, log: integrationLog,
  //   state: latest result per op, queue: pending Health saves, backend: {ok, commit} | null, web: build, now}
  function evaluate(input) {
    const now = input.now || Date.now();
    const native = input.native || null, st = input.status || null, log = Array.isArray(input.log) ? input.log : [];
    const state = input.state || {}, queue = Array.isArray(input.queue) ? input.queue : [];
    const rows = [];
    const inApp = !!native;
    const latest = op => {
      const s = state[op], l = lastFor(log, op, now);
      return validTime(s, now) && (!l || s.at >= l.at) ? s : l;
    };

    rows.push(input.backend == null ? row("backend", "Server connection", "unverified", "Not checked yet", "automated")
      : input.backend.ok ? row("backend", "Server connection", "pass", "Reached the server" + (input.backend.commit ? " (version " + input.backend.commit + ")" : ""), "automated")
      : row("backend", "Server connection", "fail", "Couldn't reach the server", "automated"));

    if (!inApp) {
      rows.push(row("app", "iPhone app", "unverified", "Open this page in the BeyondRep iPhone app to run the device checks", "physical"));
      return {rows, inApp, summary:summarize(rows)};
    }
    rows.push(row("app", "App versions", "pass", "iPhone app " + (st && st.version || native.version || "unknown") + (st && st.build ? " (build " + st.build + ")" : "") + " · web " + (input.web || "?"), "automated"));
    if (!st) {
      const why = input.statusError || (native.deviceChecks ? "The iPhone app didn't answer" : "This iPhone build is too old to report device checks; install the latest TestFlight build");
      rows.push(row("status", "Device report", native.deviceChecks ? "fail" : "unverified", why, "physical", native.deviceChecks ? "no-reply" : "module-missing"));
    }

    // Apple Watch
    const w = st && st.watch, watchOp = latest("watch.update");
    if (st && !st.watchApp) rows.push(row("watch", "Apple Watch connection", "unverified", "This iPhone build doesn't include the watch app", "physical"));
    else if (w) {
      const bad = !w.supported ? "unsupported" : w.activated === false ? "session-inactive" : !w.paired ? "not-paired" : !w.installed ? "watch-app-not-installed" : null;
      rows.push(bad ? row("watch", "Apple Watch connection", "fail", causeText(bad), "physical", bad)
        : row("watch", "Apple Watch connection", "pass", "Paired, watch app installed" + (w.reachable ? ", watch app open now" : ""), "physical"));
    } else if (st) rows.push(row("watch", "Apple Watch connection", "unverified", "The watch link didn't report", "physical"));
    rows.push(!watchOp ? row("watchSend", "Watch updates", "unverified", "No watch update sent yet. Start a workout, then check again", "physical")
      : watchOp.ok ? row("watchSend", "Watch updates", "pass", "Last update delivered" + (watchOp.at ? " " + ago(watchOp.at, now) : ""), "physical")
      : row("watchSend", "Watch updates", "fail", causeText(watchOp.cause), "physical", watchOp.cause));
    const cmd = latest("watch.command");
    rows.push(!cmd ? row("watchCommand", "Log set from the watch", "unverified", "Not tried yet. Tap Log set on the watch during a workout", "physical")
      : cmd.ok ? row("watchCommand", "Log set from the watch", "pass", "Last set from the watch was saved" + (cmd.at ? " " + ago(cmd.at, now) : ""), "physical")
      : row("watchCommand", "Log set from the watch", "fail", causeText(cmd.cause), "physical"));

    // Apple Health
    const h = st && st.health;
    if (h) {
      rows.push(!h.available ? row("health", "Apple Health workout saving", "fail", causeText("unavailable"), "physical")
        : h.workoutWrite === "allowed" ? row("health", "Apple Health workout saving", "pass", "Permission is on", "physical")
        : h.workoutWrite === "denied" ? row("health", "Apple Health workout saving", "fail", causeText("denied"), "physical", "denied")
        : row("health", "Apple Health workout saving", "unverified", "Permission hasn't been asked yet. Turn on Save workouts to Apple Health in Settings", "physical"));
    }
    const hs = latest("health.save");
    if (queue.length) rows.push(row("healthQueue", "Workouts waiting for Apple Health", "fail", queue.length + " waiting, will retry automatically" + (queue[0] && queue[0].cause ? " (" + causeText(queue[0].cause) + ")" : ""), "automated", queue[0] && queue[0].cause));
    else rows.push(!hs ? row("healthQueue", "Workouts saved to Apple Health", "unverified", "No workout saved yet", "physical")
      : hs.ok ? row("healthQueue", "Workouts saved to Apple Health", "pass", "Last save worked, nothing waiting", "physical")
      : row("healthQueue", "Workouts saved to Apple Health", "fail", causeText(hs.cause), "physical"));

    // Notifications and reminders
    const n = st && st.notifications;
    if (n) {
      const allowed = n.status === "granted";
      rows.push(allowed ? row("notifications", "Notification permission", "pass", "Allowed", "physical")
        : n.status === "denied" ? row("notifications", "Notification permission", "fail", causeText("notifications-denied"), "physical", "notifications-denied")
        : row("notifications", "Notification permission", "unverified", "Not asked yet. Send a test notification to ask", "physical"));
      rows.push(n.reminders > 0 ? row("reminders", "Workout reminders", "pass", n.reminders + " scheduled" + (n.nextReminderAt ? ", next " + new Date(n.nextReminderAt).toLocaleString([], {weekday:"short", hour:"numeric", minute:"2-digit"}) : ""), "physical")
        : row("reminders", "Workout reminders", allowed ? "unverified" : "fail", allowed ? "None scheduled. Turn on reminders and plan a workout" : "Can't schedule until notifications are allowed", "physical"));
    }
    const test = latest("notification.test");
    rows.push(!test ? row("testNotification", "Test notification", "unverified", "Not sent. Tap Send test notification; it should arrive in 5 seconds", "physical")
      : test.ok ? row("testNotification", "Test notification", "unverified", "Scheduled " + (test.at ? ago(test.at, now) : "") + ". Did it arrive? Only you can confirm that", "physical")
      : row("testNotification", "Test notification", "fail", causeText(test.cause), "physical", test.cause));

    // Widget
    if (st && !st.widget) rows.push(row("widget", "Home Screen widget", "unverified", "This iPhone build doesn't include the widget", "physical"));
    else {
      const wd = latest("widget.update");
      rows.push(!wd ? row("widget", "Home Screen widget", "unverified", "No widget update yet", "physical")
        : wd.ok ? row("widget", "Home Screen widget", "pass", "Last update written" + (wd.at ? " " + ago(wd.at, now) : ""), "physical")
        : row("widget", "Home Screen widget", "fail", causeText(wd.cause), "physical", wd.cause));
    }

    // Lock Screen and Dynamic Island card
    const la = st && st.liveActivity, lr = latest("liveActivity");
    if (st && st.liveActivity === null) rows.push(row("liveActivity", "Lock Screen workout card", "unverified", "This iPhone build doesn't include it", "physical"));
    else if (la && la.enabled === false) rows.push(row("liveActivity", "Lock Screen workout card", "fail", causeText("live-disabled"), "physical", "live-disabled"));
    else if (lr && !lr.ok) rows.push(row("liveActivity", "Lock Screen workout card", "fail", causeText(lr.cause), "physical", lr.cause));
    else if (lr && lr.ok) rows.push(row("liveActivity", "Lock Screen workout card", "pass", "Last update accepted" + (lr.at ? " " + ago(lr.at, now) : "") + ". Check the Lock Screen to confirm it shows", "physical"));
    else if (st) rows.push(row("liveActivity", "Lock Screen workout card", "unverified", "Start a workout, then lock the phone to see it", "physical"));

    const recent = log.filter(e => validTime(e, now) && e.ok === false && now - e.at < 7 * DAY);
    // A later successful result for the SAME operation proves recovery of that earlier failure.
    // Do not infer recovery merely from a different operation succeeding or a setting changing.
    const successfulAt = new Map();
    const rememberSuccess = (op, e) => {
      if (e?.ok === true && validTime(e, now) && e.at > (successfulAt.get(op) ?? -Infinity)) successfulAt.set(op, e.at);
    };
    for (const e of log) if (e) rememberSuccess(e.op, e);
    for (const [op, e] of Object.entries(state)) rememberSuccess(op, e);
    const recovered = recent.filter(e => (successfulAt.get(e.op) ?? -Infinity) > e.at);
    const pending = recent.filter(e => (successfulAt.get(e.op) ?? -Infinity) <= e.at).sort((a,b) => a.at - b.at);
    const open = new Set(pending.map(e => e.op)).size;
    const detail = `${recent.length} recorded failures in 7 days · ${recovered.length} followed by success · ${open} operation${open === 1 ? "" : "s"} without a later success`;
    rows.push(pending.length ? row("errors", "Recent integration history", "fail", detail + " (latest not recovered: " + causeText(pending[pending.length - 1].cause) + ")", "automated")
      : row("errors", "Recent integration history", "pass", recent.length ? detail : "No failures recorded in the last 7 days", "automated"));
    return {rows, inApp, summary:summarize(rows), history:history(log), integrationHistory:{failures:recent.length,recovered:recovered.length,operationsWithoutLaterSuccess:open}};
  }
  function summarize(rows) {
    const c = {pass:0, fail:0, unverified:0};
    rows.forEach(r => { c[r.state] = (c[r.state] || 0) + 1; });
    return c;
  }
  // Plain-text report to paste to a developer: states and causes only, no health values, workouts or keys.
  function report(result, meta) {
    const label = {pass:"PASS", fail:"FAIL", unverified:"NOT CHECKED"};
    const head = ["BeyondRep iPhone & Watch checks", meta && meta.when ? "When: " + meta.when : "", meta && meta.versions ? "Versions: " + meta.versions : ""].filter(Boolean);
    const events = (result.history || []).map(e => `${new Date(e.at).toISOString()} · ${e.op}: ${e.ok ? (e.recovered ? "recovered" : "working") : e.cause}`);
    return head.concat(result.rows.map(r => `${label[r.state]}: ${r.label}: ${r.detail}${r.fix ? " Fix: " + r.fix : ""} [${r.how}]`), events.length ? ["", "Retained integration events (device-local, sanitized):", ...events] : []).join("\n");
  }
  return {evaluate, causeText, fixText, summarize, report};
});
