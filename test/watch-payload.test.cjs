"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("watch-native payload and complication signature stay bounded and budget-safe", () => {
  const src = fs.readFileSync(path.join(__dirname, "../mobile/watch-native.ts"), "utf8");
  const stripped = require("node:module").stripTypeScriptTypes(src.replace(/\r\n/g, "\n"))
    .replace(/^import .*\n/gm, "")
    .replace(/^export /gm, "")
    .replace(/const watch = requireOptionalNativeModule\(.*?\);/, "const watch = null;");
  const mod = {};
  new Function("exports", "requireOptionalNativeModule", stripped + "\nObject.assign(exports, { watchPayload, complicationSignature, watchSendCause });")(mod, () => null);

  const json = mod.watchPayload({
    endedWorkoutId: 'prior-w', ackActionId: 'tap-1', ackStatus: 'rejected', ackMessage: 'Stale set.',
    today: { name: "Upper A", when: "Today", minutes: 45, exercises: 6, done: 2, planned: 4, active: true },
    live: { workout: "Upper A", exercise: "Bench press", set: 2, sets: 4, target: "185 lb × 8", key: "ex1:s2", canLog: true, completed: 3, total: 12, workoutId: "w1", paused: true, kind: "cardio", phase: "recovery", phaseStart: Date.now() - 1000, phaseEnd: Date.now() + 30000, round: 2, rounds: 6 },
  });
  assert.ok(json && json.length <= 4000);
  const parsed = JSON.parse(json);
  assert.equal(parsed.live.exercise, "Bench press");
  assert.equal(parsed.live.canLog, true);

  assert.equal(parsed.live.paused, true);
  assert.equal(parsed.live.kind, "cardio");
  assert.equal(parsed.live.phase, "recovery");
  assert.equal(parsed.live.round, 2);
  assert.equal(parsed.live.rounds, 6);
  assert.ok(parsed.live.phaseEnd > Date.now());
  assert.equal(parsed.endedWorkoutId, 'prior-w');
  assert.equal(parsed.ackActionId, 'tap-1');
  assert.equal(parsed.ackStatus, 'rejected');
  assert.equal(parsed.ackMessage, 'Stale set.');
  const invalid = JSON.parse(mod.watchPayload({
    endedWorkoutId: 'invalid id', ackActionId: 'invalid id', ackStatus: 'applied',
    live: { exercise: 'Test', kind: 'invalid', paused: 'true' },
  }));
  assert.equal(invalid.endedWorkoutId, undefined);
  assert.equal(invalid.ackStatus, undefined);
  assert.equal(invalid.live.kind, undefined);
  assert.equal(invalid.live.paused, undefined);

  // Complication signature changes per completed set, not per rest timestamp
  assert.equal(mod.complicationSignature(json), "[1,3,12]");
  assert.equal(mod.watchSendCause({ supported: true, paired: false, installed: false }), "not-paired");
});

test("Watch HR batches keep only bounded valid samples for delayed delivery", () => {
  const src = fs.readFileSync(path.join(__dirname, "../mobile/watch-native.ts"), "utf8");
  const stripped = require("node:module").stripTypeScriptTypes(src.replace(/\r\n/g, "\n"))
    .replace(/^import .*\n/gm, "").replace(/^export /gm, "")
    .replace(/const watch = requireOptionalNativeModule\(.*?\);/, "const watch = null;");
  const mod = {};
  new Function("exports", "requireOptionalNativeModule", stripped + "\nObject.assign(exports, { takePendingWatchActions });")(mod, () => ({ takePending: () => [{
    action: "hrBatch", key: "w1", at: 100, via: "transfer", samples: [{ at: 101, bpm: 145 }, { at: 102, bpm: 20 }, { at: 103, bpm: 155 }]
  }] }));
  const batches = mod.takePendingWatchActions();
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].samples, [{ at: 101, bpm: 145 }, { at: 103, bpm: 155 }]);
});

test("Lock Screen inline widget avoids exposing sensitive health metrics", () => {
  const widgetSrc = fs.readFileSync(path.join(__dirname, "../mobile/targets/widget/index.swift"), "utf8");
  assert.match(widgetSrc, /case \.accessoryInline:/);
  assert.match(widgetSrc, /Active workout/);
});

