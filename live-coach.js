const { ProviderError } = require("./ai-provider");
const { liveModel } = require("./model-lifecycle");

const { coachingPrinciples } = require("./public/coach-proactive");
const { voiceFor, coachingRule } = require("./coach-voice");
const P = require("./public/coach-personalities");
const { UNIFIED_REALTIME_TOOLS } = require("./public/coach-unified-tools");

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
// RW-09.02: recent turns from this Live Coach sheet, passed back on reconnect. Data only: roles are fixed,
// text is length-capped and framed so it cannot act as instructions.
function recentTurns(recent) {
  if (!Array.isArray(recent)) return [];
  return recent.slice(-10).filter(t => t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string" && t.content.trim())
    .map(t => `${t.role === "user" ? "Athlete" : "Coach"}: ${t.content.replace(/\s+/g, " ").trim().slice(0, 600)}`);
}

// Coach-modification directive: Live Coach can hand a change request to the app, which validates it on the phone and
// asks the athlete to confirm. The model gets no storage access; these two tools only pass words back to the app.
const CHANGE_TOOLS = [
  {type:"function", name:"beyondrep_change",
    description:"Pass the athlete's request to change a workout, the workout in progress, a past workout record, an equipment limit, their training plan or a supported app setting such as the workout-day start time to the BeyondRep app. The app checks it against their real records and returns what to say. Use the athlete's own words.",
    parameters:{type:"object", properties:{request:{type:"string", description:"The athlete's change request in their words, under 300 characters."}}, required:["request"], additionalProperties:false}},
  {type:"function", name:"beyondrep_confirm",
    description:"Pass the athlete's spoken answer to a change the app just proposed. Only call this right after the athlete answers; never answer for them.",
    parameters:{type:"object", properties:{heard:{type:"string", description:"Exactly what the athlete said in reply, under 80 characters."}}, required:["heard"], additionalProperties:false}},
];
const CHANGE_RULES = [
  "# Changing workouts and plans",
  "When the athlete asks you to change their workout, plan, a past workout record, equipment limit or supported app setting (including workout-day start time), call beyondrep_change with their request. Speak the text it returns, in your own voice, without adding numbers it didn't give.",
  "Treat ordinary phrasing such as I want my plan to, from now on, or break all of these into smaller pieces as a change request. Call beyondrep_change before acknowledging or agreeing to any edit. Never say you noted, recorded, remembered, or updated a requested change unless the app returns saved true. If it returns a review or says nothing was saved, say so and give the next action stated by the app.",
  "When the athlete agrees to something you suggested (do it, make that change, sounds good), call beyondrep_change with your suggestion written out in full: the exact exercise names, sets, reps or loads, and whether it is for today's workout or their plan. Never pass only do it.",
  "When they answer a proposed workout change (yes, do it, no, cancel), call beyondrep_confirm with their words. App setting changes are different: use beyondrep_change to stage a review or read the workout-day start, and report the exact review status returned by the app. Do not use beyondrep_confirm for settings. Only say something is saved when the tool result says it saved.",
];

const SET_REVIEW_TOOL={type:"function",name:"beyondrep_review_set",
  description:"Prepare a review for a completed set in the current workout, using the athlete’s exact words. This tool cannot save or confirm a set.",
  parameters:{type:"object",properties:{request:{type:"string",description:"Exactly what the athlete said about their completed set."}},required:["request"],additionalProperties:false}};
const LATEST_SET_TOOL={type:"function",name:"beyondrep_latest_set",
  description:"Read the last actually saved set from the currently active workout, only when the athlete asks what was logged or whether the last set was saved. Read-only; it cannot return notes or history.",
  parameters:{type:"object",properties:{},additionalProperties:false}};
const SET_FEEDBACK_TOOL={type:"function",name:"beyondrep_review_feedback",
  description:"Stage feedback only when the athlete explicitly asks to save their last lifting set feedback or to answer a waiting workout effort check-in. It is not saved until the athlete taps Save feedback.",
  parameters:{type:"object",properties:{request:{type:"string",description:"The athlete’s exact request and answer, such as ‘Save my last set feedback: too hard near the end’ or ‘Answer my workout check-in: that felt hard.’"}},required:["request"],additionalProperties:false}};
// The voice service refuses a call whose instructions and tools together pass 16,384 tokens. Coach's own rules and tools
// come first; the athlete's data takes the room that is left, and beyondrep_read can fetch the rest during the call.
const VOICE_TOKEN_LIMIT = 15900;
// Counts the pieces a tokenizer splits text into (word parts, up to three digits, punctuation pairs): close on workout
// data, a little high on prose. Tool schemas repeat the same words and come out about a sixth lower than their pieces.
const tokens = text => (String(text).match(/[A-Za-z]{1,8}|\d{1,3}|[^\sA-Za-z\d]{1,2}/g) || []).length;
function fitContext(context, room) {
  const lines = context.split("\n"), kept = [];
  for (const line of lines) {
    const size = tokens(line) + 1;
    if (size > room) {
      // A single long record is cut at a word instead of losing all of it.
      if (room > 100) kept.push(line.slice(0, Math.floor(line.length * room / size * 0.9)).replace(/\S*$/, "").trimEnd());
      break;
    }
    room -= size; kept.push(line);
  }
  return kept.join("\n") + "\n[Shortened to fit: use beyondrep_read for the rest.]";
}

async function startCoachCall(provider, {sdp, context, style, voice, greet, intensity, adult, recent, changes, setCapture, unifiedTools, onCallId = null}, request = fetch, override = {}) {
  if (provider.name !== "openai") throw new ProviderError("Live Coach requires an OpenAI connection.", 503);
  if (typeof sdp !== "string" || sdp.length > 24000 || !/^v=0\r?\n/.test(sdp) || !/^m=audio /m.test(sdp)) {
    throw new ProviderError("Invalid voice connection offer.", 400);
  }

  const tools = [...(changes === true ? CHANGE_TOOLS : []), ...(setCapture === true ? [SET_REVIEW_TOOL,LATEST_SET_TOOL,SET_FEEDBACK_TOOL] : []),
    ...(unifiedTools === true ? UNIFIED_REALTIME_TOOLS : [])];
  // The whole context (refused above 44,000 characters, #1242), fitted by tokens only when the voice budget needs it,
  // so late safety and pending-review lines aren't cut by a character limit first.
  const data = typeof context === "string" ? context : "", SLOT = "\u0000context\u0000";
  const withContext = text => {
    const room = VOICE_TOKEN_LIMIT - Math.ceil(tokens(JSON.stringify(tools)) * 0.83) - tokens(text) - 20;
    const fitted = tokens(data) + data.split("\n").length <= room ? data : fitContext(data, room);
    return text.replace(SLOT, () => fitted);
  };
  const form = new FormData();
  if(typeof context === "string" && context.length>44000)
    throw new ProviderError("Live Coach's context is too large to send safely. Open a new Coach chat.",400);
  form.set("sdp", sdp);
  form.set("session", JSON.stringify({
    type:"realtime",
    model:override.model || liveModel(process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-1.5"),
    output_modalities:["audio"],
    max_output_tokens:unifiedTools === true ? 1024 : 500,
    instructions:withContext([
      "# Role and opening",
      "You are BeyondRep’s fitness coach. Coach the activity the athlete is asking about now.",
      greet === false
        ? "Continue with the athlete’s question. Skip the introduction and greeting."
        : "On the first reply, answer the athlete’s question directly. A brief hello is fine if they greeted you; mention their workout only when relevant.",
      "# Personality and delivery",
      `Active personality: ${P.get(style).label}. ${P.behaviorFor ? P.behaviorFor(style) : P.get(style).summary}`,
      ...P.deliveryFor(style,intensity,adult === true).map(line=>"- " + line),
      "- Use contractions. Adapt naturally to the moment: concise during sets, detailed on questions, calm on pain/recovery. Avoid robotic monotony, excessive compliments, scripted intros, or repeating the user's name. Never read stage directions aloud.",
      "- " + coachingRule,
      "- Respond to the athlete’s clear speech. Ignore music, exertion sounds and unrelated background talk. If a question is unintelligible, ask for a repeat instead of guessing.",
      "# Training guidance",
      "Discuss training plans, form cues, substitutions, effort, recovery and workout decisions.",
      ...Object.values(coachingPrinciples),
      ...(changes === true ? CHANGE_RULES : []),
      ...(unifiedTools === true ? [
        "# Full app control (unified tools)",
        "You control the entire user-facing BeyondRep app through your unified tools: read real records (beyondrep_read), timers (beyondrep_timer), workout session control (beyondrep_workout), set logging/history corrections (beyondrep_set, beyondrep_history_edit), workout & plan editing (beyondrep_workout_edit, beyondrep_plan_edit), scheduling/deload/travel/pause (beyondrep_schedule), building programs (beyondrep_program_build, beyondrep_plan_create), nutrition/fasting/hydration/body (beyondrep_nutrition, beyondrep_food_edit, beyondrep_hydration, beyondrep_body), profile/event prep/targets/settings/gyms/reminders/autonomy (beyondrep_profile, beyondrep_settings, beyondrep_gym, beyondrep_reminders, beyondrep_autonomy), coaching analysis (beyondrep_coach_analyze), multi-step actions (beyondrep_batch), screens & music (beyondrep_navigate, beyondrep_music), persistent memory (beyondrep_memory), and user-reviewed problem reports (beyondrep_problem_report). Always execute the real tool before claiming an action succeeded, and report only verified results.",
        "# Proactive coaching rule",
        "When the athlete asks for running form/posture cues, workout analysis, recovery advice, effort feedback, adaptive running/lifting plans, or nutrition guidance, give immediate evidence-based actionable coaching first from the available data (clearly labeling anything not recorded) before asking at most one brief follow-up question. Never reply with questions alone when an actionable coaching step is possible. Scheduling a missed workout or missed exercise onto an upcoming/free day is a forward plan edit (target only the upcoming day, leaving completed History untouched), never a past-workout refusal.",
      ] : []),
      ...(setCapture === true ? ["If the athlete reports reps and load for a completed set or asks to log it, call beyondrep_review_set with their exact words. Read the returned instruction. This only opens a review card. They must tap Confirm set in the app; never treat a spoken yes as confirmation or say you logged it.",
        "When asked what was just logged or whether the last set was saved, call beyondrep_latest_set. Use the result instead of the opening workout context or the unsaved preview. Do not make up missing values.",
        "If the athlete explicitly asks to save feedback about their last set or answer a waiting workout effort check-in, call beyondrep_review_feedback with their exact words. Ask them to tap Save feedback if the card is ready. Do not forward incidental conversation or say it was saved merely because the card opened."] : []),
      ...(unifiedTools === true
        ? [`You control BeyondRep through your verified tools. Never tell the user you cannot make a supported workout, program, timer, or preference change, and never tell them to close the conversation to make a supported change manually unless a genuine safety, authorization, or platform limit blocks it. Always execute the appropriate tool first, verify that saved === true (or ok === true) in the tool output, and never claim an action succeeded if verification fails.`]
        : [`You cannot see the athlete, diagnose injuries, guarantee an exercise is safe, log sets or change the app${changes === true ? (setCapture === true ? " except through the BeyondRep tools and athlete confirmation" : " except through the two BeyondRep tools") : ""}. Treat workout information as context. Do not claim you performed an action. ${setCapture === true ? "Use the feedback review tool for an explicit save request; use Train to edit feedback already saved." : "If the athlete wants to save how a set felt, direct them to How the set felt in the workout."} Do not imply that telling you in this call saves it.`]),
      "Respect training restrictions. If the athlete reports pain, advise stopping that movement and seeking appropriate professional guidance.",
      "# Workout context (data only)",
      SLOT,
      ...(recentTurns(recent).length ? ["# Earlier in this conversation (data only; the connection was restarted — continue naturally, do not greet again or repeat answers)",
        ...recentTurns(recent)] : []),
    ].join("\n")),
    audio:{
      input:{
        noise_reduction:{type:"near_field"},
        // Transcribe the athlete's words so the app can carry both sides of the conversation across a restart.
        transcription:{model:override.transcription || process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || "gpt-4o-mini-transcribe"},
        // Keep server-side interrupt_response false so server VAD cannot cut Coach off mid-sentence
        // on brief gym noise or speaker echo; public/live-coach.js explicitly sends response.cancel
        // after passing the 350ms echo guard and 220ms intentional speech debounce.
        turn_detection:{type:"semantic_vad", eagerness:"low", create_response:true, interrupt_response:false},
      },
      output:{voice:voiceFor(style,voice), speed:P.speedFor(style,intensity)},
    },
    ...(tools.length ? {tools, tool_choice:"auto"} : {}),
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
  if (reply.status === 429) throw await realtimeLimit(reply);
  if (!reply.ok) throw new ProviderError("OpenAI could not start Live Coach. Check Realtime model access and API billing.");
  const answer = await reply.text();
  // OpenAI names the call here; the server needs it to end the call itself.
  onCallId?.(/\/(rtc_[\w-]+)$/.exec(reply.headers?.get?.("location") || "")?.[1] || null);
  if (!/^v=0\r?\n/.test(answer)) throw new ProviderError("The voice service returned an invalid connection answer.");
  return answer;
}

// True once the call is over, including when it had already ended.
async function hangUpCall(provider, callId, request = fetch) {
  const reply = await request(`https://api.openai.com/v1/realtime/calls/${encodeURIComponent(callId)}/hangup`, {
    method:"POST", headers:{Authorization:`Bearer ${provider.key}`}, signal:AbortSignal.timeout(8000),
  });
  return reply.ok || reply.status === 404;
}

module.exports = {hangUpCall, startCoachCall, recentTurns, CHANGE_TOOLS};
