// Owner model check: hear and read the current OpenAI models next to their announced replacements before
// the shutdowns (coach voice gpt-4o-mini-tts on Jan 6, 2027; text gpt-4.1-mini on Jan 14, 2027).
// Only the fixed lines and questions below can be sent, so the endpoint can't be used for anything else.
const { REALTIME_SPEECH_MODEL } = require("./realtime-speech");

const VOICE_LINES = Object.freeze([
  "Barbell bench press. Set two of three: 135 pounds for 8 reps.",
  "Rest is over. Squat, set three. Brace, then go.",
  "Last set. Keep the same weight and stop one rep before your form slips.",
  "That's a new best: 185 pounds for 5. Nice work.",
  "Three, two, one. Go.",
  "Stop the movement. Pain isn't something to push through. Do you want a different exercise?",
]);

const TEXT_QUESTIONS = Object.freeze([
  "My last two bench sessions I did 3 sets of 8 at 135 lb at RPE 7. What should I do next time, and why?",
  "I slept badly and my legs are sore from yesterday's squats. Today is a heavy lower-body day. What do you suggest?",
  "I only have 25 minutes today and planned an hour of upper body. How should I shorten it?",
  "Give me two cues for keeping my lower back neutral when deadlifting.",
]);

const TEXT_SYSTEM = "You are BeyondRep's strength coach. Answer in at most 90 words, plainly, with no invented numbers or records. " +
  "If the user mentions pain or injury, put safety first.";

function speechModels(env = process.env) {
  return {current:"gpt-4o-mini-tts", replacement:env.RW_REPLACEMENT_SPEECH_MODEL?.trim() || REALTIME_SPEECH_MODEL};
}
function textModels(provider, env = process.env) {
  // The comparison is outgoing vs replacement: the model named in OPENAI_MODEL, or gpt-4.1-mini (the earlier default).
  const replacement = env.RW_REPLACEMENT_TEXT_MODEL?.trim() || "gpt-6-luna", named = env.OPENAI_MODEL?.trim();
  return {current:named && named !== replacement ? named : "gpt-4.1-mini", replacement};
}

// Returns a validated request or an error string.
function parseRequest(body) {
  if (!body || typeof body !== "object") return {error:"Invalid request."};
  const engine = body.engine === "current" || body.engine === "replacement" ? body.engine : null;
  if (!engine) return {error:"Choose current or replacement."};
  const index = Number.isInteger(body.index) ? body.index : -1;
  if (body.kind === "voice") {
    if (!(index >= 0 && index < VOICE_LINES.length)) return {error:"Unknown line."};
    return {kind:"voice", engine, index, text:VOICE_LINES[index],
      voice:typeof body.voice === "string" ? body.voice.slice(0, 20) : undefined,
      style:typeof body.style === "string" ? body.style.slice(0, 30) : undefined};
  }
  if (body.kind === "text") {
    if (!(index >= 0 && index < TEXT_QUESTIONS.length)) return {error:"Unknown question."};
    return {kind:"text", engine, index, question:TEXT_QUESTIONS[index]};
  }
  return {error:"Choose voice or text."};
}

function catalog(provider, env = process.env) {
  return {voiceLines:VOICE_LINES, textQuestions:TEXT_QUESTIONS, speech:speechModels(env), text:textModels(provider, env),
    shutdowns:{speech:"2027-01-06", text:"2027-01-14"}};
}

module.exports = {VOICE_LINES, TEXT_QUESTIONS, TEXT_SYSTEM, speechModels, textModels, parseRequest, catalog};
