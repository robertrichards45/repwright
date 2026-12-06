const styles = {
  calm:{text:"Set logged. Take a steady breath and use your planned rest.", tone:"Relaxed, reassuring and clear. Speak at an unhurried pace."},
  motivational:{text:"Set logged. Strong work! Recover, reset, and give the next set your best.", tone:"Warm, upbeat, energetic personal trainer."},
  intense:{text:"Set logged. Stay focused. Own the rest, then bring your best to the next set.", tone:"Direct, brisk and intense, with crisp emphasis. Do not shout."},
  gymBro:{text:"Let’s go, bro! Set logged. Catch your breath. Same plan, clean reps on the next one.", tone:"Playful gym buddy with a casual lower register, expressive energy, and relaxed confidence. Speak clearly without shouting."}
};
const voices = new Set(["marin","cedar","coral"]);

async function coachAudio(provider, style, voice, request = fetch) {
  if (!Object.hasOwn(styles, style) || !voices.has(voice)) return null;
  return renderSpeech(provider, styles[style].text, styles[style].tone, voice, request);
}

async function guidedSpeech(provider, style, voice, text, request = fetch) {
  if (typeof text !== "string" || !text.trim() || text.length > 500 || !voices.has(voice)) return null;
  const {tone} = Object.hasOwn(styles, style) ? styles[style] : styles.motivational;
  return renderSpeech(provider, text.trim(), tone + " Sound conversational. Avoid shouting or dramatic pauses.", voice, request);
}

async function renderSpeech(provider, text, tone, voice, request) {
  const reply = await request("https://api.openai.com/v1/audio/speech", {
    method:"POST",
    headers:{Authorization:`Bearer ${provider.key}`, "Content-Type":"application/json"},
    body:JSON.stringify({model:"gpt-4o-mini-tts", voice, input:text, instructions:tone, response_format:"mp3"}),
    signal:AbortSignal.timeout(12000)
  });
  if (!reply.ok) throw new Error("Voice provider unavailable");
  return Buffer.from(await reply.arrayBuffer());
}

module.exports = {coachAudio, guidedSpeech};
