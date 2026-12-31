/* BeyondRep start-up guard. Loaded first and on its own, so it works even if every other script fails.
   1. Records launch timings (last 10 launches, this device only, no personal data) for Detected problems.
   2. If an app script fails to load, reloads once (never in a loop, never replaying the intro); if it still
      fails, or the app is not ready after a generous wait, shows a clear Retry screen. It never clears data,
      sign-in, preferences or caches. */
(function () {
  "use strict";
  const LOG = "br-launch-log-v1", RETRY = "br-boot-retry-v1", WATCHDOG_MS = 15000, MAX_EVENTS = 40;
  const nav = performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
  let retryAt = 0;
  try { retryAt = +sessionStorage.getItem(RETRY) || 0; } catch (_) {}
  const recovering = retryAt && Date.now() - retryAt < 60000;
  const launch = {id:Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at:Date.now(), kind:nav ? nav.type : "",
    warm:!!(navigator.serviceWorker && navigator.serviceWorker.controller), online:navigator.onLine !== false, events:[]};
  let ready = false, failed = [], panel = null, saveTimer = 0;

  function save() {
    clearTimeout(saveTimer); saveTimer = 0;
    try {
      const all = JSON.parse(localStorage.getItem(LOG) || "[]").filter(x => x && x.id !== launch.id);
      all.push(launch); localStorage.setItem(LOG, JSON.stringify(all.slice(-10)));
    } catch (_) {}
  }
  function mark(name, extra) {
    if (launch.events.length >= MAX_EVENTS || launch.events.some(e => e.e === name && name !== "audio")) return;
    const ev = {e:String(name).slice(0, 30), t:Math.round(performance.now())};
    if (extra) for (const k of Object.keys(extra).slice(0, 4)) { const v = extra[k]; if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") ev[k] = typeof v === "string" ? v.slice(0, 60) : v; }
    launch.events.push(ev);
    if (!saveTimer) saveTimer = setTimeout(save, 60);
  }
  function log() { save(); try { return JSON.parse(localStorage.getItem(LOG) || "[]"); } catch (_) { return [launch]; } }

  launch.events.push({e:"launch", t:0});           // navigation start is the time origin
  mark("script-init");
  if (recovering) mark("recovery-reload");
  requestAnimationFrame(() => mark("first-frame"));

  function signal(type) { try { window.dispatchEvent(new Event(type)); } catch (_) {} }
  function hidePanel() { if (panel) { panel.remove(); panel = null; } }
  function showPanel(reason) {
    if (ready || panel || !document.body) return;
    mark("startup-failure", {reason});
    signal("br-startup-problem");                     // the intro steps aside so this is never hidden
    panel = document.createElement("div");
    panel.setAttribute("role", "alertdialog"); panel.setAttribute("aria-labelledby", "br-boot-title");
    panel.style.cssText = "position:fixed;inset:0;z-index:2147483600;display:grid;place-items:center;padding:24px;background:#0d0d0fee;color:#f1f1f3;font:16px/1.45 system-ui,sans-serif";
    const box = document.createElement("div"); box.style.cssText = "max-width:340px;text-align:center;display:grid;gap:14px";
    const h = document.createElement("h2"); h.id = "br-boot-title"; h.style.cssText = "margin:0;font-size:20px";
    h.textContent = reason === "slow" ? "BeyondRep is taking longer than usual" : "BeyondRep didn’t finish loading";
    const p = document.createElement("p"); p.style.cssText = "margin:0;color:#c9c9cf";
    p.textContent = (navigator.onLine === false ? "You appear to be offline. " : "") + "Your workouts and settings are safe on this device.";
    const row = document.createElement("div"); row.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap";
    const mk = (text, fn, primary) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text;
      b.style.cssText = "min-height:44px;padding:8px 18px;border-radius:12px;font:600 15px system-ui;cursor:pointer;border:1px solid " + (primary ? "#c4142f;background:#c4142f;color:#fff" : "#ffffff48;background:#1b1b1e;color:#eee");
      b.addEventListener("click", fn); return b; };
    row.append(mk("Retry", () => { mark("recovery-initiated", {auto:false}); save(); location.reload(); }, true));
    if (reason === "slow") row.append(mk("Keep waiting", hidePanel));
    box.append(h, p, row); panel.append(box); document.body.append(panel);
    try { panel.querySelector("button").focus(); } catch (_) {}
  }
  function recover(reason) {
    if (ready) return;
    if (!recovering) {                                // one automatic reload per minute, at most
      try { sessionStorage.setItem(RETRY, String(Date.now())); } catch (_) { showPanel(reason); return; }
      mark("recovery-initiated", {auto:true, reason}); save();
      location.reload();
    } else showPanel(reason);
  }

  // A failed app script (network drop mid-install, missing cache entry) fires a non-bubbling error on the element.
  window.addEventListener("error", e => {
    const el = e.target;
    if (el && el.tagName === "SCRIPT" && el.src && new URL(el.src, location.href).origin === location.origin) {
      const file = el.src.split("/").pop().split("?")[0];
      failed.push(file); mark("script-failed", {file});
    }
  }, true);
  window.addEventListener("load", () => {
    mark("page-loaded");
    if (failed.length && !ready) recover("script:" + failed[0]);
  });
  window.addEventListener("br-app-ready", () => {
    if (ready) return;
    ready = true; hidePanel(); mark("app-ready");
    if (recovering) { mark("recovery-completed"); try { sessionStorage.removeItem(RETRY); } catch (_) {} }
    save();
  });
  let slowDeferred = false;
  function checkWatchdog() {
    if (ready) return;
    if (failed.length) { recover("script:" + failed[0]); return; }
    if (document.hidden) { slowDeferred = true; return; }
    showPanel("slow");
  }
  setTimeout(checkWatchdog, WATCHDOG_MS);
  document.addEventListener("visibilitychange", () => {
    if (slowDeferred && !document.hidden && !ready) {
      slowDeferred = false;
      setTimeout(checkWatchdog, 3000);
    }
  });
  window.addEventListener("pagehide", save);

  window.__brLaunch = Object.freeze({mark, log, isReady:() => ready, current:() => launch});
}());
