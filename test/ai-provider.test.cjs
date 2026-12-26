const assert = require("node:assert/strict");
const test = require("node:test");
const { selectProvider, requestCompletion, ProviderError } = require("../ai-provider");

const text = {type:"output_text", text:"A useful next step."};
const result = {status:"completed", output:[{type:"message", content:[text]}]};

test("OpenAI is selected independently of the Anthropic model", () => {
  const provider = selectProvider({OPENAI_API_KEY:" fixture ", ANTHROPIC_API_KEY:"other", ANTHROPIC_MODEL:"other-model"});
  assert.deepEqual(provider, {name:"openai", key:"fixture", model:"gpt-6-luna"});
  // A retiring model named in a variable is kept until its shutdown day, then replaced (model-lifecycle.js).
  assert.equal(selectProvider({OPENAI_API_KEY:"k", OPENAI_MODEL:"gpt-4.1-mini"}).model, Date.now() < Date.parse("2027-01-14T00:00:00Z") ? "gpt-4.1-mini" : "gpt-6-luna");
  assert.equal(selectProvider({ANTHROPIC_API_KEY:"fixture", ANTHROPIC_MODEL:"override"}).model, "override");
  assert.equal(selectProvider({}), null);
});

test("OpenAI coach retains roles and does not request response storage", async () => {
  const provider = selectProvider({OPENAI_API_KEY:"fixture"});
  const messages = [{role:"assistant", content:"Earlier reply."}, {role:"user", content:"Make it shorter."}];
  const actual = await requestCompletion(provider, {system:"Coach instructions", messages, maxTokens:1500}, async (url, req) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(req.headers.Authorization, "Bearer fixture");
    const body = JSON.parse(req.body);
    assert.deepEqual(body.input, messages);
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 1500);
    return Response.json(result);
  });
  assert.equal(actual, text.text);
});

test("OpenAI meal photos use vision input and JSON mode", async () => {
  const provider = selectProvider({OPENAI_API_KEY:"fixture"});
  const messages = [{role:"user", content:[
    {type:"image", source:{media_type:"image/jpeg", data:"abc="}},
    {type:"text", text:"Estimate this meal. Return JSON."}
  ]}];
  await requestCompletion(provider, {system:"Make an estimate", messages, maxTokens:1500, json:true}, async (_, req) => {
    const body = JSON.parse(req.body);
    assert.deepEqual(body.input[0].content, [
      {type:"input_image", image_url:"data:image/jpeg;base64,abc=", detail:"auto"},
      {type:"input_text", text:"Estimate this meal. Return JSON."}
    ]);
    assert.equal(body.text.format.type, "json_object");
    return Response.json(result);
  });
});

test("OpenAI Responses structured schema format is forwarded without falling back to legacy JSON mode", async () => {
  const provider = selectProvider({OPENAI_API_KEY:"fixture"});
  const format = {type:"json_schema", name:"fixture", strict:true, schema:{type:"object", additionalProperties:false, properties:{ok:{type:"boolean"}}, required:["ok"]}};
  await requestCompletion(provider, {system:"Return the schema.", messages:[{role:"user", content:"ok"}], maxTokens:100, json:format}, async (_, req) => {
    const body = JSON.parse(req.body);
    assert.deepEqual(body.text.format, format);
    return Response.json(result);
  });
});

test("incomplete responses and provider outages report explicit errors", async () => {
  const provider = selectProvider({OPENAI_API_KEY:"fixture"});
  const options = {system:"", messages:[{role:"user", content:"Hi"}], maxTokens:100};
  await assert.rejects(requestCompletion(provider, options, async () => Response.json({status:"incomplete"})), ProviderError);
  await assert.rejects(requestCompletion(provider, options, async () => new Response(null, {status:429})),
                       error => error instanceof ProviderError && error.status === 429);
  await assert.rejects(requestCompletion(provider, options, async () => { const e = new Error("timed out"); e.name = "TimeoutError"; throw e; }),
                       error => error instanceof ProviderError && error.status === 504 && /timed out/i.test(error.message));
  await assert.rejects(requestCompletion(provider, options, async () => { throw new Error("ECONNRESET"); }),
                       error => error instanceof ProviderError && error.status === 502);
});

test("Anthropic remains compatible when configured by itself", async () => {
  const provider = selectProvider({ANTHROPIC_API_KEY:"fixture"});
  const messages = [{role:"user", content:"Help me plan a workout."}];
  const reply = await requestCompletion(provider, {system:"Training advice", messages, maxTokens:1500}, async (url, req) => {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    assert.equal(req.headers["x-api-key"], "fixture");
    assert.deepEqual(JSON.parse(req.body).messages, messages);
    return Response.json({content:[{type:"text", text:"Start with one movement."}]});
  });
  assert.equal(reply, "Start with one movement.");
});

test("OpenAI screenshot crops request high-detail vision", async () => {
  const provider = selectProvider({OPENAI_API_KEY:"fixture"});
  const messages = [{role:"user", content:[
    {type:"image", detail:"high", source:{media_type:"image/jpeg", data:"abc="}},
    {type:"text", text:"Read the visible set rows."}
  ]}];
  await requestCompletion(provider, {system:"Transcribe workout", messages, maxTokens:4500, json:true}, async (_, req) => {
    assert.equal(JSON.parse(req.body).input[0].content[0].detail,"high");
    return Response.json(result);
  });
});

test("OpenAI native function_call items are forwarded as beyondrep-tools blocks", async () => {
  const { UNIFIED_REALTIME_TOOLS } = require("../public/coach-unified-tools");
  const provider = selectProvider({OPENAI_API_KEY:"fixture"});
  const reply = await requestCompletion(
    provider,
    {system:"Coach", messages:[{role:"user", content:"Start a 90s rest timer"}], maxTokens:500, tools:UNIFIED_REALTIME_TOOLS},
    async (_, req) => {
      const body = JSON.parse(req.body);
      assert.equal(Array.isArray(body.tools), true);
      assert.ok(body.tools.length > 0);
      return Response.json({
        status: "completed",
        output: [
          {type:"function_call", name:"beyondrep_timer", arguments:JSON.stringify({action:"start_rest", seconds:90})},
          {type:"function_call", name:"beyondrep_workout", arguments:JSON.stringify({action:"status"})},
        ],
      });
    }
  );
  assert.match(reply, /```beyondrep-tools/);
  assert.match(reply, /"tool":"timer"/);
  assert.match(reply, /"seconds":90/);
  assert.match(reply, /"tool":"workout"/);
});

test("Anthropic max_tokens truncation is flagged incomplete rather than returning a mid-sentence cutoff (#1228)", async () => {
  const fs = require("fs");
  const path = require("path");
  const provider = selectProvider({ANTHROPIC_API_KEY:"fixture"});
  let recordedStatus = null;
  await assert.rejects(
    requestCompletion(
      provider,
      {
        system: "Coach",
        messages: [{role:"user", content:"Give me a detailed workout plan"}],
        maxTokens: 2400,
        onUsage: u => { recordedStatus = u.status; },
      },
      async () => Response.json({
        stop_reason: "max_tokens",
        content: [{type:"text", text:"Here is your plan: Day 1 starts with"}],
      })
    ),
    err => err && err.incompleteReason === "max_tokens"
  );
  assert.equal(recordedStatus, "incomplete");

  const serverSrc = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const m = serverSrc.match(/completeAi\("dialogue",\s*\{[^}]*maxTokens:(\d+)/);
  assert.ok(m && Number(m[1]) >= 2400, "Coach dialogue maxTokens must be at least 2400 to prevent mid-sentence cutoffs");
});
