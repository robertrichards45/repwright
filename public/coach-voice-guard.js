/* BeyondRep Coach Voice Guard & Tool Call Ledger (adapted from Alice src/liveCore.ts).
 * Pure, platform-neutral helpers for transcript noise filtering, playback echo detection,
 * barge-in verification, RMS noise gating, and fail-closed tool-call idempotency. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWCoachVoiceGuard = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  function usableVoiceTranscript(value) {
    if (typeof value !== "string") return false;
    const text = value.trim().replace(/\[[^\]]*\]|\([^)]*\)/g, "").trim();
    if (!/[\p{L}\p{N}]/u.test(text)) return false;
    return !/^(?:uh+|um+|hmm+|mm+|ah+|music|applause|inaudible|thank(?:s| you) for (?:watching|listening)|subtitles by .+)[.!?,\s]*$/i.test(text);
  }

  function isPlaybackEcho(input, output) {
    if (typeof input !== "string" || typeof output !== "string") return false;
    const words = v => v.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    const heard = words(input);
    return heard.length >= 4 && (` ${words(output).join(" ")} `).includes(` ${heard.join(" ")} `);
  }

  function bargeInIsReal(heardText, coachText, isFinal = false) {
    if (typeof heardText !== "string") return false;
    const words = v => String(v || "").toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
    const heard = words(heardText);
    if (!heard.length) return false;
    if (/^(?:stop|wait|hold on|hang on|coach|hey coach|no|pause|shh|quiet|enough)\b/.test(heard.join(" "))) return true;
    const said = new Set(words(coachText));
    const fresh = heard.filter(w => !said.has(w)).length;
    // A final one-word transcript is usually a VAD/noise fragment unless it
    // is an explicit interruption above. Require a short fresh phrase before
    // treating ordinary background speech as a barge-in.
    if (isFinal) return heard.length >= 2 && fresh >= Math.max(1, Math.ceil(heard.length / 2));
    return fresh >= 2 || (heard.length >= 2 && fresh > heard.length / 2);
  }

  class NoiseGate {
    constructor(minOpen = 0.018, ratio = 3, holdMs = 900, prefix = 3) {
      this.floor = 0.008;
      this.openUntil = 0;
      this.ring = [];
      this.minOpen = minOpen;
      this.ratio = ratio;
      this.holdMs = holdMs;
      this.prefix = prefix;
    }

    process(frame, now = Date.now()) {
      let e = 0;
      for (let i = 0; i < frame.length; i++) e += frame[i] * frame[i];
      const rms = Math.sqrt(e / Math.max(1, frame.length));
      const threshold = Math.max(this.minOpen, this.floor * this.ratio);
      const wasOpen = now < this.openUntil;
      if (rms >= threshold) {
        this.openUntil = now + this.holdMs;
        const out = wasOpen ? [frame] : [...this.ring, frame];
        this.ring = [];
        return out;
      }
      if (wasOpen) return [frame];
      this.floor = this.floor * 0.95 + rms * 0.05;
      if (this.prefix > 0) {
        this.ring.push(frame);
        if (this.ring.length > this.prefix) this.ring.shift();
      }
      return [];
    }
  }

  class ToolCallLedger {
    constructor(max = 1024) {
      this.seen = new Map();
      this.max = max;
    }

    claim(id, name) {
      if (typeof id !== "string" || !id.trim() || id.length > 256 || typeof name !== "string" || !name.trim()) {
        return { kind: "rejected", result: "Invalid tool call identity." };
      }
      const old = this.seen.get(id);
      if (old) {
        if (old.name !== name) return { kind: "rejected", result: "Conflicting tool call identity. No action taken." };
        if (old.result === undefined) return { kind: "rejected", result: "This call is already in progress; it will not be repeated." };
        return { kind: "replay", result: old.result };
      }
      if (this.seen.size >= this.max) {
        return { kind: "rejected", result: "Session tool history is full. Start a new conversation; do not retry a previous action." };
      }
      this.seen.set(id, { name });
      return { kind: "new" };
    }

    finish(id, result) {
      const old = this.seen.get(id);
      if (old && old.result === undefined) old.result = result;
    }
  }

  // Live Coach changes are ordered work, not disposable events. A larger
  // bounded queue prevents rapid conversations from silently losing actions;
  // saturation is reported to the caller instead of being treated as success.
  class ActionQueue {
    constructor(max = 128) {
      this.items = [];
      this.max = Math.max(1, Math.min(512, Number(max) || 128));
      this.enqueued = 0;
      this.completed = 0;
      this.rejected = 0;
      this.invalidated = 0;
    }
    get length() { return this.items.length; }
    push(item) {
      if (this.items.length >= this.max) { this.rejected++; return false; }
      this.items.push(item); this.enqueued++; return true;
    }
    unshift(item) {
      if (this.items.length >= this.max) { this.rejected++; return false; }
      this.items.unshift(item); this.enqueued++; return true;
    }
    shift() { return this.items.shift(); }
    peek() { return this.items[0]; }
  }

  return { usableVoiceTranscript, isPlaybackEcho, bargeInIsReal, NoiseGate, ToolCallLedger, ActionQueue };
});
