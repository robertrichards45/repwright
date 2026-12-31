const { liveModel } = require("./model-lifecycle");

const PROVIDER_URL = {
  openai: "https://api.openai.com/v1/responses",
  anthropic: "https://api.anthropic.com/v1/messages"
};

function selectProvider(env) {
  if (env.OPENAI_API_KEY?.trim()) {
    return {
      name: "openai",
      key: env.OPENAI_API_KEY.trim(),
      // gpt-4.1-mini shuts down Jan 14, 2027 (model-lifecycle.js).
      model: liveModel(env.OPENAI_MODEL?.trim() || "gpt-6-luna")
    };
  }
  if (env.ANTHROPIC_API_KEY?.trim()) {
    return {
      name: "anthropic",
      key: env.ANTHROPIC_API_KEY.trim(),
      model: env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-5-5"
    };
  }
  return null;
}

class ProviderError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

function openAIInput(messages) {
  return messages.map(({role, content}) => ({
    role,
    content: typeof content === "string" ? content : content.map(part => {
      if (part.type === "image") {
        const {media_type, data} = part.source;
        return {type:"input_image", image_url:`data:${media_type};base64,${data}`, detail:part.detail === "high" ? "high" : "auto"};
      }
      return {type:"input_text", text:part.text};
    })
  }));
}

// Context-sensitive dialogue response budgeting: keeps routine turns lean (950 tokens) while giving
// complex planning, weekly reviews, and multi-step tool turns sufficient headroom (2200–6000 tokens)
// without blindly inflating token limits across every request.
function computeDialogueMaxTokens(messages, { strong = false, unifiedTools = false } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const lastUser = [...list].reverse().find(m => m && m.role === "user");
  const content = typeof lastUser?.content === "string" ? lastUser.content.trim() : "";
  const len = content.length;
  const lower = content.toLowerCase();
  const isComplexTopic = strong || len >= 240 ||
    lower.includes("program") || lower.includes("weekly review") || lower.includes("plan") ||
    lower.includes("reorganize") || lower.includes("progression") || lower.includes("nutrition") ||
    lower.includes("analyze") || lower.includes("analysis") || lower.includes("running") ||
    lower.includes("marathon") || lower.includes("5k") || lower.includes("10k") ||
    lower.includes("recovery") || lower.includes("macros") || lower.includes("consistency") ||
    lower.includes("missed") || lower.includes("schedule") || lower.includes("posture");
  if (isComplexTopic) return unifiedTools ? 6000 : 2200; // a whole dictated or designed week is one tool call; only what is written is billed
  if (len <= 120 && !unifiedTools && list.length <= 4) return 950;
  if (len <= 100 && !lower.includes("and") && !lower.includes("also")) return 950;
  return 1500;
}

// Reject the full response if even one action is truncated. A broken argument
// object must never be interpreted as a valid default action or another tool.
function nativeAction(name, args) {
  if (!name || !args || typeof args !== "object" || Array.isArray(args) || Object.hasOwn(args, "tool"))
    throw new ProviderError("I couldn’t verify the requested changes. Nothing was applied.");
  return { tool: name.replace(/^beyondrep_/, ""), ...args };
}

