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
    live: { workout: "Upper A", exercise: "Bench press", set: 2, sets: 4, target: "185 lb × 8", key: "ex1:s2", canLog: true, completed: 3, total: 12, workoutId: "w1", paused: true, kind: "cardio" },
  });
  assert.ok(json && json.length <= 4000);
  const parsed = JSON.parse(json);
  assert.equal(parsed.live.exercise, "Bench press");
  assert.equal(parsed.live.canLog, true);

  assert.equal(parsed.live.paused, true);
  assert.equal(parsed.live.kind, "cardio");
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
  assert.ok(src.includes("let matchedSet = id == sentActionID || id == queuedActionID"));
  assert.ok(src.includes("let matchedControl = id == controlActionID"));
  assert.ok(!src.includes("next.live?.key != self.sentKey"));
  assert.ok(src.includes("Waiting for iPhone to confirm the set."));
});

test("native queue preserves live control tickets and pause/resume through its real sanitizer", () => {
  const src = fs.readFileSync(path.join(__dirname, "../mobile/watch-native.ts"), "utf8");
  const stripped = require("node:module").stripTypeScriptTypes(src)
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
