// BR3-20 incident journal: classification, grouping, repair status, retention, redaction and export.
const assert = require("node:assert/strict");
const test = require("node:test");
const I = require("../public/incidents.js");

const T0 = Date.UTC(2026, 11, 8, 15);
const cut = (evidence, extra = {}) => ({code:"voice.cutoff", screen:"train", build:"a9dd4ed", platform:"ios", ...I.classifyCutoff(evidence), ...extra});

test("five mid-sentence Coach cutoffs get distinguishable causes; deliberate endings are not incidents", () => {
  const cases = [
    [{reason:"channel-closed", jsError:true}, "code"],
    [{reason:"peer-failed", wentOffline:true, online:false}, "connectivity"],
    [{reason:"channel-closed", audioRouteChanged:true, online:true}, "audio-route"],
    [{reason:"background", hidden:true, callInterrupted:true}, "os-interruption"],
    [{reason:"provider-error", providerStatus:429}, "provider"],
  ];
  for (const [evidence, cause] of cases) {
    const c = I.classifyCutoff(evidence);
    assert.equal(c.cause, cause, JSON.stringify(evidence));
    assert.ok(["high", "medium", "low"].includes(c.confidence));
    assert.ok(c.alternatives.length >= 1 && !c.alternatives.includes(cause), "alternatives listed, never 'confirmed'");
  }
  const endedMic = I.classifyCutoff({reason:"microphone-ended"});
  assert.equal(endedMic.cause,"unknown");
  assert.match(endedMic.why,/microphone stream stopped/);
  assert.equal(I.classifyCutoff({reason:"microphone-ended",audioRouteChanged:true}).cause,"audio-route");
  assert.deepEqual(I.classifyCutoff({reason:"mystery"}).cause, "unknown");
  assert.equal(I.classifyCutoff({reason:"mystery"}).confidence, "low");
  for (const reason of ["user-end", "idle", "limit", "muted", "paused", "sheet-closed", "navigated"]) assert.equal(I.classifyCutoff({reason}), null, reason);
  assert.equal(I.classifyCutoff({reason:"channel-closed", storageError:true}).cause, "storage");
  assert.equal(I.classifyCutoff({reason:"network"}).confidence, "low", "a drop without an offline signal is only a low-confidence guess");
});

test("voice samples preserve exact termination and queue degradation evidence", () => {
  const group = I.add(I.empty(), {code:"voice.cutoff", reason:"peer-failed", terminationReason:"peer-failed",
    stage:"peer-disconnected", providerEvent:"response.done", providerCode:"network_error", connectionState:"disconnected",
    actionQueue:12, actionQueueRejected:2, actionQueueMax:25, actionQueueCompleted:13, actionQueueInvalidated:1,
    detail:"peer-failed"}).group;
  const sample = group.samples[0];
  assert.equal(sample.reason, "peer-failed");
  assert.equal(sample.stage, "peer-disconnected");
  assert.equal(sample.providerEvent, "response.done");
  assert.equal(sample.actionQueueRejected, 2);
  assert.equal(sample.actionQueueMax, 25);
});

test("repeats group by fingerprint across builds and line numbers; fixed incidents reopen on recurrence", () => {
  let j = I.empty();
  const err = (where, build, at) => ({code:"app.error", screen:"coach", where, build, detail:"TypeError: x is undefined"});
  let r = I.add(j, err("app.js:7101", "a9dd4ed"), T0); j = r.journal;
  assert.ok(r.isNew);
  r = I.add(j, err("app.js:7188", "b1c2d3e"), T0 + 60e3); j = r.journal;
  assert.ok(!r.isNew, "a moved line number is the same bug");
  const g = Object.values(j.groups)[0];
  assert.deepEqual([g.count, g.versions, g.status, g.firstSeen, g.lastSeen], [2, ["a9dd4ed", "b1c2d3e"], "new", T0, T0 + 60e3]);
  assert.throws(() => I.setStatus(j, g.fp, "fix-in-progress"), /fix commit/);
  j = I.setStatus(j, g.fp, "fix-in-progress", {fix:"f5716e3", note:"null check"}, T0 + 2 * 60e3);
  assert.throws(() => I.setStatus(j, g.fp, "resolved"), /regression evidence/);
  j = I.setStatus(j, g.fp, "resolved", {regression:"test/coach_change_accept.py"}, T0 + 3 * 60e3);
  r = I.add(j, err("app.js:7190", "c0ffee1"), T0 + 4 * 60e3); j = r.journal;
  assert.ok(r.reopened);
  const again = j.groups[g.fp];
  assert.equal(again.status, "reopened");
  assert.equal(again.fix, "f5716e3", "the earlier fix stays on record");
  assert.deepEqual(again.history.map(h => h.status), ["new", "fix-in-progress", "resolved", "reopened"]);
  // A different screen is a different incident.
  j = I.add(j, {...err("app.js:1", "c0ffee1"), screen:"train"}, T0).journal;
  assert.equal(Object.keys(j.groups).length, 2);
});