async function requestCompletion(provider, {system, messages, maxTokens, json = false, tools = null, onUsage, timeoutMs = 50000, shortDialogue = false, retryAttempts = 1, retryDelayMs = 350}, request = fetch) {
  const headers = {"Content-Type":"application/json"};
  let body;
  if (provider.name === "openai") {
    headers.Authorization = `Bearer ${provider.key}`;
    body = {
      model:liveModel(provider.model),
      instructions:system || undefined,
      input:openAIInput(messages),
      max_output_tokens:maxTokens,
      store:false
    };
    // Luna bills thinking and the visible response against one output cap.
    // Keep bounded conversational turns inside their existing reservation.
    if (shortDialogue && body.model === "gpt-6-luna") body.reasoning = {effort:"low"};
    if (json) body.text = {format: typeof json === "object" ? json : {type:"json_object"}};
    // Responses treats a tool that doesn't say otherwise as strict, which makes the model fill in every optional field:
    // "slow my squats down" arrived with an empty set list, zero minutes and rest 0, and was refused (2026-12-28).
    if (Array.isArray(tools) && tools.length) body.tools = tools.map(t => t.type === "function" && t.strict === undefined ? {...t, strict:false} : t);
  } else {
    headers["x-api-key"] = provider.key;
    headers["anthropic-version"] = "2023-06-01";
    body = {model:liveModel(provider.model), max_tokens:maxTokens, system, messages};
    if (Array.isArray(tools) && tools.length) {
      body.tools = tools.map(t => ({
        name: t.name,
        description: t.description || "",
        input_schema: t.parameters || {type:"object", properties:{}},
      }));
    }
  }
  const started = Date.now();
  let status = "failed", result;
  const maxRetries = Math.max(0, Math.min(2, Number.isFinite(Number(retryAttempts)) ? Number(retryAttempts) : 1));
  const baseDelay = Math.max(0, Math.min(2000, Number.isFinite(Number(retryDelayMs)) ? Number(retryDelayMs) : 350));
  const parseRetryAfterMs = res => {
    const raw = res?.headers?.get?.("retry-after");
    if (!raw) return null;
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
    const when = Date.parse(raw);
    return Number.isFinite(when) ? Math.max(0, when - Date.now()) : null;
  };
  const pause = ms => ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
  try {
    let response;
    const reqTimeout = Math.max(5000, Math.min(120000, Number(timeoutMs) || 50000));
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        response = await request(PROVIDER_URL[provider.name], {
          method:"POST", headers, body:JSON.stringify(body), signal:AbortSignal.timeout(reqTimeout)
        });
      } catch (err) {
        const timedOut = err && (err.name === "TimeoutError" || err.name === "AbortError" || err.code === "ABORT_ERR");
        if (timedOut) {
          status = "timeout";
          throw new ProviderError("The AI provider timed out. Try again.", 504);
        }
        if (attempt < maxRetries) { await pause(baseDelay); continue; }
        throw new ProviderError("The AI provider couldn’t be reached. Try again.", 502);
      }
      if (response.status === 429) {
        const retryAfterMs = parseRetryAfterMs(response);
        if (attempt < maxRetries && (retryAfterMs === null || retryAfterMs <= 3000)) {
          await pause(baseDelay === 0 ? 0 : Math.min(2000, Math.max(baseDelay, retryAfterMs || 0)));
          continue;
        }
        throw new ProviderError("The AI provider is rate-limited or out of quota. Try again later or check your API account.", 429);
      }
      if ((response.status === 502 || response.status === 503 || response.status === 504) && attempt < maxRetries) {
        await pause(baseDelay);
        continue;
      }
      break;
    }
    if (!response.ok) {
      // Keep the provider's status and error code (never the request or response text) so a rejection can be diagnosed.
      const code = await response.json().then(j => String(j?.error?.code || j?.error?.type || "").slice(0, 60)).catch(() => "");
      throw Object.assign(new ProviderError("The AI provider rejected the request. Check the key, model, and API account in Railway."),
        {providerStatus:response.status, providerCode:code});
    }
    result = await response.json().catch(() => null);
    let text = "";
    if (provider.name === "openai" && result?.status === "completed" && Array.isArray(result.output)) {
      text = result.output.flatMap(item => item.type === "message" && Array.isArray(item.content) ? item.content : [])
        .filter(part => part.type === "output_text" && typeof part.text === "string").map(part => part.text).join("\n");
      const nativeCalls = result.output
        .filter(item => item && item.type === "function_call")
        .map(item => {
          let args;
          try { args = JSON.parse(item.arguments); } catch {}
          return nativeAction(typeof item.name === "string" && item.name, args);
        });
      if (nativeCalls.length && !/```beyondrep-tools/i.test(text)) {
        text = `${text ? text + "\n" : ""}\`\`\`beyondrep-tools\n${JSON.stringify(nativeCalls)}\n\`\`\``;
      }
    } else if (provider.name === "anthropic" && Array.isArray(result?.content)) {
      if (result.stop_reason !== "max_tokens") {
        text = result.content.filter(part => part.type === "text" && typeof part.text === "string").map(part => part.text).join("\n");
        const nativeCalls = result.content
          .filter(part => part && part.type === "tool_use")
          .map(part => nativeAction(typeof part.name === "string" && part.name, part.input));
        if (nativeCalls.length && !/```beyondrep-tools/i.test(text)) {
          text = `${text ? text + "\n" : ""}\`\`\`beyondrep-tools\n${JSON.stringify(nativeCalls)}\n\`\`\``;
        }
      }
    }
    status = text.trim() ? "completed" : "incomplete";
    if (status === "incomplete") {
      const incompleteReason = String(result?.incomplete_details?.reason || result?.incomplete_reason || (result?.stop_reason === "max_tokens" ? "max_tokens" : "unknown")).slice(0, 60);
      throw Object.assign(new ProviderError("The AI provider didn’t return a complete answer. Try a shorter request."), { incompleteReason });
    }
    return text;
  } finally {
    if (onUsage) await onUsage({status, model:result?.model || liveModel(provider.model), usage:result?.usage, latencyMs:Date.now() - started});
  }
}

