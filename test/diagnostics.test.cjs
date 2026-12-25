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

test('standard voice diagnostics keep structured delivery and billing facts without content', () => {
  const item = D.sanitize({...ev({code:'voice.fallback'}), personality:'drill', provider:'elevenlabs', voiceId:'voice_abc123', intensity:'high', emotion:'driven', creditCharacters:321, creditTokens:12, costUsd:0.09, cacheStatus:'miss', transcript:'private words'} , NOW);
  assert.equal(item.personality,'drill');
  assert.equal(item.provider,'elevenlabs');
  assert.equal(item.voiceId,'voice_abc123');
  assert.equal(item.intensity,'high');
  assert.equal(item.emotion,'driven');
  assert.equal(item.creditCharacters,321);
  assert.equal(item.costUsd,0.09);
  assert.equal(Object.hasOwn(item,'transcript'),false);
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

test("central automatic errors retain only a known exception class, including legacy report samples", async () => {
  const privateWords = "Synthetic private workout note about a fictional athlete";
  for (const code of ["app.error", "app.rejection", "save.failed"]) {
    const entry = ev({code, detail:"TypeError: " + privateWords});
    assert.equal(D.sanitize(entry, NOW).detail, "TypeError");
    assert.equal(D.sanitize({...entry, detail:privateWords}, NOW).detail, undefined);
    assert.equal(D.sanitize({...entry, detail:"TypeError"}, NOW).detail, "TypeError");
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "br-diag-error-"));
  try {
    const file = path.join(temp, "diagnostics.jsonl");
    fs.writeFileSync(file, JSON.stringify(ev({id:"legacy",code:"app.error",detail:"ReferenceError: "+privateWords}))+"\n",{mode:0o600});
    const store = createDiagnosticsStore(temp, {ownerKey:"fixture",now:()=>NOW});
    assert.ok(store.enabled);
    const pushed = await store.submit({events:[ev({id:"new",code:"save.failed",detail:"QuotaExceededError: "+privateWords})]});
    assert.deepEqual(pushed.acked, ["new"]);
    const saved = fs.readFileSync(file,"utf8").trim().split("\n").map(line=>JSON.parse(line));
    assert.equal(saved.find(x=>x.id==="new").detail,"QuotaExceededError");
    const report = store.report({env:"testflight"});
    assert.doesNotMatch(JSON.stringify(report), /Synthetic private workout note/);
    assert.equal(report.issues.find(x=>x.code==="app.error").samples[0].detail,"ReferenceError");
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
});

test("private Coach trace is off by default, bounded, and revocable across windows",async()=>{
  const fs=require("node:fs"),vm=require("node:vm");
  const db=fs.readFileSync(require.resolve("../public/db.js"),"utf8"),webcrypto=require("node:crypto").webcrypto,storage=new Map();
  const segment=db.slice(db.indexOf("    coachTroubleshooting:"),db.indexOf("    get: (store, key)"));
  let value,announced=false;
  const result=vm.runInNewContext("({"+segment+"})",{
    tx(_store,_mode,callback,_extra,notify){announced||=notify;return callback({get:()=>value,put:v=>{value=v;}});},
    req:v=>Promise.resolve(v),RWReport:require("../public/problem-report.js"),crypto:webcrypto,
    localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
    btoa:value=>Buffer.from(value,"binary").toString("base64"),atob:value=>Buffer.from(value,"base64").toString("binary"),
    TextEncoder,TextDecoder
  }).coachTroubleshooting;
  const row={epoch:0,path:"local voice edit",status:"review offered",heard:"Change tomorrow’s workout",reply:"Tap Review"};
  assert.equal(await result("append",row),false);
  const on=await result("enable");
  assert.equal(await result("append",{...row,epoch:on.epoch,heard:"API key: sk-test-long-key"}),false);
  for(let i=0;i<45;i++)await result("append",{...row,epoch:on.epoch,heard:"Day "+i});
  const read=await result("read");
  assert.equal(read.rows.length,40);
  assert.equal(read.rows[0].heard,"Day 5");
  assert.equal(announced,false);
  await result("clear");
  assert.equal(await result("append",{...row,epoch:on.epoch}),false);
  assert.equal((await result("read")).rows.length,0);
  await result("disable");
  assert.equal((await result("read")).enabled,false);
  assert.ok(!/coachTroubleshooting/.test(db.slice(db.indexOf("readBackup:"),db.indexOf("markBackupCreated:"))));
});

test("routine events and environmental warnings do not become defects; voice and text remain separate",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"br-reliability-"));
  try {
    const store=createDiagnosticsStore(dir,{ownerKey:"fixture",now:()=>NOW});
    await store.submit({events:[
      ev({code:"session.start",stage:undefined}),ev({code:"session.start",stage:undefined}),
      ev({code:"coach.done",corr:"text1",stage:"ai-received"}),
      ev({code:"coach.no_response",corr:"text1"}),ev({code:"coach.unprocessed",corr:"text1"}),
      ev({code:"coach.done",corr:"text2"}),
      ev({code:"voice.cutoff",op:"live",class:"confirmed"}),
      ev({code:"watch.update_failed",op:"watch.update",class:"environment"}),
      ev({code:"ai.provider",op:"json",class:"confirmed"}),
      ev({code:"recovery.succeeded",class:"recovered"})
    ]});
    const r=store.report();
    assert.equal(r.overview.coachSuccess,50);
    assert.equal(r.overview.textCoachTurns,2);
    assert.equal(r.overview.silentFailure,50);
    assert.equal(r.overview.voiceInterruptions,1);
    assert.equal(r.features.ai.failures,1);
    assert.equal(r.features.watch.environmental,1);
    assert.equal(r.features.watch.failures,0);
    assert.ok(!r.issues.some(i=>["session.start","coach.done","watch.update_failed","recovery.succeeded"].includes(i.code)));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});


