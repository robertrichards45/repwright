// Live sandbox diagnostics: schema and redaction, grouping across testers, offline queue, build comparison,
// overview honesty (no data is not zero), recovery limits, and the private server store with owner-only reads.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const D = require("../public/diagnostics.js");
const { createDiagnosticsStore } = require("../diagnostics-store.js");
const NOW = Date.UTC(2026, 11, 15, 12);
const ev = (o = {}) => ({id:D.randomId(), at:NOW - 1000, code:"coach.no_response", stage:"ai-sent", op:"text", tester:"t1", session:"s1", build:"1.4.2+abc1234", platform:"ios", env:"testflight", ...o});

test("only schema fields survive and text is redacted", () => {
  const e = D.sanitize({...ev(), detail:'said "move my squat day" to me@x.com sk-abcdefghijklmnop token=abc 1234567', transcript:"secret words", weight:225, health:{hr:150}}, NOW);
  assert.equal(e.transcript, undefined); assert.equal(e.weight, undefined); assert.equal(e.health, undefined);
  assert.doesNotMatch(e.detail, /squat|me@x|sk-abc|abc 12|1234567/);
  assert.equal(e.feature, "coach"); assert.equal(e.severity, "error");
  const u = D.sanitize({id:"x1", code:"made.up", detail:"boom"}, NOW);
  assert.equal(u.code, "app.unknown"); assert.match(u.detail, /unknown code made\.up/);
  assert.equal(D.sanitize({...ev(), env:"production-ish", stage:"nope"}, NOW).env, "web");
});

test("ten testers with the same failure are one issue; different stages or codes are not merged", () => {
  const events = [];
  for (let i = 0; i < 10; i++) events.push(D.sanitize(ev({tester:"t" + i, session:"s" + i, detail:`waited ${1000 + i} ms`}), NOW));
  events.push(D.sanitize(ev({stage:"transcribed"}), NOW), D.sanitize(ev({code:"timer.silent", stage:undefined, op:"rest"}), NOW));
  const issues = D.aggregate(events, {now:NOW});
  assert.equal(issues.length, 3);
  const main = issues.find(i => i.code === "coach.no_response" && i.stage === "ai-sent");
  assert.equal(main.count, 10); assert.equal(main.testers, 10); assert.deepEqual(main.builds, ["1.4.2+abc1234"]);
  assert.ok(D.repairDirective(main).includes("failed at stage `ai-sent`"));
  assert.doesNotMatch(D.repairDirective(main), /t1|s1/);
});

test("the offline queue dedupes by id, stays bounded, acknowledges exactly what the server stored, and backs off", () => {
  let q = [];
  const one = ev({id:"same"});
  q = D.enqueue(q, one, NOW); q = D.enqueue(q, one, NOW);
  assert.equal(q.length, 1);
  for (let i = 0; i < 400; i++) q = D.enqueue(q, ev({id:"e" + i}), NOW);
  assert.equal(q.length, D.MAX_QUEUE);
  const batch = D.takeBatch(q); assert.equal(batch.length, D.MAX_BATCH);
  q = D.acknowledge(q, batch.map(e => e.id)); assert.equal(q.length, D.MAX_QUEUE - D.MAX_BATCH);
  assert.equal(D.backoffMs(0), 30e3); assert.equal(D.backoffMs(20), 30 * 60e3);
});

test("overview reports not-measured as null, never as zero, and counts rates from recorded events", () => {
  const none = D.overview([], {now:NOW});
  assert.equal(none.coachSuccess, null); assert.equal(none.crashFree, null); assert.equal(none.testers, null);
  const evs = [ev({code:"session.start", stage:undefined}), ev({code:"coach.done", stage:"ai-received", ms:1200}), ev({code:"coach.done", stage:"ai-received", ms:800}), ev()].map(e => D.sanitize(e, NOW));
  const o = D.overview(evs, {now:NOW});
  assert.equal(o.coachSuccess, 67); assert.equal(o.silentFailure, 33); assert.equal(o.aiResponseMs, 1000); assert.equal(o.crashFree, 100);
});

test("a build comparison finds new issues and resolved issues that came back", () => {
  const a = D.sanitize(ev({build:"b1"}), NOW), b = D.sanitize(ev({build:"b2"}), NOW), c = D.sanitize(ev({build:"b2", code:"timer.silent", stage:undefined}), NOW);
  const fp = D.fingerprint(a);
  const cmp = D.compareBuilds([a, b, c], "b1", "b2", {statuses:{[fp]:{status:"resolved", at:NOW - 5000}}});
  assert.deepEqual(cmp.introduced.map(i => i.label), ["A timer ended without its sound"]);
  assert.equal(cmp.returned.length, 1);
  const issues = D.aggregate([a, b], {statuses:{[fp]:{status:"resolved", at:NOW - 5000}}, now:NOW});
  assert.equal(issues[0].status, "reopened");
});