// RW-28.03 / RW-12.01-.02: a per-role model registry. Every role uses the provider's main model unless an
// owner sets <PROVIDER>_MODEL_<ROLE> (for example OPENAI_MODEL_VISION). Defaults never change on their own;
// removing the variable is the rollback. If an override fails for any reason other than rate limiting, the
// request is retried once on the main model, and both attempts are recorded in the usage ledger.
// "dialogue-strong" is the Coach's stronger model for complex or ambiguous turns (hybrid routing, 2026-12-19); without
// its own override it uses whatever "dialogue" uses, so nothing changes until an owner sets <PROVIDER>_MODEL_DIALOGUE_STRONG.
// Plan design is the one role with its own default (owner decision 2026-12-28, after comparing saved plans from three
// models): with the everyday model on Luna, plans are designed by Terra. OPENAI_MODEL_PLANNING=gpt-6-luna undoes it.
const PLANNING_DEFAULT = Object.freeze({"gpt-6-luna":"gpt-6.1-terra"});
const MODEL_ROLES = Object.freeze({dialogue:"DIALOGUE", "dialogue-strong":"DIALOGUE_STRONG", text:"TEXT", "training-plan":"PLANNING", "coach-design":"PLANNING", structured:"STRUCTURED", vision:"VISION", "workout-screenshot":"VISION"});
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,79}$/;
function modelFor(provider, feature, env = process.env) {
  const role = MODEL_ROLES[feature];
  if (!provider || !role) return provider?.model;
  const override = String(env[`${provider.name.toUpperCase()}_MODEL_${role}`] || "").trim();
  if (!MODEL_NAME.test(override) && feature === "dialogue-strong") return modelFor(provider, "dialogue", env);
  if (MODEL_NAME.test(override)) return liveModel(override);
  return role === "PLANNING" && provider.name === "openai" && PLANNING_DEFAULT[provider.model] || provider.model;
}
function modelRegistry(provider, env = process.env) {
  if (!provider) return {};
  return Object.fromEntries([...new Set(Object.values(MODEL_ROLES))].map(role => {
    const feature = Object.keys(MODEL_ROLES).find(f => MODEL_ROLES[f] === role);
    const model = modelFor(provider, feature, env);
    return [role.toLowerCase(), {model, override:model !== provider.model}];
  }));
}
async function completeForFeature(provider, feature, options, request = fetch, env = process.env) {
  const model = modelFor(provider, feature, env);
  if (["dialogue","dialogue-strong"].includes(feature) && options.maxTokens <= 2200)
    options = {...options,shortDialogue:true};
  if (model === provider.model) return requestCompletion(provider, options, request);
  try { return await requestCompletion({...provider, model}, options, request); }
  catch (error) {
    if (error.status === 429) throw error;
    return requestCompletion(provider, options, request);
  }
}

// An answer that ran out of room is never shown cut off; it used to come back as an error, so a long plan was lost and
// the person had to ask again. It's tried once more with the most room a Coach answer can have.
const DIALOGUE_CEILING = 6000;
async function completeWithRoom(complete, maxTokens) {
  try { return await complete(maxTokens); }
  catch (error) {
    if (!["max_output_tokens", "max_tokens"].includes(error?.incompleteReason) || maxTokens >= DIALOGUE_CEILING) throw error;
    return complete(DIALOGUE_CEILING);
  }
}

module.exports = { completeWithRoom, selectProvider, requestCompletion, computeDialogueMaxTokens, completeForFeature, modelFor, modelRegistry, MODEL_ROLES, ProviderError };
