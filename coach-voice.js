const { voices, isRecurringCue } = require('./public/guided-coach');
const { realtimeSpeech, REALTIME_SPEECH_MODEL } = require('./realtime-speech');
const { liveModel } = require('./model-lifecycle');
const sample = "That's a good set. Take a breath. When you're ready, give me one clean rep.";
const P = require('./public/coach-personalities');
const { voiceIdFor, elevenLabsSpeech } = require('./voice-provider');
// Delivery profiles come from the shared personality registry (RW-VOICE.09).
const styles = Object.fromEntries(P.ids.map(id => [id, P.get(id)]));
const styleFor = style => P.get(style);
const voiceFor = (style,voice) => voices.includes(voice) ? voice : P.get(style).autoVoice;
const coachingRule = P.SAFETY_RULE;
const voiceModel = (provider, env = process.env) => provider?.name === "elevenlabs" ? provider.model : speechModel(env);

function previewCue(style,voice,model = speechModel(),intensity,provider = null) {
  const eleven = provider?.name === "elevenlabs";
  if (!Object.hasOwn(styles,style) || (eleven ? !voiceIdFor(provider, style, voice) : (voice && voice !== "auto" && !voices.includes(voice)))) return null;
  return {version:1, provider:eleven ? "elevenlabs" : "openai", model, format:model === REALTIME_SPEECH_MODEL ? "wav" : "mp3",
    voice:voiceFor(style,voice), voiceId:eleven ? voiceIdFor(provider,style,voice) : null, style, profileVersion:styles[style].version, language:"en", text:sample, intensity:P.intensityKey(intensity), speed:P.speedFor(style,intensity), instructions:speechInstructions(P.deliveryFor(style,intensity))};
}
const speechInstructions = delivery => ["Perform the supplied words as natural speech addressed to one lifter. Do not read the direction or add words.", ...delivery, coachingRule].join(" ");
function speechPerformance(style,voice,intensity,adult,context) {
  const moment = P.contextFor(style, intensity, context || {}, adult === true);
  return {
    voice:voiceFor(style,voice),
    speed:moment.speed,
    emotion:moment.emotion,
    emotionTags:moment.tags,
    elevenTags:moment.elevenTags,
    instructions:speechInstructions(moment.delivery),
  };
}
function validGuidedSpeech(text,voice) {
  return typeof text === "string" && !!text.trim() && text.length <= 500 && (!voice || voice === "auto" || voices.includes(voice));
}
function recurringCueSpec({text,style,voice,intensity,adult,provider="openai",voiceId,context}={},model=speechModel()) {
  if(!validGuidedSpeech(text,voice)||!isRecurringCue(text))return null;
  // Use the rendered settings, not strings from the request. For example, "auto" and its
  // resolved voice share an entry without ever mixing distinct delivery, adult policy, or models.
  const performance = speechPerformance(style,voice,intensity,adult,context);
  return {kind:"recurring-cue",version:2,provider,model,format:model===REALTIME_SPEECH_MODEL?"wav":"mp3",
    text:text.trim(),profileVersion:styleFor(style).version,adult:adult===true,voiceId:typeof voiceId === "string" && voiceId ? voiceId : null,
    context:context && typeof context === "object" ? {event:context.event || "generic",safety:context.safety === true} : null,...performance};
}
async function coachAudio(provider, style, voice, request = fetch, options) {
  if (provider?.name === "elevenlabs") {
    if (!P.has(style) || !voiceIdFor(provider, style, voice)) return null;
  } else if (!previewCue(style,voice,options?.model,options?.intensity)) return null;
  return renderSpeech(provider, style, voice, sample, request, options);
}

async function guidedSpeech(provider, style, voice, text, request = fetch, options) {
  if (provider?.name === "elevenlabs") {
    if (!P.has(style) || !voiceIdFor(provider, style, voice) || typeof text !== "string" || !text.trim() || text.length > 500) return null;
  } else if (!validGuidedSpeech(text,voice)) return null;
  return renderSpeech(provider, style, voice, text.trim(), request, options);
}