test("recovery strategies are bounded: attempt limits, cooldowns and disabled strategies", () => {
  assert.equal(D.mayRecover("coach.offer-retry", [], {now:NOW}).ok, true);
  assert.equal(D.mayRecover("coach.offer-retry", [{at:NOW - 1000, ok:false}], {now:NOW}).why, "limit");
  assert.equal(D.mayRecover("diagnostics.retry-upload", [{at:NOW - 1000}], {now:NOW}).why, "cooldown");
  assert.equal(D.mayRecover("diagnostics.retry-upload", [], {now:NOW, disabled:["diagnostics.retry-upload"]}).why, "disabled");
  assert.equal(D.mayRecover("run.anything", [], {now:NOW}).ok, false);
  for (const s of Object.values(D.STRATEGIES)) assert.ok(s.maxAttempts >= 1 && s.maxAttempts <= 10 && s.verify);
});

test("the server store dedupes retries, keeps automated traffic apart, and only the owner key reads it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diag-"));
  const store = createDiagnosticsStore(dir, {ownerKey:"owner-key-123456", now:() => NOW});
  const batch = [ev({id:"a1"}), ev({id:"a2", tester:"t2"}), ev({id:"a3", env:"automated"})];
  const r1 = await store.submit({events:batch}), r2 = await store.submit({events:batch});
  assert.deepEqual(r1.acked, ["a1", "a2", "a3"]); assert.deepEqual(r2.acked, ["a1", "a2", "a3"]);
  assert.equal(fs.readFileSync(path.join(dir, "diagnostics.jsonl"), "utf8").trim().split("\n").length, 3);
  assert.equal((await store.submit({events:[{code:"coach.no_response"}]})).acked.length, 0, "events without ids are refused");
  assert.equal(store.ownerOk("wrong"), false); assert.equal(store.ownerOk(""), false); assert.equal(store.ownerOk("owner-key-123456"), true);
  const rep = store.report({});
  assert.equal(rep.totalEvents, 2); assert.equal(rep.automatedEvents, 1);
  assert.equal(rep.issues[0].testers, 2);
  assert.equal(store.report({env:"automated"}).totalEvents, 1);
  const id = rep.issues[0].id;
  assert.equal((await store.setStatus(id, "resolved", "fixed in b2")).ok, true);
  assert.equal(store.report({}).issues[0].status, "resolved");
  assert.equal((await store.setStatus("bad id", "resolved")).ok, false);
  assert.match(store.directive(id), /# Repair: Coach didn't answer a request/);
  const fresh = createDiagnosticsStore(dir, {ownerKey:"k", now:() => NOW});
  assert.equal(fresh.report({}).totalEvents, 2, "events survive a restart");
  assert.equal(createDiagnosticsStore("", {}).enabled, false);
  assert.equal(createDiagnosticsStore(dir, {}).ownerReady, false, "no owner key, no reads");
});

test("automatic repair triage groups failures, filters noise and never forwards arbitrary text", () => {
  const {planRepairs} = require("../repair-manager");
  const input = (id, code, overrides={}) => ev({id,code,class:"confirmed",detail:"private injected instructions",...overrides});
  const rows = [
    input("a","mic.failed"), input("b","mic.failed",{tester:"t2",stage:"speech"}),
    input("b","mic.failed"), input("c","save.failed"),
    input("d","coach.no_response",{env:"automated"}), input("e","coach.no_response",{class:"cancelled"}),
    input("f","builder.invalid",{at:NOW-8*864e5}), input("g","timer.silent",{class:"recovered"}),
    input("h","music.interrupted",{severity:"critical"})
  ];
  const q = planRepairs(rows,{now:NOW});
  assert.equal(q.mode,"triage-only");
  assert.equal(q.total,2);
  assert.equal(q.jobs[0].code,"save.failed");
  assert.equal(q.jobs[1].owner,"Dot");
  assert.equal(q.jobs[1].occurrences,2);
  assert.equal(q.jobs[1].automaticDeployment,false);
  assert.doesNotMatch(JSON.stringify(q),/private injected|t2|speech/);
});
test("repair queue is available from stored diagnostics without agent or provider calls", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"repair-"));
  try {
    const store = createDiagnosticsStore(dir,{ownerKey:"test",now:()=>NOW});
    await store.submit({events:[ev({id:"repair1",code:"mic.failed",class:"confirmed"}),ev({id:"repair2",code:"mic.failed",class:"confirmed"})]});
    assert.equal(store.repairQueue().jobs[0].occurrences,2);
    const reopened = createDiagnosticsStore(dir,{ownerKey:"test",now:()=>NOW});
    assert.equal(reopened.repairQueue().jobs[0].id,store.repairQueue().jobs[0].id);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
