// In the iPhone app, every sound the page makes is played by the app itself (owner report 2026-12-28: music still
// cutting out).
//
// Why: the iPhone has one audio session per app. Each time this page played a sound (a timer tone through Web Audio,
// a Coach clip through an <audio> element, the phone voice through speechSynthesis), WebKit set that shared session
// for it: "ambient", "media playback" (which stops Apple Music and Spotify) or, while the wake microphone was on, a
// video-chat mode that lowers all other audio. The app's microphone then set it back. Every switch reconfigured the
// audio hardware, which is the skip or cut you hear in the music. Here, when the app says it owns audio
// (RW_NATIVE.audioOwner), the page's sounds go to the app instead, so WebKit never touches the session.
//
// What this changes on the page, only in that case:
// - RWNativeAudio: tone(), clip(), speak(), stop(), reset() for code that wants the app to play something directly.
// - RWNativeAudio.AudioContext: a small stand-in for the Web Audio calls this app uses (oscillator tones and decoded
//   clips); app.js uses it for its workout audio engine.
// - window.speechSynthesis: speak()/cancel() go to the iPhone's own voice through the app; utterance start/end
//   events still fire.
// - <audio> playback of a Coach clip (a blob: or data: URL) goes to the app; the in-app music file player
//   (marked __rwMusic), elements with visible controls and live streams (Live Coach) are left alone.
(function (root) {
  "use strict";
  const native = root.RW_NATIVE;
  const bridge = root.ReactNativeWebView;
  if (!native || native.platform !== "ios" || native.audioOwner !== true || !bridge || typeof bridge.postMessage !== "function") {
    root.RWNativeAudio = { active: false };
    return;
  }

  let seq = 0;
  const pending = new Map();
  const send = message => { try { bridge.postMessage(JSON.stringify(message)); return true; } catch { return false; } };
  root.addEventListener("rw-native-audio", event => {
    const id = event.detail?.id, done = pending.get(id);
    if (!done) return;
    pending.delete(id);
    done(event.detail?.ok === true);
  });
  function request(message, timeoutMs) {
    const id = "na-" + Date.now().toString(36) + "-" + (++seq);
    return new Promise(resolve => {
      const timer = setTimeout(() => { if (pending.delete(id)) resolve(false); }, timeoutMs);
      pending.set(id, ok => { clearTimeout(timer); resolve(ok); });
      if (!send({ ...message, id })) { clearTimeout(timer); pending.delete(id); resolve(false); }
    });
  }
  function stop() {
    send({ type: "audioStop" });
    for (const [id, done] of pending) { pending.delete(id); done(false); }
  }
  function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }
  // alive: a clip stopped while it was still being read is never sent to the app (it would play after its stop).
  const clip = async (data, { duck = true, alive = () => true } = {}) => {
    try {
      const buffer = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
      if (!alive() || !buffer.byteLength || buffer.byteLength > 2900000) return false;
      return await request({ type: "audioClip", audio: toBase64(buffer), duck }, 70000);
    } catch { return false; }
  };
  const tone = (frequency, seconds = 0.3, volume = 0.3) =>
    request({ type: "audioTone", frequency: Number(frequency) || 660, seconds: Number(seconds) || 0.3, volume: Number(volume) || 0.3 }, 4000);
  const speak = (text, { voice = "", rate = 1, pitch = 1, volume = 1, duck = true } = {}) =>
    request({ type: "audioSpeak", text: String(text || "").slice(0, 1200), voice, rate, pitch, volume, duck }, 100000);
  // After Live Coach (WebKit's microphone uses a video-chat mode), put the app's own audio setup back.
  const reset = () => send({ type: "audioReset" });

  // ---- Web Audio stand-in: tones and decoded clips, played by the app ----
  class NativeParam {
    constructor(value) { this.value = value; }
    setValueAtTime(v) { this.value = v; return this; }
    exponentialRampToValueAtTime() { return this; }
    linearRampToValueAtTime() { return this; }
    cancelScheduledValues() { return this; }
  }
  class NativeNode {
    constructor(ctx) { this.context = ctx; this._out = null; }
    connect(node) { this._out = node; return node; }
    disconnect() { this._out = null; }
    _gain() { let v = 1, n = this._out; while (n && n !== this.context.destination) { if (n.gain) v *= n.gain.value; n = n._out; } return v; }
  }
  class NativeOscillator extends NativeNode {
    constructor(ctx) { super(ctx); this.frequency = new NativeParam(440); this.type = "sine"; this.onended = null; this._from = null; this._stopped = false; }
    start(at) { this._from = typeof at === "number" ? at : this.context.currentTime; }
    stop(at) {
      if (this._stopped) return;
      this._stopped = true;
      if (this._from === null) return;
      const seconds = Math.max(0.03, Math.min(1.5, (typeof at === "number" ? at : this.context.currentTime + 0.3) - this._from));
      void tone(this.frequency.value, seconds, Math.max(0, Math.min(1, this._gain()))).then(() => {
        try { this.onended?.(new Event("ended")); } catch {}
      });
    }
  }
  class NativeGain extends NativeNode {
    constructor(ctx) { super(ctx); this.gain = new NativeParam(1); }
  }
  class NativeBufferSource extends NativeNode {
    constructor(ctx) { super(ctx); this.buffer = null; this.onended = null; this._started = false; this._live = false; }
    start() {
      if (this._started || !this.buffer?._bytes) return;
      this._started = true; this._live = true;
      void clip(this.buffer._bytes, { duck: true, alive: () => this._live }).then(ok => {
        if (!this._live) return;
        this._live = false;
        // A clip the app couldn't play is marked, so Coach never treats an unheard question as asked.
        const ended = new Event("ended");
        if (!ok) ended.rwFailed = true;
        try { this.onended?.(ended); } catch {}
      });
    }
    stop() {
      if (!this._live) return;
      this._live = false;
      stop();
      try { this.onended?.(new Event("ended")); } catch {}
    }
    addEventListener(type, fn) { if (type === "ended") this.onended = fn; }
    removeEventListener() {}
  }
  class NativeAudioContext {
    constructor() { this.state = "running"; this.destination = { _native: true }; this.sampleRate = 44100; this._t0 = performance.now(); this.native = true; this.onstatechange = null; }
    get currentTime() { return (performance.now() - this._t0) / 1000; }
    resume() { if (this.state !== "closed") this.state = "running"; return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    close() { this.state = "closed"; return Promise.resolve(); }
    createOscillator() { return new NativeOscillator(this); }
    createGain() { return new NativeGain(this); }
    createBufferSource() { return new NativeBufferSource(this); }
    // The clip's length comes from an offline decoder, which plays nothing and never touches the audio session.
    async decodeAudioData(data, ok, fail) {
      try {
        const bytes = data.slice(0);
        let duration = 0;
        const Offline = root.OfflineAudioContext || root.webkitOfflineAudioContext;
        if (Offline) {
          const decoded = await new Offline(1, 1, 44100).decodeAudioData(data.slice(0));
          duration = decoded.duration;
        }
        const buffer = { duration: duration || 1, _bytes: bytes, length: 0, numberOfChannels: 1, sampleRate: 44100 };
        ok?.(buffer);
        return buffer;
      } catch (error) { fail?.(error); throw error; }
    }
  }

  // ---- speechSynthesis: the iPhone's voice, through the app ----
  const realSynth = root.speechSynthesis;
  const queue = [];
  let current = null;
  const fire = (u, type) => { try { u.dispatchEvent(new Event(type)); } catch { try { u["on" + type]?.({ type, utterance: u }); } catch {} } };
  function next() {
    if (current || !queue.length) return;
    const u = current = queue.shift();
    fire(u, "start");
    void speak(u.text, { voice: u.voice?.voiceURI || "", rate: u.rate ?? 1, pitch: u.pitch ?? 1, volume: u.volume ?? 1, duck: true }).then(ok => {
      if (current !== u) return;
      current = null;
      fire(u, ok ? "end" : "error");
      next();
    });
  }
  const synth = {
    get speaking() { return !!current; },
    get pending() { return queue.length > 0; },
    get paused() { return false; },
    speak(u) { if (!u || typeof u.text !== "string") return; queue.push(u); next(); },
    cancel() {
      const dropped = queue.splice(0), was = current;
      current = null;
      if (was) { stop(); fire(was, "end"); }
      dropped.forEach(u => fire(u, "end"));
    },
    pause() {}, resume() {},
    getVoices() { try { return realSynth?.getVoices?.() || []; } catch { return []; } },
    addEventListener(...a) { try { realSynth?.addEventListener?.(...a); } catch {} },
    removeEventListener(...a) { try { realSynth?.removeEventListener?.(...a); } catch {} },
    get onvoiceschanged() { return realSynth?.onvoiceschanged ?? null; },
    set onvoiceschanged(fn) { try { if (realSynth) realSynth.onvoiceschanged = fn; } catch {} },
  };
  try { Object.defineProperty(root, "speechSynthesis", { configurable: true, get: () => synth }); } catch {}

  // ---- <audio> Coach clips ----
  const Media = root.HTMLMediaElement;
  if (Media?.prototype?.play) {
    const realPlay = Media.prototype.play, realPause = Media.prototype.pause;
    const ours = el => !el.__rwMusic && !el.srcObject && !el.controls && el.tagName !== "VIDEO" &&
      /^(?:blob:|data:audio\/)/.test(String(el.currentSrc || el.src || ""));
    Media.prototype.play = function () {
      if (!ours(this)) return realPlay.call(this);
      const el = this;
      el.__rwNative = (el.__rwNative || 0) + 1;
      const turn = el.__rwNative;
      try { Object.defineProperty(el, "paused", { configurable: true, get: () => el.__rwNative !== turn || el.__rwNativeDone === turn }); } catch {}
      el.__rwNativeDone = 0;
      el.dispatchEvent(new Event("play"));
      const alive = () => el.__rwNative === turn;
      return fetch(el.currentSrc || el.src).then(r => r.blob()).then(blob => {
        if (!alive()) return;
        el.dispatchEvent(new Event("playing"));
        void clip(blob, { duck: el.__rwNoDuck !== true, alive }).then(ok => {
          if (el.__rwNative !== turn) return;
          el.__rwNativeDone = turn;
          el.dispatchEvent(new Event(ok ? "ended" : "error"));
        });
      });
    };
    Media.prototype.pause = function () {
      if (this.__rwNative && this.__rwNativeDone !== this.__rwNative) {
        this.__rwNative++;
        stop();
        this.dispatchEvent(new Event("pause"));
        return;
      }
      return realPause.call(this);
    };
  }

  root.RWNativeAudio = { active: true, tone, clip, speak, stop, reset, AudioContext: NativeAudioContext };
})(typeof window !== "undefined" ? window : globalThis);
