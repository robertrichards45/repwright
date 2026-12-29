const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const D = require("../public/diagnostics.js");

const NOW = Date.UTC(2026, 11, 21, 10, 0, 0);

test("RECOVERY_STRATEGIES maps every recommendedRecovery action to a defined bounded strategy", () => {
  const report = D.buildDeviceReport({
    wakeEnabled: true,
    wakeArmed: false,
    listeningState: "idle",
    audioState: "interrupted",
    restEnd: NOW - 10000,
    nativeNotificationArmed: false,
    lastSaveVerified: false,
    watch: { supported: true, paired: true, installed: true },
    watchSyncFailed: true,
    blackBoxEvents: [
      { id: "e1", at: NOW - 2000, code: "workout.save_failed", class: "confirmed" },
      { id: "e2", at: NOW - 1000, code: "watch.update_failed", class: "confirmed" },
      { id: "e3", at: NOW - 500, code: "timer.silent", class: "confirmed" },
    ],
  }, NOW);
  assert.ok(report.recommendedRecovery.includes("rearm_wake"));
  assert.ok(report.recommendedRecovery.includes("recover_audio_session"));
  assert.ok(report.recommendedRecovery.includes("rearm_rest_timer"));
  assert.ok(report.recommendedRecovery.includes("reconcile_program_state"));
  assert.ok(report.recommendedRecovery.includes("resync_watch"));
  for (const action of report.recommendedRecovery) {
    const strategy = D.RECOVERY_STRATEGIES[action];
    assert.ok(strategy, `missing strategy mapping for ${action}`);
    assert.equal(D.mayRecover(strategy, [], { now: NOW }).ok, true);
  }
});

test("runRecoveryPlan executes all 5 recovery actions, verifies outcomes, and emits recovery.succeeded", async () => {
  const report = {
    recommendedRecovery: [
      "rearm_wake",
      "recover_audio_session",
      "rearm_rest_timer",
      "reconcile_program_state",
      "resync_watch",
    ],
  };
  const recorded = [];
  const executed = [];
  const handlers = {
    rearm_wake: () => { executed.push("rearm_wake"); return { ok: true, detail: "wake_rearmed" }; },
    recover_audio_session: async () => { executed.push("recover_audio_session"); return { ok: true, detail: "audio_session_restored" }; },
    rearm_rest_timer: () => { executed.push("rearm_rest_timer"); return { ok: true, detail: "rest_timer_synced" }; },
    reconcile_program_state: async () => { executed.push("reconcile_program_state"); return { ok: true, detail: "reconciled_1_programs" }; },
    resync_watch: () => { executed.push("resync_watch"); return { ok: true, detail: "watch_resynced" }; },
  };
  const res = await D.runRecoveryPlan(report, handlers, {
    now: NOW,
    record: (code, info) => recorded.push({ code, ...info }),
  });
  assert.equal(res.attempted, 5);
  assert.equal(res.recovered, 5);
  assert.equal(res.failed, 0);
  assert.equal(res.escalated, 0);
  assert.deepEqual(executed, report.recommendedRecovery);
  assert.equal(recorded.length, 5);
  assert.ok(recorded.every(ev => ev.code === "recovery.succeeded" && ev.recovered === true && ev.class === "recovered"));
  assert.ok(recorded.find(ev => ev.op === "recover_audio_session").recoveryCodes.includes("music.interrupted"));
});

test("runRecoveryPlan enforces mayRecover cooldowns and escalates when attempt limit is reached", async () => {
  const report = { recommendedRecovery: ["rearm_wake"] };
  const history = {};
  const recorded = [];
  const handlers = { rearm_wake: () => ({ ok: false, detail: "wake_not_armed" }) };

  // Attempt 1 fails and records recovery.failed
  const r1 = await D.runRecoveryPlan(report, handlers, {
    history,
    now: NOW,
    record: (code, info) => recorded.push({ code, ...info }),
  });
  assert.equal(r1.failed, 1);
  assert.equal(recorded[0].code, "recovery.failed");
  assert.equal(recorded[0].outcome, "failed");

  // Immediate retry within 5s cooldown is skipped
  const r2 = await D.runRecoveryPlan(report, handlers, {
    history,
    now: NOW + 1000,
    record: (code, info) => recorded.push({ code, ...info }),
  });
  assert.equal(r2.skipped, 1);
  assert.equal(r2.results[0].reason, "cooldown");

  // Exhaust remaining attempts (maxAttempts = 3 for ai.reconnect-session)
  await D.runRecoveryPlan(report, handlers, { history, now: NOW + 10000 });
  await D.runRecoveryPlan(report, handlers, { history, now: NOW + 20000 });

  // 4th attempt escalates with attempt_limit
  const escalatedEvents = [];
  const r4 = await D.runRecoveryPlan(report, handlers, {
    history,
    now: NOW + 30000,
    record: (code, info) => escalatedEvents.push({ code, ...info }),
  });
  assert.equal(r4.escalated, 1);
  assert.equal(r4.results[0].status, "escalated");
  assert.equal(r4.results[0].reason, "limit");
  assert.equal(escalatedEvents[0].code, "recovery.failed");
  assert.equal(escalatedEvents[0].outcome, "escalated");
});

