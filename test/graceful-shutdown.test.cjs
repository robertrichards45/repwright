// Audit: the server finishes in-flight work and exits 0 on a graceful stop.
const test = require("node:test");
const assert = require("node:assert/strict");
const {createGracefulShutdown} = require("../server-shutdown");

test("graceful shutdown finishes open requests, closes stores, and exits once", () => {
  let finish;
  let fallback;
  let closedStores = 0;
  let exitCalls = 0;
  let exitCode = null;
  let idleCalls = 0;
  let forcedCalls = 0;
  const server = {
    close(callback) { finish = callback; },
    closeIdleConnections() { idleCalls++; },
    closeAllConnections() { forcedCalls++; },
  };
  const shutdown = createGracefulShutdown({
    server,
    closeStores() { closedStores++; },
    log(message) { assert.equal(message, "BeyondRep stopping (SIGTERM); finishing open requests."); },
    exit(code) { exitCalls++; exitCode = code; },
    schedule(callback) { fallback = callback; return {unref() {}}; },
  });

  shutdown("SIGTERM");
  shutdown("SIGINT");
  assert.equal(idleCalls, 1);
  assert.equal(exitCalls, 0);
  assert.equal(forcedCalls, 0);
  assert.equal(typeof fallback, "function");

  finish();
  assert.equal(closedStores, 1);
  assert.equal(exitCalls, 1);
  assert.equal(exitCode, 0);
  assert.equal(forcedCalls, 0);
});

test("graceful shutdown force-closes connections after its deadline", () => {
  let fallback;
  let exitCalls = 0;
  let forcedCalls = 0;
  const server = {
    close() {},
    closeIdleConnections() {},
    closeAllConnections() { forcedCalls++; },
  };
  const shutdown = createGracefulShutdown({
    server,
    exit() { exitCalls++; },
    schedule(callback) { fallback = callback; return {unref() {}}; },
  });
  shutdown("SIGTERM");
  fallback();
  assert.equal(forcedCalls, 1);
  assert.equal(exitCalls, 1);
});
