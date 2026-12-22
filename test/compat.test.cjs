// compat.js restores AbortSignal.timeout / AbortSignal.any on older iPhones (iOS < 16 / < 17.4), before any app script.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), vm = require("vm");
const src = fs.readFileSync(__dirname + "/../public/compat.js", "utf8");
test("index.html loads compat.js first and the service worker caches it", () => {
  const html = fs.readFileSync(__dirname + "/../public/index.html", "utf8");
  const first = html.indexOf("<script src=");
  assert.strictEqual(html.slice(first, first + 30), '<script src="compat.js"></scri');
  assert.match(fs.readFileSync(__dirname + "/../public/sw.js", "utf8"), /"compat\.js"/);
});
test("missing AbortSignal.timeout and AbortSignal.any are restored with the same behaviour", async () => {
  const ctx = {AbortController, setTimeout, DOMException, Error, Object, Array, Math, Number};
  ctx.AbortSignal = function () {};           // an AbortSignal without the newer static methods
  vm.createContext(ctx); vm.runInContext(src, ctx);
  assert.strictEqual(typeof ctx.AbortSignal.timeout, "function");
  assert.strictEqual(typeof ctx.AbortSignal.any, "function");
  const t = ctx.AbortSignal.timeout(20);
  assert.strictEqual(t.aborted, false);
  await new Promise(r => setTimeout(r, 60));
  assert.strictEqual(t.aborted, true);
  assert.strictEqual(t.reason.name, "TimeoutError");
  const a = new AbortController(), b = new AbortController();
  const any = ctx.AbortSignal.any([a.signal, b.signal]);
  assert.strictEqual(any.aborted, false);
  b.abort("stop");
  assert.strictEqual(any.aborted, true);
  assert.strictEqual(any.reason, "stop");
  const pre = new AbortController(); pre.abort("already");
  assert.strictEqual(ctx.AbortSignal.any([pre.signal, a.signal]).reason, "already");
});
test("present browser methods are left alone", () => {
  const timeout = () => "native", any = () => "native";
  const ctx = {AbortController, setTimeout, DOMException, Error, Object, Array, Math, Number, AbortSignal: Object.assign(function () {}, {timeout, any})};
  vm.createContext(ctx); vm.runInContext(src, ctx);
  assert.strictEqual(ctx.AbortSignal.timeout, timeout);
  assert.strictEqual(ctx.AbortSignal.any, any);
});
