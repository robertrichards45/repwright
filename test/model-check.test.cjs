// Owner model check: only fixed lines/questions, passcode required, each side calls exactly the model named.
const test = require("node:test");
const assert = require("node:assert");
const {spawn} = require("node:child_process");
const path = require("node:path");
const MC = require("../model-compare.js");

test("parseRequest accepts only the fixed lines and questions", () => {
  assert.deepStrictEqual(MC.parseRequest({kind:"text", engine:"current", index:0}).question, MC.TEXT_QUESTIONS[0]);
  assert.strictEqual(MC.parseRequest({kind:"voice", engine:"replacement", index:5}).text, MC.VOICE_LINES[5]);
  for (const bad of [{kind:"text", engine:"current", index:99}, {kind:"text", engine:"other", index:0},
    {kind:"voice", engine:"current", index:"0"}, {kind:"x"}, null])
    assert.ok(MC.parseRequest(bad).error, JSON.stringify(bad));
  assert.strictEqual(MC.parseRequest({kind:"text", engine:"current", index:1, question:"evil"}).question, MC.TEXT_QUESTIONS[1], "client text is ignored");
  assert.deepStrictEqual(MC.textModels({model:"gpt-4.1-mini"}, {}), {current:"gpt-4.1-mini", replacement:"gpt-6-luna"});
  assert.strictEqual(MC.textModels({model:"m"}, {RW_REPLACEMENT_TEXT_MODEL:"other"}).replacement, "other");
  assert.deepStrictEqual(MC.speechModels({}), {current:"gpt-4o-mini-tts", replacement:"gpt-realtime-2.1-mini"});
});

const FIXTURE = `
const http=require('node:http');
const listen=http.Server.prototype.listen;
http.Server.prototype.listen=function(...args){ this.once('listening',()=>console.log('TEST_PORT='+this.address().port));return listen.apply(this,args); };
global.fetch=async (url, init)=>{
  url=String(url);
  if (url.startsWith('https://api.openai.com/')) {
    const body = JSON.parse(init.body);
    console.log('CALL '+url.replace('https://api.openai.com','')+' '+body.model);
    if (url.endsWith('/v1/audio/speech')) return new Response(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64)]), {status:200});
    if (body.model === 'gpt-6-luna') return Response.json({error:{message:'model not found'}}, {status:404});
    return Response.json({status:'completed', output:[{type:'message', content:[{type:'output_text', text:'Answer from '+body.model}]}]});
  }
  return new Response('', {status:404});
};
require(${JSON.stringify(path.join(__dirname, "..", "server.js"))});`;

// Model check compares the outgoing text model with its replacement. After gpt-4.1-mini's shutdown (Jan 14, 2027) the
// server swaps it for the replacement on every request (model-lifecycle.js), so there is nothing left to compare.
const TEXT_MODEL_GONE = Date.now() >= Date.parse("2027-01-14T00:00:00Z");
test("model-check endpoint: catalog, passcode, exact model per side, friendly rejection", {skip:TEXT_MODEL_GONE && "gpt-4.1-mini retired; comparison no longer applies"}, async () => {
  const child = spawn(process.execPath, ["-e", FIXTURE], {env:{...process.env, PORT:"0", APP_PASSCODE:"pw", OPENAI_API_KEY:"sk-test-not-real", RW_USAGE_LEDGER_FILE:""}, stdio:["ignore", "pipe", "pipe"]});
  let out = ""; child.stdout.on("data", d => out += d);
  try {
    for (let i = 0; i < 60 && !/TEST_PORT=\d+/.test(out); i++) await new Promise(r => setTimeout(r, 100));
    const base = "http://127.0.0.1:" + /TEST_PORT=(\d+)/.exec(out)[1];
    const post = (body, pass = "pw") => fetch(base + "/api/model-check", {method:"POST", headers:{"content-type":"application/json", "x-rw-pass":pass, "x-rw-provider":"openai"}, body:JSON.stringify(body)});
    assert.strictEqual((await post({kind:"catalog"}, "wrong")).status, 401);
    const cat = await (await post({kind:"catalog"})).json();
    assert.strictEqual(cat.voiceLines.length, 6); assert.strictEqual(cat.textQuestions.length, 4);
    assert.deepStrictEqual(cat.text, {current:"gpt-4.1-mini", replacement:"gpt-6-luna"});
    assert.ok(!out.includes("CALL "), "the catalog made a provider call");
    const cur = await (await post({kind:"text", engine:"current", index:0})).json();
    assert.strictEqual(cur.model, "gpt-4.1-mini"); assert.match(cur.text, /Answer from gpt-4\.1-mini/);
    const rep = await post({kind:"text", engine:"replacement", index:0});
    assert.strictEqual(rep.status, 502);
    assert.match((await rep.json()).error, /rejected this model/);
    assert.ok(!/CALL \/v1\/responses gpt-4\.1-mini[\s\S]*CALL \/v1\/responses gpt-4\.1-mini/.test(out), "the replacement silently fell back to the main model");
    const voice = await post({kind:"voice", engine:"current", index:1, voice:"marin", style:"motivational"});
    assert.strictEqual(voice.status, 200); assert.strictEqual(voice.headers.get("x-rw-model"), "gpt-4o-mini-tts");
    assert.strictEqual((await post({kind:"text", engine:"current", index:42})).status, 400);
  } finally { child.kill(); }
});
