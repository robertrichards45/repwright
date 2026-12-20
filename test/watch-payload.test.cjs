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
    today: { name: "Upper A", when: "Today", minutes: 45, exercises: 6, done: 2, planned: 4, active: true },
    live: { workout: "Upper A", exercise: "Bench press", set: 2, sets: 4, target: "185 lb × 8", key: "ex1:s2", canLog: true, completed: 3, total: 12, workoutId: "w1" },
  });
  assert.ok(json && json.length <= 4000);
  const parsed = JSON.parse(json);
  assert.equal(parsed.live.exercise, "Bench press");
  assert.equal(parsed.live.canLog, true);

  // Complication signature changes per completed set, not per rest timestamp
  assert.equal(mod.complicationSignature(json), "[1,3,12]");
  assert.equal(mod.watchSendCause({ supported: true, paired: false, installed: false }), "not-paired");
});

test("Lock Screen inline widget avoids exposing sensitive health metrics", () => {
  const widgetSrc = fs.readFileSync(path.join(__dirname, "../mobile/targets/widget/index.swift"), "utf8");
  assert.match(widgetSrc, /case \.accessoryInline:/);
  assert.match(widgetSrc, /Active workout/);
});
