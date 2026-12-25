// Starter server-side usage ledger for single-process staging. No request bodies or account secrets.
const path = require("node:path");
const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { isUnsafeMode } = require("./private-file-guard");
const features = new Set(["dialogue","training-plan","structured","vision","workout-screenshot","text","voice-preview","guided-speech","realtime-connect","model-check","watch-coach","watch-transcribe"]);
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const money = n => Number.isFinite(+n) && +n >= 0 && +n < 1e6 ? Math.round(+n * 1e8) / 1e8 : null;

function tokenUsage(provider, raw) {
  if (!raw || typeof raw !== "object") return null;
  if (provider === "openai") {
    return {
      inputTokens:count(raw.input_tokens), cachedInputTokens:count(raw.input_tokens_details?.cached_tokens),
      outputTokens:count(raw.output_tokens), reasoningTokens:count(raw.output_tokens_details?.reasoning_tokens),
      ...(count(raw.input_token_details?.audio_tokens) !== null ? {inputAudioTokens:count(raw.input_token_details.audio_tokens)} : {}),
      ...(count(raw.output_token_details?.audio_tokens) !== null ? {outputAudioTokens:count(raw.output_token_details.audio_tokens)} : {})
    };
  }
  if (provider === "anthropic") {
    return {
      inputTokens:count(raw.input_tokens), cachedInputTokens:count(raw.cache_read_input_tokens),
      cacheWriteInputTokens:count(raw.cache_creation_input_tokens), outputTokens:count(raw.output_tokens)
    };
  }
  if (provider === "elevenlabs") {
    return {characters:count(raw.characters), ...(count(raw.audioSeconds) !== null ? {audioSeconds:count(raw.audioSeconds)} : {})};
  }
  return null;
}

function estimateCostUsd(provider, usage, rates = {}) {
  if (provider === "elevenlabs" && count(usage?.characters) !== null && Number.isFinite(+rates.elevenlabsPer1kCharacters)) {
    return money(usage.characters / 1000 * +rates.elevenlabsPer1kCharacters);
  }
  return null;
}

// Append-only JSON-lines writer for private server files (usage ledger, problem reports).
// Refuses public paths, symlinks, hard links and group/world-readable files.
function createSecureAppend(file, {publicDir, name = "RW_USAGE_LEDGER_FILE"} = {}) {
  const location = path.resolve(file);
  if (!path.isAbsolute(file) || (publicDir && (location === publicDir || location.startsWith(publicDir + path.sep)))) {
    throw new Error(`${name} must be an absolute private path outside the public directory.`);
  }
  return async function append(entry) {
    const parent = await fs.realpath(path.dirname(location));
    if (publicDir) {
      const publicRoot = await fs.realpath(publicDir);
      if (parent === publicRoot || parent.startsWith(publicRoot + path.sep)) throw new Error("Public usage path");
    }
    const handle = await fs.open(path.join(parent,path.basename(location)),
      constants.O_APPEND | constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || isUnsafeMode(stat.mode) || stat.nlink !== 1) throw new Error("Unsafe usage file");
      await handle.appendFile(JSON.stringify(entry) + "\n");
    } finally { await handle.close(); }
  };
}

function createUsageLedger(file, {publicDir, warn = () => {}, rates = {}} = {}) {
  if (!file) return async () => {};
  const append = createSecureAppend(file, {publicDir});
  let queue = Promise.resolve();
  let warned = false;
  return event => {
    if (!features.has(event.feature) || !["openai","anthropic","elevenlabs"].includes(event.provider)) return Promise.resolve();
    const usage = tokenUsage(event.provider,event.usage);
    const entry = {
      version:1, id:randomUUID(), date:new Date().toISOString(),
      actor:"legacy-passcode", feature:event.feature, provider:event.provider,
      model:typeof event.model === "string" && /^[\w.:-]{1,100}$/.test(event.model) ? event.model : null,
      status:["completed","incomplete","failed"].includes(event.status) ? event.status : "failed",
      cacheStatus:["disabled","hit","miss","coalesced"].includes(event.cacheStatus) ? event.cacheStatus : null,
      latencyMs:count(event.latencyMs), imageCount:count(event.imageCount),
      usage, estimatedCostUsd:estimateCostUsd(event.provider, usage, rates)
    };
    queue = queue.then(() => append(entry))
      .catch(() => {
        if (!warned) { warned = true; warn("AI usage ledger could not be written."); }
      });
    return queue;
  };
}
module.exports = {createUsageLedger, createSecureAppend, tokenUsage, estimateCostUsd};
