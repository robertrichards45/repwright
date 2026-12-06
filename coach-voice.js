const styles = {
  calm:{text:"Good set. Take a breath. Settle in before the next one.", tone:"Sound like a patient coach beside the rack. Keep the volume low and give the athlete a moment to catch their breath."},
  motivational:{text:"Nice work. Catch your breath, then let’s do that again.", tone:"Speak like a coach who’s genuinely pleased. Put a little lift on the praise, then ease into the next cue."},
  intense:{text:"Good. Breathe. When you’re ready, give me one clean rep to start.", tone:"Sound like a strength coach speaking close by over gym noise. Use a firm, grounded speaking voice at normal speed. Put the urgency on one key word, then settle back. Let short phrases flow together. Never bark, march through the words, or shout."},
  gymBro:{text:"Nice, bro. Catch your breath. We’ll run it back when you’re ready.", tone:"Sound like a relaxed training partner between sets. Use easy, spontaneous timing and a hint of a smile. Keep it low-key."}
};
const voices = new Set(["marin","cedar","coral"]);

async function coachAudio(provider, style, voice, request = fetch) {
  if (!Object.hasOwn(styles, style) || !voices.has(voice)) return null;
  return renderSpeech(provider, styles[style].text, styles[style].tone, voice, request);
}

async function guidedSpeech(provider, style, voice, text, request = fetch) {
  if (typeof text !== "string" || !text.trim() || text.length > 500 || !voices.has(voice)) return null;
  const {tone} = Object.hasOwn(styles, style) ? styles[style] : styles.motivational;
  return renderSpeech(provider, text.trim(), tone, voice, request);
}

async function renderSpeech(provider, text, tone, voice, request) {
  const reply = await request("https://api.openai.com/v1/audio/speech", {
    method:"POST",
    headers:{Authorization:`Bearer ${provider.key}`, "Content-Type":"application/json"},
    body:JSON.stringify({model:"gpt-4o-mini-tts", voice, input:text, instructions:"Speak to one lifter in a gym. Use natural contractions, connected phrasing, and varied emphasis. Read the supplied words without adding commentary. Skip the announcer cadence and exaggerated pauses. " + tone, response_format:"mp3"}),
    signal:AbortSignal.timeout(12000)
  });
  if (!reply.ok) throw new Error("Voice provider unavailable");
  return Buffer.from(await reply.arrayBuffer());
}

module.exports = {coachAudio, guidedSpeech};
