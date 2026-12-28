"use strict";
// What each paid plan includes in AI use, enforced only once paid plans are open (RW_PURCHASES_OPEN=1).
// While the beta is free (owner decision 2026-12-22) nothing here limits anyone.
//   Essential (free): a taste of the AI Coach — a few messages a week — and no live voice.
//   Pro: full Coach messages (subject to the monthly per-person AI fair-use cap); no live voice.
//   Elite: everything in Pro plus hands-free live voice sessions, up to a monthly fair-use number.
// Live voice runs as a direct call between the phone and OpenAI, so the server counts sessions started, not minutes.
const fs = require("fs");
const path = require("path");

const POLICY = Object.freeze({
  free: Object.freeze({ coachMessagesPerWeek: 5, liveVoiceSessionsPerMonth: 0 }),
  pro: Object.freeze({ coachMessagesPerWeek: Infinity, liveVoiceSessionsPerMonth: 0 }),
  elite: Object.freeze({ coachMessagesPerWeek: Infinity, liveVoiceSessionsPerMonth: 60 }),
});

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

function createPlanLimits({ filePath = "", enforced = false, now = () => new Date() } = {}) {
  let state = { coach: {}, live: {} };
  const durable = !!filePath && path.isAbsolute(filePath);
  if (durable) {
    try { const raw = JSON.parse(fs.readFileSync(filePath, "utf8")); if (raw && typeof raw === "object") state = { coach: raw.coach || {}, live: raw.live || {} }; }
    catch {}
  }
  function save() {
    if (!durable) return;
    // Keep only the current week and month so the file stays small.
    const wk = weekKey(now()), mo = monthKey(now());
    for (const key of Object.keys(state.coach)) if (!key.endsWith(`|${wk}`)) delete state.coach[key];
    for (const key of Object.keys(state.live)) if (!key.endsWith(`|${mo}`)) delete state.live[key];
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const tmp = `${filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(tmp, filePath);
    } catch (e) { console.warn("plan limits not saved", String(e?.message || "").slice(0, 120)); }
  }

  // kind: "coach" (a Coach message, typed, voice-to-text or watch) or "live" (starting a hands-free live voice session).
  function check({ subject, tier = "free", kind, enforcedOverride = false }) {
    const activeEnforced = enforced || enforcedOverride === true;
    if (!activeEnforced) return { ok: true, enforced: false };
    const plan = policyFor(tier);
    if (kind === "live") {
      const cap = plan.liveVoiceSessionsPerMonth;
      const used = state.live[`${subject}|${monthKey(now())}`] || 0;
      if (cap <= 0) return { ok: false, code: "plan_live_voice", tier,
        error: "Hands-free live voice coaching is part of Elite. You can keep talking to Coach by typing or with voice messages." };
      if (used >= cap) return { ok: false, code: "plan_live_voice_used", tier, used, cap,
        error: `You've used this month's ${cap} live voice sessions. They reset on the 1st; Coach chat still works.` };
      return { ok: true, enforced: true, used, cap, remaining: cap - used };
    }
    const cap = plan.coachMessagesPerWeek;
    if (cap === Infinity) return { ok: true, enforced: true };
    const used = state.coach[`${subject}|${weekKey(now())}`] || 0;
    if (used >= cap) {
      const resets = nextMonday(now()).toISOString().slice(0, 10);
      return { ok: false, code: "plan_coach_messages", tier, used, cap, resets,
        error: `You've used this week's ${cap} free Coach messages. They reset Monday (${resets}), or upgrade to Pro for full Coach access (monthly fair-use cap applies). Logging and your plan keep working.` };
    }
    return { ok: true, enforced: true, used, cap, remaining: cap - used };
  }

  // Counted only after the AI actually answered, so a failed request doesn't use up an allowance.
  function record({ subject, kind, enforcedOverride = false }) {
    if ((!enforced && enforcedOverride !== true) || !subject) return;
    if (kind === "live") { const key = `${subject}|${monthKey(now())}`; state.live[key] = (state.live[key] || 0) + 1; }
    else { const key = `${subject}|${weekKey(now())}`; state.coach[key] = (state.coach[key] || 0) + 1; }
    save();
  }

  function usage({ subject, tier = "free" }) {
    const plan = policyFor(tier);
    return {
      enforced, tier,
      coachMessages: { used: state.coach[`${subject}|${weekKey(now())}`] || 0, perWeek: Number.isFinite(plan.coachMessagesPerWeek) ? plan.coachMessagesPerWeek : null },
      liveVoiceSessions: { used: state.live[`${subject}|${monthKey(now())}`] || 0, perMonth: plan.liveVoiceSessionsPerMonth },
    };
  }

  return { check, record, usage, enforced };
}

// Which requests are a Coach message and which start live voice. Everything else (guided cue audio, model checks,
// release smoke) is left to the existing per-person monthly spending cap.
function kindForRequest(p, body = {}) {
  if (p === "/api/live-coach") return "live";
  if (p === "/api/watch-coach") return "coach";
  if (p === "/api/ai" && body && body.task === "coach") return "coach";
  return null;
}

module.exports = { POLICY, createPlanLimits, kindForRequest, weekKey, monthKey, policyFor };
