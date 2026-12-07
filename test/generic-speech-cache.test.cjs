const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const {createGenericSpeechCache} = require("../generic-speech-cache");
const {previewCue} = require("../coach-voice");

test("one provider call renders simultaneous identical generic preview requests", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),"rw-preview-"));
  t.after(()=>fs.rm(directory,{force:true,recursive:true}));
  const descriptor = previewCue("calm","auto","gpt-4o-mini-tts");
  let shots = 0;
  const generate = async () => Buffer.from("sample-audio-" + ++shots);
  const cache = createGenericSpeechCache(directory);
  const [first,second] = await Promise.all([cache(descriptor,generate),cache(descriptor,generate)]);
  assert.equal(shots,1);
  assert.equal(first.cacheStatus,"miss");
  assert.equal(second.cacheStatus,"coalesced");
  assert.equal(first.audio.toString(),second.audio.toString());
  const newProcess = createGenericSpeechCache(directory);
  assert.equal((await newProcess(descriptor,generate)).cacheStatus,"hit");
  assert.equal((await newProcess({...descriptor,model:"new-model"},generate)).cacheStatus,"miss");
  assert.equal(shots,2);
  const files = await fs.readdir(directory);
  assert.equal(files.length,2);
  assert.ok(files.every(file=>/^[a-f0-9]{64}\.audio$/.test(file)));
});

test("private, personalized and aged clips follow separate cache rules", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),"rw-preview-"));
  t.after(()=>fs.rm(directory,{force:true,recursive:true}));
  const cue = previewCue("intense","cedar","gpt-4o-mini-tts");
  const cache = createGenericSpeechCache(directory,{ttlMs:1000,maxBytes:10});
  const generate = async () => Buffer.alloc(6);
  assert.equal((await cache(null,generate)).cacheStatus,"disabled");
  assert.equal((await fs.readdir(directory)).length,0);
  assert.equal((await cache(cue,generate)).cacheStatus,"miss");
  const [file] = await fs.readdir(directory);
  await fs.utimes(path.join(directory,file),new Date(1),new Date(1));
  assert.equal((await cache(cue,generate)).cacheStatus,"miss");
  await cache({...cue,voice:"marin"},generate);
  assert.equal((await fs.readdir(directory)).length,1);
});
