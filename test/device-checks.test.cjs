const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../public/device-checks.js");
const now = Date.UTC(2026, 11, 19, 12);
const byId = r => Object.fromEntries(r.rows.map(x => [x.id, x]));
const goodStatus = {version:"1.4.0", build:"33", watchApp:true, widget:true,
  watch:{supported:true, activated:true, paired:true, installed:true, reachable:false},
  health:{available:true, workoutWrite:"allowed"}, notifications:{status:"granted", reminders:3, nextReminderAt:now + 864e5}};

test("outside the iPhone app only the server is checked and everything else is not checked", () => {
  const r = C.evaluate({native:null, backend:{ok:true, commit:"abc1234"}, now});
  const m = byId(r);
  assert.equal(m.backend.state, "pass");
  assert.equal(m.app.state, "unverified");
  assert.equal(r.inApp, false);
});

test("a healthy phone with no activity yet passes permissions and leaves activity rows not checked", () => {
  const m = byId(C.evaluate({native:{version:"1.4.0", deviceChecks:true}, status:goodStatus, backend:{ok:true}, now}));
  for (const id of ["watch", "health", "notifications", "reminders", "errors"]) assert.equal(m[id].state, "pass", id);
  for (const id of ["watchSend", "watchCommand", "widget", "healthQueue", "testNotification"]) assert.equal(m[id].state, "unverified", id);
});

