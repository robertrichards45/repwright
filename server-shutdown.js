"use strict";

function createGracefulShutdown({server, closeStores = () => {}, log = () => {}, exit = () => {}, schedule = setTimeout} = {}) {
  let stopping = false;
  return function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    log(`BeyondRep stopping (${signal}); finishing open requests.`);
    server.close(() => {
      try { closeStores(); } catch {}
      exit(0);
    });
    server.closeIdleConnections?.();
    const timer = schedule(() => {
      server.closeAllConnections?.();
      exit(0);
    }, 10000);
    timer?.unref?.();
  };
}

module.exports = {createGracefulShutdown};
