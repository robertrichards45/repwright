const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

test("Watch Swift UI, TypeScript bridge, and app.js support bounded repDelta and weightDelta", () => {
  const swift = fs.readFileSync(path.join(__dirname, "..", "mobile", "targets", "watch", "BeyondRepWatchApp.swift"), "utf8");
  const ts = fs.readFileSync(path.join(__dirname, "..", "mobile", "watch-native.ts"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

  assert.match(swift, /func logSet\(_ setKey: String, repDelta: Int = 0, weightDelta: Double = 0\)/);
  assert.match(swift, /msg\["repDelta"\] = repDelta/);
  assert.match(swift, /msg\["weightDelta"\] = weightDelta/);
  assert.match(swift, /Button\("-1r"\)/);
  assert.match(swift, /Button\("\+1r"\)/);
  assert.match(swift, /Button\("-5"\)/);
  assert.match(swift, /Button\("\+5"\)/);

  assert.match(ts, /repDelta\?: number; weightDelta\?: number/);
  assert.match(ts, /Math\.max\(-20, Math\.min\(20, event\.repDelta\)\)/);
  assert.match(ts, /Math\.max\(-100, Math\.min\(100, event\.weightDelta\)\)/);

  assert.match(app, /const repDelta = Number\.isInteger\(detail\.repDelta\)/);
  assert.match(app, /const weightDelta = Number\.isFinite\(detail\.weightDelta\)/);
});

test("phone delivery preserves explicit watch changes and writes the shown unit", () => {
  const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const native = read("mobile/modules/beyondrep-watch/ios/BeyondRepWatchModule.swift");
  const shell = read("mobile/App.tsx"), app=read("public/app.js");
  for(const field of ["repDelta","weightDelta"]){
    assert.ok(native.includes(`item["${field}"]`));
    assert.ok(shell.includes(`${field}: a.${field}`));
  }
  assert.match(app,/const displayed = fmtW\(z.w,z.u\)/);
  assert.match(app,/values.w=nextWeight;values.u=unit/);
  assert.match(app,/writeLease:stillExact/);
});
