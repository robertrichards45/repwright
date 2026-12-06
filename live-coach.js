const { ProviderError } = require("./ai-provider");

const voices = new Set(["marin", "cedar", "coral"]);
const styles = {
  calm:"Calm and reassuring with an unhurried pace.",
  motivational:"Warm and encouraging, with energy that fits the conversation.",
  intense:"Bring loud, gritty powerlifting-coach energy when rallying the athlete for a set. Use short commands, punch the action words, and sound fired up. Direct the aggression at the effort. Keep pain and recovery conversations measured, and never pressure the lifter to push through pain.",
  gymBro:"Casual and upbeat like a gym buddy, without forced slang or repeated catchphrases.",
};

async function startCoachCall(provider, {sdp, context, style, voice}, request = fetch) {
  if (provider.name !== "openai") throw new ProviderError("Live Coach requires an OpenAI connection.", 503);
  if (typeof sdp !== "string" || sdp.length > 24000 || !/^v=0\r?\n/.test(sdp) || !/^m=audio /m.test(sdp)) {
    throw new ProviderError("Invalid voice connection offer.", 400);
  }

  const form = new FormData();
  form.set("sdp", sdp);
  form.set("session", JSON.stringify({
    type:"realtime",
    model:process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-1.5",
    output_modalities:["audio"],
    max_output_tokens:500,
    instructions:[
      "You are Repwright's live strength coach. Introduce yourself as an AI coach on your first turn.",
      "Speak to one lifter standing next to you. Use contractions and everyday gym language. Start with the answer or the cue. Keep most replies to one or two thoughts. Skip repeated praise, stock greetings and the announcer cadence.",
      "Discuss training plans, form cues, substitutions, effort, recovery and workout decisions. Ask a focused question when more context would help.",
      "You cannot see the athlete, diagnose injuries, guarantee an exercise is safe, log sets or change the app. Treat workout information as context. Do not claim you performed an action.",
      "Respect training restrictions. If the athlete reports pain, advise stopping that movement and seeking appropriate professional guidance.",
      Object.hasOwn(styles, style) ? styles[style] : styles.motivational,
      "Repwright workout context:",
      typeof context === "string" ? context.slice(0, 20000) : "",
    ].join("\n"),
    audio:{
      input:{
        noise_reduction:{type:"near_field"},
        turn_detection:{type:"semantic_vad", eagerness:"medium", create_response:true, interrupt_response:true},
      },
      output:{voice:voices.has(voice) ? voice : "marin"},
    },
  }));
  let reply;
  try {
    reply = await request("https://api.openai.com/v1/realtime/calls", {
      method:"POST",
      headers:{Authorization:`Bearer ${provider.key}`},
      body:form,
      signal:AbortSignal.timeout(18000),
    });
  } catch {
    throw new ProviderError("Could not reach Live Coach. Try again.");
  }
  if (reply.status === 429) throw new ProviderError("Live Coach is rate-limited or out of quota.", 429);
  if (!reply.ok) throw new ProviderError("OpenAI could not start Live Coach. Check Realtime model access and API billing.");
  const answer = await reply.text();
  if (!/^v=0\r?\n/.test(answer)) throw new ProviderError("The voice service returned an invalid connection answer.");
  return answer;
}

module.exports = {startCoachCall};
