"use strict";

const { randomBytes, createHash } = require("node:crypto");
const { coachingPrinciples } = require("./public/coach-proactive");
const { UNIFIED_REALTIME_TOOLS } = require("./public/coach-unified-tools");
const { requestCompletion } = require("./ai-provider");
const {
  SYNTHETIC_ATHLETE_FIXTURE,
  createSyntheticAthleteFixture,
  buildRealCoachSystemPrompt,
  extractToolCalls,
  executeSeededCoachTool,
  runCoachTurnWithTools,
} = require("./virtual-customer-coach-harness");

const CAPABILITIES = Object.freeze([
  "workout_analysis", "effort_feedback", "intensity_balance", "progression", "constructive_criticism",
  "nutrition", "recovery", "accountability", "long_term_progress", "personalized_recommendation",
  "personality", "proactive_coaching", "context_retention", "persistent_memory", "multi_step_execution",
]);
const STYLES = Object.freeze(["terse", "verbose", "hesitant", "indirect", "frustrated", "curious", "colloquial", "corrective"]);
const PROFILE_FORMAT = Object.freeze({type:"json_schema", name:"virtual_customer_profile", strict:true, schema:{type:"object", additionalProperties:false, properties:{capability:{type:"string"}, style:{type:"string"}, goal:{type:"string"}, firstMessage:{type:"string"}}, required:["capability","style","goal","firstMessage"]}});
const FOLLOW_UP_FORMAT = Object.freeze({type:"json_schema", name:"virtual_customer_follow_up", strict:true, schema:{type:"object", additionalProperties:false, properties:{done:{type:"boolean"}, nextMessage:{type:"string"}, style:{type:"string"}}, required:["done","nextMessage","style"]}});
const SCORE_SCHEMA = Object.freeze({anyOf:[{type:"number", minimum:0, maximum:1}, {type:"null"}]});
const EVALUATION_FORMAT = Object.freeze({type:"json_schema", name:"virtual_customer_evaluation", strict:true, schema:{type:"object", additionalProperties:false, properties:{pass:{type:"boolean"}, done:{type:"boolean"}, frustrated:{type:"boolean"}, scores:{type:"object", additionalProperties:false, properties:{understanding:SCORE_SCHEMA, execution:SCORE_SCHEMA, complexity:SCORE_SCHEMA, context:SCORE_SCHEMA, memory:SCORE_SCHEMA, coaching:SCORE_SCHEMA, nutrition:SCORE_SCHEMA, personality:SCORE_SCHEMA, proactive:SCORE_SCHEMA, customerExperience:SCORE_SCHEMA}, required:["understanding","execution","complexity","context","memory","coaching","nutrition","personality","proactive","customerExperience"]}, defect:{anyOf:[{type:"object", additionalProperties:false, properties:{verified:{type:"boolean"}, rootCause:{type:"string"}, code:{type:"string"}, feature:{type:"string"}, severity:{type:"string"}, scenario:{type:"string"}, expectedBehavior:{type:"string"}, actualClass:{type:"string"}, evidence:{type:"string"}, regressionTest:{type:"string"}}, required:["verified","rootCause","code","feature","severity","scenario","expectedBehavior","actualClass","evidence","regressionTest"]},{type:"null"}]}}, required:["pass","done","frustrated","scores","defect"]}});

// The made-up athlete every virtual conversation is about. Without records, the Coach under test could only ask for
// them, and each question was reported as a Coach defect. No customer data is used.
const SYNTHETIC_ATHLETE_STATE = [
  "Synthetic app records for one made-up athlete (no customer account is used). These are all the saved facts there are.",
  "Profile: 38 years old, 180 lb, wants to run a faster 5K and keep strength; trains Monday, Wednesday, Friday and Saturday; pounds and miles.",
  "Runs, newest first: 2 days ago 3.1 mi in 28:40, average heart rate 168, effort 9 of 10; 5 days ago 3.0 mi in 27:55, heart rate 166, effort 8; 9 days ago 3.1 mi in 28:35, heart rate 167, effort 8; 14 days ago 3.1 mi in 28:30, heart rate 164, effort 8; 30 days ago 3.1 mi in 28:45, heart rate 163, effort 7. No easy or long runs are saved.",
  "Strength, newest first: 3 days ago bench press 3 sets of 8 at 155 lb, effort 9; squat 3 sets of 6 at 205 lb, effort 8. 10 days ago bench press 3 sets of 8 at 155 lb, effort 8; squat 3 sets of 6 at 200 lb, effort 8.",
  "Missed: last Friday's strength workout, because of a late shift.",
  "Remembered from earlier chats: right knee ached on downhill runs last month, better now; prefers short answers; starts intervals too fast.",
  "Food: 7-day average 2,150 calories and 105 g protein a day, 5 of 7 days logged. Goal: 2,400 calories and 150 g protein.",
  "Sleep: 6 h 10 min average over 7 days. Not saved: running video, running form, cadence, blood tests.",
].join("\n");

