/* BeyondRep Forged Performance launch. Local-only, independent of Coach and workout state. */
(function () {
  "use strict";
  const key = "br-forged-launch-seen-v1", soundKey = "br-forged-launch-sound-v1";
  const preview = document.body.hasAttribute("data-forged-preview");
  const nav = performance.getEntriesByType("navigation")[0];
  let seen = false, soundEnabled = true;
  try { seen = sessionStorage.getItem(key) === "1"; soundEnabled = localStorage.getItem(soundKey) !== "0"; } catch (_) {}
  // A link to an existing workout or Coach is a request to go there, not
  // a new home-screen launch. Do not show a splash or acquire ambient audio.
  const homeEntry = !location.hash || location.hash === "#" || location.hash === "#today";
  if (!preview && (!homeEntry || seen || document.hidden || (nav && nav.type !== "navigate"))) return;
  if (!preview) { try { sessionStorage.setItem(key, "1"); } catch (_) {} }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const css = document.createElement("style");
  css.textContent = ".br-launch{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;pointer-events:none;color:#f1f1f3;background:radial-gradient(ellipse at 50% 45%,#351019 0%,#111114 38%,#080809 73%);font-family:system-ui,sans-serif;animation:brLaunchOut 4s linear both}.br-launch-scene{position:relative;display:grid;justify-items:center;gap:20px;width:min(82vw,480px);text-align:center}.br-launch-shield{width:min(36vw,180px);height:auto;animation:brLaunchStrike 2.1s cubic-bezier(.2,.7,.2,1) both;filter:drop-shadow(0 0 22px #a60d2977)}.br-launch-word{width:min(75vw,420px);height:auto;animation:brLaunchWord 2.2s ease-out both}.br-launch-beam{position:absolute;top:47%;height:2px;left:0;right:0;background:linear-gradient(90deg,transparent,#b11130,#e8e8e8,#b11130,transparent);animation:brLaunchBeam 1.6s ease-out both}.br-launch-controls{position:absolute;bottom:max(20px,env(safe-area-inset-bottom));display:flex;gap:10px;justify-content:center;max-width:95vw;flex-wrap:wrap;pointer-events:auto}.br-launch-controls button{min-height:44px;border:1px solid #ffffff48;background:#1b1b1e;color:#eee;border-radius:12px;padding:8px 15px;font:500 14px system-ui;cursor:pointer}.br-launch-controls button:focus-visible{outline:3px solid #fff}.br-launch-controls button[aria-pressed=true]{border-color:#ed5269}@keyframes brLaunchStrike{0%{opacity:0;transform:scale(1.36) translateY(-12px);filter:blur(5px)}24%{opacity:1;transform:scale(.96);filter:drop-shadow(0 0 30px #de153b)}40%,100%{opacity:1;transform:scale(1);filter:drop-shadow(0 0 17px #a60d2988)}}@keyframes brLaunchWord{0%,20%{opacity:0;transform:translateY(10px)}45%,100%{opacity:1;transform:translateY(0)}}@keyframes brLaunchBeam{0%,17%{opacity:0;transform:scaleX(.1)}27%{opacity:.9;transform:scaleX(1)}75%,100%{opacity:0;transform:scaleX(1)}}@keyframes brLaunchOut{0%,82%{opacity:1}100%{opacity:0}}@media(prefers-reduced-motion:reduce){.br-launch,.br-launch-shield,.br-launch-word,.br-launch-beam{animation:none!important}.br-launch-beam{display:none}}";
  // Impact effects use the approved artwork, not a redrawn logo.
  css.textContent += ".br-launch{overflow:hidden}.br-launch-shield{position:relative;z-index:1;animation:brHeavyStrike 4s linear both;will-change:transform}.br-launch-word{position:relative;z-index:1}.br-launch-beam{z-index:2;pointer-events:none}.br-launch-cracks{position:absolute;z-index:0;left:50%;top:min(18vw,90px);width:min(145vw,760px);height:auto;transform:translate(-50%,-50%);pointer-events:none;overflow:visible;animation:brCrackReveal 4s linear both}.br-launch-cracks path{fill:none;stroke-linecap:round;stroke-linejoin:round}.br-launch-cracks .br-crack-depth{stroke:#030304;stroke-width:2.2;opacity:.85}.br-launch-cracks .br-crack-edge{stroke:#c2b4b7;stroke-width:.7;opacity:.68}.br-launch-cracks .br-crack-hairline{stroke:#aaa0a3;stroke-width:.5;opacity:.44}.br-launch-controls{z-index:3}@keyframes brHeavyStrike{0%{opacity:1;transform:scale(2.65) translateY(-12px)}2.5%{opacity:1;transform:scale(.91)}3.6%{transform:scale(1.045) rotate(-.65deg)}5.2%{transform:scale(.99) rotate(.3deg)}8.5%,100%{transform:scale(1) rotate(0)}}@keyframes brCrackReveal{0%,2.4%{opacity:0;clip-path:circle(0% at 50% 50%)}2.5%{opacity:.9;clip-path:circle(15% at 50% 50%)}6.5%{opacity:.9;clip-path:circle(75% at 50% 50%)}10.5%,82%{opacity:.76;clip-path:circle(75% at 50% 50%)}100%{opacity:0;clip-path:circle(75% at 50% 50%)}}@media(prefers-reduced-motion:reduce){.br-launch-cracks{display:none}.br-launch-shield{transform:none;will-change:auto}}";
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
  // Deterministic fine fractures, asymmetric branches and irregular branching angles.
  function impactCracks() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "br-launch-cracks");
    svg.setAttribute("viewBox", "0 0 600 600");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    // Deliberately uneven fracture lengths, fork angles and tapering detail.
    const paths = [
      ["M298 300 282 271 281 250 262 230 258 216 231 196 219 172 196 167 183 143 158 137 142 112 119 101 110 78 87 67 68 44 47 39", "M258 216 272 191 266 174 285 148 281 129 M196 167 177 175 159 168 144 183 128 179 M142 112 156 94 152 70 165 46 M110 78 94 85 72 80"],
      ["M300 298 308 263 305 244 322 222 328 197 345 185 349 156 369 138 367 121 388 103 393 75 419 51 417 32 433 6", "M328 197 354 202 371 188 392 195 411 178 M349 156 335 141 338 122 322 109 324 91 M388 103 410 111 430 101 450 108 463 97 M419 51 442 46 458 28"],
      ["M303 300 331 294 349 278 375 281 397 264 424 268 439 250 467 247 479 228 510 232 532 212 558 214 575 200 600 199", "M375 281 383 300 406 309 418 332 446 339 458 354 M424 268 430 238 418 221 425 202 M479 228 474 209 488 192 485 173 M532 212 549 231 572 236 591 250"],
      ["M300 302 320 322 324 344 348 360 358 386 382 394 393 421 420 432 428 451 457 469 461 493 486 511 495 537 518 551 530 581", "M348 360 377 352 395 363 421 352 441 366 M382 394 365 417 371 441 355 460 359 483 M428 451 450 440 471 450 489 437 M461 493 443 511 449 532 434 547"],
      ["M298 303 286 333 268 350 269 377 248 395 241 421 218 439 220 462 195 481 187 506 160 521 154 548 127 570 119 600", "M269 377 290 390 295 416 313 430 310 454 M241 421 222 407 202 414 184 401 164 408 M195 481 218 502 216 528 232 547 M160 521 137 514 118 527 92 522"],
      ["M297 302 265 309 247 326 221 321 201 340 174 343 157 363 130 359 108 380 82 379 67 398 37 408 20 428 0 430", "M247 326 242 350 225 368 229 389 M201 340 186 317 165 309 152 284 135 280 M157 363 171 388 161 409 174 431 M82 379 74 359 48 353 33 333"],
      ["M300 300 280 287 252 289 229 277 204 284 181 268 155 270 137 251 111 250 91 231 64 236 42 214 13 211", "M204 284 193 300 168 301 M137 251 146 229 136 207 144 188 M64 236 55 259 32 270"],
      ["M301 301 313 285 331 282 338 263 354 256 361 236 379 227", "M338 263 349 275 369 271 M361 236 346 225"]
    ];
    for (const [main, branches] of paths) {
      for (const [kind, d] of [["depth",main],["edge",main],["hairline",branches]]) {
        const path = document.createElementNS(ns, "path");
        path.setAttribute("class", "br-crack-" + kind);
        path.setAttribute("d", d);
        if (kind === "edge") path.setAttribute("transform", "translate(.55 -.45)");
        svg.append(path);
      }
    }
    return svg;
  }
  // In auto mode an AudioContext is classified as ambient by the browser.
  // Do not change the session type, take over an active non-ambient session,
  // or attempt to override an interrupted audio session.
  const canPlayAutomatically = (starting = false) => {
    const session = navigator.audioSession;
    return !!session && session.state !== "interrupted" &&
      (session.type === "ambient" || (session.type === "auto" && (!starting || session.state !== "active")));
  };
  function soundStatus(status) {
    try { localStorage.setItem("br-forged-launch-audio-result-v1", status); } catch (_) {}
    const message = document.getElementById("forged-audio-result");
    if (message) message.textContent = ({
      played: "Audio playback started. If you heard nothing, check your device volume and silent mode.",
      blocked: "Your browser did not permit sound. Try the preview again with your device volume on.",
      busy: "Sound was skipped to protect other audio.",
      muted: "Intro sound is disabled in Appearance settings.",
      unavailable: "Audio playback is unavailable on this device."
    })[status] || "";
  }
  async function strike(impactAt, ambientOnly) {
    stopAudio();
    if (document.hidden || !overlay) return;
    if (ambientOnly && !canPlayAutomatically(true)) { soundStatus("busy"); return; }
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) { soundStatus("unavailable"); return; }
    let ctx;
    const token = generation;
    try {
      ctx = new Context(); audio = ctx;
      if (ctx.state !== "running") {
        await Promise.race([ctx.resume(), new Promise((_, reject) => setTimeout(() => reject(Error("audio not permitted")), 180))]);
      }
      // The browser can change audio mode while resuming. Do not let an
      // automatic intro take over a now non-ambient session.
      if (token !== generation || ctx !== audio || document.hidden) { if (ctx === audio) stopAudio(); return; }
      if (ctx.state !== "running" || (ambientOnly && !canPlayAutomatically())) {
        soundStatus(ctx.state !== "running" ? "blocked" : "busy");
        if (ctx === audio) stopAudio(); return;
      }
      // Original local sound: heavy descending impact, broad crunch, dark
      // inharmonic metal ring and short scattering fragments. Mid-bass harmonics
      // remain audible on phone speakers, rather than relying on sub-bass alone.
      const duration = 1.85, rate = ctx.sampleRate, length = Math.floor(duration * rate);
      const buffer = ctx.createBuffer(1, length, rate), samples = buffer.getChannelData(0);
      const modes = [[137,.18,7],[218,.12,6],[347,.10,8],[527,.07,10],[863,.055,14],[1297,.035,18],[2071,.022,25]];
      let seed = 3211, low = 0, mid = 0, peak = 0;
      const lowAlpha = 1-Math.exp(-2*Math.PI*360/rate), midAlpha = 1-Math.exp(-2*Math.PI*2800/rate);
      const debris = [[.035,.19],[.074,.13],[.128,.085],[.21,.045]];
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const noise = seed / 2147483648 - 1;
        low += (noise-low) * lowAlpha;
        mid += (noise-mid) * midAlpha;
        const phase = 2*Math.PI*(52*t+96*(1-Math.exp(-t*19))/19);
        let v = (.56*Math.sin(phase)+.22*Math.sin(2*phase)+.10*Math.sin(3*phase))*Math.exp(-t*8);
        v += (low*.95+(mid-low)*.75+(noise-mid)*.22)*Math.exp(-t*29);
        for (const [hz, amp, decay] of modes) v += amp*Math.sin(2*Math.PI*hz*t)*Math.exp(-t*decay);
        for (const [delay,amp] of debris) {
          const d=t-delay;
          if(d>=0) v += amp*((mid-low)*1.3+Math.sin(2*Math.PI*680*d)*.35)*Math.exp(-d*65);
        }
        // Smooth limiter, short attack, and a quiet tail; never clip.
        const sample=Math.tanh(v*1.8)*Math.min(1,t*900)*Math.min(1,(duration-t)*30);
        samples[i]=sample; peak=Math.max(peak,Math.abs(sample));
      }
      const scale=peak>0 ? .82/peak : 0;
      for(let i=0;i<length;i++) samples[i]*=scale;
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = buffer; gain.gain.value = .85; src.connect(gain); gain.connect(ctx.destination);
      src.onended = () => { if (audio === ctx) stopAudio(); };
      // The visual collision occurs at 2.5% of the four-second sequence.
      // If platform audio permission arrives late, do not replay a delayed impact.
      const remaining = (impactAt - performance.now()) / 1000;
      if (remaining < -.16) { soundStatus("blocked"); stopAudio(); return; }
      src.start(ctx.currentTime + Math.max(0, remaining));
      soundStatus("played");
    } catch (_) {
      if (token === generation && overlay && !document.hidden) soundStatus("blocked");
      if (ctx && audio === ctx) stopAudio();
    }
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
    controls.append(button("Skip", close));
    overlay.append(scene, controls);
    document.body.append(overlay);
    const impactAt = performance.now() + (reduced ? 0 : 100);
    timer = setTimeout(close, reduced ? 900 : 4000);
    // Automatic playback honors Settings and uses ambient/default Web Audio only.
    // Do not change the system audio session or interfere with music, navigation or Coach.
    if (withSound && soundEnabled) void strike(impactAt, false);
    else if (soundEnabled && !reduced) void strike(impactAt, true);
    else if (!soundEnabled) soundStatus("muted");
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
