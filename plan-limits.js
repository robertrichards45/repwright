"use strict";
// What each paid plan includes in AI use, enforced only once paid plans are open (RW_PURCHASES_OPEN=1), or for the
// review accounts in RW_PURCHASES_PREVIEW_EMAILS. While the beta is free (owner decision 2026-12-22) nothing here
// limits anyone. Allowances: owner decision 2026-12-28.
//   Essential (free): a taste of the AI Coach, a few messages a week; no photo analysis, no live voice.
//   Pro: 400 Coach messages a month and AI photo analysis; no live voice.
//   Elite: everything in Pro plus 150 minutes of hands-free live voice a month (counted by live-voice-meter.js).
const fs = require("fs");
const path = require("path");

const POLICY = Object.freeze({
  free: Object.freeze({ coachMessagesPerWeek: 5, coachMessagesPerMonth: Infinity, photos: false, liveVoiceMinutesPerMonth: 0 }),
  pro: Object.freeze({ coachMessagesPerWeek: Infinity, coachMessagesPerMonth: 400, photos: true, liveVoiceMinutesPerMonth: 0 }),
  elite: Object.freeze({ coachMessagesPerWeek: Infinity, coachMessagesPerMonth: 400, photos: true, liveVoiceMinutesPerMonth: 150 }),
});
const DESIGN_REQUESTS_PER_MONTH = 150;
const MIN_CALL_SECONDS = 60;
const TURN_MS = 3 * 60_000, TURN_CALLS = 6;

// ISO week key (UTC), e.g. 2026-W52: weekly allowances reset on Monday.
function weekKey(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
const monthKey = (now = new Date()) => now.toISOString().slice(0, 7);

function nextMonday(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + ((8 - (d.getUTCDay() || 7)) % 7 || 7));
  return d;
}

function policyFor(tier) { return POLICY[tier] || POLICY.free; }

