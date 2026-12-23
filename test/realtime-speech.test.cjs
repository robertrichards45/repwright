const assert = require("node:assert/strict");
const test = require("node:test");
const {guidedSpeech} = require("../coach-voice");
const {REALTIME_SPEECH_MODEL, realtimeSpeech} = require("../realtime-speech");

function connector({complete = true, onEvent = () => {}} = {}) {
  return (url, options) => {
    assert.equal(new URL(url).searchParams.get("model"),REALTIME_SPEECH_MODEL);
    assert.equal(options.headers.Authorization,"Bearer fixture");
    const listeners = new Map();
    const emit = (name,event) => queueMicrotask(()=>listeners.get(name)?.(event));
    const push = data => emit("message",{data:JSON.stringify(data)});
    let closed = false;
    const socket = {
      addEventListener: (name,handler)=>listeners.set(name,handler),
      send(raw) {
        const event = JSON.parse(raw);
        onEvent(event);
        if (event.type === "session.update") {
          assert.equal(event.session.audio.input.turn_detection,null);
          assert.equal(event.session.audio.output.format.rate,24000);
          push({type:"session.updated"});
        } else if (event.type === "response.create") {
          assert.equal(event.response.input[0].content[0].type,"input_text");
          push({type:"response.created",response:{id:"one"}});
          push({type:"response.output_audio.delta",response_id:"unexpected",delta:"AAAA"});
          push({type:"response.output_audio.delta",response_id:"one",delta:Buffer.from([0,1,2,3]).toString("base64")});
          push({type:"response.done",response:{id:"one",status:complete?"completed":"incomplete",usage:{output_tokens:12}}});
        }
      },
      close() { assert.equal(closed,false); closed=true; emit("close"); }
    };
    emit("open");
    return socket;
  };
}

test("staged speech returns a WAV from bounded text-only Realtime transport", async () => {
  let usage, request;
  const audio = await guidedSpeech({key:"fixture"},"intense","cedar","Give me one clean rep.",()=>assert.fail("Wrong endpoint"),{
    model:REALTIME_SPEECH_MODEL, connect:connector({onEvent:event=>{ if(event.type==="response.create")request=event.response; }}),
    onUsage:value=>{usage=value;}
  });
  assert.match(request.instructions,/gritty edge/);
  assert.equal(request.input[0].content[0].text,"Give me one clean rep.");
  assert.equal(audio.subarray(0,4).toString(),"RIFF");
  assert.equal(audio.readUInt32LE(24),24000);
  assert.equal(audio.readUInt32LE(40),4);
  assert.deepEqual([...audio.subarray(44)],[0,1,2,3]);
  assert.equal(usage.output_tokens,12);
});

test("incomplete staged speech reports provider usage and never returns partial audio", async () => {
  const usage = [];
  await assert.rejects(realtimeSpeech({key:"fixture"},{input:"test",delivery:"calm",onUsage:value=>usage.push(value)},
   connector({complete:false})),/did not complete/);
  assert.deepEqual(usage,[{output_tokens:12}]);
});

// The watch's spoken reply streams: each PCM piece reaches onChunk as the Realtime voice produces it (2026-12-23).
test("streamed speech hands each PCM piece to onChunk as it arrives; only the Realtime voice streams", async () => {
  const {streamGuidedSpeech} = require("../coach-voice");
  const chunks = [];
  const audio = await streamGuidedSpeech({key:"fixture"},"motivational","cedar","Nice set, rest up.",{
    model:REALTIME_SPEECH_MODEL, connect:connector(), onChunk:chunk => chunks.push([...chunk])});
  assert.deepEqual(chunks,[[0,1,2,3]], "the unrelated response's audio is never forwarded");
  assert.equal(audio.subarray(0,4).toString(),"RIFF", "the whole reply is still returned");
  assert.equal(await streamGuidedSpeech({key:"fixture"},"motivational","cedar","Nice set.",{model:"gpt-4o-mini-tts"}), null);
  assert.equal(await streamGuidedSpeech({key:"fixture"},"motivational","cedar","",{model:REALTIME_SPEECH_MODEL}), null);
});
