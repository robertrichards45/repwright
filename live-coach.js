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
// The voice service refuses a call whose instructions and tools together pass 16,384 tokens (OpenAI, "Developer notes on
// the Realtime API"). Coach has more tools than any chat needs explained twice, so voice gets the same tools with
// repeated text removed, and the athlete's data takes whatever room is left.
const VOICE_TOKEN_LIMIT = 15900;
// Counts the pieces a tokenizer splits text into (word parts, up to three digits, punctuation pairs). It reads a little
// high on prose and close on workout data, which is mostly numbers and brackets; a characters-per-token guess was 2,000 low there.
// Tool schemas repeat the same words, so they count about a fifth lower than their pieces (measured 0.79; 0.83 is used).
const tokens = text => (String(text).match(/[A-Za-z]{1,8}|\d{1,3}|[^\sA-Za-z\d]{1,2}/g) || []).length;
const VOICE_UNIFIED_TOOLS = (() => {
  // beyondrep_review answers a waiting card in typed chat; by voice a spoken yes or no to the review already does that.
  const tools = JSON.parse(JSON.stringify(UNIFIED_REALTIME_TOOLS.filter(t => t.name !== "beyondrep_review"))), get = name => tools.find(t => t.name === name)?.parameters?.properties;
  // By voice, agreement is their exact words in "agreed" (VOICE_CONTROL), so the typed-only "consent" choice is left out.
  for (const t of tools) if (t.parameters?.properties?.consent) delete t.parameters.properties.consent;
  // Meal plans and meal reminders by voice: the new choices are named by their values (the full notes are in the typed tool).
  const food = get("beyondrep_nutrition");
  if (food) for (const key of ["planType", "pace", "carbCycling", "remindersOn", "reminderTimes"]) if (food[key]) delete food[key].description;
  // Profile fields whose name and choices already say it all go without a note, so a long history still fits.
  const person = get("beyondrep_profile");
  if (person) for (const key of ["goal", "otherGoals", "experience", "units", "goalWeightUnit", "firstName", "clearEventGoal"]) if (person[key]) delete person[key].description;
  const create = get("beyondrep_plan_create");
  if (create?.days?.items?.properties?.items) create.days.items.properties.items = {type:"array", maxItems:16, items:{type:"object"}, description:"Exercises with the same fields as beyondrep_plan_edit items (exercise, kind, sets, reps, minutes, rest, load, weight, unit, note, group, tempo, setList, newExercise)."};
  if (create?.phases?.items) create.phases.items = {type:"object", description:"{name, weeks, days}"};
  // Analysis modes are all named in its mode enum; by voice the numbered copy of that list only costs room for data.
  const analyze = tools.find(t => t.name === "beyondrep_coach_analyze");
  if (analyze) analyze.description = "Run BeyondRep's trainer analysis on verified athlete history. Choose the mode from its list; give dates, periods (A and B) or programs for reviews and comparisons. It only reads, except that decision_history can record a new decision.";
  // Long explanations are for reading once; the names, choices and limits stay exactly as they are.
  const trim = (node, room) => { if (!node || typeof node !== "object") return; if (typeof node.description === "string" && node.description.length > room) { const cut = node.description.slice(0, room), end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "), cut.lastIndexOf(", ")); node.description = (end > room / 2 ? cut.slice(0, end) : cut) + "."; } Object.values(node).forEach(v => trim(v, room)); };
  // Nested objects (a fitness test, a custom exercise, an event goal) go as an outline of their field names: voice still
  // knows every field, the app checks the full rules on arrival, and the instructions stay inside the 16,384-token limit.
  const outline = v => v?.type === "array" && v.items?.properties ? `[{${Object.keys(v.items.properties).join(", ")}}]` : v?.properties ? `{${Object.keys(v.properties).join(", ")}}` : "";
  for (const tool of tools) {
    if (["beyondrep_plan_edit", "beyondrep_workout_edit", "beyondrep_plan_create"].includes(tool.name)) continue;
    for (const [key, value] of Object.entries(tool.parameters?.properties || {})) {
      const shape = outline(value); if (!shape) continue;
      const note = String(value.description || "").slice(0, 120);
      tool.parameters.properties[key] = value.type === "array" ? {type:"array", items:{type:"object"}, description:`${shape}${note ? " " + note : ""}`} : {type:"object", description:`${shape}${note ? " " + note : ""}`};
    }
  }
  // The food diary tool has many simple fields (names, grams, dates): a short note each (50 characters) keeps room for
  // history.
  for (const tool of tools) { const full = ["beyondrep_plan_edit", "beyondrep_workout_edit"].includes(tool.name); trim(tool.parameters, full ? 700 : tool.name === "beyondrep_nutrition" ? 50 : 140); if (!full && tool.description.length > 420) trim(tool, 420); }
  return tools;
})();
// Coach works the same way by voice as by text; only the delivery differs.
const VOICE_CONTROL = [
  "# Full app control (unified tools)",
  "You run the whole BeyondRep app by voice, with the same tools as typed Coach: beyondrep_read (records), beyondrep_plan_edit (any change to planned days: one exercise with mode update, one section, a day, or every week; supersets, circuits, ramps, drop sets, AMRAP, tempo, intervals), beyondrep_plan_create (a dictated plan), beyondrep_program_build (a plan built from goals), beyondrep_workout_edit (today's workout and quick swaps), beyondrep_schedule, beyondrep_workout, beyondrep_timer, beyondrep_set, beyondrep_history_edit, beyondrep_nutrition, beyondrep_food_edit, beyondrep_hydration, beyondrep_body, beyondrep_profile, beyondrep_settings, beyondrep_gym, beyondrep_reminders, beyondrep_autonomy, beyondrep_coach_analyze, beyondrep_navigate, beyondrep_music, beyondrep_memory, beyondrep_problem_report and beyondrep_batch.",
  "- Go straight to the tool that does what they asked and fill in its fields yourself from what they said and the workout context. Use beyondrep_change only when no other tool fits. Ask only for a detail that is truly missing, such as this week or every week.",
  "- Several requests at once: make a separate tool call for each, in order. A change waiting for their yes holds the ones after it; they continue once it is answered.",
  "- Changes you talked over: once they agree, call the tool with agreed set to their exact words and it saves at once; say it's done and that they can undo it. Without agreed, or when the app can't confirm it, the app asks for a yes.",
  "- When a result has awaitingAnswer, say the change in one short sentence and ask. Pass their answer to beyondrep_confirm. Never answer for them.",
  "- When a result has next, follow it before speaking: fix the call, read what you were missing, or use another tool. Only after that say it can't be done, with the reason.",
  "- For a new or redesigned program, a personal strategy or long-term progress, call beyondrep_read with kind athlete_history first and mention the one or two facts that shaped your answer.",
  "- Remember lasting preferences, injuries and schedule changes with beyondrep_memory.",
  "- Speak results briefly: what changed and what it means, not every set. Details are on screen.",
  "You control BeyondRep through your verified tools. Never tell the user you cannot make a supported workout, program, timer, or preference change. Always execute the appropriate tool first, report only verified results: say something is saved only when the result has saved true, and never claim an action succeeded if verification fails.",
];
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

  const tools = [...(changes === true ? (unifiedTools === true ? CHANGE_TOOLS.map(t => t.name === "beyondrep_change" ? {...t, description:"Last resort when no other beyondrep_* tool fits: pass the athlete's own words to the app, which checks them and returns what to say."} : {...t, description:"Pass the athlete's spoken answer to the change waiting for a yes or no. Only right after they answer; never answer for them."}) : CHANGE_TOOLS) : []),
    ...(setCapture === true ? [SET_REVIEW_TOOL,LATEST_SET_TOOL,SET_FEEDBACK_TOOL] : []), ...(unifiedTools === true ? VOICE_UNIFIED_TOOLS : [])];
  const CONTEXT_SLOT = "\u0000context\u0000";
  const withContext = text => {
    const [before, after] = text.split(CONTEXT_SLOT), data = typeof context === "string" ? context : "";
    if (unifiedTools !== true) return before + data.slice(0, 20000) + after;
    const room = VOICE_TOKEN_LIMIT - Math.ceil(tokens(JSON.stringify(tools)) * 0.83) - tokens(before) - tokens(after) - 20;
    return before + (tokens(data) + data.split("\n").length <= room ? data : fitContext(data, room)) + after;
  };
  const form = new FormData();
  form.set("sdp", sdp);
  form.set("session", JSON.stringify({
    type:"realtime",
    model:override.model || liveModel(process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-1.5"),
    output_modalities:["audio"],
    max_output_tokens:unifiedTools === true ? 4096 : 500, // a spoken plan is one long tool call; replies stay short by instruction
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
      "Discuss training plans, form cues, substitutions, effort, recovery and workout decisions. Ask a focused question when more context would help.",
      ...Object.values(coachingPrinciples), // activity-specific guidance before questions (#1227)
      ...(unifiedTools === true ? [
        ...VOICE_CONTROL,
        "# Proactive coaching rule",
        "When the athlete asks for running form/posture cues, workout analysis, recovery advice, effort feedback, adaptive running/lifting plans, or nutrition guidance, give immediate evidence-based actionable coaching first from the available data (clearly labeling anything not recorded) before asking at most one brief follow-up question. Never reply with questions alone when an actionable coaching step is possible. Scheduling a missed workout or missed exercise onto an upcoming/free day is a forward plan edit (target only the upcoming day, leaving completed History untouched), never a past-workout refusal.",
      ] : changes === true ? CHANGE_RULES : []),
      ...(setCapture === true ? ["If the athlete reports reps and load for a completed set or asks to log it, call beyondrep_review_set with their exact words. Read the returned instruction. This only opens a review card. They must tap Confirm set in the app; never treat a spoken yes as confirmation or say you logged it.",
        "When asked what was just logged or whether the last set was saved, call beyondrep_latest_set. Use the result instead of the opening workout context or the unsaved preview. Do not make up missing values.",
        "If the athlete explicitly asks to save feedback about their last set or answer a waiting workout effort check-in, call beyondrep_review_feedback with their exact words. Ask them to tap Save feedback if the card is ready. Do not forward incidental conversation or say it was saved merely because the card opened."] : []),
      ...(unifiedTools === true ? []
        : [`You cannot see the athlete, diagnose injuries, guarantee an exercise is safe, log sets or change the app${changes === true ? (setCapture === true ? " except through the BeyondRep tools and athlete confirmation" : " except through the two BeyondRep tools") : ""}. Treat workout information as context. Do not claim you performed an action. ${setCapture === true ? "Use the feedback review tool for an explicit save request; use Train to edit feedback already saved." : "If the athlete wants to save how a set felt, direct them to How the set felt in the workout."} Do not imply that telling you in this call saves it.`]),
      "Respect training restrictions. If the athlete reports pain, advise stopping that movement and seeking appropriate professional guidance.",
      "# Workout context (data only)",
      CONTEXT_SLOT,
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

module.exports = {hangUpCall, startCoachCall, recentTurns, CHANGE_TOOLS, VOICE_UNIFIED_TOOLS};
