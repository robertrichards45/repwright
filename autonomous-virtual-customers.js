"use strict";

const { randomBytes, createHash } = require("node:crypto");
const { requestCompletion } = require("./ai-provider");

const CAPABILITIES = Object.freeze([
  "workout_analysis", "effort_feedback", "intensity_balance", "progression", "constructive_criticism",
  "nutrition", "recovery", "accountability", "long_term_progress", "personalized_recommendation",
  "personality", "proactive_coaching", "context_retention", "persistent_memory", "multi_step_execution",
]);
const STYLES = Object.freeze(["terse", "verbose", "hesitant", "indirect", "frustrated", "curious", "colloquial", "corrective"]);

function bounded(value, min = 0, max = 1) {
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

function createOpenAITextAdapter({ key, model, role }) {
  if (!key || !model) return null;
  return {
    name: `openai-${role || "adapter"}:${model}`,
    async complete({ system, messages, maxTokens = 500, json = false, onUsage } = {}) {
      return requestCompletion({ name: "openai", key, model }, { system, messages, maxTokens, json, onUsage });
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
  return "You are the same independent customer. Read Coach's latest answer, then decide what a real person would say next. If it helped, deepen the request; if it misunderstood, correct it indirectly; if it was unsafe or generic, challenge it. Return JSON with done:boolean,nextMessage:string,style:string. Never reveal a test or expected answer.";
}

function defaultEvaluatorSystem() {
  return [
    "You are an independent evaluator, not the Coach and not the virtual customer.",
    "Judge the entire exchange against the customer's goal and the application-state verification result.",
    "A fluent answer can still fail if it is generic, asks unnecessary clarification, gives unsafe nutrition/training guidance, misses context, fails to execute, or breaks the requested personality.",
    "Return JSON only: {pass:boolean,done:boolean,scores:{understanding,execution,complexity,context,memory,coaching,nutrition,personality,proactive,customerExperience},frustrated:boolean,defect:{verified:boolean,rootCause:natural_language|reasoning|missing_capability|tooling|tool_execution|context|memory|coaching_intelligence|personality,code,feature,severity,scenario,expectedBehavior,actualClass,evidence,regressionTest} | null}.",
  ].join(" ");
}

function emptyScores() { return Object.fromEntries(CAPABILITIES.slice(0, 0).concat(["understanding", "execution", "complexity", "context", "memory", "coaching", "nutrition", "personality", "proactive", "customerExperience"]).map(k => [k, null])); }

async function runVirtualCustomerBatch({ customerModel, coachModel, evaluatorModel, count = 1, maxTurns = 4, budgetUsd = 2, applicationState = "Synthetic workout state only; no customer account is used." } = {}) {
  if (!customerModel || !coachModel || !evaluatorModel) return { skipped: true, reason: "independent_models_unconfigured", generatedConversations: 0, completedConversations: 0, turns: 0, costUsd: 0, metrics: emptyScores(), evaluator: evaluatorModel?.name || "unconfigured", customerModel: customerModel?.name || "unconfigured" };
  const random = seedRandom(randomBytes(8).toString("hex"));
  const scores = emptyScores();
  const counts = Object.fromEntries(Object.keys(scores).map(k => [k, 0]));
  let generated = 0, completed = 0, turns = 0, frustrated = 0, costUsd = 0;
  const findings = [];
  const usage = event => { const u = event?.usage || {}; costUsd += Math.min(.25, ((Number(u.input_tokens || u.prompt_tokens) || 0) + (Number(u.output_tokens || u.completion_tokens) || 0)) / 1000000 * .5); };
  const invoke = async (adapter, system, messages, options = {}) => adapter.complete({ system, messages, maxTokens: options.maxTokens || 500, json: options.json === true, onUsage: usage });
  const blocked = reason => ({ skipped: true, reason, generatedConversations: generated, completedConversations: completed, turns, costUsd: Math.min(100, costUsd), metrics: emptyScores(), evaluator: evaluatorModel.name, customerModel: customerModel.name });
  const ask = async (adapter, system, messages, options = {}, reason = "model_failure") => {
    try { return { ok: true, value: await invoke(adapter, system, messages, options) }; }
    catch (error) {
      if (error?.status === 502 || error?.status === 504) {
        try { return { ok: true, value: await invoke(adapter, system, messages, options) }; }
        catch {}
      }
      return { ok: false, reason };
    }
  };
  for (let index = 0; index < Math.max(1, Math.min(8, Number(count) || 1)); index++) {
    if (costUsd >= budgetUsd) break;
    generated++;
    const seed = `${Date.now()}-${index}-${Math.floor(random() * 1e9)}`;
    const profileResponse = await ask(customerModel, defaultCustomerSystem(), [{ role: "user", content: `Create one fresh customer for run ${seed}.` }], {}, "customer_model_incomplete");
    if (!profileResponse.ok) return blocked(profileResponse.reason);
    const profile = parseJson(profileResponse.value);
    if (!profile?.firstMessage || !profile?.goal) return blocked("customer_invalid_output");
    const messages = [{ role: "user", content: String(profile.firstMessage).slice(0, 1200) }];
    let lastCoach = "";
    for (let turn = 0; turn < Math.max(1, Math.min(6, Number(maxTurns) || 4)); turn++) {
      if (costUsd >= budgetUsd) break;
      const coachResponse = await ask(coachModel, [
        "You are BeyondRep Coach in a synthetic evaluation. Be useful, safe, specific and conversational.",
        `Customer capability under test: ${safe(profile.capability || "mixed", 60)}. Customer style: ${safe(profile.style || "natural", 40)}.`,
        applicationState,
        "Do not claim an action was saved unless the supplied state or tool result confirms it.",
      ].join(" "), messages, {}, "coach_model_incomplete");
      if (!coachResponse.ok || !String(coachResponse.value || "").trim()) return blocked(coachResponse.reason || "coach_invalid_output");
      lastCoach = String(coachResponse.value).slice(0, 3000);
      messages.push({ role: "assistant", content: lastCoach });
      turns++;
      const verdictResponse = await ask(evaluatorModel, defaultEvaluatorSystem(), [{ role: "user", content: JSON.stringify({ goal: safe(profile.goal, 500), capability: safe(profile.capability, 80), style: safe(profile.style, 40), applicationState, exchange: messages.slice(-4) }) }], {}, "evaluator_model_incomplete");
      if (!verdictResponse.ok) return blocked(verdictResponse.reason);
      const verdict = parseJson(verdictResponse.value);
      if (!verdict || typeof verdict.pass !== "boolean" || typeof verdict.done !== "boolean" || !verdict.scores || typeof verdict.scores !== "object") return blocked("evaluator_invalid_output");
      if (verdict?.scores && typeof verdict.scores === "object") for (const key of Object.keys(scores)) {
        const value = bounded(verdict.scores[key]);
        if (value !== null) { scores[key] = (scores[key] === null ? 0 : scores[key]) + value; counts[key]++; }
      }
      if (verdict?.frustrated === true) frustrated++;
      if (verdict?.defect?.verified === true) findings.push({ ...verdict.defect, verified: true });
      if (verdict?.done === true || turn === Math.max(1, Math.min(6, Number(maxTurns) || 4)) - 1) break;
      const followUpResponse = await ask(customerModel, defaultFollowUpSystem(), [{ role: "user", content: JSON.stringify({ goal: safe(profile.goal, 500), capability: safe(profile.capability, 80), latestCoachAnswer: lastCoach }) }], {}, "customer_followup_incomplete");
      if (!followUpResponse.ok) return blocked(followUpResponse.reason);
      const next = parseJson(followUpResponse.value);
      if (!next || typeof next.done !== "boolean" || (!next.done && !next.nextMessage)) return blocked("customer_followup_invalid_output");
      if (next.done) break;
      messages.push({ role: "user", content: String(next.nextMessage).slice(0, 1200) });
    }
    completed++;
  }
  const uniqueFindings = [...new Map(findings.map(f => [`${f.code}|${f.scenario}`, f])).values()];
  const metrics = Object.fromEntries(Object.keys(scores).map(k => [k, counts[k] ? scores[k] / counts[k] : null]));
  return {
    generatedConversations: generated, completedConversations: completed, turns,
    metrics, frustrationRate: generated ? frustrated / generated : null,
    defectsDiscovered: uniqueFindings.length, verifiedDefects: uniqueFindings.length, findings: uniqueFindings.slice(0, 20),
    costUsd: Math.min(100, costUsd), evaluator: evaluatorModel.name, customerModel: customerModel.name,
  };
}

module.exports = { CAPABILITIES, STYLES, createOpenAITextAdapter, runVirtualCustomerBatch, parseJson };
