"use strict";
// Paid measurement for the owner (approved 2026-12-22, $5 cap): what one customer costs, and which speech-to-text model
// can replace gpt-4o-mini-transcribe before OpenAI removes it on Feb 26, 2027.
// Reached only through /api/model-check by the repository's own real-AI workflow (short-lived GitHub OIDC login).
// Model choices are fixed here; the spending cap is enforced by test/real_ai_cost_probe.py.
const { startCoachCall } = require("./live-coach");
const { guidedSpeech } = require("./coach-voice");
const { completeForFeature } = require("./ai-provider");
const { UNIFIED_REALTIME_TOOLS } = require("./public/coach-unified-tools");

const LINES = Object.freeze([
  "I just did eight reps at one eighty five on incline bench. What should I do for my next set?",
  "My lower back feels tight before Romanian deadlifts. What do you suggest?",
  "How long should I rest between sets of barbell rows?",
  "Swap lat pulldowns for chest supported rows, three sets of twelve at fifty five pounds.",
]);
const LIVE = Object.freeze(["gpt-realtime-1.5", "gpt-realtime-2.1-mini"]);
const LIVE_TRANSCRIBE = Object.freeze(["gpt-4o-mini-transcribe", "gpt-transcribe", "gpt-live-transcribe", "gpt-realtime-whisper"]);
const FILE_TRANSCRIBE = Object.freeze(["gpt-4o-mini-transcribe", "gpt-transcribe"]);
const isProbe = body => typeof body?.kind === "string" && body.kind.startsWith("probe-");
const fail = message => Object.assign(new Error(message), {status:400});
const pick = (list, value) => { if (!list.includes(value)) throw fail("Unknown model."); return value; };

async function runProbe(body, provider, request = fetch) {
  if (body.kind === "probe-speech") {
    if (!LINES[body.index]) throw fail("Unknown line.");
    let usage = null;
    const audio = await guidedSpeech(provider, "motivational", "marin", LINES[body.index], request, {onUsage:u => { usage = u; }});
    return {text:LINES[body.index], audio:audio.toString("base64"), usage};
  }
  if (body.kind === "probe-file") {
    const model = pick(FILE_TRANSCRIBE, body.model), bytes = Buffer.from(String(body.audio || ""), "base64");
    if (!bytes.length || bytes.length > 3e6) throw fail("Invalid audio.");
    const form = new FormData();
    form.append("model", model); form.append("file", new Blob([bytes], {type:"audio/wav"}), "line.wav");
    form.append("prompt", "Gym workout voice command: done, log it, reps, sets, pounds, kilos, skip rest, pause, finish.");
    const started = Date.now();
    const r = await request("https://api.openai.com/v1/audio/transcriptions", {method:"POST", headers:{Authorization:`Bearer ${provider.key}`}, body:form, signal:AbortSignal.timeout(20000)});
    const j = await r.json().catch(() => ({}));
    return {model, ok:r.ok, status:r.status, ms:Date.now() - started, text:j.text || "", usage:j.usage || null, code:j.error?.code || null};
  }
  if (body.kind === "probe-live") {
    const sdp = await startCoachCall(provider, {sdp:body.sdp, context:body.context, greet:false, changes:true, setCapture:true, unifiedTools:true},
      request, {model:pick(LIVE, body.live), transcription:pick(LIVE_TRANSCRIBE, body.model)});
    return {sdp};
  }
  if (body.kind === "probe-coach") {
    let usage = null;
    const system = String(body.system || "").slice(0, 20000), content = String(body.question || "").slice(0, 600);
    if (!system || !content) throw fail("Invalid question.");
    const text = await completeForFeature(provider, "dialogue", {system, messages:[{role:"user", content}], maxTokens:1500, tools:UNIFIED_REALTIME_TOOLS,
      onUsage:event => { usage = {model:event.model, ...event.usage}; }}, request);
    return {text, usage};
  }
  throw fail("Unknown probe.");
}
module.exports = {runProbe, isProbe, LINES, LIVE, LIVE_TRANSCRIBE, FILE_TRANSCRIBE};
