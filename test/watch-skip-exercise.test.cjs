const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

test("Apple Watch exercise and rest controls require the live ticket across both native endpoints", () => {
  const swift = fs.readFileSync(path.join(__dirname, "..", "mobile", "targets", "watch", "BeyondRepWatchApp.swift"), "utf8");
  const phone = fs.readFileSync(path.join(__dirname, "..", "mobile", "modules", "beyondrep-watch", "ios", "BeyondRepWatchModule.swift"), "utf8");
  const ts = fs.readFileSync(path.join(__dirname, "..", "mobile", "watch-native.ts"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

  assert.match(swift, /Button \{ link\.sendWorkoutControl\("skipExercise", workoutId: id, controlKey: key\) \} label: \{\s*Label\("Skip exercise"/);
  assert.match(swift, /if \["skipRest", "skipExercise", "nextExercise"\]\.contains\(action\) \{\s*guard let key = controlKey, WCSession\.default\.isReachable/);
  assert.match(swift, /Button\("Skip rest"\).*sendWorkoutControl\("skipRest", workoutId: id, controlKey: key\)/);
  assert.match(phone, /if \["nextExercise", "skipExercise", "skipRest"\]\.contains\(action\) \{\s*guard via == "message", let controlKey/);
  const queuedAction = ts.match(/^export type QueuedWatchAction = \{ action: ([^;]+);/m);
  assert.ok(queuedAction);
  for (const action of ["skipRest", "skipExercise", "nextExercise", "finishWorkout"])
    assert.ok(queuedAction[1].split(/\s*\|\s*/).includes("'" + action + "'"), action);
  assert.match(app, /detail\.action === "skipExercise"/);
});