test("watch problems are named in plain words", () => {
  for (const [w, text] of [[{supported:true, activated:true, paired:false, installed:false}, /No Apple Watch is paired/],
    [{supported:true, activated:true, paired:true, installed:false}, /isn't installed on the watch/],
    [{supported:true, activated:false, paired:false, installed:false}, /hasn't started/]]) {
    const m = byId(C.evaluate({native:{deviceChecks:true}, status:{...goodStatus, watch:w}, now}));
    assert.equal(m.watch.state, "fail"); assert.match(m.watch.detail, text);
  }
});

test("denied permissions fail; reminders can't pass without notification permission", () => {
  const m = byId(C.evaluate({native:{deviceChecks:true}, status:{...goodStatus, health:{available:true, workoutWrite:"denied"},
    notifications:{status:"denied", reminders:0}}, now}));
  assert.equal(m.health.state, "fail"); assert.equal(m.notifications.state, "fail"); assert.equal(m.reminders.state, "fail");
});

test("queued Health saves fail the row and say they will retry", () => {
  const m = byId(C.evaluate({native:{deviceChecks:true}, status:goodStatus, queue:[{id:"1", tries:2, cause:"no-reply"}], now}));
  assert.equal(m.healthQueue.state, "fail"); assert.match(m.healthQueue.detail, /1 waiting, will retry/);
});

test("the newest result wins between the in-memory state and the log", () => {
  const log = [{at:now - 6e5, op:"watch.update", ok:false, cause:"not-paired"}];
  assert.equal(byId(C.evaluate({native:{deviceChecks:true}, status:goodStatus, log, state:{"watch.update":{ok:true, at:now - 1e4}}, now})).watchSend.state, "pass");
  assert.equal(byId(C.evaluate({native:{deviceChecks:true}, status:goodStatus, log, state:{"watch.update":{ok:true, at:now - 9e5}}, now})).watchSend.state, "fail");
});

test("a scheduled test notification stays not checked until the owner sees it; a refusal fails", () => {
  assert.equal(byId(C.evaluate({native:{deviceChecks:true}, status:goodStatus, state:{"notification.test":{ok:true, at:now}}, now})).testNotification.state, "unverified");
  assert.equal(byId(C.evaluate({native:{deviceChecks:true}, status:goodStatus, state:{"notification.test":{ok:false, cause:"notifications-denied", at:now}}, now})).testNotification.state, "fail");
});

test("an old iPhone build that can't report is not checked; a new one that doesn't answer fails", () => {
  assert.equal(byId(C.evaluate({native:{version:"1.2"}, now})).status.state, "unverified");
  assert.equal(byId(C.evaluate({native:{deviceChecks:true}, statusError:"timeout", now})).status.state, "fail");
});

test("failures in the last week are counted; older ones are not", () => {
  const log = [{at:now - 8 * 864e5, op:"widget.update", ok:false}, {at:now - 3600e3, op:"health.save", ok:false, cause:"denied"}];
  const m = byId(C.evaluate({native:{deviceChecks:true}, status:goodStatus, log, now}));
  assert.equal(m.errors.state, "fail"); assert.match(m.errors.detail, /^1 recorded failures in 7 days/); assert.match(m.errors.detail, /Apple Health permission/);
});

test("the report never carries health values or credentials", () => {
  const text = JSON.stringify(C.evaluate({native:{deviceChecks:true}, status:{...goodStatus, health:{available:true, workoutWrite:"allowed", steps:9000}}, now}));
  assert.doesNotMatch(text, /9000|key|token|password/i);
});

test("failures say what to do, passes and not-checked rows don't", () => {
  const m = byId(C.evaluate({native:{deviceChecks:true}, status:{...goodStatus, watch:{supported:true, activated:true, paired:false, installed:false},
    health:{available:true, workoutWrite:"denied"}, notifications:{status:"denied", reminders:0}}, now}));
  assert.match(m.watch.fix, /Watch app/); assert.match(m.health.fix, /Health app/); assert.match(m.notifications.fix, /Settings/);
  assert.equal(m.backend.fix, undefined); assert.equal(m.watchSend.fix, undefined);
});

test("the copied report lists every row with its state and fix, and nothing private", () => {
  const r = C.evaluate({native:{deviceChecks:true}, status:{...goodStatus, health:{available:true, workoutWrite:"denied"}}, backend:{ok:true}, now});
  const text = C.report(r, {when:"Dec 19", versions:"web 55, iPhone app 1.6"});
  assert.equal(text.split("\n").length, 3 + r.rows.length);
  assert.match(text, /FAIL: Apple Health workout saving: .* Fix: Health app/);
  assert.match(text, /NOT CHECKED: Log set from the watch/);
  assert.doesNotMatch(text, /beyondrep:|token|password/i);
});

test("Lock Screen card: off in iPhone Settings fails with the fix; a build without it is not checked", () => {
  const off = byId(C.evaluate({native:{deviceChecks:true}, status:{...goodStatus, liveActivity:{enabled:false}}, now}));
  assert.equal(off.liveActivity.state, "fail"); assert.match(off.liveActivity.fix, /Live Activities/);
  const none = byId(C.evaluate({native:{deviceChecks:true}, status:{...goodStatus, liveActivity:null}, now}));
  assert.equal(none.liveActivity.state, "unverified");
  const ok = byId(C.evaluate({native:{deviceChecks:true}, status:{...goodStatus, liveActivity:{enabled:true}}, state:{liveActivity:{ok:true, at:now}}, now}));
  assert.equal(ok.liveActivity.state, "pass"); assert.match(ok.liveActivity.detail, /Check the Lock Screen/);
});


test("past Watch failures remain history after a verified update and do not show as current failure", () => {
  const log = [
    {at:now-6000,op:"watch.update",ok:false,cause:"watch-app-not-installed"},
    {at:now-4000,op:"watch.update",ok:false,cause:"watch-app-not-installed"},
    {at:now-2000,op:"watch.update",ok:true,recovered:true},
  ];
  const r = C.evaluate({native:{deviceChecks:true},status:goodStatus,log,now});
  assert.equal(byId(r).watch.state,"pass");
  assert.equal(byId(r).watchSend.state,"pass");
  assert.equal(byId(r).errors.state,"pass");
  assert.deepEqual(r.integrationHistory,{failures:2,recovered:2,operationsWithoutLaterSuccess:0});
  const text = C.report(r);
  assert.match(text,/Retained integration events/);
  assert.equal((text.match(/isn't installed on the watch/g)||[]).length,2,"both historical failures retained");
  assert.match(text,/Watch update: recovered/);
  log.push({at:now-1000,op:"widget.update",ok:false,cause:"app-group-write-failed"});
  const mixed = C.evaluate({native:{deviceChecks:true},status:goodStatus,log,now});
  assert.equal(byId(mixed).errors.state,"fail","a different operation remains unresolved");
  assert.deepEqual(mixed.integrationHistory,{failures:3,recovered:2,operationsWithoutLaterSuccess:1});
});

test("copy report includes all bounded entries using known technical labels, never raw private details", () => {
  const log = Array.from({length:12},(_,i)=>({at:now-i-1,op:"watch.update",ok:false,cause:"unknown private text",expected:"private example",actual:"private example"}));
  const r = C.evaluate({native:{deviceChecks:true},status:goodStatus,log,now});
  const text = C.report(r);
  assert.equal(r.history.length,12);
  assert.equal((text.match(/Watch update: Other integration failure/g)||[]).length,12);
  assert.doesNotMatch(text,/private example/);
});


test("recurring failures preserve prior recoveries and keep only later failures unresolved", () => {
  const log = [
    {at:now-1000,op:"watch.update",ok:false,cause:"session-inactive"},
    {at:now-3000,op:"watch.update",ok:false,cause:"watch-app-not-installed"},
    {at:now-2000,op:"watch.update",ok:true,recovered:true},
    {at:now+1000,op:"watch.update",ok:true},
  ];
  const r = C.evaluate({native:{deviceChecks:true},status:goodStatus,log,now});
  assert.deepEqual(r.integrationHistory,{failures:2,recovered:1,operationsWithoutLaterSuccess:1});
  assert.equal(byId(r).watchSend.state,"fail","future and out-of-order results cannot hide the actual newest failure");
  assert.equal(byId(r).errors.state,"fail");
  assert.match(byId(r).errors.detail,/2 recorded failures.*1 followed by success.*1 operation without a later success/);
  const resolved=C.evaluate({native:{deviceChecks:true},status:goodStatus,log,now,state:{"watch.update":{at:now,ok:true}}});
  assert.deepEqual(resolved.integrationHistory,{failures:2,recovered:2,operationsWithoutLaterSuccess:0});
  assert.equal(byId(resolved).errors.state,"pass");
});
