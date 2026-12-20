const test = require("node:test"), assert = require("node:assert/strict");
const L = require("../model-lifecycle");
const P = require("../ai-provider");
const V = require("../coach-voice");
const at = iso => Date.parse(iso);

test("a retiring model is used until its shutdown day, then its replacement", () => {
  assert.equal(L.liveModel("gpt-4.1-mini", at("2027-01-13T23:59:59Z")), "gpt-4.1-mini");
  assert.equal(L.liveModel("gpt-4.1-mini", at("2027-01-14T00:00:00Z")), "gpt-6-luna");
  assert.equal(L.liveModel("gpt-4o-mini-tts", at("2027-01-05T23:59:59Z")), "gpt-4o-mini-tts");
  assert.equal(L.liveModel("gpt-4o-mini-tts", at("2027-01-06T00:00:00Z")), "gpt-realtime-2.1-mini");
  assert.equal(L.liveModel("gpt-realtime-mini", at("2027-01-20T00:00:00Z")), "gpt-realtime-2.1-mini");
  assert.equal(L.liveModel("gpt-6-luna", at("2030-01-01T00:00:00Z")), "gpt-6-luna");
  assert.equal(L.liveModel("gpt-realtime-1.5", at("2030-01-01T00:00:00Z")), "gpt-realtime-1.5");
  assert.equal(L.liveModel(undefined), undefined);
  assert.deepEqual(L.retirement("gpt-4.1", at("2026-12-19T00:00:00Z")), {model:"gpt-4.1", shutdown:"2027-01-14", replacement:"gpt-6-luna", swapped:false});
  assert.equal(L.retirement("gpt-6-luna"), null);
});

test("defaults are the replacements, so a server with no model variables never calls a retiring model", () => {
  assert.equal(P.selectProvider({OPENAI_API_KEY:"k"}).model, "gpt-6-luna");
  assert.equal(V.speechModel({}), "gpt-realtime-2.1-mini");
  const legacy = V.speechModel({RW_LEGACY_TTS:"1"});
  assert.equal(legacy, Date.now() < at("2027-01-06T00:00:00Z") ? "gpt-4o-mini-tts" : "gpt-realtime-2.1-mini");
});

test("a request is sent to the live model even when the provider was chosen before the shutdown", async () => {
  // PROVIDER is chosen once at server start; the swap must happen per request, not at boot.
  const realNow = Date.now;
  let sent;
  const request = async (_, init) => { sent = JSON.parse(init.body).model;
    return {ok:true, status:200, json:async () => ({status:"completed", output:[{type:"message", content:[{type:"output_text", text:"ok"}]}]})}; };
  const provider = {name:"openai", key:"k", model:"gpt-4.1-mini"};
  try {
    Date.now = () => at("2027-01-13T12:00:00Z"); await P.requestCompletion(provider, {messages:[], maxTokens:5}, request); assert.equal(sent, "gpt-4.1-mini");
    Date.now = () => at("2027-01-14T12:00:00Z"); await P.requestCompletion(provider, {messages:[], maxTokens:5}, request); assert.equal(sent, "gpt-6-luna");
    assert.equal(P.modelFor(provider, "vision", {OPENAI_MODEL_VISION:"gpt-4.1"}), "gpt-6-luna");
  } finally { Date.now = realNow; }
});