function createPlanLimits({ filePath = "", enforced = false, designCap = DESIGN_REQUESTS_PER_MONTH, now = () => new Date() } = {}) {
  let state = { coach: {}, coachMonth: {}, voice: {}, calls: {}, design: {} };
  const turns = new Map();
  const durable = !!filePath && path.isAbsolute(filePath);
  if (durable) {
    try { const raw = JSON.parse(fs.readFileSync(filePath, "utf8")); if (raw && typeof raw === "object") for (const k of Object.keys(state)) state[k] = raw[k] || {}; }
    catch {}
  }
  function save() {
    if (!durable) return;
    // Keep only the current week and month so the file stays small.
    const wk = weekKey(now()), mo = monthKey(now());
    for (const key of Object.keys(state.coach)) if (!key.endsWith(`|${wk}`)) delete state.coach[key];
    for (const kind of ["coachMonth", "voice", "design"]) for (const key of Object.keys(state[kind])) if (!key.endsWith(`|${mo}`)) delete state[kind][key];
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const tmp = `${filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(tmp, filePath);
    } catch (e) { console.warn("plan limits not saved", String(e?.message || "").slice(0, 120)); }
  }

  const weekly = subject => `${subject}|${weekKey(now())}`, monthly = subject => `${subject}|${monthKey(now())}`;

  // One question can take several AI requests (reading history, then answering). They carry the same turn ID and count
  // once, within limits, so reusing an ID forever doesn't make messages free.
  function sameTurn(subject, turn) {
    const t = typeof turn === "string" && turn ? turns.get(`${subject}|${turn}`) : null;
    return !!t && now().getTime() - t.at < TURN_MS && t.calls < TURN_CALLS;
  }

  // kind: "coach" (a Coach message, typed, voice-to-text or watch), "photo" (AI reads a picture) or "live" (a live voice
  // call). `enforced` turns the limits on for one request, for a review account while the beta is still free.
  function check({ subject, tier = "free", kind, turn, enforced: only = false }) {
    if (!enforced && !only) return { ok: true, enforced: false };
    const plan = policyFor(tier);
    if (kind === "photo") return plan.photos ? { ok: true, enforced: true }
      : { ok: false, code: "plan_photos", tier, error: "AI photo analysis is part of Pro. You can still enter this yourself." };
    if (kind === "live") {
      const cap = plan.liveVoiceMinutesPerMonth;
      if (cap <= 0) return { ok: false, code: "plan_live_voice", tier,
        error: "Hands-free live voice coaching is part of Elite. You can keep talking to Coach by typing or with voice messages." };
      const used = state.voice[monthly(subject)] || 0, remainingSeconds = cap * 60 - used;
      if (remainingSeconds < MIN_CALL_SECONDS) return { ok: false, code: "plan_live_voice_used", tier, used: Math.ceil(used / 60), cap,
        error: `You've used this month's ${cap} minutes of live voice. They reset on the 1st; Coach chat still works.` };
      return { ok: true, enforced: true, cap, remainingSeconds };
    }
    if (sameTurn(subject, turn)) return { ok: true, enforced: true, sameTurn: true };
    const free = Number.isFinite(plan.coachMessagesPerWeek);
    const cap = free ? plan.coachMessagesPerWeek : plan.coachMessagesPerMonth;
    const used = (free ? state.coach[weekly(subject)] : state.coachMonth[monthly(subject)]) || 0;
    if (used >= cap) {
      const resets = nextMonday(now()).toISOString().slice(0, 10);
      return free ? { ok: false, code: "plan_coach_messages", tier, used, cap, resets,
        error: `You've used this week's ${cap} free Coach messages. They reset Monday (${resets}), or upgrade to Pro for ${POLICY.pro.coachMessagesPerMonth} a month. Logging and your plan keep working.` }
        : { ok: false, code: "plan_coach_messages", tier, used, cap,
        error: `You've used this month's ${cap} Coach messages. They reset on the 1st. Logging and your plan keep working.` };
    }
    return { ok: true, enforced: true, used, cap, remaining: cap - used };
  }

  // Counted only after the AI actually answered, so a failed request doesn't use up an allowance.
  function record({ subject, kind, turn, enforced: only = false }) {
    if (!enforced && !only || !subject || kind !== "coach") return;
    const key = typeof turn === "string" && turn && turn.length <= 80 ? `${subject}|${turn}` : null;
    if (key && sameTurn(subject, turn)) { turns.get(key).calls++; return; }
    if (key) {
      for (const [k, t] of turns) if (now().getTime() - t.at >= TURN_MS) turns.delete(k);
      turns.set(key, { at: now().getTime(), calls: 1 });
    }
    state.coach[weekly(subject)] = (state.coach[weekly(subject)] || 0) + 1;
    state.coachMonth[monthly(subject)] = (state.coachMonth[monthly(subject)] || 0) + 1;
    save();
  }

  // Requests to the stronger plan-design model. Past the monthly number the everyday model designs instead, so nobody is
  // ever refused; it only keeps one account from costing more than its plan brings in.
  const designLeft = subject => (state.design[monthly(subject)] || 0) < designCap;
  function recordDesign(subject) {
    if (!subject) return;
    state.design[monthly(subject)] = (state.design[monthly(subject)] || 0) + 1;
    save();
  }

  // Live voice calls in progress. The whole reservation counts as used until the call is settled.
  function holdVoice(id, { subject, seconds, startedAt, counted }) {
    const key = counted ? monthly(subject) : null;
    state.calls[id] = { subject, seconds, startedAt, key };
    if (key) state.voice[key] = (state.voice[key] || 0) + seconds;
    save();
  }
  function updateVoice(id, fields) {
    if (!state.calls[id]) return null;
    Object.assign(state.calls[id], fields);
    save();
    return { ...state.calls[id] };
  }
  function settleVoice(id, seconds) {
    const call = state.calls[id];
    if (!call) return null;
    delete state.calls[id];
    const used = Math.max(0, Math.min(call.seconds, Math.ceil(seconds)));
    if (call.key && state.voice[call.key]) state.voice[call.key] -= call.seconds - used;
    save();
    return { ...call, used };
  }
  const voiceCall = id => state.calls[id] ? { ...state.calls[id] } : null;
  const openVoiceCalls = subject => Object.keys(state.calls).filter(id => subject === undefined || state.calls[id].subject === subject);

  function usage({ subject, tier = "free", enforced: only = false }) {
    const plan = policyFor(tier), free = Number.isFinite(plan.coachMessagesPerWeek);
    return {
      enforced: enforced || only, tier,
      coachMessages: free ? { used: state.coach[weekly(subject)] || 0, cap: plan.coachMessagesPerWeek, per: "week" }
        : { used: state.coachMonth[monthly(subject)] || 0, cap: plan.coachMessagesPerMonth, per: "month" },
      liveVoiceMinutes: { used: Math.ceil((state.voice[monthly(subject)] || 0) / 60), cap: plan.liveVoiceMinutesPerMonth, per: "month" },
    };
  }

  return { designLeft, recordDesign, check, record, usage, enforced, holdVoice, updateVoice, settleVoice, voiceCall, openVoiceCalls };
}

// Which requests are a Coach message and which start live voice. Everything else (guided cue audio, model checks,
// release smoke) is left to the existing per-person monthly spending cap.
function kindForRequest(p, body = {}) {
  if (p === "/api/live-coach") return "live";
  if (p === "/api/watch-coach") return "coach";
  if (p === "/api/ai" && body && body.task === "coach") return "coach";
  if (p === "/api/ai" && body && body.task === "json" && Array.isArray(body.images) && body.images.length) return "photo";
  return null;
}

module.exports = { POLICY, createPlanLimits, kindForRequest, weekKey, monthKey, policyFor };
