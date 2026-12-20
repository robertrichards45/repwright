const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

test("Apple Watch skipExercise is wired across Swift, TS bridge, and app.js", () => {
  const swift = fs.readFileSync(path.join(__dirname, "..", "mobile", "targets", "watch", "BeyondRepWatchApp.swift"), "utf8");
  const ts = fs.readFileSync(path.join(__dirname, "..", "mobile", "watch-native.ts"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

  assert.match(swift, /\["skipRest", "skipExercise", "finishWorkout"\]/);
  assert.match(swift, /Button\("Skip exercise"\)/);
  assert.match(ts, /'skipRest' \| 'skipExercise' \| 'finishWorkout'/);
  assert.match(app, /detail\.action === "skipExercise"/);
});