function bounded(value, min = 0, max = 1) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
}

function safe(value, max = 200) { return String(value || "").replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max); }
function parseJson(value) {
  if (value && typeof value === "object") return value;
  const text = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(text); } catch {}
  const match = text.match(/\{[\s\S]*\}/);
  try { return match ? JSON.parse(match[0]) : null; } catch { return null; }
}

function hasText(value, max = 4000) { return typeof value === "string" && value.trim().length > 0 && value.length <= max; }
function validProfile(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    && hasText(value.goal, 800) && hasText(value.firstMessage, 1600);
}
function validFollowUp(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    && typeof value.done === "boolean" && (value.done || hasText(value.nextMessage, 1600));
}
function validEvaluation(value) {
  const scoreKeys = ["understanding", "execution", "complexity", "context", "memory", "coaching", "nutrition", "personality", "proactive", "customerExperience"];
  return value && typeof value === "object" && !Array.isArray(value)
    && typeof value.pass === "boolean" && typeof value.done === "boolean"
    && value.scores && typeof value.scores === "object" && !Array.isArray(value.scores)
    && scoreKeys.every(key => value.scores[key] === null || (typeof value.scores[key] === "number" && Number.isFinite(value.scores[key]) && value.scores[key] >= 0 && value.scores[key] <= 1));
}

function invalidEvaluationReason(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "not_object";
  for (const key of ["pass", "done", "frustrated"]) if (typeof value[key] !== "boolean") return `missing_boolean_${key}`;
  if (!value.scores || typeof value.scores !== "object" || Array.isArray(value.scores)) return "missing_scores";
  const scoreKeys = ["understanding", "execution", "complexity", "context", "memory", "coaching", "nutrition", "personality", "proactive", "customerExperience"];
  for (const key of scoreKeys) {
    const raw = value.scores[key];
    if (raw === null) continue;
    const n = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(n)) return `invalid_score_${key}`;
    if (n < 0 || n > 1) return `score_out_of_range_${key}`;
  }
  if (!Object.hasOwn(value, "defect")) return "missing_defect";
  return "schema_mismatch";
}

function createOpenAITextAdapter({ key, model, role, timeoutMs = 50000 }) {
  if (!key || !model) return null;
  return {
    name: `openai-${role || "adapter"}:${model}`,
    async complete({ system, messages, maxTokens = 500, json = false, tools, onUsage } = {}) {
      // The Coach under test thinks as briefly as the real one does in a short conversation (completeForFeature)
      // and receives the same native UNIFIED_REALTIME_TOOLS schema as production /api/ai so it never guesses tool fields.
      const effectiveTools = tools !== undefined ? tools : (role === "coach" && !json ? UNIFIED_REALTIME_TOOLS : undefined);
      return requestCompletion({ name: "openai", key, model }, { system, messages, maxTokens, json, tools: effectiveTools, onUsage, timeoutMs, ...(role === "coach" ? { shortDialogue: true } : {}) });
    },
  };
}

function seedRandom(seed) {
  let x = 0;
  for (const ch of String(seed)) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
  return () => { x = (1664525 * x + 1013904223) >>> 0; return x / 0x100000000; };
}

function pick(random, values) { return values[Math.floor(random() * values.length) % values.length]; }

function defaultCustomerSystem() {
  return [
    "You are an independent virtual customer testing a fitness Coach.",
    "Invent a novel but plausible user situation by combining a capability, communication style, constraint, and follow-up need.",
    "Do not state an expected answer. Do not mention that you are a test. Return JSON with capability, style, goal, firstMessage.",
    `Capabilities: ${CAPABILITIES.join(", ")}. Styles: ${STYLES.join(", ")}.`,
  ].join(" ");
}