// MP3 (ID3 tag or frame sync) or WAV (RIFF), with more than a header's worth of bytes.
function isAudio(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return false;
  if (buffer.subarray(0,3).toString("latin1") === "ID3") return true;
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return true;
  return buffer.subarray(0,4).toString("latin1") === "RIFF" && buffer.subarray(8,12).toString("latin1") === "WAVE";
}
// gpt-4o-mini-tts shuts down Jan 6, 2027, so the Realtime voice is the default. RW_LEGACY_TTS=1 keeps the
// old voice until its shutdown day (rollback while comparing); after that the replacement is used regardless.
const LEGACY_TTS = "gpt-4o-mini-tts";
function speechModel(env = process.env) {
  return env.RW_LEGACY_TTS === "1" ? liveModel(LEGACY_TTS) : REALTIME_SPEECH_MODEL;
}
async function renderSpeech(provider, style, voice, input, request, options = {}) {
  const moment = P.contextFor(style, options.intensity, options.context || {}, options.adult === true);
  const canRetry = !options.onChunk && !options.signal?.aborted;
  const retryDelay = Math.max(0, Math.min(1000, Number.isFinite(Number(options.retryDelayMs)) ? Number(options.retryDelayMs) : 250));
  const pause = () => retryDelay > 0 ? new Promise(resolve => setTimeout(resolve, retryDelay)) : Promise.resolve();
  const isTransientHttpStatus = s => s === 502 || s === 503 || s === 504;
  if (provider?.name === "elevenlabs") {
    const id = voiceIdFor(provider, style, voice);
    if (!id) throw new Error("ElevenLabs voice ID is not configured for this personality.");
    let result;
    for (let attempt = 0; attempt <= (canRetry ? 1 : 0); attempt++) {
      try {
        result = await elevenLabsSpeech(provider, {
          text: input, voiceId: id, intensity: moment.intensity, tags: options.emotionTags || moment.elevenTags || moment.tags,
          signal: options.signal, request, onChunk: options.onChunk,
        });
        break;
      } catch (err) {
        const retryable = attempt === 0 && canRetry && err?.code !== "ABORT_ERR" &&
          (isTransientHttpStatus(err?.status) || (!err?.status && err?.name !== "TimeoutError" && !String(err?.message || "").toLowerCase().includes("invalid audio")));
        if (!retryable) throw err;
        await pause();
      }
    }
    if (!result?.audio) throw new Error("ElevenLabs voice provider returned no audio.");
    options.onUsage?.({status:"completed", model:result.model, usage:{characters:result.characters}, latencyMs:result.latencyMs, voiceId:id, emotion: moment.emotion});
    return result.audio;
  }
  const {speed,instructions,voice:selected} = speechPerformance(style,voice,options.intensity,options.adult,options.context);
  if ((options.model || speechModel()) === REALTIME_SPEECH_MODEL) {
    if (typeof WebSocket !== "function" && !options.connect) throw new Error("Realtime speech requires Node WebSocket support");
    const transientErrors = new Set([
      "Realtime speech connection failed",
      "Realtime speech connection closed early",
      "Realtime speech connection could not send",
    ]);
    for (let attempt = 0; attempt <= (canRetry ? 1 : 0); attempt++) {
      try {
        return await realtimeSpeech(provider,{input,delivery:instructions,voice:selected,speed,onUsage:options.onUsage,onChunk:options.onChunk},options.connect);
      } catch (err) {
        const retryable = attempt === 0 && canRetry && transientErrors.has(String(err?.message || ""));
        if (!retryable) throw err;
        await pause();
      }
    }
  }
  let response;
  for (let attempt = 0; attempt <= (canRetry ? 1 : 0); attempt++) {
    try {
      response = await request("https://api.openai.com/v1/audio/speech", {
        method:"POST",
        headers:{Authorization:`Bearer ${provider.key}`, "Content-Type":"application/json"},
        body:JSON.stringify({model:LEGACY_TTS, voice:selected, input, speed, instructions, response_format:"mp3"}),
        signal:AbortSignal.timeout(12000),
      });
    } catch (err) {
      const timedOut = err && (err.name === "TimeoutError" || err.name === "AbortError" || err.code === "ABORT_ERR");
      if (attempt === 0 && canRetry && !timedOut) { await pause(); continue; }
      throw err;
    }
    if (!response.ok && isTransientHttpStatus(response.status) && attempt === 0 && canRetry) {
      await pause();
      continue;
    }
    break;
  }
  if (!response.ok) throw new Error("Voice provider unavailable");
  const audio = Buffer.from(await response.arrayBuffer());
  // RW-VOICE.31: a provider answer that is not audio is a failure, so the phone falls back to its own voice.
  if (!isAudio(audio)) throw new Error("Voice provider returned invalid audio");
  return audio;
}

// The watch's spoken reply, streamed: raw 16-bit mono PCM at 24 kHz is handed to onChunk as the Realtime voice produces
// it. Only the Realtime voice streams; null when the text or voice isn't valid or the legacy voice is selected.
async function streamGuidedSpeech(provider, style, voice, text, options = {}) {
  if (!validGuidedSpeech(text, voice) || (options.model || speechModel()) !== REALTIME_SPEECH_MODEL) return null;
  return renderSpeech(provider, style, voice, text.trim(), fetch, {...options, model:REALTIME_SPEECH_MODEL});
}
module.exports = {isAudio, coachAudio, guidedSpeech, streamGuidedSpeech, styleFor, voiceFor, coachingRule, speechModel, voiceModel, previewCue, recurringCueSpec};
