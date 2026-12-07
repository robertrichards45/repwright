const PROVIDER_URL = {
  openai: "https://api.openai.com/v1/responses",
  anthropic: "https://api.anthropic.com/v1/messages"
};

function selectProvider(env) {
  if (env.OPENAI_API_KEY?.trim()) {
    return {
      name: "openai",
      key: env.OPENAI_API_KEY.trim(),
      model: env.OPENAI_MODEL?.trim() || "gpt-4.1-mini"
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

async function requestCompletion(provider, {system, messages, maxTokens, json = false, onUsage}, request = fetch) {
  const headers = {"Content-Type":"application/json"};
  let body;
  if (provider.name === "openai") {
    headers.Authorization = `Bearer ${provider.key}`;
    body = {
      model:provider.model,
      instructions:system || undefined,
      input:openAIInput(messages),
      max_output_tokens:maxTokens,
      store:false
    };
    if (json) body.text = {format:{type:"json_object"}};
    if (provider.model==="gpt-5-mini"&&provider.reasoningEffort==="low")body.reasoning={effort:"low"};
  } else {
    headers["x-api-key"] = provider.key;
    headers["anthropic-version"] = "2023-06-01";
    body = {model:provider.model, max_tokens:maxTokens, system, messages};
  }
  const started = Date.now();
  let status = "failed", result;
  try {
    let response;
    try {
      response = await request(PROVIDER_URL[provider.name], {
        method:"POST", headers, body:JSON.stringify(body), signal:AbortSignal.timeout(65000)
      });
    } catch {
      throw new ProviderError("The AI provider couldn’t be reached. Try again.");
    }
    if (response.status === 429) throw new ProviderError("The AI provider is rate-limited or out of quota. Try again later or check your API account.", 429);
    if (!response.ok) throw new ProviderError("The AI provider rejected the request. Check the key, model, and API account in Railway.");
    result = await response.json().catch(() => null);
    let text = "";
    if (provider.name === "openai" && result?.status === "completed" && Array.isArray(result.output)) {
      text = result.output.flatMap(item => item.type === "message" && Array.isArray(item.content) ? item.content : [])
        .filter(part => part.type === "output_text" && typeof part.text === "string").map(part => part.text).join("\n");
    } else if (provider.name === "anthropic" && Array.isArray(result?.content)) {
      text = result.content.filter(part => part.type === "text" && typeof part.text === "string").map(part => part.text).join("\n");
    }
    status = text.trim() ? "completed" : "incomplete";
    if (status === "incomplete") throw new ProviderError("The AI provider didn’t return a complete answer. Try a shorter request.");
    return text;
  } finally {
    if (onUsage) await onUsage({status, model:result?.model || provider.model, usage:result?.usage, latencyMs:Date.now() - started});
  }
}

module.exports = { selectProvider, requestCompletion, ProviderError };