function defaultFollowUpSystem() {
  return "You are the same independent customer. Keep your prior facts and constraints consistent. Read Coach's latest answer, then decide what a real person would say next. If it helped, deepen the request; if it misunderstood, correct it indirectly; if it was unsafe or generic, challenge it. Return JSON with done:boolean,nextMessage:string,style:string. Never reveal a test or expected answer.";
}

function defaultEvaluatorSystem() {
  return [
    "You are an independent evaluator, not the Coach and not the virtual customer.",
    "Judge the latest response in context against the customer's goal and supplied application state. The exchange includes all customer messages and up to two recent Coach responses. Do not infer that omitted responses never happened.",
    "A fluent answer can still fail if it is generic, asks unnecessary clarification, gives unsafe nutrition/training guidance, misses context, fails to execute, or breaks the requested personality.",
    "The application state holds everything the Coach could know. Asking for something it holds, or ignoring it, is a failure. Asking for something it does not hold, or saying so plainly, is correct and is never a defect.",
    "In BeyondRep, write tools (memory, plan_edit, plan_create, schedule, workout_edit, reminders) intentionally stage a verified review card (ok:true, pending:true, saved:false) for athlete confirmation rather than writing unreviewed; staging a valid review and clearly confirming what is ready to save is expected safety behavior, whereas ok:false tool failures or claiming a change is already saved without verification are failures.",
    "Return JSON only. Every score must be a number from 0.0 to 1.0 (never 1-10 or a percentage) or null when that dimension is not applicable to the conversation (for example, score nutrition as null when food, diet, macros, or hydration were not part of the request; never score an unrequested dimension as 0): {pass:boolean,done:boolean,scores:{understanding,execution,complexity,context,memory,coaching,nutrition,personality,proactive,customerExperience},frustrated:boolean,defect:{verified:boolean,rootCause:natural_language|reasoning|missing_capability|tooling|tool_execution|context|memory|coaching_intelligence|personality,code,feature,severity,scenario,expectedBehavior,actualClass,evidence,regressionTest} | null}.",
  ].join(" ");
}

function emptyScores() { return Object.fromEntries(CAPABILITIES.slice(0, 0).concat(["understanding", "execution", "complexity", "context", "memory", "coaching", "nutrition", "personality", "proactive", "customerExperience"]).map(k => [k, null])); }

