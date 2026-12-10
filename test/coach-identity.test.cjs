// RW-P50.04: one coach identity across guided, live, voice-command and camera phone-voice fallback.
const test = require("node:test"), assert = require("node:assert");
const fs = require("fs"), path = require("path");
const P = require("../public/coach-personalities.js");

test("phone-voice fallback picks the same system voice every time", () => {
  const voices = [{name:"Fr", lang:"fr-FR", default:true}, {name:"Alex", lang:"en-US", localService:true}, {name:"Sam", lang:"en-GB", default:true}];
  assert.strictEqual(P.pickDeviceVoice(voices, "en-US").name, "Sam");
  assert.strictEqual(P.pickDeviceVoice(voices.slice(0,2), "en-US").name, "Alex");
  assert.strictEqual(P.pickDeviceVoice([], "en-US"), null);
  assert.strictEqual(P.pickDeviceVoice(voices, "de-DE").name, "Fr");
});

test("deviceCue applies the personality rate for the chosen intensity and the stable voice", () => {
  class U { constructor(t) { this.text = t; } }
  const env = {SpeechSynthesisUtterance:U, navigator:{language:"en-US"},
    speechSynthesis:{getVoices:() => [{name:"Alex", lang:"en-US", localService:true}]}};
  for (const id of P.ids) for (const intensity of ["low", "normal", "high"]) {
    const cue = P.deviceCue("Next set", id, intensity, env);
    assert.strictEqual(cue.rate, P.deviceRateFor(id, intensity));
    assert.strictEqual(cue.voice.name, "Alex");
  }
  assert.strictEqual(P.deviceCue("x", "calm", "normal", {}), null);
});

test("no screen builds its own phone-voice utterance", () => {
  const dir = path.join(__dirname, "..", "public");
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".js") && f !== "coach-personalities.js")) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/new\s+(?:window\.)?SpeechSynthesisUtterance\(/g)) {
      const line = src.slice(src.lastIndexOf("\n", m.index) + 1, src.indexOf("\n", m.index));
      assert.match(line, /deviceCue\(/, `${f} creates an utterance outside deviceCue: ${line.trim()}`);
    }
  }
});


// The native wake gate is independent of paid services and workout commands.
const W = require('../mobile/coach-wake.ts');
test('wake phrase follows configured identity and requires the full phrase', () => {
  for(const name of ['Coach','Steve','Jerome','Jaquan']){
    assert.strictEqual(W.matchesCoachWake(name,'Hey '+name,0.95,true),true);
    assert.strictEqual(W.matchesCoachWake(name,('HEY '+name+'!').toUpperCase(),0.95,true),true);
    assert.strictEqual(W.matchesCoachWake(name,name,0.95,true),false);
    assert.strictEqual(W.matchesCoachWake(name,'I said hey '+name,0.95,true),false);
    assert.strictEqual(W.matchesCoachWake(name,'Hey '+name+' do this',0.95,true),false);
  }
  assert.strictEqual(W.matchesCoachWake('Steve','Hey Coach',0.99,true),false);
  assert.strictEqual(W.matchesCoachWake('Steve','Hey Steven',0.99,true),false);
  assert.strictEqual(W.matchesCoachWake('','Hey Coach',0.9,true),true);
  assert.strictEqual(W.matchesCoachWake('<script>','Hey script',0.99,true),false);
});
test('wake detector rejects low, missing or invalid confidence and interim transcripts', () => {
  for(const confidence of [0.84,-1,NaN,Infinity,1.1,undefined,null,'0.99'])
    assert.strictEqual(W.matchesCoachWake('Steve','Hey Steve',confidence,true),false);
  assert.strictEqual(W.matchesCoachWake('Steve','Hey Steve',0.99,false),false);
  assert.strictEqual(W.matchesCoachWake('Steve','Hey Steve',0.85,true),true);
});

test('arbitrary names are not restricted to examples or filtered for profanity', () => {
  for (const [name, spoken] of [
    ['Hercules', 'Hey Hercules'], ['Jarvis', 'Hey Jarvis'],
    ['Asshole', 'Hey asshole'], ['Big Mike', 'Hey Big Mike'],
    ['Maverick', 'Hey Maverick'], ['Zorvani', 'Hey Zorvani'],
    ['Jean-Luc', 'Hey Jean-Luc'], ['O’Malley', "Hey O'Malley"],
    ['José', 'Hey José'], ['नमस्ते', 'Hey नमस्ते']
  ]) {
    assert.strictEqual(W.matchesCoachWake(name, spoken, 0.97, true), true, name);
    assert.strictEqual(W.matchesCoachWake(name, name, 0.97, true), false, name);
    assert.strictEqual(W.matchesCoachWake(name, 'Hey Coach', 0.97, true), false, name);
  }
});
test('unusable placeholder names do not silently arm a wake phrase', () => {
  for (const name of ['XXX', 'xxx', 'ZZZZ', '123', '🤖', '!!!', '<script>', 'a'.repeat(25)]) {
    assert.strictEqual(W.coachWakePhrase(name), null, name);
    assert.strictEqual(W.matchesCoachWake(name, 'Hey Coach', 0.99, true), false, name);
  }
});

test('settings and native wake matching agree, including the explicit fallback', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const helper = src.match(/function coachWakeName\(name=cnameOf\(\)\)\{[\s\S]*?\n\}/);
  assert.ok(helper, 'wake name helper exists');
  const pick = require('node:vm').runInNewContext(helper[0]+';coachWakeName');
  for (const name of ['Coach','Asshole','Big Mike','Zorvani','O’Malley','José','नमस्ते','XXX','123','🤖','!!!','<script>','']) {
    const expected = W.coachWakePhrase(name) || 'hey coach';
    assert.strictEqual(W.coachWakePhrase(pick(name)), expected, name);
    assert.strictEqual(W.matchesCoachWake(pick(name), expected, 0.97, true), true, name);
  }
  assert.match(src, /Hands-free wake phrase: “Hey \$\{esc\(coachWakeName\(\)\)\}”/);
  assert.match(src, /const name=coachWakeName\(\);\s*if\(coachWakeArmed!==name\)/);
});
