"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { unitTests, SEPARATE } = require("../scripts/run-unit-tests.cjs");
const root = path.join(__dirname, "..");
test("every unit test runs by being a file, and package.json holds no list to conflict over", () => {
  const files = unitTests();
  assert.ok(files.includes("test/run-unit-tests.test.cjs"));
  assert.ok(files.length >= 200);
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.match(scripts.test, /node scripts\/run-unit-tests\.cjs$/);
  assert.doesNotMatch(scripts.test, /\.test\.cjs/, "add a test as a file in test/, not here");
  for (const f of Object.keys(SEPARATE)) assert.ok(fs.existsSync(path.join(root, "test", f)), f);
});
