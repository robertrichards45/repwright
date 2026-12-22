/* BeyondRep compatibility shims, loaded before every other script.
   AbortSignal.timeout arrived in iOS 16 and AbortSignal.any in iOS 17.4. The app uses both to put a time limit on
   every network call (server check, Coach, guided and live voice). Without them the server check threw, the app
   believed it was offline, and voice requests failed — on the very phones least able to retry quietly. */
(function () {
  "use strict";
  if (typeof AbortController !== "function" || typeof AbortSignal !== "function") return;
  if (typeof AbortSignal.timeout !== "function") {
    AbortSignal.timeout = function (ms) {
      const controller = new AbortController();
      setTimeout(function () {
        let reason;
        try { reason = new DOMException("The operation timed out.", "TimeoutError"); }
        catch (_) { reason = Object.assign(new Error("The operation timed out."), {name: "TimeoutError"}); }
        controller.abort(reason);
      }, Math.max(0, Number(ms) || 0));
      return controller.signal;
    };
  }
  if (typeof AbortSignal.any !== "function") {
    AbortSignal.any = function (signals) {
      const controller = new AbortController();
      const list = Array.from(signals || []);
      for (const signal of list) {
        if (signal.aborted) { controller.abort(signal.reason); return controller.signal; }
      }
      for (const signal of list) {
        signal.addEventListener("abort", function () { if (!controller.signal.aborted) controller.abort(signal.reason); }, {once: true});
      }
      return controller.signal;
    };
  }
})();
