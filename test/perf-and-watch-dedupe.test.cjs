const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

test("server.js caches unchanged usage ledger via mtime+size and app.js dedupes Watch actionId", () => {
  const srv = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

  assert.match(srv, /usageSummaryCache\.mtimeMs === st\.mtimeMs && usageSummaryCache\.size === st\.size/);
  assert.match(app, /seenWatchActionIds\.has\(detail\.actionId\)/);
  assert.match(app, /seenWatchActionIds\.size > 200/);
});