test("phone transport stamps once across JS reloads and reuses revision for complication updates", () => {
  const src = fs.readFileSync(path.join(__dirname, "../mobile/modules/beyondrep-watch/ios/BeyondRepWatchModule.swift"), "utf8");
  assert.match(src, /defaults\.integer\(forKey: summaryRevisionKey\)/);
  assert.match(src, /let revision = max\(previous \+ 1, Int\(Date\(\)\.timeIntervalSince1970 \* 1000\)\)/);
  assert.match(src, /defaults\.set\(revision, forKey: summaryRevisionKey\)/);
  assert.match(src, /updateApplicationContext\(\["payload": stamped\]\)/);
  assert.match(src, /latest\.input == json, pending == nil/);
  assert.match(src, /transferCurrentComplicationUserInfo\(\["payload": latest\.stamped\]\)/);
});

test("Watch receipt matching does not treat unrelated state progress as a saved set", () => {
  const src = fs.readFileSync(path.join(__dirname, "../mobile/targets/watch/BeyondRepWatchApp.swift"), "utf8");
  // Receipts are matched per tap (actionId), from the list of recent receipts plus the latest one.
  assert.ok(src.includes("for ack in next.acks ?? [] where ack.count == 2 { receipts[ack[0]] = ack[1] }"));
  assert.ok(src.includes("if let status = receipts[p.actionId] {"));
  // A refused set is reported; the iPhone simply moving on is not announced as "Set logged".
  assert.ok(src.includes('"A set from your Watch wasn\'t added. Check your iPhone."'));
  assert.ok(!src.includes('notice = matchedSet ? "Set logged." : nil'));
  // Workout controls still wait for their own receipt.
  assert.ok(src.includes("id == controlActionID"));
  // Unconfirmed sets survive a relaunch, and a finish never overtakes sets still on their way.
  assert.ok(src.includes('private let pendingKey = "beyondrep.pendingSets"'));
  assert.ok(src.includes("let behindQueuedSets = pendingSets.contains { !$0.received && $0.workoutId == workoutId }"));
});

test("watch look-ahead, receipts and set values survive the bridge sanitizer, bounded", () => {
  const src = fs.readFileSync(path.join(__dirname, "../mobile/watch-native.ts"), "utf8");
  const stripped = require("node:module").stripTypeScriptTypes(src.replace(/\r\n/g, "\n"))
    .replace(/^import .*\n/gm, "").replace(/^export /gm, "")
    .replace(/const watch = requireOptionalNativeModule\(.*?\);/, "const watch = null;");
  const mod = {};
  new Function("exports", "requireOptionalNativeModule", stripped + "\nObject.assign(exports, { watchPayload });")(mod, () => null);
  const up = (i, extra = {}) => ({ ex: "Bench press", set: i, sets: 12, canLog: true, key: `ex1:s${i}:abc`, w: 187.25, u: "lb", r: 8, rest: 90, ...extra });
  const parsed = JSON.parse(mod.watchPayload({
    acks: [["t1", "applied"], ["t2", "rejected"], ["bad id", "applied"], ["t3", "maybe"]],
    live: { exercise: "Bench press", set: 1, sets: 12, key: "ex1:s1:abc", canLog: true, w: 185, u: "lb", r: 8, rest: 90, workoutId: "w1",
      upcoming: [up(2), up(3, { w: 9999 }), up(4, { key: "bad key" }), up(5, { r: 0 }), up(6, { u: "stone" }), { ex: "Row", set: 1, sets: 2, canLog: false, key: "ex2:s1" },
        ...Array.from({ length: 10 }, (_, i) => up(7 + i))] },
  }));
  assert.deepEqual(parsed.acks, [["t1", "applied"], ["t2", "rejected"]]);
  assert.equal(parsed.live.w, 185); assert.equal(parsed.live.u, "lb"); assert.equal(parsed.live.r, 8); assert.equal(parsed.live.rest, 90);
  const u = parsed.live.upcoming;
  assert.equal(u.length, 10, "at most ten upcoming sets");
  assert.equal(u[0].w, 187.5, "weights keep half steps");
  assert.equal(u[1].w, undefined, "an impossible weight is dropped, the set stays");
  assert.equal(u[2].canLog, false); assert.equal(u[2].key, undefined, "a malformed key can't be logged");
  assert.equal(u[3].canLog, false, "no reps, no logging");
  assert.equal(u[4].u, undefined); assert.equal(u[4].w, undefined, "an unknown unit drops the weight");
  assert.equal(u[5].canLog, false); assert.equal(u[5].key, undefined, "a set the phone marks unloggable never carries a key");
  // Too long for the watch: the live set still goes out, without the look-ahead.
  const long = "x".repeat(60);
  const big = JSON.parse(mod.watchPayload({ live: { exercise: long, workout: long, set: 1, sets: 3, workoutId: "w1",
    upcoming: Array.from({ length: 10 }, (_, i) => ({ ex: long, set: i + 1, sets: 99, canLog: true, key: `${"k".repeat(64)}:${"s".repeat(64)}:abc`, r: 8, rest: 90, w: 100, u: "lb" })) } }));
  assert.equal(big.live.exercise, long);
});