test("diagnostic counts are anonymous reporting installations with separate environments and rolling 24h", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-reporting-"));
  try {
    const store = createDiagnosticsStore(dir, {ownerKey:"fixture", now:() => NOW});
    // One person may own multiple devices or reset storage. Neither event ID is a person/account.
    await store.submit({events:[
      ev({id:"phone", tester:"install1", code:"session.start", session:"s1"}),
      ev({id:"same-phone", tester:"install1", code:"coach.done", session:"s2"}),
      ev({id:"new-install", tester:"install2", code:"session.start", session:"s3", at:NOW-2*864e5}),
      ev({id:"browser", tester:"browser1", env:"web", code:"session.start", session:"s4"}),
      ev({id:"dev", tester:"dev1", env:"development", code:"session.start", session:"s5"}),
      ev({id:"robot", tester:"robot1", env:"automated", code:"session.start", session:"s6"}),
      ev({id:"failure", tester:"install1", code:"coach.no_response", session:"s1"}),
      ev({id:"cancelled", tester:"install1", code:"voice.cutoff", class:"cancelled", session:"s1"}),
      ev({id:"success", tester:"install1", code:"recovery.succeeded", session:"s1"})
    ]});
    const real = store.report({});
    assert.equal(real.environment,"non_automated");
    assert.equal(real.overview.reportingInstallations,4);
    assert.equal(real.overview.activeInstallations24h,3);
    assert.equal(real.overview.sessionsLast24h,4);
    assert.equal(real.overview.testers,real.overview.reportingInstallations,"legacy numeric field stays compatible");
    assert.equal(real.environmentOverview.testflight.reportingInstallations,2);
    assert.equal(real.environmentOverview.web.reportingInstallations,1);
    assert.equal(real.environmentOverview.development.reportingInstallations,1);
    assert.equal(real.environmentOverview.automated.reportingInstallations,1);
    assert.equal(real.issues.length,1,"success, session start and cancellation are not open incidents");
    assert.equal(real.issues[0].code,"coach.no_response");
    assert.equal(real.overview.recovered,1);
    assert.equal(store.report({env:"testflight"}).overview.reportingInstallations,2);
    assert.equal(store.report({env:"automated"}).overview.reportingInstallations,1);
    assert.equal(store.report({env:"all"}).overview.reportingInstallations,5);
    assert.equal(store.rawEvents().length,9,"all historical evidence is retained");
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
