// Provider model retirements (OpenAI deprecation schedule, checked 2026-12-19:
// https://developers.openai.com/api/docs/deprecations/).
//
// Two jobs:
// 1. The defaults in ai-provider.js and coach-voice.js are the replacements, so a server with no model
//    variables never calls a model that is being shut down.
// 2. A model named in a Railway variable (OPENAI_MODEL, OPENAI_MODEL_<ROLE>, OPENAI_REALTIME_MODEL) keeps
//    working until its shutdown day, then is swapped for OpenAI's named replacement. A leftover variable can't
//    take the Coach offline. Removing or updating the variable is still the right fix; /api/health reports it.
//
// Dates are the first UTC day the model is gone. Transcription models are not listed: the replacements
// (gpt-live-transcribe, gpt-transcribe) haven't been checked inside a Realtime session yet. See
// docs/MODEL_SHUTDOWN_SWITCH.md.
const { REALTIME_SPEECH_MODEL } = require("./realtime-speech");

const RETIREMENTS = Object.freeze([
  {date:"2026-12-11", replacement:"gpt-6.2-sol",   models:["gpt-5", "gpt-5-2025-08-07", "o3", "o3-2025-04-16"]},
  {date:"2026-12-11", replacement:"gpt-6.1-terra", models:["gpt-5-mini", "gpt-5-mini-2025-08-07"]},
  {date:"2026-12-11", replacement:"gpt-6-luna",    models:["gpt-5-nano", "gpt-5-nano-2025-08-07"]},
  {date:"2027-01-06", replacement:REALTIME_SPEECH_MODEL, models:["gpt-4o-mini-tts", "gpt-4o-mini-tts-2025-03-20", "gpt-4o-mini-tts-2025-12-15", "tts-1", "tts-1-hd"]},
  {date:"2027-01-14", replacement:"gpt-6-luna",    models:["gpt-4.1-mini", "gpt-4.1-mini-2025-04-14", "gpt-4.1", "gpt-4.1-2025-04-14",
    "gpt-4o-mini", "gpt-4o-mini-2024-07-18", "gpt-4o", "gpt-4o-2024-08-06", "gpt-4o-2024-11-20"]},
  {date:"2027-01-20", replacement:"gpt-realtime-2.1",      models:["gpt-realtime", "gpt-realtime-2025-08-28", "gpt-4o-realtime"]},
  {date:"2027-01-20", replacement:REALTIME_SPEECH_MODEL,   models:["gpt-realtime-mini", "gpt-realtime-mini-2025-12-15", "gpt-4o-mini-realtime"]},
]);
const BY_MODEL = new Map(RETIREMENTS.flatMap(r => r.models.map(m => [m, r])));

// The model to call: the requested one, or its replacement on and after its shutdown day.
function liveModel(model, now = Date.now()) {
  const r = BY_MODEL.get(String(model || "").trim());
  if (!r) return model;
  return now >= Date.parse(r.date + "T00:00:00Z") ? r.replacement : model;
}
// For health and the owner: a configured model that is retiring or already swapped.
function retirement(model, now = Date.now()) {
  const r = BY_MODEL.get(String(model || "").trim());
  if (!r) return null;
  return {model, shutdown:r.date, replacement:r.replacement, swapped:now >= Date.parse(r.date + "T00:00:00Z")};
}

module.exports = { RETIREMENTS, liveModel, retirement };
