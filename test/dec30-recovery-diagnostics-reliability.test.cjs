// Regression tests for the Dec 30 TestFlight diagnostic findings:
// 1. Null/zero restEnd falsely flagging timer.stalled (Number(null) === 0 < now - 5000)
// 2. Wake-word recovery firing when wake is intentionally inactive/hidden or cooling down
// 3. Coalesced audio recovery counters drifting and falsely flagging music.interrupted while idle
// 4. mayRecover counting successful recoveries against a 24h failure cap & spamming attempt_limit
// 5. aggregate() falsely auto-resolving voice.cutoff / cross-tester issues on unrelated recovery.succeeded
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const D = require("../public/diagnostics.js");

const NOW = Date.UTC(2026, 11, 30, 22, 0, 0);

test("buildDeviceReport does not flag timer.stalled when no rest timer is active (restEnd is null, undefined, or 0)", () => {
  for (const restEnd of [null, undefined, 0]) {
    const rep = D.buildDeviceReport({
      restEnd,
      nativeNotificationArmed: false,
    }, NOW);
    assert.equal(rep.timers.restEnd, null, `expected timers.restEnd=null for input ${String(restEnd)}`);
    assert.equal(rep.anomalies.some(a => a.code === "timer.stalled"), false, `false timer.stalled for restEnd=${String(restEnd)}`);
    assert.equal(rep.recommendedRecovery.includes("rearm_rest_timer"), false, `false rearm_rest_timer for restEnd=${String(restEnd)}`);
  }

  // A genuinely expired active rest timer still triggers recovery
  const stalled = D.buildDeviceReport({
    restEnd: NOW - 10000,
    nativeNotificationArmed: false,
  }, NOW);
  assert.equal(stalled.timers.restEnd, NOW - 10000);
  assert.ok(stalled.anomalies.some(a => a.code === "timer.stalled"));
  assert.ok(stalled.recommendedRecovery.includes("rearm_rest_timer"));
});

test("buildDeviceReport does not flag wake.failed when wake is not expected on the current screen or app is hidden", () => {
  const notExpected = D.buildDeviceReport({
    wakeEnabled: true,
    wakeExpected: false,
    wakeArmed: false,
    visibilityState: "visible",
  }, NOW);
  assert.equal(notExpected.anomalies.some(a => a.code === "wake.failed"), false);
  assert.equal(notExpected.recommendedRecovery.includes("rearm_wake"), false);

  const hidden = D.buildDeviceReport({
    wakeEnabled: true,
    wakeExpected: true,
    wakeArmed: false,
    visibilityState: "hidden",
  }, NOW);
  assert.equal(hidden.anomalies.some(a => a.code === "wake.failed"), false);
  assert.equal(hidden.recommendedRecovery.includes("rearm_wake"), false);

  // When wake IS expected and visible and mic is free, unarmed wake is still flagged
  const genuine = D.buildDeviceReport({
    wakeEnabled: true,
    wakeExpected: true,
    wakeArmed: false,
    micBusy: false,
    visibilityState: "visible",
  }, NOW);
  assert.ok(genuine.anomalies.some(a => a.code === "wake.failed"));
  assert.ok(genuine.recommendedRecovery.includes("rearm_wake"));
});

test("buildDeviceReport does not flag music.interrupted from historical counter drift when audio is idle and unducked", () => {
  const idleDrift = D.buildDeviceReport({
    audioState: "idle",
    duckingActive: false,
    musicInterruptions: 4,
    musicRestored: 2,
  }, NOW);
  assert.equal(idleDrift.anomalies.some(a => a.code === "music.interrupted"), false);
  assert.equal(idleDrift.recommendedRecovery.includes("recover_audio_session"), false);

  // Stuck ducking or interrupted audio still triggers recovery
  const stuckDuck = D.buildDeviceReport({
    audioState: "idle",
    duckingActive: true,
    musicInterruptions: 2,
    musicRestored: 1,
  }, NOW);
  assert.ok(stuckDuck.anomalies.some(a => a.code === "music.interrupted"));
  assert.ok(stuckDuck.recommendedRecovery.includes("recover_audio_session"));
});

