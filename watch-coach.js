"use strict";
// Talk to Coach on the watch (owner request 2026-12-21): the watch records what the person says, the server turns it
// into text and asks the AI what it means for the workout on the wrist. The watch then does the action itself (log the
// set, skip rest, pause, resume, start) and says what happened. The AI only chooses from these actions, with values it
// must take from the words; the watch checks every value against the set it shows before doing anything.
// Platform-neutral: any watch (or phone) can send {audio|text, state} and act on {heard, reply, action}.

const ACTIONS = ["log_set", "skip_rest", "pause", "resume", "finish", "start", "none"];
const MAX_AUDIO_BASE64 = 700000; // about 500 KB of audio: well over a 15 second clip at watch quality
const TRANSCRIBE_URL = "https://api.openai.com/v1/audio/transcriptions";
// A set is only logged with numbers the person said (see public/spoken-numbers.js).
const {checkSet} = require("./public/spoken-numbers.js");
const {coachingPrinciples,coachingReview} = require("./public/coach-proactive");

// Warning signs are checked without the AI, like the phone's safety hold: stop and get help, never log a set.
const RED_FLAG = /\b(chest (?:pain|hurts?|is tight|feels tight|tightness|pressure)|tight chest|can'?t breathe|short(?:ness)? of breath|struggling to breathe|(?:arm|jaw|face) (?:is |feels |went )?numb|numb(?:ness)? in my (?:arm|jaw|face)|passing out|pass out|faint(?:ing)?|dizzy|black(?:ed|ing)? out|heart (?:is )?(?:racing|pounding)|palpitations?)\b/i;
const SAFETY_REPLY = "Stop training now and rest. If it doesn't ease quickly, or you have chest pain, trouble breathing or numbness, call 911.";

function cleanState(raw) {
  const s = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const text = (v, n = 60) => typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined;
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi ? v : undefined;
  const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi ? v : undefined;
  return {
    workout: text(s.workout), exercise: text(s.exercise), set: int(s.set, 1, 100), sets: int(s.sets, 1, 100),
    reps: int(s.reps, 1, 100), weight: num(s.weight, 0, 2000), unit: s.unit === "kg" || s.unit === "lb" ? s.unit : undefined,
    canLog: s.canLog === true, restLeft: int(s.restLeft, 0, 3600), next: text(s.next), paused: s.paused === true,
    completed: int(s.completed, 0, 1000), total: int(s.total, 0, 1000), active: s.active === true,
    canStart: s.canStart === true, today: text(s.today), coach: text(s.coach, 30), brief: text(s.brief, 700),
  };
}

// The watch sends "today" as the name of the next planned workout, which on a rest day is a later day's
// ("Legs B" for tomorrow). brief says which day it falls on, so when brief is there the name alone is left out.
function forPrompt(state) {
  if (!state.brief || state.active) return state;
  const {today, ...rest} = state;
  return rest;
}

function system(state) {
  const coach = state.coach || "Coach";
  return [
    `You are ${coach}, the person's BeyondRep fitness coach, answering on their Apple Watch, during a workout or at any other time.`,
    "They speak short phrases, often between sets. Decide what they want and reply in one short spoken sentence (at most 140 characters, plain text, no bullet points).",
    "Exception: when they ask what's in a workout (today's, tomorrow's or the one they're doing), name its exercises from brief in order, as one or two spoken sentences of up to 320 characters (\"Legs B: back squat, Romanian deadlift, leg press, leg curl and calf raise.\"). Never answer with only the workout's name when brief lists its exercises.",
    "For coaching questions, give one useful observation or self-check within the spoken limit. Use the phone for missing history.",
    ...Object.values(coachingPrinciples),
    ...Object.values(coachingReview),
    "Keep recommendations within the spoken limit. Hand off plan edits and unavailable data to the phone as specified below.",
    "Choose exactly one action:",
    "- log_set: they finished the current set (\"done\", \"log it\", \"got 8\", \"did 6 at 175\", \"that's the set\", \"easy, all reps\"). Put reps and weight ONLY if they said a number; otherwise leave them out (the planned values are used). Weight is in the current unit.",
    "- skip_rest: they want to start the next set now. pause / resume: pause or continue the workout timer.",
    "- finish: they want to end the workout (the watch asks them to confirm). start: start today's planned workout (only when no workout is active and canStart is true).",
    "- none: a question, a comment, or anything else; answer it briefly and helpfully from the workout state. Questions about today's workout or the week's schedule are answered from brief (the plan as the iPhone last sent it); if it isn't there, say so plainly.",
    "Never claim you logged, changed or saved anything: the watch confirms actions itself. For log_set, reply with a short encouragement or tip, not a confirmation.",
    "If they want something the watch can't do (swap an exercise, edit an earlier set, change the plan, a setting or a food log), or ask about something that isn't in the workout state or brief (past workouts, records, nutrition, what they told Coach before), use none and set \"phone\": true: the iPhone's full Coach takes it. Your reply is then only used if the iPhone can't answer, so say to do it on the iPhone.",
    "Answer everything else yourself with phone false, including questions about today's workout, the week's schedule, the current set, rest and technique: the person is waiting on their wrist.",
    "If they mention pain, injury or feeling unwell, use none and tell them to stop that exercise; for chest pain, trouble breathing, numbness or fainting, tell them to stop and call 911.",
    "Return ONLY JSON: {\"action\":\"log_set|skip_rest|pause|resume|finish|start|none\",\"reps\":number?,\"weight\":number?,\"phone\":boolean?,\"reply\":\"...\"}.",
    "Which day it is: brief's first line says what today is. When it says today is a rest day, today has no workout: say so, then name the next workout and its day only if it helps. Never call the next workout today's.",
    `Workout state (from the watch): ${JSON.stringify(forPrompt(state))}`,
  ].join("\n");
}

// heard: the words the person said. When given, a log_set is checked against them before the watch sees it.
function parseDecision(raw, state, heard) {
  let j = null;
  try { j = JSON.parse(String(raw).match(/\{[\s\S]*\}/)?.[0] || "null"); } catch { j = null; }
  if (!j || typeof j !== "object") return {action: {type: "none"}, reply: "Sorry, I didn't catch that. Try again."};
  let type = ACTIONS.includes(j.action) ? j.action : "none";
  const action = {type};
  if (type === "log_set") {
    if (!state.active || !state.canLog) type = action.type = "none";
    else {
      if (Number.isInteger(j.reps) && j.reps >= 1 && j.reps <= 100) action.reps = j.reps;
      if (Number.isFinite(j.weight) && j.weight >= 0 && j.weight <= 2000) action.weight = Math.round(j.weight * 2) / 2;
      if (typeof heard === "string") {
        const check = checkSet({reps: action.reps, weight: action.weight}, heard, {setUnit: state.unit});
        if (!check.ok) return {action: {type: "none"}, reply: check.say, checked: "numbers"};
        if (check.reps !== undefined) action.reps = check.reps;
        if (check.weight !== undefined) action.weight = check.weight;
      }
    }
  }
  if (type === "start" && (state.active || !state.canStart)) action.type = "none";
  if (["skip_rest", "pause", "resume", "finish"].includes(type) && !state.active) action.type = "none";
  // Up to 360 characters: room for a workout's exercises read out by name (owner report 2026-12-23).
  const reply = typeof j.reply === "string" && j.reply.trim() ? j.reply.trim().replace(/\s+/g, " ").slice(0, 360)
    : action.type === "none" ? "Ask me again on your iPhone." : "";
  // phone: the AI says this needs the iPhone's full Coach (a change the watch can't make, or data it doesn't have).
  // Everything else is answered on the watch straight away instead of waiting on a sleeping iPhone app.
  return action.type === "none" && j.phone === true ? {action, reply, phone: true} : {action, reply};
}

async function transcribe(provider, audioBase64, state, request = fetch, onUsage) {
  const bytes = Buffer.from(audioBase64, "base64");
  if (!bytes.length || bytes.length > 520000) throw Object.assign(new Error("Invalid audio."), {status: 400});
  const form = new FormData();
  const model = process.env.OPENAI_MODEL_TRANSCRIBE?.trim() || "gpt-4o-mini-transcribe";
  form.append("model", model);
  form.append("file", new Blob([bytes], {type: "audio/mp4"}), "watch.m4a");
  // Gym words and the names on screen help short, noisy clips.
  form.append("prompt", ["Gym workout voice command: done, log it, reps, sets, pounds, kilos, skip rest, pause, finish.",
    state.exercise, state.next].filter(Boolean).join(" ").slice(0, 300));
  const started = Date.now();
  let status = "failed";
  try {
    const r = await request(TRANSCRIBE_URL, {method: "POST", headers: {Authorization: `Bearer ${provider.key}`}, body: form,
      signal: AbortSignal.timeout(20000)});
    if (!r.ok) {
      // Only the provider's status and error code are kept (never audio or words), so a failure can be diagnosed.
      const code = await r.json().then(j => String(j?.error?.code || j?.error?.type || "").slice(0, 60)).catch(() => "");
      throw Object.assign(new Error("Transcription failed."), {status: r.status === 429 ? 429 : 502, stage: "transcribe", providerStatus: r.status, providerCode: code});
    }
    const j = await r.json();
    status = "completed";
    return typeof j.text === "string" ? j.text.trim().slice(0, 400) : "";
  } finally {
    onUsage?.({feature: "watch-transcribe", model, provider: "openai", status, latencyMs: Date.now() - started, audioBytes: bytes.length});
  }
}

// body: {audio?: base64 m4a, text?: string, state}. complete(payload) runs the AI with {system, messages, maxTokens, json}.
async function watchCoachTurn(body, {provider, complete, request = fetch, onUsage} = {}) {
  const state = cleanState(body?.state);
  let heard = typeof body?.text === "string" ? body.text.trim().slice(0, 400) : "";
  if (!heard && typeof body?.audio === "string") {
    if (body.audio.length > MAX_AUDIO_BASE64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.audio)) throw Object.assign(new Error("Invalid audio."), {status: 400});
    heard = await transcribe(provider, body.audio, state, request, onUsage);
  }
  if (!heard) return {heard: "", reply: "I didn't hear anything. Tap and try again.", action: {type: "none"}};
  if (RED_FLAG.test(heard)) return {heard, reply: SAFETY_REPLY, action: {type: "none"}, safety: true};
  // 600 tokens: some models spend part of the limit reasoning before the short JSON answer, and at 200 the answer came
  // back incomplete (every watch request failed with 502, owner report 2026-12-22). One retry if it still comes back empty.
  // OpenAI's JSON mode rejects a request whose input messages don't mention JSON (the instructions don't count), which
  // made every watch answer fail with "rejected the request" (Railway log 2026-12-23 04:18). Same fix as /api/ai's json task.
  const ask = () => complete({system: system(state), messages: [{role: "user", content: `They said: "${heard}"\n\nReturn ONLY the JSON object, no other text.`}], maxTokens: 600, json: true});
  let raw;
  try { raw = await ask(); }
  catch (error) {
    if (error?.status === 429 || !/complete answer/i.test(error?.message || "")) throw Object.assign(error || new Error("Answer failed."), {stage: "answer"});
    try { raw = await ask(); } catch (again) { throw Object.assign(again || new Error("Answer failed."), {stage: "answer-retry"}); }
  }
  return {heard, ...parseDecision(raw, state, heard)};
}

module.exports = {watchCoachTurn, parseDecision, cleanState, system, RED_FLAG, SAFETY_REPLY, ACTIONS, MAX_AUDIO_BASE64};
