// RW-28.03 / RW-12.01-.02: per-role model registry with safe defaults, validation, fallback and rollback.
const test = require("node:test"), assert = require("node:assert");
const P = require("../ai-provider.js");
const openai = {name:"openai", key:"k", model:"gpt-4.1-mini"};
const ok = model => async (url, init) => { const body = JSON.parse(init.body); return {ok:true, status:200, json:async () => ({model:body.model, status:"completed", output:[{type:"message", content:[{type:"output_text", text:`from ${body.model}`}]}]})}; };

test("every role uses the main model unless an override is set; bad names are ignored", () => {
  for (const feature of Object.keys(P.MODEL_ROLES)) assert.strictEqual(P.modelFor(openai, feature, {}), "gpt-4.1-mini");
  assert.strictEqual(P.modelFor(openai, "vision", {OPENAI_MODEL_VISION:"gpt-4.1"}), "gpt-4.1");
  assert.strictEqual(P.modelFor(openai, "workout-screenshot", {OPENAI_MODEL_VISION:"gpt-4.1"}), "gpt-4.1");
  assert.strictEqual(P.modelFor(openai, "dialogue", {OPENAI_MODEL_VISION:"gpt-4.1"}), "gpt-4.1-mini");
  for (const bad of ["", " ", "a", "gpt 4", "x/../y", "<script>", "x".repeat(90)])
    assert.strictEqual(P.modelFor(openai, "vision", {OPENAI_MODEL_VISION:bad}), "gpt-4.1-mini", bad);
  assert.strictEqual(P.modelFor({...openai, name:"anthropic", model:"claude-sonnet-5-5"}, "planning", {}), "claude-sonnet-5-5");
  assert.strictEqual(P.modelFor({...openai, name:"anthropic", model:"m"}, "training-plan", {ANTHROPIC_MODEL_PLANNING:"claude-opus-5-5"}), "claude-opus-5-5");
  const reg = P.modelRegistry(openai, {OPENAI_MODEL_PLANNING:"gpt-4.1"});
  assert.deepStrictEqual(reg.planning, {model:"gpt-4.1", override:true});
  assert.deepStrictEqual(reg.dialogue, {model:"gpt-4.1-mini", override:false});
});

test("an override is used, and a failing override falls back once to the main model; both attempts are recorded", async () => {
  const used = [];
  const env = {OPENAI_MODEL_PLANNING:"gpt-4.1"};
  const text = await P.completeForFeature(openai, "training-plan", {system:"s", messages:[{role:"user", content:"x"}], maxTokens:10, onUsage:e => used.push(e)}, ok(), env);
  assert.strictEqual(text, "from gpt-4.1"); assert.deepStrictEqual(used.map(e => e.model), ["gpt-4.1"]);
  used.length = 0;
  let calls = 0;
  const failOverride = async (url, init) => { calls++; const m = JSON.parse(init.body).model; return m === "gpt-4.1" ? {ok:false, status:404, json:async () => ({})} : ok()(url, init); };
  const fallback = await P.completeForFeature(openai, "training-plan", {system:"s", messages:[{role:"user", content:"x"}], maxTokens:10, onUsage:e => used.push(e)}, failOverride, env);
  assert.strictEqual(fallback, "from gpt-4.1-mini"); assert.strictEqual(calls, 2);
  assert.deepStrictEqual(used.map(e => [e.model, e.status]), [["gpt-4.1", "failed"], ["gpt-4.1-mini", "completed"]]);
});

test("rate limits are not retried on another model; no override means exactly one call", async () => {
  let calls = 0;
  const limited = async () => { calls++; return {ok:false, status:429, json:async () => ({})}; };
  await assert.rejects(P.completeForFeature(openai, "vision", {messages:[], maxTokens:5}, limited, {OPENAI_MODEL_VISION:"gpt-4.1"}), e => e.status === 429);
  assert.strictEqual(calls, 1);
  calls = 0;
  const once = async (url, init) => { calls++; return ok()(url, init); };
  await P.completeForFeature(openai, "dialogue", {messages:[{role:"user", content:"x"}], maxTokens:5}, once, {});
  assert.strictEqual(calls, 1);
});

test("the Coach's strong dialogue role uses its own override, otherwise the dialogue model", () => {
  const openai = {name:"openai", model:"gpt-4.1-mini"};
  assert.strictEqual(P.modelFor(openai, "dialogue-strong", {}), "gpt-4.1-mini");
  assert.strictEqual(P.modelFor(openai, "dialogue-strong", {OPENAI_MODEL_DIALOGUE:"gpt-4.1"}), "gpt-4.1");
  assert.strictEqual(P.modelFor(openai, "dialogue-strong", {OPENAI_MODEL_DIALOGUE:"gpt-4.1-mini", OPENAI_MODEL_DIALOGUE_STRONG:"gpt-4.1"}), "gpt-4.1");
  assert.strictEqual(P.modelFor(openai, "dialogue", {OPENAI_MODEL_DIALOGUE_STRONG:"gpt-4.1"}), "gpt-4.1-mini");
});