test("bounded: samples, group count and 90-day retention; corrupted journals are refused", () => {
  let j = I.empty();
  for (let i = 0; i < 25; i++) j = I.add(j, cut({reason:"network"}), T0 + i).journal;
  assert.equal(Object.values(j.groups)[0].samples.length, I.MAX_SAMPLES);
  assert.equal(Object.values(j.groups)[0].count, 25);
  for (let i = 0; i < I.MAX_GROUPS + 20; i++) j = I.add(j, {code:"app.error", screen:"s" + i, where:"f" + i}, T0 + 100 + i).journal;
  assert.equal(Object.keys(j.groups).length, I.MAX_GROUPS);
  const later = I.add(j, {code:"save.failed", screen:"today"}, T0 + (I.RETENTION_DAYS + 1) * 864e5).journal;
  assert.equal(Object.keys(later.groups).length, 1, "everything older than the retention window is gone");
  for (const bad of ["text", [], {version:2, groups:{}}, {version:1, groups:{x:{code:"nope"}}}, {version:1, groups:[]}])
    assert.throws(() => I.normalize(bad), /unreadable/);
  assert.deepEqual(I.normalize(null), I.empty());
  assert.equal(I.add(I.empty(), {code:"made.up"}).group.code, "app.unknown", "unknown codes are still recorded");
});

test("exports explain what, when, likely cause and evidence, with private content removed", () => {
  let j = I.empty();
  j = I.add(j, cut({reason:"peer-failed", online:false, wentOffline:true}, {route:"bluetooth", duration:4200, outcome:"closed",
    detail:'Coach said "you did 225 for 8" to bob@example.com with passcode 1234 key sk-abcdefghijklmnop https://x.test/api?pass=1 id 99887766'}), T0).journal;
  j = I.add(j, {code:"save.failed", screen:"history", detail:"QuotaExceededError"}, T0 + 1).journal;
  const md = I.exportMarkdown(j, {build:"a9dd4ed", now:T0 + 5});
  assert.match(md, /Coach stopped mid-conversation \(error\)/);
  assert.match(md, /Likely cause: connectivity \(high confidence; also possible:/);
  assert.match(md, /audio bluetooth, after 4200 ms, outcome closed/);
  assert.match(md, /A save to this device failed \(critical\)/);
  assert.ok(md.indexOf("A save to this device failed") < md.indexOf("Coach stopped"), "most severe first");
  for (const secret of ["225 for 8", "bob@example.com", "1234", "sk-abcdefghijklmnop", "pass=1", "99887766"]) {
    assert.ok(!md.includes(secret), secret);
    assert.ok(!I.exportJSON(j, {build:"a9dd4ed"}).includes(secret), secret);
  }
  assert.equal(JSON.parse(I.exportJSON(j, {build:"a9dd4ed", now:T0})).groups.length, 2);
  assert.equal(I.list(j, {area:"data"}).length, 1);
  assert.equal(I.list(j, {q:"mid-conversation"}).length, 1);
});

test("automatic incidents never store or export arbitrary exception or provider text", () => {
  const phrase = "My knee was sore after rowing";
  let j = I.add(I.empty(), {code:"app.error",screen:"train",detail:"TypeError: "+phrase},T0).journal;
  j = I.add(j,{code:"save.failed",screen:"train",detail:"QuotaExceededError: "+phrase},T0+1).journal;
  j = I.add(j,{code:"ai.provider",screen:"train",detail:phrase,outcome:"http-502"},T0+2).journal;
  j = I.add(j,{code:"voice.cutoff",screen:"train",detail:"provider-error 429 "+phrase},T0+3).journal;
  const groups = Object.values(j.groups);
  assert.equal(groups.find(g=>g.code==="voice.cutoff").samples[0].detail,"Voice provider HTTP 429");
  assert.equal(groups.find(g=>g.code==="app.error").samples[0].detail,"TypeError");
  assert.equal(groups.find(g=>g.code==="save.failed").samples[0].detail,"QuotaExceededError");
  assert.equal(groups.find(g=>g.code==="ai.provider").samples[0].detail,"");
  assert.ok(!JSON.stringify(j).includes(phrase));
  const legacy = structuredClone(j);
  Object.values(legacy.groups).find(g=>g.code==="app.error").samples[0].detail = "TypeError: "+phrase;
  assert.ok(!JSON.stringify(I.normalize(legacy)).includes(phrase));
  assert.ok(!I.exportJSON(legacy,{now:T0}).includes(phrase));
  assert.ok(!I.exportMarkdown(legacy,{now:T0}).includes(phrase));
  assert.match(I.exportMarkdown(legacy,{now:T0}),/TypeError/);
});

test("start-up problems keep only their technical labels", () => {
  const detail = (code, raw) => I.add(I.empty(), {code, detail:raw}).group.samples[0].detail;
  assert.equal(I.add(I.empty(), {code:"startup.failed"}).group.severity, "error");
  assert.equal(detail("startup.recovered", "script:app.js"), "script:app.js");
  assert.equal(detail("startup.slow", "9.4 s cold"), "9.4 s cold");
  assert.equal(detail("startup.failed", "slow"), "slow");
  assert.equal(detail("startup.failed", "script:app.js?token=abc&user=me@x.com"), "", "anything else is dropped");
  assert.equal(detail("startup.slow", "my bench note"), "");
});
