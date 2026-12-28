"use strict";
// Counts live voice in minutes. The audio runs directly between the phone and OpenAI, so the server owns the clock:
// every call starts with a fixed number of seconds set aside, and the server hangs the call up when they run out.
// Unused seconds are given back only once the server itself has ended the call, so a client can't report a short call
// and keep talking.
const { randomUUID } = require("node:crypto");
const MAX_CALL_SECONDS = 12 * 60;   // LIVE_LIMIT_MINUTES in public/live-coach.js
const GRACE_MS = 5000;

// What a minute of live voice is counted as against the spending cap. Audio is billed by the token, so this is an
// estimate on the safe side of published rates; set RW_LIVE_VOICE_USD_PER_MINUTE once real bills are known.
function voiceMicrosPerMinute(env = process.env, model = "") {
  const set = Number(env.RW_LIVE_VOICE_USD_PER_MINUTE);
  const usd = env.RW_LIVE_VOICE_USD_PER_MINUTE && Number.isFinite(set) && set > 0 ? set : /mini/.test(model) ? 0.03 : 0.07;
  return Math.ceil(usd * 1e6);
}
const voiceCost = (seconds, perMinute) => Math.max(1, Math.ceil(seconds / 60 * perMinute));

// limits: the plan-limits store (keeps the calls through a restart). hangUp(callId) resolves true once the call is over.
function createVoiceMeter({ limits, hangUp, onSettled = async () => {}, now = Date.now, setTimer = setTimeout }) {
  const ending = new Map();
  function arm(id, call) {
    const t = setTimer(() => { void expire(id); }, Math.max(0, call.startedAt + call.seconds * 1000 + GRACE_MS - now()));
    t?.unref?.();
  }
  async function settle(id, seconds) {
    const call = limits.settleVoice(id, seconds);
    if (call) await onSettled(call, call.used).catch(() => {});
    return call;
  }
  async function expire(id) {
    const call = limits.voiceCall(id);
    if (!call) return;
    if (call.callId) await hangUp(call.callId).catch(() => false);
    await settle(id, call.seconds);
  }
  function end(id, subject) {
    const call = limits.voiceCall(id);
    if (!call || call.subject !== subject) return Promise.resolve(false);
    if (!ending.has(id)) ending.set(id, (async () => {
      const elapsed = Math.ceil((now() - call.startedAt) / 1000);
      // If OpenAI can't confirm the call is over, everything set aside stays counted and the timer tries again.
      if (!call.callId || !(await hangUp(call.callId).catch(() => false))) return false;
      return !!(await settle(id, elapsed));
    })().finally(() => ending.delete(id)));
    return ending.get(id);
  }
  return {
    // Sets the seconds aside before OpenAI is called, so two starts at once can't both use the last minutes.
    async open({ subject, tier, enforced }) {
      // One call at a time per person: an earlier one that never said goodbye (lost signal, closed app) ends here.
      for (const id of limits.openVoiceCalls(subject)) await end(id, subject);
      const allowed = limits.check({ subject, tier, kind: "live", enforced });
      if (!allowed.ok) return allowed;
      const id = randomUUID(), seconds = Math.min(MAX_CALL_SECONDS, allowed.remainingSeconds ?? MAX_CALL_SECONDS);
      limits.holdVoice(id, { subject, seconds, startedAt: now(), counted: allowed.enforced === true });
      return { ok: true, id, seconds };
    },
    connected(id, callId, budget) {
      const call = limits.updateVoice(id, { callId, budget, startedAt: now() });
      if (call) arm(id, call);
    },
    cancel: id => limits.settleVoice(id, 0),
    end,
    resume() { for (const id of limits.openVoiceCalls()) arm(id, limits.voiceCall(id)); },
  };
}
module.exports = { createVoiceMeter, voiceMicrosPerMinute, voiceCost, MAX_CALL_SECONDS };