test("runRecoveryPlan catches handler exceptions without crashing", async () => {
  const recorded = [];
  const res = await D.runRecoveryPlan(
    { recommendedRecovery: ["recover_audio_session"] },
    { recover_audio_session: () => { throw new Error("audio_bridge_down"); } },
    { now: NOW, record: (code, info) => recorded.push({ code, ...info }) }
  );
  assert.equal(res.failed, 1);
  assert.equal(recorded[0].code, "recovery.failed");
  assert.match(recorded[0].detail, /audio_bridge_down/);
});

test("app.js wires closed-loop automatic recovery controller and triggers", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(src, /function buildDeviceReportInput\(\)/);
  assert.match(src, /function scheduleClosedLoopRecovery\(/);
  assert.match(src, /async function runClosedLoopRecovery\(/);
  assert.match(src, /RWDiagnostics\.runRecoveryPlan\(/);
  assert.match(src, /runAutoRecovery:\s*\(trigger\s*=\s*"manual"\)\s*=>\s*runClosedLoopRecovery\(trigger\)/);
  assert.match(src, /RECOVERABLE_DIAG_CODES\.has\(code\)/);
  assert.match(src, /"wake\.failed"/);
  assert.match(src, /"music\.interrupted"/);
  assert.doesNotMatch(src, /"voice\.wake_failed"/);
  assert.doesNotMatch(src, /"music\.no_resume"/);
  assert.match(src, /if \(RECOVERABLE_DIAG_CODES\.has\(code\)\) scheduleClosedLoopRecovery\(code\);\s*if \(!diagOn\(\)/);
  assert.match(src, /scheduleClosedLoopRecovery\("foreground"\)/);
});

test("a successful automatic recovery resolves the matching issue without erasing its evidence", () => {
  const failure = D.sanitize({id:"music-failure", at:NOW - 2000, code:"music.interrupted", op:"music.resume", class:"confirmed", env:"testflight"}, NOW);
  const recovery = D.sanitize({id:"music-recovery", at:NOW - 1000, code:"recovery.succeeded", op:"recover_audio_session", strategy:"audio.restore-session", recoveryCodes:["music.interrupted"], recovered:true, class:"recovered", env:"testflight"}, NOW);
  const issues = D.aggregate([failure, recovery], {now:NOW});
  assert.equal(issues.length, 1);
  assert.equal(issues[0].status, "resolved");
  assert.equal(issues[0].autoResolved, true);
  assert.equal(issues[0].unresolved, false);
  assert.equal(issues[0].count, 1);
});

test("an exhausted recovery reports its escalation once per day, not on every run (recovery.failed flood)", async () => {
  const report = { recommendedRecovery: ["rearm_wake"] };
  const history = {};
  const handlers = { rearm_wake: () => ({ ok: false }) };
  for (let i = 0; i < 3; i++) await D.runRecoveryPlan(report, handlers, { history, now: NOW + i * 10000 });
  const events = [];
  const record = (code, info) => events.push({ code, ...info });
  for (let i = 0; i < 20; i++) {
    const r = await D.runRecoveryPlan(report, handlers, { history, now: NOW + 60000 + i * 60000, record });
    assert.equal(r.escalated, 1);
  }
  assert.equal(events.filter(e => e.outcome === "escalated").length, 1);
  // A new day starts a new window only once attempts have aged out; the old history entries expire after 24h.
  const later = await D.runRecoveryPlan(report, handlers, { history, now: NOW + 864e5 + 60000, record });
  assert.equal(later.attempted, 1);
});
