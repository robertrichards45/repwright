/* BeyondRep Forged Performance launch. Local-only, independent of Coach and workout state. */
(function () {
  "use strict";
  const key = "br-forged-launch-seen-v1", soundKey = "br-forged-launch-sound-v1";
  const preview = document.body.hasAttribute("data-forged-preview");
  const nav = performance.getEntriesByType("navigation")[0];
  let seen = false, soundEnabled = false;
  try { seen = sessionStorage.getItem(key) === "1"; soundEnabled = localStorage.getItem(soundKey) === "1"; } catch (_) {}
  // A link to an existing workout or Coach is a request to go there, not
  // a new home-screen launch. Do not show a splash or acquire ambient audio.
  const homeEntry = !location.hash || location.hash === "#" || location.hash === "#today";
  if (!preview && (!homeEntry || seen || document.hidden || (nav && nav.type !== "navigate"))) return;
  if (!preview) { try { sessionStorage.setItem(key, "1"); } catch (_) {} }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const css = document.createElement("style");
  css.textContent = ".br-launch{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;pointer-events:none;color:#f1f1f3;background:radial-gradient(ellipse at 50% 45%,#351019 0%,#111114 38%,#080809 73%);font-family:system-ui,sans-serif;animation:brLaunchOut 4s linear both}.br-launch-scene{position:relative;display:grid;justify-items:center;gap:20px;width:min(82vw,480px);text-align:center}.br-launch-shield{width:min(36vw,180px);height:auto;animation:brLaunchStrike 2.1s cubic-bezier(.2,.7,.2,1) both;filter:drop-shadow(0 0 22px #a60d2977)}.br-launch-word{width:min(75vw,420px);height:auto;animation:brLaunchWord 2.2s ease-out both}.br-launch-beam{position:absolute;top:47%;height:2px;left:0;right:0;background:linear-gradient(90deg,transparent,#b11130,#e8e8e8,#b11130,transparent);animation:brLaunchBeam 1.6s ease-out both}.br-launch-controls{position:absolute;bottom:max(20px,env(safe-area-inset-bottom));display:flex;gap:10px;justify-content:center;max-width:95vw;flex-wrap:wrap;pointer-events:auto}.br-launch-controls button{min-height:44px;border:1px solid #ffffff48;background:#1b1b1e;color:#eee;border-radius:12px;padding:8px 15px;font:500 14px system-ui;cursor:pointer}.br-launch-controls button:focus-visible{outline:3px solid #fff}.br-launch-controls button[aria-pressed=true]{border-color:#ed5269}@keyframes brLaunchStrike{0%{opacity:0;transform:scale(1.36) translateY(-12px);filter:blur(5px)}24%{opacity:1;transform:scale(.96);filter:drop-shadow(0 0 30px #de153b)}40%,100%{opacity:1;transform:scale(1);filter:drop-shadow(0 0 17px #a60d2988)}}@keyframes brLaunchWord{0%,20%{opacity:0;transform:translateY(10px)}45%,100%{opacity:1;transform:translateY(0)}}@keyframes brLaunchBeam{0%,17%{opacity:0;transform:scaleX(.1)}27%{opacity:.9;transform:scaleX(1)}75%,100%{opacity:0;transform:scaleX(1)}}@keyframes brLaunchOut{0%,82%{opacity:1}100%{opacity:0}}@media(prefers-reduced-motion:reduce){.br-launch,.br-launch-shield,.br-launch-word,.br-launch-beam{animation:none!important}.br-launch-beam{display:none}}";
  // Impact effects use the approved artwork, not a redrawn logo.
  css.textContent += ".br-launch{overflow:hidden}.br-launch-shield{position:relative;z-index:1;animation:brHeavyStrike 4s linear both;will-change:transform}.br-launch-word{position:relative;z-index:1}.br-launch-beam{z-index:2;pointer-events:none}.br-launch-cracks{position:absolute;z-index:0;left:50%;top:min(18vw,90px);width:min(105vw,620px);height:auto;transform:translate(-50%,-50%);pointer-events:none;overflow:visible;animation:brCrackReveal 4s linear both}.br-launch-cracks path{fill:none;stroke-linecap:round;stroke-linejoin:round}.br-launch-cracks .br-crack-depth{stroke:#09090b;stroke-width:4}.br-launch-cracks .br-crack-edge{stroke:#bd8290;stroke-width:1.15;opacity:.84}.br-launch-cracks .br-crack-glow{stroke:#e32a4e;stroke-width:2;opacity:.28}.br-launch-controls{z-index:3}@keyframes brHeavyStrike{0%{opacity:1;transform:scale(2.65) translateY(-12px)}2.5%{opacity:1;transform:scale(.91)}3.6%{transform:scale(1.045) rotate(-.65deg)}5.2%{transform:scale(.99) rotate(.3deg)}8.5%,100%{transform:scale(1) rotate(0)}}@keyframes brCrackReveal{0%,2.4%{opacity:0;clip-path:circle(0% at 50% 50%)}2.5%{opacity:.9;clip-path:circle(15% at 50% 50%)}6.5%{opacity:.9;clip-path:circle(75% at 50% 50%)}10.5%,82%{opacity:.76;clip-path:circle(75% at 50% 50%)}100%{opacity:0;clip-path:circle(75% at 50% 50%)}}@media(prefers-reduced-motion:reduce){.br-launch-cracks{display:none}.br-launch-shield{transform:none;will-change:auto}}";
  document.head.append(css);
  let overlay, timer, audio, generation = 0;
  function stopAudio() {
    if (audio) { const previous = audio; audio = null; try { previous.close().catch(() => {}); } catch (_) {} }
  }
  function close() {
    generation++;
    clearTimeout(timer);
    stopAudio();
    if (overlay) { overlay.remove(); overlay = null; }
  }
  function button(text, action) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.addEventListener("click", action); return b;
  }
  function impactCracks() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "br-launch-cracks");
    svg.setAttribute("viewBox", "0 0 600 600");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const fractures = [
      "M300 300 260 237 205 219 173 164 115 151 73 91 M205 219 188 257 130 272 M173 164 198 113 190 57",
      "M300 300 320 230 367 185 379 125 431 83 443 24 M367 185 421 205 481 184 M379 125 344 86",
      "M300 300 374 269 428 280 477 233 549 221 598 180 M428 280 452 321 511 339 M477 233 467 193",
      "M300 300 365 356 397 411 466 436 501 503 575 533 M397 411 352 452 370 527 M466 436 514 408",
      "M300 300 275 375 223 413 209 472 157 514 145 583 M223 413 166 391 112 413 M209 472 250 518",
      "M300 300 228 324 178 305 123 350 60 358 6 405 M178 305 147 265 88 248 M123 350 140 393"
    ].join(" ");
    for (const layer of ["glow", "depth", "edge"]) {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("class", "br-crack-" + layer);
      path.setAttribute("d", fractures);
      if (layer === "edge") path.setAttribute("transform", "translate(.8 -.8)");
      svg.append(path);
    }
    return svg;
  }
  const canPlayAutomatically = () => navigator.audioSession?.type === "ambient";
  async function strike(impactAt, ambientOnly) {
    stopAudio();
    if (document.hidden || !overlay || (ambientOnly && !canPlayAutomatically())) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    let ctx;
    const token = generation;
    try {
      ctx = new Context(); audio = ctx;
      if (ctx.state !== "running") {
        await Promise.race([ctx.resume(), new Promise((_, reject) => setTimeout(() => reject(Error("audio not permitted")), 180))]);
      }
      // The browser can change audio mode while resuming. Do not let an
      // automatic intro take over a now non-ambient session.
      if (ctx.state !== "running" || token !== generation || ctx !== audio || document.hidden ||
          (ambientOnly && !canPlayAutomatically())) {
        if (ctx === audio) stopAudio(); return;
      }
      const duration = 1.25, rate = ctx.sampleRate, length = Math.floor(duration * rate);
      const buffer = ctx.createBuffer(1, length, rate), samples = buffer.getChannelData(0);
      const modes = [112, 173, 293, 511, 821, 1277, 2017, 3061];
      let seed = 3211;
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        let v = (seed / 2147483648 - 1) * .17 * Math.exp(-t * 70);
        for (let j = 0; j < modes.length; j++) v += (.17 / (1 + j * .33)) * Math.sin(2 * Math.PI * modes[j] * t) * Math.exp(-t * (4 + j * 2.2));
        samples[i] = Math.max(-.35, Math.min(.35, v * Math.min(1, t * 450) * Math.min(1, (duration - t) * 45)));
      }
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = buffer; gain.gain.value = .52; src.connect(gain); gain.connect(ctx.destination);
      src.onended = () => { if (audio === ctx) stopAudio(); };
      // The visual collision occurs at 2.5% of the four-second sequence.
      // If platform audio permission arrives late, do not replay a delayed impact.
      const remaining = (impactAt - performance.now()) / 1000;
      if (remaining < -.16) { stopAudio(); return; }
      src.start(ctx.currentTime + Math.max(0, remaining));
    } catch (_) { if (ctx && audio === ctx) stopAudio(); }
  }
  function show(withSound) {
    close();
    if (document.hidden) return;
    overlay = document.createElement("div"); overlay.className = "br-launch";
    const scene = document.createElement("div"); scene.className = "br-launch-scene"; scene.setAttribute("aria-hidden", "true");
    const shield = new Image(); shield.className = "br-launch-shield"; shield.alt = ""; shield.src = "brand/fp/shield-216.webp";
    const beam = document.createElement("div"); beam.className = "br-launch-beam";
    const word = new Image(); word.className = "br-launch-word"; word.alt = ""; word.src = "brand/fp/wordmark-900.webp";
    scene.append(impactCracks(), shield, beam, word);
    const controls = document.createElement("div"); controls.className = "br-launch-controls";
    const play = button("Play with sound", () => show(true));
    const mute = button(soundEnabled ? "Sound: on" : "Sound: off", () => {
      soundEnabled = !soundEnabled;
      try { localStorage.setItem(soundKey, soundEnabled ? "1" : "0"); } catch (_) {}
      mute.textContent = soundEnabled ? "Sound: on" : "Sound: off"; mute.setAttribute("aria-pressed", String(soundEnabled));
      if (!soundEnabled) stopAudio();
    });
    mute.setAttribute("aria-pressed", String(soundEnabled));
    controls.append(play, mute, button("Skip", close));
    overlay.append(scene, controls);
    document.body.append(overlay);
    const impactAt = performance.now() + (reduced ? 0 : 100);
    timer = setTimeout(close, reduced ? 900 : 4000);
    // Automatic playback is opt-in and attempted only in an already ambient audio session.
    // Do not change the system audio session or interfere with music, navigation or Coach.
    if (withSound) void strike(impactAt, false);
    else if (soundEnabled && !reduced) void strike(impactAt, true);
  }
  document.addEventListener("pointerdown", e => { if (overlay && !overlay.contains(e.target)) close(); }, true);
  if (!preview) document.addEventListener("focusin", e => {
    if (overlay && !overlay.contains(e.target)) close();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  window.addEventListener("hashchange", close);
  document.addEventListener("visibilitychange", () => { if (document.hidden) close(); });
  window.addEventListener("pagehide", close);
  if (preview) {
    document.getElementById("replay-forged").addEventListener("click", () => show(true));
  } else {
    show(false);
  }
}());
