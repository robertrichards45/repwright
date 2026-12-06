const { voices, styleVoices } = require('./public/guided-coach');
const { realtimeSpeech, REALTIME_SPEECH_MODEL } = require('./realtime-speech');
const sample = "That's a good set. Take a breath. When you're ready, give me one clean rep.";
const styles = {
  calm:{speed:.9, delivery:[
    "Use a quiet, close conversational volume and a smooth lower register. Let each phrase fall gently.",
    "Give the listener time to process one cue at a time. Leave a short beat after a reassuring instruction.",
  ]},
  motivational:{speed:1.02, delivery:[
    "Sound genuinely pleased when effort is earned. Lift your pitch and brighten the vowels on encouragement, then drop into a clear, grounded next instruction.",
    "Build energy toward the action word, and give the final cue a confident finish. Vary the cadence between short encouragement and a useful longer sentence.",
  ]},
  intense:{speed:1.07, delivery:[
    "Use the resonant chest voice of a powerlifting coach beside the platform. On rally cues, project hard and loud, with a gritty edge, a sharp attack on the verbs, and a punchy rhythm.",
    "Build from a focused, lower-pitched first phrase to a sudden burst of energy on the action word. Give short commands real impact, with quick breaths between them. Keep speech clear and avoid yelling through the whole answer.",
    "Example rally cadence: 'Set your feet. Brace. DRIVE!' During explanations, bring the volume back down and speak directly.",
  ]},
  gymBro:{speed:1.02, delivery:[
    "Sound like an animated training partner you know well. Speak with a relaxed chest voice, an audible grin, and a distinctly brighter bounce when a set goes well.",
    "Use a quick pickup, stretch the occasional emphasized word, and let short cues land with natural pauses. Switch between low-key conversation and genuinely excited encouragement.",
    "Example cadence: 'There it is! Okay, catch your breath. Same setup on the next one.' Use familiar gym language when it fits, with no catchphrase or repeated 'bro'.",
  ]},
};
const styleFor = style => Object.hasOwn(styles,style) ? styles[style] : styles.motivational;
const voiceFor = (style,voice) => voices.includes(voice) ? voice : Object.hasOwn(styleVoices,style) ? styleVoices[style] : styleVoices.motivational;
const coachingRule = "Respond at a measured, attentive volume about pain, injuries, or recovery. Never use hype to push through pain.";

function previewCue(style,voice,model = speechModel()) {
  if (!Object.hasOwn(styles,style) || (voice && voice !== "auto" && !voices.includes(voice))) return null;
  return {version:1, provider:"openai", model, format:model === REALTIME_SPEECH_MODEL ? "wav" : "mp3",
    voice:voiceFor(style,voice), style, language:"en", text:sample, speed:styles[style].speed, instructions:speechInstructions(styles[style].delivery)};
}
const speechInstructions = delivery => ["Perform the supplied words as natural speech addressed to one lifter. Do not read the direction or add words.", ...delivery, coachingRule].join(" ");
async function coachAudio(provider, style, voice, request = fetch, options) {
  if (!previewCue(style,voice,options?.model)) return null;
  return renderSpeech(provider, style, voice, sample, request, options);
}

async function guidedSpeech(provider, style, voice, text, request = fetch, options) {
  if (typeof text !== "string" || !text.trim() || text.length > 500 || (voice && voice !== "auto" && !voices.includes(voice))) return null;
  return renderSpeech(provider, style, voice, text.trim(), request, options);
}

function speechModel() {
  return process.env.RW_STAGING_REALTIME_SPEECH === "1" ? REALTIME_SPEECH_MODEL : "gpt-4o-mini-tts";
}
async function renderSpeech(provider, style, voice, input, request, options = {}) {
  const {speed, delivery} = styleFor(style);
  const instructions = speechInstructions(delivery);
  const selected = voiceFor(style,voice);
  if ((options.model || speechModel()) === REALTIME_SPEECH_MODEL) {
    if (typeof WebSocket !== "function" && !options.connect) throw new Error("Realtime speech requires Node WebSocket support");
    return realtimeSpeech(provider,{input,delivery:instructions,voice:selected,speed,onUsage:options.onUsage},options.connect);
  }
  const response = await request("https://api.openai.com/v1/audio/speech", {
    method:"POST",
    headers:{Authorization:`Bearer ${provider.key}`, "Content-Type":"application/json"},
    body:JSON.stringify({model:"gpt-4o-mini-tts", voice:selected, input, speed, instructions, response_format:"mp3"}),
    signal:AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Voice provider unavailable");
  return Buffer.from(await response.arrayBuffer());
}

module.exports = {coachAudio, guidedSpeech, styleFor, voiceFor, coachingRule, speechModel, previewCue};
