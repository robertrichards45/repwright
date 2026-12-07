const { ProviderError } = require("./ai-provider");
const {callIdFromLocation}=require("./realtime-provider-control");

const { voiceFor, coachingRule } = require("./coach-voice");
const P = require("./public/coach-personalities");

const REALTIME_BILLING = new Map([
  ["credit_balance_exhausted","OpenAI API credits are exhausted. Check OpenAI API billing, or use text coaching."],
  ["organization_usage_limit_exceeded","OpenAI’s approved API usage limit was reached. Check API limits, or use text coaching."],
  ["organization_spend_limit_exceeded","The OpenAI organization spending limit was reached. Check API limits, or use text coaching."],
  ["project_spend_limit_exceeded","The OpenAI project spending limit was reached. Check the project settings, or use text coaching."],
  ["api_key_spend_limit_exceeded","The OpenAI API key’s spending limit was reached. Check the key settings, or use text coaching."],
  ["insufficient_quota","OpenAI reports insufficient API quota. Check API billing and limits, or use text coaching."],
]);
async function realtimeLimit(reply) {
  let metadata;
  try { metadata=(await reply.json())?.error; } catch {}
  const billing=REALTIME_BILLING.get(metadata?.code)||REALTIME_BILLING.get(metadata?.type);
  const throttled=metadata?.type==="rate_limit_error"||["rate_limit_exceeded","slow_down"].includes(metadata?.code);
  const rawWait=reply.headers?.get("retry-after");
  const seconds=typeof rawWait==="string"&&/^\d{1,4}$/.test(rawWait)?Number(rawWait):null;
  const wait=seconds>0&&seconds<=3600?seconds:null;
  const reason=billing?"openai_realtime_quota":throttled?"openai_realtime_rate":"openai_realtime_limit";
  const error=new ProviderError(billing||(throttled
    ? (wait?`OpenAI is limiting Live Coach requests. Wait at least ${wait} seconds before trying again, or use text coaching.`
      :"OpenAI is temporarily limiting Live Coach requests. Try again later, or use text coaching.")
    : "OpenAI blocked Live Coach. Check your API rate limits and billing, or use text coaching."),429);
  error.reason=reason;
  if(reason==="openai_realtime_rate"&&wait)error.retryAfter=wait;
  return error;
}
function realtimeTruncation(value){
  const raw=String(value??"").trim();
  if(!/^\d{4,5}$/.test(raw))return null;
  const afterInstructions=Number(raw);
  if(afterInstructions<2000||afterInstructions>16000)return null;
  return {type:"retention_ratio",retention_ratio:0.8,token_limits:{post_instructions:afterInstructions}};
}
async function startCoachCall(provider, {sdp, context, style, voice, greet, intensity, adult}, request = fetch, {onProviderCall}={}) {
  if (provider.name !== "openai") throw new ProviderError("Live Coach requires an OpenAI connection.", 503);
  if (typeof sdp !== "string" || sdp.length > 24000 || !/^v=0\r?\n/.test(sdp) || !/^m=audio /m.test(sdp)) {
    throw new ProviderError("Invalid voice connection offer.", 400);
  }

  const truncation=realtimeTruncation(process.env.RW_REALTIME_HISTORY_LIMIT);
  const form = new FormData();
  form.set("sdp", sdp);
  form.set("session", JSON.stringify({
    type:"realtime",
    model:process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-1.5",
    output_modalities:["audio"],
    max_output_tokens:500,
    ...(truncation?{truncation}:{}),
    instructions:[
      "# Role and opening",
      "You are Repwright’s AI strength coach talking to one lifter beside the rack. Ask one focused follow-up if useful.",
      greet === false
        ? "Continue with the athlete’s question. Skip the introduction and greeting."
        : "On the first reply, answer the athlete’s question directly. A brief hello is fine if they greeted you; mention their workout only when relevant.",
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
      redirect:"error",
      signal:AbortSignal.timeout(18000),
    });
  } catch {
    throw new ProviderError("Could not reach Live Coach. Try again.");
  }
  if (reply.status === 429) throw await realtimeLimit(reply);
  if (!reply.ok) throw new ProviderError("OpenAI could not start Live Coach. Check Realtime model access and API billing.");
  // The optional hook retains the provider call handle on the server only.
  if(typeof onProviderCall==="function"){
    const id=callIdFromLocation(reply.headers?.get("location"));
    if(!id)throw new ProviderError("The voice service did not return a controllable call.");
    await onProviderCall({id,model:process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-1.5"});
  }
  const answer = await reply.text();
  if (!/^v=0\r?\n/.test(answer)) throw new ProviderError("The voice service returned an invalid connection answer.");
  return answer;
}

module.exports = {startCoachCall,realtimeTruncation};