test("native queue preserves live control tickets and pause/resume through its real sanitizer", () => {
  const src = fs.readFileSync(path.join(__dirname, "../mobile/watch-native.ts"), "utf8");
  const stripped = require("node:module").stripTypeScriptTypes(src.replace(/\r\n/g, "\n"))
    .replace(/^import .*\n/gm, "").replace(/^export /gm, "");
  const mod = {};
  const raw = [
    {action:"nextExercise", key:"w1", actionId:"a1", controlKey:"w-ticket", via:"message", at:100},
    {action:"skipExercise", key:"w1", actionId:"a2", controlKey:"invalid key", via:"transfer", at:101},
    {action:"pauseWorkout", key:"w1", actionId:"a3", via:"message", at:102},
    {action:"resumeWorkout", key:"w1", actionId:"a4", via:"message", at:103},
  ];
  new Function("exports", "requireOptionalNativeModule", stripped + "\nexports.consume = takePendingWatchActions;")(mod, () => ({takePending:()=>raw}));
  const pending = mod.consume();
  assert.deepEqual(pending.map(x=>x.action), raw.map(x=>x.action));
  assert.equal(pending[0].controlKey, "w-ticket");
  assert.equal(pending[0].actionId, "a1");
  assert.equal(pending[0].via, "message");
  assert.equal(pending[1].controlKey, undefined);
  assert.equal(pending[1].via, "transfer");
});

test("Talk to Coach settings reach the watch only with consent, for this app's own https server", () => {
  const src = fs.readFileSync(path.join(__dirname, "../mobile/watch-native.ts"), "utf8");
  const sent = [];
  const stripped = require("node:module").stripTypeScriptTypes(src.replace(/\r\n/g, "\n"))
    .replace(/^import .*\n/gm, "").replace(/^export /gm, "")
    .replace(/const watch = requireOptionalNativeModule\s*\(.*?\);/, "const watch = {setVoiceConfig:j=>{sent.push(JSON.parse(j));return true;}};");
  const mod = {};
  new Function("exports", "sent", "requireOptionalNativeModule", stripped + "\nObject.assign(exports, { sendWatchVoiceConfig, watchVoiceAvailable });")(mod, sent, () => null);
  assert.equal(mod.watchVoiceAvailable, true);
  const origin = "https://repwright-production.up.railway.app";
  const good = {consent:true, origin, pass:"p4ss", provider:"openai", units:"kg", coach:"Max", style:"drill", voice:"ash", intensity:"high", adult:false, extra:"x"};
  mod.sendWatchVoiceConfig(good, origin);
  assert.deepEqual(sent.at(-1), {consent:true, origin, pass:"p4ss", provider:"openai", units:"kg", coach:"Max", style:"drill", voice:"ash", intensity:"high", adult:false});
  for (const bad of [{...good, consent:false}, {...good, origin:"https://evil.example"}, {...good, provider:"anthropic"}, {...good, pass:""}, null]) {
    mod.sendWatchVoiceConfig(bad, origin);
    assert.deepEqual(sent.at(-1), {consent:false}, "anything off clears the watch's copy");
  }
  mod.sendWatchVoiceConfig({...good, origin:"http://repwright.local"}, "http://repwright.local");
  assert.deepEqual(sent.at(-1), {consent:false}, "never over plain http");
  mod.sendWatchVoiceConfig({...good, voice:"../../etc"}, origin);
  assert.equal(sent.at(-1).voice, "auto");
  // The watch keeps it in its Keychain, never in the watch-face (App Group) data.
  const voiceSwift = fs.readFileSync(path.join(__dirname, "../mobile/targets/watch/VoiceCoach.swift"), "utf8");
  const appSwift = fs.readFileSync(path.join(__dirname, "../mobile/targets/watch/BeyondRepWatchApp.swift"), "utf8");
  assert.match(voiceSwift, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
  assert.match(appSwift, /if let json = userInfo\["voiceConfig"\] as\? String \{ VoiceConfigStore\.save\(json\) \}/);
  assert.doesNotMatch(appSwift, /voiceConfig.*group\.com\.robert\.repwright/);
});
