"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { allocateBuildNumber } = require("./testflight-github-number.cjs");

test("GitHub native builds are unique across runs, retries and counter rollover", () => {
  assert.equal(allocateBuildNumber("1000","1","1","9"),"1000.0.1");
  assert.equal(allocateBuildNumber("1000","1","2","9"),"1000.0.2");
  assert.equal(allocateBuildNumber("1000","100","99","9"),"1000.99.99");
  assert.equal(allocateBuildNumber("1000","101","1","9"),"1001.0.1");
});
test("invalid or exhausted release counters fail closed", () => {
  assert.throws(()=>allocateBuildNumber("1000","01","1","9"));
  assert.throws(()=>allocateBuildNumber("1000","1","100","9"));
  assert.throws(()=>allocateBuildNumber("9999","101","1","9"));
  assert.throws(()=>allocateBuildNumber("9","1","1","9"));
});