test("mayRecover only counts failed attempts since last success against maxAttempts, while keeping cooldown and bounded escalation", async () => {
  // Five successful rest timer recoveries spaced past cooldown must NOT exhaust maxAttempts (2)
  const successHistory = [
    { at: NOW - 60000, ok: true },
    { at: NOW - 50000, ok: true },
    { at: NOW - 40000, ok: true },
    { at: NOW - 30000, ok: true },
    { at: NOW - 20000, ok: true },
  ];
  assert.equal(D.mayRecover("timer.recover-stalled", successHistory, { now: NOW }).ok, true);
  // Cooldown still applies immediately after a success
  assert.equal(D.mayRecover("timer.recover-stalled", [{ at: NOW - 500, ok: true }], { now: NOW }).why, "cooldown");

  // Consecutive failures still hit attempt_limit, and repeated checks while already escalated do not spam recovery.failed
  const history = {};
  const recorded = [];
  const handlers = { rearm_rest_timer: () => ({ ok: false, detail: "still_stalled" }) };
  await D.runRecoveryPlan({ recommendedRecovery: ["rearm_rest_timer"] }, handlers, { history, now: NOW, record: (c, i) => recorded.push({ c, ...i }) });
  await D.runRecoveryPlan({ recommendedRecovery: ["rearm_rest_timer"] }, handlers, { history, now: NOW + 5000, record: (c, i) => recorded.push({ c, ...i }) });
  const esc1 = await D.runRecoveryPlan({ recommendedRecovery: ["rearm_rest_timer"] }, handlers, { history, now: NOW + 10000, record: (c, i) => recorded.push({ c, ...i }) });
  const esc2 = await D.runRecoveryPlan({ recommendedRecovery: ["rearm_rest_timer"] }, handlers, { history, now: NOW + 15000, record: (c, i) => recorded.push({ c, ...i }) });
  assert.equal(esc1.escalated, 1);
  assert.equal(esc2.escalated, 1);
  const escalatedRecords = recorded.filter(r => r.c === "recovery.failed" && r.outcome === "escalated");
  assert.equal(escalatedRecords.length, 1, "escalation must be recorded once per failure streak, not spammed on every foreground event");
});

test("aggregate never auto-resolves voice.cutoff or cross-tester failures from unrelated recovery.succeeded events", () => {
  // 1. Live Coach provider cutoff must NEVER be auto-resolved by audio session recovery
  const cutoff = D.sanitize({
    id: "vc1", at: NOW - 5000, code: "voice.cutoff", stage: "provider-error",
    op: "live", detail: "provider-error conversation_already_has_active_response",
    tester: "t1", session: "s1", build: "1.5.155+cc56c67", env: "testflight", class: "confirmed",
  }, NOW);
  const audioRec = D.sanitize({
    id: "rec1", at: NOW - 1000, code: "recovery.succeeded", op: "recover_audio_session",
    strategy: "audio.restore-session", recoveryCodes: ["voice.cutoff", "music.interrupted"],
    recovered: true, class: "recovered", tester: "t1", session: "s1", build: "1.5.155+cc56c67", env: "testflight",
  }, NOW);
  const voiceIssues = D.aggregate([cutoff, audioRec], { now: NOW });
  assert.equal(voiceIssues.length, 1);
  assert.equal(voiceIssues[0].status, "new");
  assert.equal(voiceIssues[0].autoResolved, false);
  assert.equal(voiceIssues[0].unresolved, true);

  // 2. Tester 2 recovering music.interrupted must NOT auto-resolve Tester 1's unrecovered music.interrupted
  const failT1 = D.sanitize({
    id: "m1", at: NOW - 5000, code: "music.interrupted", op: "music.resume",
    tester: "t1", session: "s1", build: "1.5.155+cc56c67", env: "testflight", class: "confirmed",
  }, NOW);
  const recT2 = D.sanitize({
    id: "m2", at: NOW - 1000, code: "recovery.succeeded", op: "recover_audio_session",
    strategy: "audio.restore-session", recoveryCodes: ["music.interrupted"],
    recovered: true, class: "recovered", tester: "t2", session: "s2", build: "1.5.155+cc56c67", env: "testflight",
  }, NOW);
  const crossTesterIssues = D.aggregate([failT1, recT2], { now: NOW });
  assert.equal(crossTesterIssues.length, 1);
  assert.equal(crossTesterIssues[0].status, "new");
  assert.equal(crossTesterIssues[0].autoResolved, false);
  assert.equal(crossTesterIssues[0].unresolved, true);

  // 3. recover_audio_session must NOT claim voice.cutoff in its recoveryCodes
  return D.runRecoveryPlan(
    { recommendedRecovery: ["recover_audio_session"] },
    { recover_audio_session: () => ({ ok: true, detail: "audio_session_restored" }) },
    {
      now: NOW,
      record: (code, info) => {
        if (code === "recovery.succeeded") {
          assert.equal(info.recoveryCodes.includes("voice.cutoff"), false);
          assert.ok(info.recoveryCodes.includes("music.interrupted"));
        }
      },
    }
  );
});

test("app.js buildDeviceReportInput supplies wakeExpected, micBusy, and reconciled audio metrics", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const fnStart = src.indexOf("function buildDeviceReportInput()");
  const fnEnd = src.indexOf("function scheduleClosedLoopRecovery");
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  const body = src.slice(fnStart, fnEnd);
  assert.match(body, /wakeExpected:/);
  assert.match(body, /micBusy:/);
  assert.match(body, /coachWakeAllowed/);
});