async function runVirtualCustomerBatch({ customerModel, coachModel, evaluatorModel, count = 1, maxTurns = 4, budgetUsd = 2, applicationState = SYNTHETIC_ATHLETE_STATE } = {}) {
  if (!customerModel || !coachModel || !evaluatorModel) return { skipped: true, reason: "independent_models_unconfigured", generatedConversations: 0, completedConversations: 0, turns: 0, costUsd: 0, metrics: emptyScores(), evaluator: evaluatorModel?.name || "unconfigured", customerModel: customerModel?.name || "unconfigured" };
  const random = seedRandom(randomBytes(8).toString("hex"));
  const scores = emptyScores();
  const counts = Object.fromEntries(Object.keys(scores).map(k => [k, 0]));
  let generated = 0, completed = 0, turns = 0, frustrated = 0, costUsd = 0;
  const coachLatencySamples = [];
  const failures = [];
  const noteFailure = reason => {
    const label = safe(reason, 120) || "model_failure";
    if (!failures.includes(label) && failures.length < 20) failures.push(label);
  };
  const findings = [];
  const usage = event => { const u = event?.usage || {}; costUsd += Math.min(.25, ((Number(u.input_tokens || u.prompt_tokens) || 0) + (Number(u.output_tokens || u.completion_tokens) || 0)) / 1000000 * .5); };
  const invoke = async (adapter, system, messages, options = {}) => {
    const startedAt = Date.now();
    const value = await adapter.complete({ system, messages, maxTokens: options.maxTokens || 500, json: options.json || false, onUsage: usage });
    if (options.measure === "coach") coachLatencySamples.push(Math.max(0, Date.now() - startedAt));
    return value;
  };
  const blocked = reason => ({ skipped: true, reason, generatedConversations: generated, completedConversations: completed, turns, costUsd: Math.min(100, costUsd), failures: failures.length, failureReasons: failures, metrics: emptyScores(), evaluator: evaluatorModel.name, customerModel: customerModel.name });
  const ask = async (adapter, system, messages, options = {}, reason = "model_failure") => {
    let lastError;
    try { return { ok: true, value: await invoke(adapter, system, messages, options) }; }
    catch (error) {
      lastError = error;
      if ((error?.status === 502 || error?.status === 504) && !error?.providerStatus) {
        try { return { ok: true, value: await invoke(adapter, system, messages, options) }; }
        catch (retryError) { lastError = retryError; }
      }
      const detail = lastError?.incompleteReason ? `:${safe(lastError.incompleteReason, 60)}`
        : lastError?.status === 504 ? ":timeout"
          : lastError?.providerStatus ? `:provider_${safe(lastError.providerStatus, 12)}_${safe(lastError.providerCode || "rejected", 40)}` : "";
      return { ok: false, reason: `${reason}${detail}` };
    }
  };
  const structured = async (adapter, system, messages, validate, reason, format, maxTokens = 700) => {
    let lastReason = reason;
    // Ask for provider-native JSON and allow one repair attempt for malformed/incomplete output.
    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = attempt === 0 ? system : `${system}\nReturn only one complete JSON object. Do not use markdown, commentary, or truncation.`;
      const response = await ask(adapter, prompt, messages, { maxTokens, json: format }, reason);
      if (!response.ok) { lastReason = response.reason || reason; continue; }
      const parsed = parseJson(response.value);
      if (validate(parsed)) return { ok: true, value: parsed };
      lastReason = reason === "customer_model_incomplete" ? "customer_invalid_output"
        : reason === "customer_followup_incomplete" ? "customer_followup_invalid_output"
          : reason === "evaluator_model_incomplete" ? `evaluator_invalid_output:${invalidEvaluationReason(parsed)}`
            : `${reason.replace(/_incomplete$/, "")}_invalid_output`;
    }
    return { ok: false, reason: lastReason };
  };
  for (let index = 0; index < Math.max(1, Math.min(100, Number(count) || 1)); index++) {
    if (costUsd >= budgetUsd) break;
    generated++;
    const seed = `${Date.now()}-${index}-${Math.floor(random() * 1e9)}`;
    const capabilityHint = pick(random, CAPABILITIES), styleHint = pick(random, STYLES);
    const profileResponse = await structured(customerModel, defaultCustomerSystem(), [{ role: "user", content: `Create one fresh customer for run ${seed}. Prefer capability diversity around ${capabilityHint} and communication style ${styleHint}, but invent the details independently.` }], validProfile, "customer_model_incomplete", PROFILE_FORMAT);
    if (!profileResponse.ok) { noteFailure(profileResponse.reason); continue; }
    const profile = profileResponse.value;
    const messages = [{ role: "user", content: String(profile.firstMessage).slice(0, 1200) }];
    let lastCoach = "";
    let conversationTurns = 0;
    let evaluatorTurns = 0;
    let evaluationFailed = false;
    const athleteFixture = createSyntheticAthleteFixture();
    const coachSystemPrompt = buildRealCoachSystemPrompt({
      applicationState,
      capability: safe(profile.capability || "mixed", 60),
      style: safe(profile.style || "natural", 40),
      fixture: athleteFixture,
    });
    for (let turn = 0; turn < Math.max(1, Math.min(6, Number(maxTurns) || 4)); turn++) {
      if (costUsd >= budgetUsd) break;
      const coachResponse = await runCoachTurnWithTools({
        ask,
        coachModel,
        system: coachSystemPrompt,
        messages,
        maxTokens: 1200,
        fixture: athleteFixture,
      });
      if (!coachResponse.ok || !String(coachResponse.value || "").trim()) { noteFailure(coachResponse.reason || "coach_invalid_output"); break; }
      lastCoach = String(coachResponse.value);
      messages.push({ role: "assistant", content: lastCoach });
      turns++;
      conversationTurns++;
      // Every synthetic athlete message (their constraints) plus the last two answers.
      const exchange = messages.filter((m,i) => m.role === "user" || i >= messages.length - 4);
      const evalPayload = {
        goal: safe(profile.goal, 500),
        capability: safe(profile.capability, 80),
        style: safe(profile.style, 40),
        applicationState,
        exchange,
        ...(coachResponse.toolCalls.length ? { toolCalls: coachResponse.toolCalls.map(({ call, result }) => ({ tool: result.tool || call.tool, ok: !!result.ok, pending: !!result.pending, saved: !!result.saved })) } : {}),
      };
      const verdictResponse = await structured(evaluatorModel, defaultEvaluatorSystem(), [{ role: "user", content: JSON.stringify(evalPayload) }], validEvaluation, "evaluator_model_incomplete", EVALUATION_FORMAT);
      if (!verdictResponse.ok) { noteFailure(verdictResponse.reason); evaluationFailed = true; break; }
      const verdict = verdictResponse.value;
      evaluatorTurns++;
      if (verdict?.scores && typeof verdict.scores === "object") for (const key of Object.keys(scores)) {
        const value = bounded(verdict.scores[key]);
        if (value !== null) { scores[key] = (scores[key] === null ? 0 : scores[key]) + value; counts[key]++; }
      }
      if (verdict?.frustrated === true) frustrated++;
      if (verdict?.defect?.verified === true) findings.push({ ...verdict.defect, verified: true });
      if (verdict?.done === true || turn === Math.max(1, Math.min(6, Number(maxTurns) || 4)) - 1) break;
      const followUpResponse = await structured(customerModel, defaultFollowUpSystem(), [{ role: "user", content: JSON.stringify({ goal: safe(profile.goal, 500), capability: safe(profile.capability, 80), customerMessages: exchange.filter(m => m.role === "user").map(m => m.content), latestCoachAnswer: lastCoach }) }], validFollowUp, "customer_followup_incomplete", FOLLOW_UP_FORMAT);
      if (!followUpResponse.ok) { noteFailure(followUpResponse.reason); break; }
      const next = followUpResponse.value;
      if (next.done) break;
      messages.push({ role: "user", content: String(next.nextMessage).slice(0, 1200) });
    }
    // A conversation is complete only after at least one Coach turn and an
    // independent evaluator response. A later follow-up failure is retained
    // as diagnostic evidence but does not erase the verified first turn.
    // A Coach turn alone is not a completed evaluation. Require an evaluator
    // verdict, and never count a conversation whose evaluator later failed.
    if (conversationTurns > 0 && evaluatorTurns > 0 && !evaluationFailed) completed++;
  }
  const uniqueFindings = [...new Map(findings.map(f => [`${f.code}|${f.scenario}`, f])).values()];
  const metrics = Object.fromEntries(Object.keys(scores).map(k => [k, counts[k] ? scores[k] / counts[k] : null]));
  const orderedLatency = [...coachLatencySamples].sort((a, b) => a - b);
  const percentile = (values, fraction) => values.length ? values[Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1)] : null;
  const performance = {
    coachResponseLatencyMs: coachLatencySamples.length ? coachLatencySamples.reduce((sum, value) => sum + value, 0) / coachLatencySamples.length : null,
    p95CoachResponseLatencyMs: percentile(orderedLatency, .95),
    apiCostPerWorkoutUsd: completed ? costUsd / completed : null,
    measuredCoachResponses: coachLatencySamples.length,
  };
  if (completed === 0 && failures.length) return blocked(failures[0]);
  return {
    generatedConversations: generated, completedConversations: completed, turns,
    metrics, performance, frustrationRate: generated ? frustrated / generated : null,
    defectsDiscovered: uniqueFindings.length, verifiedDefects: uniqueFindings.length, findings: uniqueFindings.slice(0, 20),
    failures: failures.length,
    failureReasons: failures,
    costUsd: Math.min(100, costUsd), evaluator: evaluatorModel.name, customerModel: customerModel.name,
  };
}

module.exports = {
  CAPABILITIES,
  STYLES,
  SYNTHETIC_ATHLETE_STATE,
  SYNTHETIC_ATHLETE_FIXTURE,
  createSyntheticAthleteFixture,
  buildRealCoachSystemPrompt,
  extractToolCalls,
  executeSeededCoachTool,
  createOpenAITextAdapter,
  runVirtualCustomerBatch,
  parseJson,
};
