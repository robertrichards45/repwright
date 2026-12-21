/* BeyondRep Forged Performance launch: permanently silent visual animation.
   Pre-rendered concrete fracture, four-second sequence, Skip and hold-until-ready.
   Never acquires an audio session or downloads the former impact sound. */
(function () {
  "use strict";
  const key = "br-forged-launch-seen-v1";
  const IMPACT_MS = 400, LAUNCH_MS = 4000, HOLD_AT_MS = 3280;
  // Cached launches wait at most 0.7 s for the artwork. The very first launch downloads everything and the app can't be
  // ready for several seconds anyway, so it may wait up to 1.8 s for a complete intro (the dark stage shows meanwhile).
  const ART_WAIT_MS = navigator.serviceWorker && navigator.serviceWorker.controller ? 700 : 1800;
  const CRACK_SRC = "brand/fp/impact-concrete.webp";
  const trace = (name, extra) => { try { window.__brLaunch && window.__brLaunch.mark(name, extra); } catch (_) {} };
  const preview = !!document.body && document.body.hasAttribute("data-forged-preview");
  const nav = performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
  // "Seen" now means "played moments ago", not "played earlier in this browser session". iOS keeps sessionStorage when it
  // reloads a suspended home-screen app or WKWebView, so a session-wide flag (plus the old navigate-only rule) skipped
  // the intro on exactly the launches people see most. A reload within 30 s (boot-guard recovery, a quick retry) still
  // doesn't replay it.
  let seen = false, recovering = false;
  try {
    const at = +sessionStorage.getItem(key) || 0;     // legacy value "1" reads as 1 ms after 1970: not recent
    seen = Date.now() - at < 30000;
    recovering = Date.now() - (+sessionStorage.getItem("br-boot-retry-v1") || 0) < 60000 ||
      Date.now() - (+sessionStorage.getItem("br-update-reload-v1") || 0) < 60000;   // an automatic update reload is not a launch
  } catch (_) {}
  // A link to an existing workout or Coach is a request to go there, not
  // a new home-screen launch. Do not show a splash or acquire ambient audio.
  const homeEntry = !location.hash || location.hash === "#" || location.hash === "#today";
  if (!document.body || (!preview && (!homeEntry || seen || recovering || (nav && nav.type === "prerender")))) { trace("intro-skipped-entry", {seen, recovering, kind:nav ? nav.type : ""}); return; }
  if (!preview) { try { sessionStorage.setItem(key, String(Date.now())); } catch (_) {} }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const css = document.createElement("style");
  css.textContent = ".br-launch{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;pointer-events:none;color:#f1f1f3;background:radial-gradient(ellipse at 50% 44%,#302629 0%,#19191b 36%,#09090a 76%);font-family:system-ui,sans-serif;animation:brLaunchOut 4s linear both}.br-launch-scene{position:relative;display:grid;justify-items:center;gap:20px;width:min(82vw,480px);text-align:center}.br-launch-shield{width:min(36vw,180px);height:auto;animation:brLaunchStrike 2.1s cubic-bezier(.2,.7,.2,1) both;filter:drop-shadow(0 0 22px #a60d2977)}.br-launch-word{width:min(75vw,420px);height:auto;animation:brLaunchWord 2.2s ease-out both}.br-launch-beam{position:absolute;top:47%;height:2px;left:0;right:0;background:linear-gradient(90deg,transparent,#b11130,#e8e8e8,#b11130,transparent);animation:brLaunchBeam 1.6s ease-out both}.br-launch-controls{position:absolute;bottom:max(20px,env(safe-area-inset-bottom));display:flex;gap:10px;justify-content:center;max-width:95vw;flex-wrap:wrap;pointer-events:auto}.br-launch-controls button{min-height:44px;border:1px solid #ffffff48;background:#1b1b1e;color:#eee;border-radius:12px;padding:8px 15px;font:500 14px system-ui;cursor:pointer}.br-launch-controls button:focus-visible{outline:3px solid #fff}.br-launch-controls button[aria-pressed=true]{border-color:#ed5269}@keyframes brLaunchStrike{0%{opacity:0;transform:scale(1.36) translateY(-12px);filter:blur(5px)}24%{opacity:1;transform:scale(.96);filter:drop-shadow(0 0 30px #de153b)}40%,100%{opacity:1;transform:scale(1);filter:drop-shadow(0 0 17px #a60d2988)}}@keyframes brLaunchWord{0%,20%{opacity:0;transform:translateY(10px)}45%,100%{opacity:1;transform:translateY(0)}}@keyframes brLaunchBeam{0%,25%{opacity:0;transform:scaleX(.1)}27%{opacity:.9;transform:scaleX(1)}80%,100%{opacity:0;transform:scaleX(1)}}@keyframes brLaunchOut{0%,82%{opacity:1}100%{opacity:0}}@media(prefers-reduced-motion:reduce){.br-launch,.br-launch-shield,.br-launch-word,.br-launch-beam{animation:none!important}.br-launch-beam{display:none}}";
  css.textContent += ".br-launch{overflow:hidden}.br-launch-shield{position:relative;z-index:1;animation:brHeavyStrike 4s linear both;will-change:transform}.br-launch-word{position:relative;z-index:1}.br-launch-beam{z-index:2;pointer-events:none}.br-launch-cracks{position:absolute;z-index:0;left:50%;top:min(18vw,90px);width:min(145vw,760px);height:auto;transform:translate(-50%,-50%);pointer-events:none;overflow:visible;animation:brCrackReveal 4s linear both}.br-launch-controls{z-index:3}@keyframes brHeavyStrike{0%,6.2%{opacity:0;transform:scale(2.9) translateY(-14px)}6.25%{opacity:1;transform:scale(2.9) translateY(-14px);animation-timing-function:cubic-bezier(.6,0,1,.6)}10%{opacity:1;transform:scale(.9);animation-timing-function:cubic-bezier(.2,.8,.3,1)}11.4%{transform:scale(1.05) rotate(-.65deg)}13%{transform:scale(.985) rotate(.3deg)}16%,100%{transform:scale(1) rotate(0)}}@keyframes brCrackReveal{0%,9.9%{opacity:0;-webkit-mask-size:0% 0%;mask-size:0% 0%;filter:brightness(1.9)}10%{opacity:1;-webkit-mask-size:38% 38%;mask-size:38% 38%;filter:brightness(1.9);animation-timing-function:cubic-bezier(.1,.7,.3,1)}21.25%{opacity:1;-webkit-mask-size:240% 240%;mask-size:240% 240%;filter:brightness(1.15)}35%,82%{opacity:1;-webkit-mask-size:240% 240%;mask-size:240% 240%;filter:brightness(1)}100%{opacity:0;-webkit-mask-size:240% 240%;mask-size:240% 240%}}@media(prefers-reduced-motion:reduce){.br-launch-cracks{display:none}.br-launch-shield{transform:none;will-change:auto}}";
  // Nothing animates until the artwork is ready or the short wait expires.
  css.textContent += ".br-launch:not(.br-go),.br-launch:not(.br-go) *{animation-play-state:paused!important}" +
    ".br-launch:not(.br-go) .br-launch-scene{opacity:0}.br-launch-scene{transition:opacity .08s}" +
    ".br-launch-cracks{display:block;aspect-ratio:1/1;-webkit-mask:radial-gradient(closest-side,#000 55%,transparent 100%) center/0% 0% no-repeat;mask:radial-gradient(closest-side,#000 55%,transparent 100%) center/0% 0% no-repeat}" +
    ".br-launch-dust{position:absolute;z-index:0;left:50%;top:min(18vw,90px);width:min(120vw,620px);aspect-ratio:1/1;transform:translate(-50%,-50%) scale(.2);border-radius:50%;pointer-events:none;" +
    "background:radial-gradient(circle,rgba(170,160,150,.30) 0%,rgba(120,112,106,.16) 34%,rgba(60,56,54,0) 66%);opacity:0;animation:brDust 4s cubic-bezier(.15,.6,.3,1) both}" +
    "@keyframes brDust{0%,9.9%{opacity:0;transform:translate(-50%,-50%) scale(.2)}10.5%{opacity:.95}33%{opacity:.5;transform:translate(-50%,-50%) scale(1.05)}72%,100%{opacity:0;transform:translate(-50%,-50%) scale(1.25)}}" +
    ".br-launch.br-go .br-launch-scene{animation:brQuake 4s linear both}" +
    "@keyframes brQuake{0%,9.9%{transform:none}10.4%{transform:translate(-3px,5px)}11.2%{transform:translate(4px,-3px)}12.1%{transform:translate(-2px,2px)}13.2%{transform:translate(1px,-1px)}14.5%,100%{transform:none}}" +
    ".br-launch-fallback{font:900 clamp(30px,10vw,54px)/1 system-ui,sans-serif;letter-spacing:.08em;background:linear-gradient(180deg,#f4f4f6,#9ea2a8 55%,#5b5f66);-webkit-background-clip:text;background-clip:text;color:transparent}" +
    ".br-launch.br-hold{animation:none;opacity:1}.br-launch-status{position:absolute;left:0;right:0;bottom:calc(max(20px,env(safe-area-inset-bottom)) + 58px);text-align:center;font:500 14px system-ui;color:#c9c9cf;opacity:0;transition:opacity .3s}" +
    ".br-launch.br-hold .br-launch-status{opacity:1}.br-launch.br-leave{animation:none;opacity:0;transition:opacity .35s}" +
    "@media(prefers-reduced-motion:reduce){.br-launch-dust{display:none}.br-launch.br-go .br-launch-scene{animation:none}}";
  document.head.append(css);
  let overlay, timer, startTimer, generation = 0;
  function close() {
    generation++;
    clearTimeout(timer); clearTimeout(startTimer);
    if (overlay) { overlay.remove(); overlay = null; }
    if (!preview) window.__brIntroPending = false;
  }
  function button(text, action) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.addEventListener("click", action); return b;
  }

  // Pre-rendered artwork.
  function impactCracks() {
    const img = new Image(); img.className = "br-launch-cracks"; img.alt = ""; img.decoding = "async"; img.src = CRACK_SRC;
    return img;
  }

  // The artwork is preloaded by index.html; on a cold first launch it may still be arriving. Wait for it briefly
  // so the logo is on screen at the moment of impact, then start regardless.
  function ready(img) {
    if (img.complete && img.naturalWidth) return Promise.resolve(true);
    return new Promise(resolve => {
      img.addEventListener("load", () => resolve(true), {once:true});
      img.addEventListener("error", () => resolve(false), {once:true});
    }).then(ok => ok && img.decode ? img.decode().then(() => true, () => true) : ok);
  }
  const appReady = () => !!(window.__brLaunch && window.__brLaunch.isReady());
  function finish() {                                    // the sequence ended normally, or the app became ready while holding
    if (!overlay || overlay.dataset.leaving) return;
    const held = overlay.classList.contains("br-hold");
    trace("intro-completed", {held});
    if (!held) { close(); return; }
    overlay.dataset.leaving = "1"; overlay.classList.add("br-leave");
    clearTimeout(timer); timer = setTimeout(close, 380);
  }
  function show() {
    close();
    if (document.hidden) return;
    const token = generation;
    if (!preview) window.__brIntroPending = true;
    overlay = document.createElement("div"); overlay.className = "br-launch";
    const scene = document.createElement("div"); scene.className = "br-launch-scene"; scene.setAttribute("aria-hidden", "true");
    const shield = new Image(); shield.className = "br-launch-shield"; shield.alt = ""; shield.decoding = "async"; shield.src = "brand/fp/shield-216.webp";
    const beam = document.createElement("div"); beam.className = "br-launch-beam";
    const word = new Image(); word.className = "br-launch-word"; word.alt = ""; word.decoding = "async"; word.src = "brand/fp/wordmark-900.webp";
    const dust = document.createElement("div"); dust.className = "br-launch-dust";
    scene.append(dust, shield, beam, word);
    const controls = document.createElement("div"); controls.className = "br-launch-controls";
    controls.append(button("Skip", () => { trace("intro-skipped"); close(); }));
    const status = document.createElement("div"); status.className = "br-launch-status"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    overlay.append(scene, status, controls);
    document.body.append(overlay);                         // the dark stage is visible immediately
    trace("intro-shown");
    let started = false;
    // Draw the fracture after the stage's first paint, while the artwork is still arriving.
    const cracks = {node:null, get isConnected() { return !!this.node?.isConnected; }};
    // The fracture texture is preloaded by index.html. It joins the scene only if it is decoded by the impact, so on a
    // very slow first launch it is left out rather than popping in after the crash.
    if (!reduced) { cracks.node = impactCracks(); ready(cracks.node).then(ok => { cracks.ok = ok; }); }
    const go = (art) => {
      if (started || token !== generation || !overlay) return;
      started = true;
      trace("assets-available", {shield:art[0], word:art[1]});
      if (!art[0]) shield.remove();
      if (!art[1]) {
        // Still arriving on a slow first launch: hold its place with a forged text mark, then swap the real
        // wordmark in when it lands (it fades in from about 0.8 s, so it is usually on time).
        const text = document.createElement("div"); text.className = "br-launch-fallback br-launch-word"; text.textContent = "BEYONDREP";
        word.replaceWith(text);
        ready(word).then(ok => { if (ok && text.isConnected) text.replaceWith(word); });
      }
      if (!reduced && cracks.node) {
        const goAt = performance.now();               // keep a later insertion on the same four-second clock
        const place = () => { if (token === generation && cracks.ok && !cracks.isConnected) { cracks.node.style.animationDelay = -Math.round(performance.now() - goAt) + "ms"; scene.prepend(cracks.node); } };
        place();
        setTimeout(() => { place(); if (token === generation && !cracks.isConnected) trace("fracture-late"); }, Math.max(0, IMPACT_MS - 30));
      }
      overlay.classList.add("br-go");
      trace("animation-start", {reduced});
      if (!reduced) setTimeout(() => { if (token === generation) trace("impact"); }, IMPACT_MS);
      // Hand over at 3.3 s. If the app is still starting, hold the branded frame instead of fading to an unready
      // screen; boot-guard.js shows Retry if start-up fails, and Skip always works.
      const end = reduced ? 900 : LAUNCH_MS, holdAt = reduced ? 900 : HOLD_AT_MS;
      timer = setTimeout(function check() {
        if (token !== generation || !overlay) return;
        if (preview || appReady()) { timer = setTimeout(finish, Math.max(0, end - holdAt)); return; }
        overlay.classList.add("br-hold"); status.textContent = "Loading BeyondRep…"; trace("intro-hold");
      }, holdAt);
    };
    Promise.all([ready(shield), ready(word), cracks.node ? ready(cracks.node) : Promise.resolve(true)]).then(art => requestAnimationFrame(() => go(art)));
    startTimer = setTimeout(() => go([shield.complete && shield.naturalWidth > 0, word.complete && word.naturalWidth > 0]), ART_WAIT_MS);
  }
  document.addEventListener("pointerdown", e => { if (overlay && !overlay.contains(e.target)) close(); }, true);
  if (!preview) document.addEventListener("focusin", e => {
    if (overlay && !overlay.contains(e.target)) close();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  window.addEventListener("hashchange", close);
  document.addEventListener("visibilitychange", () => { if (document.hidden) close(); });
  window.addEventListener("pagehide", close);
  window.addEventListener("br-app-ready", () => { if (overlay && overlay.classList.contains("br-hold")) finish(); });
  window.addEventListener("br-startup-problem", () => { if (overlay && !preview) close(); });
  if (preview) {
    document.getElementById("replay-forged").addEventListener("click", () => show());
  } else if (!document.hidden) {
    show();
  } else {
    // iOS can run the page before the app is on screen. Play when it becomes visible, unless the app is already in use.
    const t0 = Date.now();
    const onVisible = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", onVisible);
      if (Date.now() - t0 < 8000 && !(window.__brLaunch && window.__brLaunch.isReady())) show();
      else trace("intro-skipped-late-visible");
    };
    document.addEventListener("visibilitychange", onVisible);
  }
}());
