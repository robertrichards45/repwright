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
  css.textContent = ".br-launch{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;pointer-events:none;color:#f1f1f3;background:radial-gradient(ellipse at 50% 45%,#351019 0%,#111114 38%,#080809 73%);font-family:system-ui,sans-serif;animation:brLaunchOut 2.6s linear both}.br-launch-scene{position:relative;display:grid;justify-items:center;gap:20px;width:min(82vw,480px);text-align:center}.br-launch-shield{width:min(36vw,180px);height:auto;animation:brLaunchStrike 2.1s cubic-bezier(.2,.7,.2,1) both;filter:drop-shadow(0 0 22px #a60d2977)}.br-launch-word{width:min(75vw,420px);height:auto;animation:brLaunchWord 2.2s ease-out both}.br-launch-beam{position:absolute;top:47%;height:2px;left:0;right:0;background:linear-gradient(90deg,transparent,#b11130,#e8e8e8,#b11130,transparent);animation:brLaunchBeam 1.6s ease-out both}.br-launch-controls{position:absolute;bottom:max(20px,env(safe-area-inset-bottom));display:flex;gap:10px;justify-content:center;max-width:95vw;flex-wrap:wrap;pointer-events:auto}.br-launch-controls button{min-height:44px;border:1px solid #ffffff48;background:#1b1b1e;color:#eee;border-radius:12px;padding:8px 15px;font:500 14px system-ui;cursor:pointer}.br-launch-controls button:focus-visible{outline:3px solid #fff}.br-launch-controls button[aria-pressed=true]{border-color:#ed5269}@keyframes brLaunchStrike{0%{opacity:0;transform:scale(1.36) translateY(-12px);filter:blur(5px)}24%{opacity:1;transform:scale(.96);filter:drop-shadow(0 0 30px #de153b)}40%,100%{opacity:1;transform:scale(1);filter:drop-shadow(0 0 17px #a60d2988)}}@keyframes brLaunchWord{0%,20%{opacity:0;transform:translateY(10px)}45%,100%{opacity:1;transform:translateY(0)}}@keyframes brLaunchBeam{0%,17%{opacity:0;transform:scaleX(.1)}27%{opacity:.9;transform:scaleX(1)}75%,100%{opacity:0;transform:scaleX(1)}}@keyframes brLaunchOut{0%,82%{opacity:1}100%{opacity:0}}@media(prefers-reduced-motion:reduce){.br-launch,.br-launch-shield,.br-launch-word,.br-launch-beam{animation:none!important}.br-launch-beam{display:none}}";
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
  async function strike() {
    stopAudio();
    if (document.hidden || !overlay) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    let ctx;
    const token = generation;
    try {
      ctx = new Context(); audio = ctx;
      if (ctx.state !== "running") {
        await Promise.race([ctx.resume(), new Promise((_, reject) => setTimeout(() => reject(Error("audio not permitted")), 180))]);
      }
      if (ctx.state !== "running" || token !== generation || ctx !== audio || document.hidden) {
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
      src.start();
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
    scene.append(shield, beam, word);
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
    timer = setTimeout(close, reduced ? 900 : 2600);
    // Automatic playback is opt-in and attempted only in an already ambient audio session.
    // Do not change the system audio session or interfere with music, navigation or Coach.
    if (withSound || (soundEnabled && !reduced && navigator.audioSession && navigator.audioSession.type === "ambient")) void strike();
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
