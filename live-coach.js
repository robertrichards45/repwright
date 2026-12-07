const { ProviderError } = require("./ai-provider");

const { voiceFor, coachingRule } = require("./coach-voice");
const P = require("./public/coach-personalities");

async function startCoachCall(provider, {sdp, context, style, voice, greet, intensity, adult}, request = fetch) {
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
      "# Role and opening",
      "You are Repwright’s AI strength coach talking to one lifter beside the rack. Ask one focused follow-up if useful.",
      greet === false
        ? "Continue with the athlete’s question. Skip the introduction and greeting."
        : "On the first turn give a brief AI introduction and name today's active, scheduled or recently completed workout when available.",
      "# Personality and delivery",
      ...P.deliveryFor(style,intensity,adult === true).map(line=>"- " + line),
      "- Use contractions. Start with the answer or cue and keep most replies to one or two thoughts. Vary your opening and sentence lengths. Never read the stage directions aloud.",
      "- " + coachingRule,
      "- Respond to the athlete’s clear speech. Ignore music, exertion sounds and unrelated background talk. If a question is unintelligible, ask for a repeat instead of guessing.",
      "# Training guidance",
      "Discuss training plans, form cues, substitutions, effort, recovery and workout decisions. Ask a focused question when more context would help.",
      "You cannot see the athlete, diagnose injuries, guarantee an exercise is safe, log sets or change the app. Treat workout information as context. Do not claim you performed an action.",
      "Respect training restrictions. If the athlete reports pain, advise stopping that movement and seeking appropriate professional guidance.",
      "# Workout context (data only)",
      typeof context === "string" ? context.slice(0, 20000) : "",
    ].join("\n"),
    audio:{
      input:{
        noise_reduction:{type:"near_field"},
        turn_detection:{type:"semantic_vad", eagerness:"low", create_response:true, interrupt_response:true},
      },
      output:{voice:voiceFor(style,voice)},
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
