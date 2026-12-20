const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../public/app.js"), "utf8");
const body = source.slice(source.indexOf("async function requestVoiceStudioSample("), source.indexOf("// Owner model check:", source.indexOf("async function requestVoiceStudioSample(")));
function fixture({ready=true,consent=true,provider="openai",status=200,type="audio/wav"}={}) {
  const calls=[];
  const blob={fixture:true};
  const get=vm.runInNewContext(body+"\nrequestVoiceStudioSample",{
    aiReady:()=>ready, hasAiConsent:p=>consent&&p==="openai", SERVER:{provider},
    S:{settings:{aiPass:"fixture-pass"}},
    fetch:async (url,opts)=>{calls.push({url,opts});return {ok:status===200,status,headers:{get:()=>type},blob:async()=>blob};}
  });
  return {get,calls,blob};
}
const sample={text:"Feet set. Brace. Move.",style:"drill",voice:"ash",intensity:"high",adult:false};
test("Voice Studio sends authenticated selected voice and intensity, not phone speech",async()=>{
  const h=fixture();const signal=new AbortController().signal;
  assert.equal(await h.get(sample,signal),h.blob);
  assert.equal(h.calls[0].url,"/api/guided-voice");
  assert.equal(h.calls[0].opts.headers["x-rw-provider"],"openai");
  assert.equal(h.calls[0].opts.headers["x-rw-pass"],"fixture-pass");
  assert.equal(h.calls[0].opts.signal,signal);
  assert.deepEqual(JSON.parse(h.calls[0].opts.body),sample);
});
test("Voice Studio refuses unavailable, unauthorized or non-audio results instead of robotic fallback",async()=>{
  for(const cfg of [{ready:false},{provider:"anthropic"},{consent:false}]){
    const h=fixture(cfg);await assert.rejects(h.get(sample));assert.equal(h.calls.length,0);
  }
  await assert.rejects(fixture({status:502}).get(sample),/HTTP 502/);
  await assert.rejects(fixture({type:"application/json"}).get(sample),/no playable audio/);
  const handler=source.slice(source.indexOf('$("#vpsPlay", dlg).onclick'),source.indexOf('$("#vpsApply", dlg).onclick'));
  assert.doesNotMatch(handler,/speechSynthesis|deviceCue|passHeaders/);
  assert.match(source,/S\.voiceEngine = voiceSel\.value === "auto"/);
});

test("Full Drill Instructor receives distinctive performance direction, with safety guidance",()=>{
  const P = require("../public/coach-personalities");
  assert.equal(P.get("drill").version,3);
  assert.match(P.deliveryFor("drill","high").join(" "),/forceful command presence/);
  assert.match(P.deliveryFor("drill","high").join(" "),/calm safety guidance/);
  assert.notDeepEqual(P.deliveryFor("drill","high"),P.deliveryFor("drill","normal"));
});
